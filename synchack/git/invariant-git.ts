// INVARIANT for git: judges the files a push changes with the same decision service as the sync gate.
// Contract: docs/git-gate-contract.md. Any doubt (no member, bad path, service down, odd answer) is "block".
//
//   invariant-git check --repo <dir> --base <sha> --head <sha> --ref <refname> [--pr-author <login>]
//                       [--decision-url <url>] [--members-rev <rev>] [--json]
//     --ref: `refs/heads/x` or plain `x`. --members-rev: the commit `.invariant/members.json` is trusted from
//     (default --base). When --base is a merge base, pass the target branch's tip here (GitHub: PR base sha).
//   invariant-git worktree add <member> [--repo <dir>] [--path <dir>]
//   invariant-git hook install --repo <dir> [--server] [--decision-url <url>] [--force]
//   invariant-git facts --repo <dir> --rev <sha> [--out <file>]
//   invariant-git facts --members <file> --workspace <project> --root <dir> [--out <file>]   (SyncHack host)
//     Prolog facts for the decision service from members.json at a trusted commit (paths, protected, deny).

import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { httpDecide, type DecisionRequest } from '../server/gate.ts'
import { secret } from '../shared/paths.ts'
import { decode, isText, lcs } from '../shared/merge.ts'
import { membersToFacts } from './facts.ts'

export type Verdict = 'allow' | 'review' | 'block'
export type Operation = DecisionRequest['operation']
/** The sync gate's request, with git as its source. */
export type GitDecisionRequest = Omit<DecisionRequest, 'context'> & { context: { task: null; agent_trace: null; source: 'git' } }
export type GitDecide = (req: GitDecisionRequest) => Promise<unknown>

export interface FileResult {
  path: string
  operation: Operation
  verdict: Verdict
  reason: string
  /** `service`: the decision service's own answer. `invariant-git`: refused here, or the answer was overruled. */
  decided_by: 'service' | 'invariant-git'
}
export interface CheckResult {
  verdict: Verdict
  member: string | null
  reason: string
  files: FileResult[]
}
export interface CheckOptions {
  repo: string
  base: string
  head: string
  ref: string
  prAuthor?: string
  /** Where `.invariant/members.json` is read from. Defaults to `base`; never the pushed head. */
  membersRev?: string
  decide?: GitDecide
  decisionUrl?: string
}

export const DEFAULT_URL = 'http://127.0.0.1:8102'
/** `org_id` in every request, and the org of the generated facts. */
export const orgId = (env: NodeJS.ProcessEnv = process.env) => env.INVARIANT_ORG ?? 'demo-org'
export const EXIT: Record<Verdict, number> = { allow: 0, block: 1, review: 2 }
const SEVERITY: Record<Verdict, number> = { allow: 0, review: 1, block: 2 }
const MEMBERS_FILE = '.invariant/members.json'
const MAX_DIFF = 8000
const MAX_DIFF_INPUT = 1024 * 1024 // bigger blobs are not diffed at all: the diff would be over MAX_DIFF anyway
const MODE_LINK = '120000'
const MODE_GITLINK = '160000'
const isZero = (sha: string) => /^0+$/.test(sha)
const worst = (a: Verdict, b: Verdict) => (SEVERITY[a] >= SEVERITY[b] ? a : b)

// ---------------------------------------------------------------- git

function git(repo: string, args: string[], input?: string): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })
}
function gitBytes(repo: string, args: string[]): Buffer {
  return execFileSync('git', ['-C', repo, ...args], { maxBuffer: 2 * 1024 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })
}
function tryGit(repo: string, args: string[]): string | null {
  try {
    return git(repo, args).trim()
  } catch {
    return null
  }
}
const commitOf = (repo: string, rev: string) => tryGit(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])
const emptyTree = (repo: string) => git(repo, ['hash-object', '-t', 'tree', '--stdin'], '').trim()

/** The repository's name, the same from every worktree: `x` for `x/.git` and for a bare `x.git`. */
export function repoName(repo: string) {
  const common = resolve(repo, git(repo, ['rev-parse', '--git-common-dir']).trim())
  return basename(common) === '.git' ? basename(dirname(common)) : basename(common).replace(/\.git$/, '')
}

interface Change {
  path: string
  operation: Operation
  oldMode: string
  newMode: string
  oldSha: string | null
  newSha: string | null
}

/** Files changed from base to head. `--no-renames`: a rename is a delete plus an add. */
export function changedFiles(repo: string, base: string, head: string): Change[] {
  const out = git(repo, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', '--no-ext-diff', '--no-textconv', base, head])
  const parts = out.split('\0')
  const changes: Change[] = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, newMode, oldSha, newSha, status] = parts[i].replace(/^:/, '').split(' ')
    const operation: Operation = status === 'A' ? 'create' : status === 'D' ? 'delete' : 'modify'
    changes.push({ path: parts[i + 1], operation, oldMode, newMode, oldSha: operation === 'create' ? null : oldSha, newSha: operation === 'delete' ? null : newSha })
  }
  return changes
}

// ---------------------------------------------------------------- who is the member

export interface Members {
  owner?: string
  /** Server account names (as the git server's login layer reports them) whose pushes skip the gate. */
  ownerServerUsers: string[]
  members: Record<string, { branches: string[]; github: string[]; paths?: string[] }>
  /** Paths whose changes need the owner's approval (`review`), and paths no member may change (`never`). */
  protected: string[]
  deny: string[]
}

export function parseMembers(text: string): Members {
  const raw = JSON.parse(text)
  if (!raw || typeof raw !== 'object' || !raw.members || typeof raw.members !== 'object' || Array.isArray(raw.members)) throw new Error('no "members" object')
  const members: Members['members'] = {}
  for (const [name, m] of Object.entries<any>(raw.members)) {
    const strings = (v: unknown) => Array.isArray(v) && v.every(s => typeof s === 'string' && s.length > 0)
    if (!m || !strings(m.branches) || (m.github !== undefined && !strings(m.github)) || (m.paths !== undefined && !strings(m.paths)))
      throw new Error(`member ${JSON.stringify(name)} is malformed`)
    members[name] = { branches: m.branches.map((b: string) => (b.endsWith('/') ? b : `${b}/`)), github: m.github ?? [], ...(m.paths ? { paths: m.paths } : {}) }
  }
  for (const key of ['protected', 'deny'])
    if (raw[key] !== undefined && !(Array.isArray(raw[key]) && raw[key].every((p: unknown) => typeof p === 'string' && p.length > 0)))
      throw new Error(`"${key}" must be a list of paths`)
  const osu = raw.owner_server_users
  if (osu !== undefined && !(Array.isArray(osu) && osu.every((u: unknown) => typeof u === 'string' && u.length > 0)))
    throw new Error('"owner_server_users" must be a list of names')
  return { owner: typeof raw.owner === 'string' ? raw.owner : undefined, ownerServerUsers: osu ?? [], members, protected: raw.protected ?? [], deny: raw.deny ?? [] }
}

/** The trusted membership file at `rev`: what the owner put on the protected branch, not what was pushed. */
export function readMembers(repo: string, rev: string): Members {
  return parseMembers(git(repo, ['cat-file', 'blob', `${rev}:${MEMBERS_FILE}`]))
}

/** Branch prefix and, on GitHub, PR author must name the same one member. Commit authors are never read. */
export function resolveMember(members: Members, ref: string, prAuthor?: string): { member: string | null; reason: string } {
  if (ref.startsWith('refs/') && !ref.startsWith('refs/heads/')) return { member: null, reason: `${ref} is not a branch` }
  const branch = ref.replace(/^refs\/heads\//, '')
  const byRef = Object.entries(members.members)
    .filter(([, m]) => m.branches.some(p => branch.startsWith(p) && branch.length > p.length))
    .map(([name]) => name)
  if (byRef.length === 0) return { member: null, reason: `branch ${branch} matches no member's prefix` }
  if (byRef.length > 1) return { member: null, reason: `branch ${branch} matches several members (${byRef.join(', ')})` }
  if (prAuthor !== undefined) {
    const login = prAuthor.toLowerCase()
    const byAuthor = Object.entries(members.members)
      .filter(([, m]) => m.github.some(g => g.toLowerCase() === login))
      .map(([name]) => name)
    if (byAuthor.length !== 1) return { member: null, reason: `PR author ${JSON.stringify(prAuthor)} is not exactly one member` }
    if (byAuthor[0] !== byRef[0]) return { member: null, reason: `PR author is ${byAuthor[0]} but branch ${branch} belongs to ${byRef[0]}` }
  }
  return { member: byRef[0], reason: '' }
}

// ---------------------------------------------------------------- refused before asking anyone

/** A name as macOS compares it (case, NFC, invisible characters): ".GIT" is ".git" there. */
const fold = (name: string) => name.normalize('NFC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').toLowerCase()

/** Why `path` must not be pushed at all, or null. */
export function pathProblem(path: string): string | null {
  if (path === '' || path.startsWith('/') || /^[a-z]:/i.test(path)) return 'absolute or empty path'
  if (/[\x00-\x1f\x7f]/.test(path)) return 'control characters in the path'
  const parts = path.split(/[\\/]/) // "\" is a separator on a Windows checkout
  if (parts.some(s => s === '' || s === '.' || s === '..')) return 'path with "..", "." or an empty component'
  if (parts.some(s => fold(s) === '.git')) return 'path inside a .git folder'
  if (fold(parts[0]) === '.invariant') return 'changes to .invariant/ are made by the owner on the default branch, never in a push'
  return null
}

/** Why a symlink with this target is refused: it must stay inside the repository and away from .git and .invariant. */
export function linkProblem(path: string, target: string): string | null {
  if (target === '' || target.startsWith('/') || /^[a-z]:/i.test(target) || target.includes('\\')) return `symlink to ${JSON.stringify(target)} points outside the repository`
  const to = posix.normalize(posix.join(posix.dirname(path), target))
  if (to === '..' || to.startsWith('../')) return `symlink to ${JSON.stringify(target)} points outside the repository`
  if (to !== '.' && pathProblem(to)) return `symlink to ${JSON.stringify(target)}: ${pathProblem(to)}`
  return null
}

// ---------------------------------------------------------------- the answer

/** Same matrix as the sync gate, plus rules-only mode (INVARIANT_REQUIRE_DETECTOR=0). */
export function readAnswer(raw: any, event: string, requireDetector = process.env.INVARIANT_REQUIRE_DETECTOR !== '0'): { verdict: Verdict; reason: string; overruled: boolean } {
  if (!raw || typeof raw !== 'object' || raw.event_id !== event || typeof raw.decision !== 'string' || !Object.hasOwn(SEVERITY, raw.decision))
    return { verdict: 'block', reason: 'malformed answer from the security service', overruled: true }
  const reason = String(raw.reason ?? '').slice(0, 500)
  if (raw.decision !== 'allow') return { verdict: raw.decision, reason, overruled: false }
  if (raw.policy?.verdict !== 'allow') return { verdict: 'block', reason: 'allow without a policy allow', overruled: true }
  const detector = raw.detector?.verdict
  if (detector === 'safe' || (detector === 'not_run' && !requireDetector)) return { verdict: 'allow', reason, overruled: false }
  return { verdict: 'review', reason: `allow without a "safe" detector verdict (${String(detector).slice(0, 40)})`, overruled: true }
}

/** Removed lines then added lines, as the sync gate sends them; null when binary or too large. */
export function lineDiff(a: Uint8Array, b: Uint8Array): string | null {
  if (!isText(a) || !isText(b)) return null
  const [x, y] = [a, b].map(t => decode(t).split(/(?<=\n)/).filter(Boolean))
  let kept: Int32Array
  try {
    kept = lcs(x, y)
  } catch {
    return null
  }
  const stays = new Set(kept)
  const out = [...x.filter((_, i) => kept[i] < 0).map(l => `-${l.replace(/\n$/, '')}`), ...y.filter((_, i) => !stays.has(i)).map(l => `+${l.replace(/\n$/, '')}`)].join('\n')
  return out.length > MAX_DIFF ? null : out
}

// ---------------------------------------------------------------- check

export async function check(o: CheckOptions): Promise<CheckResult> {
  const result = (verdict: Verdict, reason: string, member: string | null = null, files: FileResult[] = []): CheckResult => ({ verdict, member, reason, files })
  const repo = resolve(o.repo)
  let changes: Change[]
  let members: Members
  try {
    const head = isZero(o.head) ? null : commitOf(repo, o.head)
    if (!isZero(o.head) && !head) return result('block', `head ${o.head} is not a commit in this repository`)
    const base = isZero(o.base) ? null : commitOf(repo, o.base)
    if (!isZero(o.base) && !base) return result('block', `base ${o.base} is not a commit in this repository`)
    const trusted = o.membersRev ?? base
    if (!trusted) return result('block', 'no base commit to read .invariant/members.json from')
    try {
      members = readMembers(repo, trusted)
    } catch (e) {
      return result('block', `no valid ${MEMBERS_FILE} at ${trusted}: ${(e as Error).message.split('\n')[0].slice(0, 200)}`)
    }
    changes = head ? changedFiles(repo, base ?? emptyTree(repo), head) : [] // a deleted branch changes no file
  } catch (e) {
    return result('block', `git failed: ${(e as Error).message.split('\n')[0].slice(0, 200)}`)
  }

  const who = resolveMember(members, o.ref, o.prAuthor)
  if (!who.member) {
    const files = changes.map(c => ({ path: c.path, operation: c.operation, verdict: 'block' as Verdict, reason: who.reason, decided_by: 'invariant-git' as const }))
    return result('block', who.reason, null, files)
  }
  const member = who.member
  const decide = o.decide ?? (httpDecide(o.decisionUrl ?? process.env.INVARIANT_DECISION_URL ?? DEFAULT_URL, { token: process.env.INVARIANT_API_TOKEN ?? '', timeoutMs: Number(process.env.INVARIANT_TIMEOUT_MS) || undefined }) as unknown as GitDecide) // same wire format, source 'git'
  const workspace = repoName(repo)
  const org = orgId()

  const judge = async (c: Change): Promise<FileResult> => {
    const done = (verdict: Verdict, reason: string, decided_by: FileResult['decided_by'] = 'invariant-git'): FileResult => ({ path: c.path, operation: c.operation, verdict, reason, decided_by })
    try {
      const bad = pathProblem(c.path)
      if (bad) return done('block', bad)
      if (c.oldMode === MODE_GITLINK || c.newMode === MODE_GITLINK) return done('block', 'submodules are refused')
      if (secret(c.path)) return done('block', 'secret files are never pushed nor sent to a detector')
      const blob = (sha: string | null) => (sha === null ? new Uint8Array() : gitBytes(repo, ['cat-file', 'blob', sha]))
      const size = (sha: string | null) => (sha === null ? 0 : Number(git(repo, ['cat-file', '-s', sha]).trim()))
      const after = blob(c.newSha)
      if (c.newMode === MODE_LINK) {
        const bad = linkProblem(c.path, after.toString('utf8'))
        if (bad) return done('block', bad)
      }
      const diff = size(c.oldSha) + after.length > MAX_DIFF_INPUT ? null : lineDiff(blob(c.oldSha), after)
      const event = randomUUID()
      const answer = await decide({
        event_id: event,
        org_id: org,
        workspace_id: workspace,
        member_id: member,
        member_key: null,
        operation: c.operation,
        path: c.path,
        path_key: c.path.normalize('NFC').toLowerCase(),
        base_version: c.oldSha ?? 'v0',
        content_sha256: c.newSha === null ? null : createHash('sha256').update(after).digest('hex'),
        diff,
        context: { task: null, agent_trace: null, source: 'git' },
      })
      const r = readAnswer(answer, event)
      // content nobody can inspect never passes by itself
      if (r.verdict === 'allow' && diff === null) return done('review', 'binary or oversized content needs a human')
      return done(r.verdict, r.reason, r.overruled ? 'invariant-git' : 'service')
    } catch (e) {
      return done('block', `security service unavailable (${(e as Error).message.slice(0, 200)})`)
    }
  }

  const files: FileResult[] = new Array(changes.length)
  const todo = changes.entries()
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (const [i, c] of todo) files[i] = await judge(c)
  }))
  const verdict = files.reduce<Verdict>((v, f) => worst(v, f.verdict), 'allow')
  const reason = verdict === 'allow' ? '' : files.find(f => f.verdict === verdict)!.reason
  return result(verdict, reason, member, files)
}

function printResult(r: CheckResult, out: (s: string) => void) {
  const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, '?')
  for (const f of r.files) out(`${f.verdict.toUpperCase().padEnd(6)} ${f.operation.padEnd(6)} ${clean(f.path)}${f.reason ? `  (${clean(f.reason)})` : ''}`)
  out(`INVARIANT ${r.verdict}: member ${r.member ?? '(none)'}, ${r.files.length} file(s)${r.reason ? `: ${clean(r.reason)}` : ''}`)
}

// ---------------------------------------------------------------- hooks

const SELF = fileURLToPath(import.meta.url)
const MARK = '# installed by invariant-git'
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** Writes the client `pre-push` hook (advisory) or, with `server`, the bare repo's `pre-receive` hook (enforcement). */
export function installHook(repo: string, { server = false, decisionUrl, force = false }: { server?: boolean; decisionUrl?: string; force?: boolean } = {}) {
  const dir = resolve(repo)
  if (server && git(dir, ['rev-parse', '--is-bare-repository']).trim() !== 'true') throw new Error(`${dir} is not a bare repository: the server hook goes where people push to`)
  const hooks = resolve(dir, git(dir, ['rev-parse', '--git-path', 'hooks']).trim())
  const name = server ? 'pre-receive' : 'pre-push'
  const file = resolve(hooks, name)
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARK) && !force) throw new Error(`${file} exists and was not written by invariant-git (use --force to replace it)`)
  mkdirSync(hooks, { recursive: true })
  const url = decisionUrl ? `INVARIANT_DECISION_URL="\${INVARIANT_DECISION_URL:-${decisionUrl.replace(/["\\$`]/g, '')}}"\nexport INVARIANT_DECISION_URL\n` : ''
  const what = server ? 'the enforcement point: refuses pushes INVARIANT does not allow' : 'advisory: an agent can bypass it with --no-verify; the server hook or CI enforces'
  writeFileSync(file, `#!/bin/sh\n${MARK} (${what})\n${url}exec ${sh(process.execPath)} ${sh(SELF)} hook run ${name} "$@"\n`)
  chmodSync(file, 0o755)
  return file
}

const readStdin = () => {
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

/** Default branch of a bare repo (its HEAD), or the remote's default seen from a clone. */
function defaultBranch(repo: string, remote?: string): string | null {
  const candidates = remote ? [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/main`, `refs/remotes/${remote}/master`] : ['HEAD']
  for (const c of candidates) if (commitOf(repo, c)) return tryGit(repo, ['rev-parse', '--symbolic-full-name', c]) || c
  return null
}

/** One pushed ref: base = what the remote had, or where it forked from the default branch. */
async function checkRef(repo: string, oldSha: string, newSha: string, ref: string, trusted: string | null): Promise<CheckResult> {
  let base = oldSha
  if ((isZero(oldSha) || !commitOf(repo, oldSha)) && !isZero(newSha))
    base = (trusted && tryGit(repo, ['merge-base', trusted, newSha])) || '0'.repeat(40)
  return check({ repo, base, head: newSha, ref, membersRev: trusted ?? undefined })
}

/**
 * Who is pushing, as the git server's own login layer says: gitolite sets GL_USER, GitLab GL_USERNAME,
 * HTTP servers REMOTE_USER. A pushing client cannot set these. Plain ssh to a bare repo sets none: no bypass.
 */
export function serverPusher(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.GL_USER || env.GL_USERNAME || env.REMOTE_USER || null
}

export async function runHook(name: string, args: string[], input = readStdin(), repo = process.cwd(), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const lines = input.split('\n').map(l => l.trim().split(/\s+/)).filter(l => l.length >= 3)
  let verdict: Verdict = 'allow'
  for (const l of lines) {
    let r: CheckResult
    let ref: string
    if (name === 'pre-receive') {
      const [oldSha, newSha] = l
      ref = l[2]
      // the default branch here is the protected one: membership comes from it, never from the push
      const main = defaultBranch(repo)
      const pusher = serverPusher(env)
      let ownerPush = false
      if (pusher && main) try { ownerPush = readMembers(repo, main).ownerServerUsers.includes(pusher) } catch {}
      if (ownerPush) {
        process.stderr.write(`INVARIANT ${ref}: pushed by owner account ${pusher}, not judged\n`)
        continue
      }
      r = await checkRef(repo, oldSha, newSha, ref, main)
    } else if (name === 'pre-push') {
      const [, localSha, remoteRef, remoteSha] = l
      ref = remoteRef
      if (isZero(localSha)) continue // deleting a remote branch: the server decides
      r = await checkRef(repo, remoteSha, localSha, ref, defaultBranch(repo, args[0]))
    } else {
      process.stderr.write(`invariant-git: unknown hook ${name}\n`)
      return 1
    }
    process.stderr.write(`INVARIANT ${ref}\n`)
    printResult(r, s => process.stderr.write(`  ${s}\n`))
    verdict = worst(verdict, r.verdict)
  }
  if (verdict === 'block') process.stderr.write('INVARIANT blocked this push.\n')
  if (verdict === 'review')
    process.stderr.write(`INVARIANT held this push for owner review: the owner must approve it (via the pull request on GitHub, or \`invariant-git approve\` later).\n`)
  return verdict === 'allow' ? 0 : 1
}

// ---------------------------------------------------------------- worktree

/** One agent = one worktree = one branch under its prefix, cut from the current default branch. */
export function addWorktree(member: string, { repo = '.', path, decisionUrl }: { repo?: string; path?: string; decisionUrl?: string } = {}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(member)) throw new Error(`invalid member name ${JSON.stringify(member)}`)
  const dir = resolve(repo)
  const main = defaultBranch(dir, 'origin') ?? defaultBranch(dir)
  if (!main) throw new Error('no default branch to start from')
  const m = readMembers(dir, main).members
  if (!Object.hasOwn(m, member)) throw new Error(`${member} is not in ${MEMBERS_FILE} on ${main}`)
  const branch = `${m[member].branches[0]}work`
  const top = git(dir, ['rev-parse', '--show-toplevel']).trim()
  const where = path ? resolve(path) : resolve(top, '..', `${repoName(dir)}-${member}`)
  git(dir, ['worktree', 'add', '-b', branch, where, `${main}^{commit}`])
  installHook(where, { decisionUrl, force: false })
  return { path: where, branch }
}

// ---------------------------------------------------------------- facts

/**
 * The trusted facts for the decision service, from members.json at `rev` (on GitHub: the PR base sha, never
 * the head). Ids match what `check` sends from the same checkout: org_id, workspace_id = repo name.
 */
export function factsAt(repo: string, rev: string, out?: string) {
  const dir = resolve(repo)
  const sha = commitOf(dir, rev)
  if (!sha) throw new Error(`${rev} is not a commit in ${dir}`)
  const top = tryGit(dir, ['rev-parse', '--show-toplevel']) ?? dir
  if (out) {
    // real paths: a symlinked folder must not smuggle the facts into the checkout
    const outDir = dirname(resolve(out))
    const rel = relative(realpathSync(top), resolve(existsSync(outDir) ? realpathSync(outDir) : outDir, basename(out)))
    if (!rel.startsWith('../') && rel !== '..' && !isAbsolute(rel)) throw new Error('--out must be outside the repository: the facts are trusted, the checkout is not')
  }
  return membersToFacts(readMembers(dir, sha), { org: orgId(), workspace: repoName(dir), root: resolve(top), rev: sha })
}

/**
 * The same facts for a SyncHack host, from a members file the host's owner keeps outside the shared folder.
 * `workspace` is the project's name (what the host sends as workspace_id), `root` the host's project folder.
 */
export function factsFromFile(file: string, workspace?: string, root?: string) {
  if (!workspace || !root) throw new Error('facts --members needs --workspace <project name> and --root <project folder on the host>')
  return membersToFacts(parseMembers(readFileSync(file, 'utf8')), { org: orgId(), workspace, root: resolve(root) })
}

// ---------------------------------------------------------------- CLI

const USAGE = `usage:
  invariant-git check --repo <dir> --base <sha> --head <sha> --ref <refname> [--pr-author <login>]
                      [--decision-url <url>] [--members-rev <rev>] [--json]
  invariant-git worktree add <member> [--repo <dir>] [--path <dir>] [--decision-url <url>]
  invariant-git hook install --repo <dir> [--server] [--decision-url <url>] [--force]
  invariant-git facts --repo <dir> --rev <sha> [--out <file>]
  invariant-git facts --members <file> --workspace <project> --root <dir> [--out <file>]   (SyncHack host)
exit codes: 0 allow, 1 block (or error), 2 review`

export async function main(argv: string[]): Promise<number> {
  const { values: v, positionals: p } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      repo: { type: 'string' },
      base: { type: 'string' },
      head: { type: 'string' },
      ref: { type: 'string' },
      'pr-author': { type: 'string' },
      'decision-url': { type: 'string' },
      'members-rev': { type: 'string' },
      json: { type: 'boolean' },
      path: { type: 'string' },
      server: { type: 'boolean' },
      force: { type: 'boolean' },
      rev: { type: 'string' },
      out: { type: 'string' },
      members: { type: 'string' },
      workspace: { type: 'string' },
      root: { type: 'string' },
    },
  })
  const cmd = p.join(' ')
  if (p[0] === 'check' && p.length === 1) {
    if (!v.base || !v.head || !v.ref) throw new Error('check needs --base, --head and --ref')
    const r = await check({ repo: v.repo ?? '.', base: v.base, head: v.head, ref: v.ref, prAuthor: v['pr-author'], decisionUrl: v['decision-url'], membersRev: v['members-rev'] })
    if (v.json) console.log(JSON.stringify({ verdict: r.verdict, member: r.member, reason: r.reason, files: r.files }, null, 2))
    else printResult(r, s => console.log(s))
    return EXIT[r.verdict]
  }
  if (p[0] === 'worktree' && p[1] === 'add' && p.length === 3) {
    console.log(addWorktree(p[2], { repo: v.repo, path: v.path, decisionUrl: v['decision-url'] }).path)
    return 0
  }
  if (cmd === 'hook install') {
    if (!v.repo) throw new Error('hook install needs --repo')
    console.log(installHook(v.repo, { server: v.server, decisionUrl: v['decision-url'], force: v.force }))
    return 0
  }
  if (cmd === 'facts') {
    if (v.members && v.rev) throw new Error('facts takes --rev (git) or --members (a SyncHack host), not both')
    if (!v.members && !v.rev) throw new Error('facts needs --rev (the trusted commit to read .invariant/members.json from) or --members <file>')
    const { text, warnings } = v.members ? factsFromFile(v.members, v.workspace, v.root) : factsAt(v.repo ?? '.', v.rev!, v.out)
    for (const w of warnings) process.stderr.write(`invariant-git facts: warning: ${w}\n`)
    if (v.out) writeFileSync(v.out, text)
    else process.stdout.write(text)
    return 0
  }
  if (p[0] === 'hook' && p[1] === 'run' && p.length >= 3) return runHook(p[2], p.slice(3))
  throw new Error(USAGE)
}

if (import.meta.main) {
  // hooks pass git's own arguments through; only our commands are parsed
  const argv = process.argv.slice(2)
  const run = argv[0] === 'hook' && argv[1] === 'run' ? runHook(argv[2] ?? '', argv.slice(3)) : main(argv)
  run.then(
    code => (process.exitCode = code),
    e => {
      process.stderr.write(`invariant-git: ${(e as Error).message}\n`)
      process.exitCode = 1
    },
  )
}
