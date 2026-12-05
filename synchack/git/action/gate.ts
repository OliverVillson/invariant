// The GitHub side of the git gate (docs/git-gate-contract.md, "GitHub"): runs `invariant-git check` on a
// pull request, renders the step summary, and decides pass/fail. A `review` verdict passes only with the
// `invariant-approved` label added by the owner named in `.invariant/members.json` on the base commit,
// after the head commit arrived. A `block` verdict never passes. Everything here fails closed.
//
// Everything that comes from the pull request (paths, reasons, branch names, logins, labels) is untrusted:
// it is only ever passed as argv (never through a shell) and escaped before it reaches the summary.
import { spawn } from 'node:child_process'

export const APPROVAL_LABEL = 'invariant-approved'

export type Verdict = 'allow' | 'block' | 'review'
const EXIT: Record<number, Verdict> = { 0: 'allow', 1: 'block', 2: 'review' }

export interface FileResult {
  path: string
  operation: string
  verdict: string
  reason: string
  decided_by: string
}

export interface CliResult {
  verdict: Verdict
  member: string | null
  files: FileResult[]
}

export interface CliRun {
  verdict: Verdict
  result: CliResult | null
  /** Why the run was turned into a `block` without trusting the CLI's answer, if it was. */
  failure: string | null
  stderr: string
}

/** Runs the CLI with argv only (no shell). Any doubt about its answer is a `block`. */
export function runCli(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }): Promise<CliRun> {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', d => { if (stdout.length < 8_000_000) stdout += d })
    child.stderr.setEncoding('utf8').on('data', d => { if (stderr.length < 200_000) stderr += d })
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 10 * 60_000)
    const fail = (failure: string) => resolve({ verdict: 'block', result: null, failure, stderr })
    child.on('error', e => { clearTimeout(timer); fail(`could not start invariant-git: ${e.message}`) })
    child.on('close', code => {
      clearTimeout(timer)
      const byExit = code === null ? undefined : EXIT[code]
      if (!byExit) return fail(`invariant-git exited with ${code ?? 'a signal'}`)
      let parsed: unknown
      try { parsed = JSON.parse(stdout) } catch { return fail('invariant-git did not print valid JSON') }
      const result = parseResult(parsed)
      if (!result) return fail('invariant-git printed JSON of the wrong shape')
      if (result.verdict !== byExit) return fail(`invariant-git said "${result.verdict}" but exited with ${code}`)
      resolve({ verdict: byExit, result, failure: null, stderr })
    })
  })
}

function parseResult(x: unknown): CliResult | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  if (o.verdict !== 'allow' && o.verdict !== 'block' && o.verdict !== 'review') return null
  if (o.member !== null && o.member !== undefined && typeof o.member !== 'string') return null
  if (!Array.isArray(o.files)) return null
  const files: FileResult[] = []
  for (const f of o.files) {
    if (!f || typeof f !== 'object') return null
    const r = f as Record<string, unknown>
    if (typeof r.path !== 'string') return null
    const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
    files.push({ path: r.path, operation: s(r.operation), verdict: s(r.verdict), reason: s(r.reason), decided_by: s(r.decided_by) })
  }
  // The overall verdict must not be milder than the worst file verdict.
  const rank: Record<string, number> = { allow: 0, review: 1, block: 2 }
  const worst = files.reduce((w, f) => Math.max(w, rank[f.verdict] ?? 2), 0)
  if (rank[o.verdict] < worst) return null
  return { verdict: o.verdict, member: (o.member as string | null | undefined) ?? null, files }
}

// ---------------------------------------------------------------------------------------------------------
// Owner approval through the GitHub REST API.

export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>

export interface IssueEvent {
  event: string
  created_at: string
  actor?: { login?: string } | null
  label?: { name?: string } | null
}

export interface Approval {
  approved: boolean
  reason: string
  by?: string
  at?: string
}

/** All issue events of a PR, oldest first, following `Link: rel="next"`. Throws on any HTTP error. */
export async function listIssueEvents(fetchFn: Fetch, api: string, repo: string, issue: number, token: string): Promise<IssueEvent[]> {
  let url: string | null = `${api}/repos/${repo}/issues/${issue}/events?per_page=100`
  const out: IssueEvent[] = []
  for (let page = 0; url; page++) {
    if (page >= 100) throw new Error('too many pages of issue events')
    const res = await fetchFn(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'invariant-gate' },
    })
    if (!res.ok) throw new Error(`GitHub API ${res.status} for issue events`)
    const body = await res.json()
    if (!Array.isArray(body)) throw new Error('GitHub API returned something other than a list of events')
    out.push(...(body as IssueEvent[]))
    url = nextLink(res.headers.get('link'))
    if (url && !url.startsWith(`${api}/`)) throw new Error('unexpected pagination link')
  }
  return out
}

function nextLink(link: string | null): string | null {
  if (!link) return null
  for (const part of link.split(',')) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/)
    if (m) return m[1]
  }
  return null
}

const sameLogin = (a: string | undefined | null, b: string) => !!a && a.toLowerCase() === b.toLowerCase()
const time = (s: string | undefined | null) => (s ? Date.parse(s) : NaN)

/**
 * Is the PR approved by the owner for its current head?
 * - the latest `labeled`/`unlabeled` event for the label is a `labeled` by `owner` (so the label is on the PR);
 * - it is strictly later than `headArrivedAt` (the latest push we know of), so a push after approval voids it.
 */
export function judgeApproval(events: IssueEvent[], owner: string, headArrivedAt: number): Approval {
  if (!owner) return { approved: false, reason: 'no owner in .invariant/members.json on the base branch' }
  const forLabel = events.filter(e => (e.event === 'labeled' || e.event === 'unlabeled') && e.label?.name === APPROVAL_LABEL)
  const last = forLabel.at(-1)
  if (!last || last.event !== 'labeled') return { approved: false, reason: `no \`${APPROVAL_LABEL}\` label on the pull request` }
  const by = last.actor?.login ?? ''
  const at = last.created_at
  if (!sameLogin(by, owner)) return { approved: false, reason: `\`${APPROVAL_LABEL}\` was added by @${by || 'unknown'}, not by the owner @${owner}`, by, at }
  const labeledAt = time(at)
  if (!Number.isFinite(labeledAt)) return { approved: false, reason: 'the label event has no usable time', by, at }
  if (!Number.isFinite(headArrivedAt) || labeledAt <= headArrivedAt) {
    return { approved: false, reason: `\`${APPROVAL_LABEL}\` was added before the latest push; the owner must add it again`, by, at }
  }
  return { approved: true, reason: `approved by the owner @${by}`, by, at }
}

/**
 * Lower bound on when the head commit reached the PR. Commit dates are set by whoever made the commit, so
 * they are only used to make an approval *older* (never to make one valid); force pushes come from GitHub.
 */
export function headArrivedAt(events: IssueEvent[], headCommitDate: string): number {
  let t = time(headCommitDate)
  if (!Number.isFinite(t)) return NaN
  for (const e of events) if (e.event === 'head_ref_force_pushed') t = Math.max(t, time(e.created_at) || t)
  return t
}

// ---------------------------------------------------------------------------------------------------------
// Putting it together.

export interface Outcome {
  pass: boolean
  verdict: Verdict
  headline: string
  approval: Approval | null
  run: CliRun
  context: { member: string | null; base: string; head: string; ref: string; author: string | null }
}

export type Git = (args: string[]) => Promise<string>

export interface Deps {
  git: Git
  fetch: Fetch
  cli: { cmd: string; args: string[] }
  cwd: string
  env: NodeJS.ProcessEnv
  token: string
  api: string
  repo: string
  decisionUrl: string
}

interface Target {
  base: string
  head: string
  ref: string
  author: string | null
  pr: number | null
  action: string | null
  /** The label the triggering event added or removed, if any. */
  label: string | null
  /** Commit of the protected branch that `.invariant/members.json` is read from. */
  trustedRev: string
}

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

/** Reads the triggering event. Only GitHub-assigned fields (shas, numbers, logins) are used for decisions. */
export async function targetOf(eventName: string, event: any, git: Git): Promise<Target> {
  if (eventName === 'pull_request' || eventName === 'pull_request_target') {
    const pr = event?.pull_request
    const baseSha = String(pr?.base?.sha ?? '')
    const head = String(pr?.head?.sha ?? '')
    if (!SHA.test(baseSha) || !SHA.test(head)) throw new Error('pull request event without base/head shas')
    // Judge what the PR changes: from where it forked off the base branch, as GitHub's own diff does.
    const base = (await git(['merge-base', baseSha, head])).trim()
    if (!SHA.test(base)) throw new Error('no merge base between the PR and its base branch')
    return {
      base, head, ref: `refs/heads/${String(pr.head.ref ?? '')}`, author: String(pr.user?.login ?? '') || null,
      pr: Number(pr.number), action: String(event.action ?? ''), label: event.label?.name ?? null, trustedRev: baseSha,
    }
  }
  if (eventName === 'push') {
    const head = String(event?.after ?? '')
    if (!SHA.test(head) || /^0+$/.test(head)) throw new Error('push event without a head sha (branch deleted?)')
    const defaultBranch = String(event?.repository?.default_branch ?? '')
    if (!defaultBranch) throw new Error('push event without the default branch name')
    const trustedRev = (await git(['rev-parse', '--verify', `refs/remotes/origin/${defaultBranch}^{commit}`])).trim()
    const base = (await git(['merge-base', trustedRev, head])).trim()
    if (!SHA.test(base)) throw new Error('no merge base with the default branch')
    return { base, head, ref: String(event.ref ?? ''), author: null, pr: null, action: null, label: null, trustedRev }
  }
  throw new Error(`unsupported event "${eventName}"`)
}

async function ownerAt(git: Git, rev: string): Promise<string> {
  try {
    const raw = await git(['show', `${rev}:.invariant/members.json`])
    const owner = JSON.parse(raw)?.owner
    return typeof owner === 'string' ? owner : ''
  } catch {
    return ''
  }
}

export async function evaluate(eventName: string, event: any, deps: Deps): Promise<Outcome> {
  const t = await targetOf(eventName, event, deps.git)
  const args = [...deps.cli.args, 'check', '--repo', deps.cwd, '--base', t.base, '--head', t.head, '--ref', t.ref,
    '--members-rev', t.trustedRev]
  if (t.author) args.push('--pr-author', t.author)
  if (deps.decisionUrl) args.push('--decision-url', deps.decisionUrl)
  args.push('--json')
  const run = await runCli(deps.cli.cmd, args, { cwd: deps.cwd, env: deps.env })
  const context = { member: run.result?.member ?? null, base: t.base, head: t.head, ref: t.ref, author: t.author }
  const out = (pass: boolean, headline: string, approval: Approval | null = null): Outcome =>
    ({ pass, verdict: run.verdict, headline, approval, run, context })

  if (run.verdict === 'allow') return out(true, 'allowed')
  if (run.verdict === 'block') return out(false, run.failure ? `blocked: ${run.failure}` : 'blocked')

  // review: held for the owner unless a valid owner approval exists for this exact head.
  if (t.pr === null) return out(false, 'held for owner review (open a pull request; the owner approves it there)')
  if (!(t.action === 'labeled' && t.label === APPROVAL_LABEL)) {
    // Only the run started by adding the label can pass: its event carries the head the owner saw. Any
    // later push, or label change, starts a new run that fails until the owner adds the label again.
    return out(false, `held for owner review: the owner adds the \`${APPROVAL_LABEL}\` label to approve`,
      { approved: false, reason: `this run was not started by adding \`${APPROVAL_LABEL}\`` })
  }
  let approval: Approval
  try {
    const owner = await ownerAt(deps.git, t.trustedRev)
    const events = await listIssueEvents(deps.fetch, deps.api, deps.repo, t.pr, deps.token)
    const commitDate = (await deps.git(['show', '-s', '--format=%cI', t.head])).trim()
    approval = judgeApproval(events, owner, headArrivedAt(events, commitDate))
  } catch (e) {
    approval = { approved: false, reason: `could not verify the approval: ${(e as Error).message}` }
  }
  return approval.approved
    ? out(true, `review approved by the owner (@${approval.by})`, approval)
    : out(false, 'held for owner review', approval)
}

// ---------------------------------------------------------------------------------------------------------
// Step summary.

/** Makes untrusted text inert inside a markdown table cell. */
export function cell(s: string | null | undefined): string {
  const t = (s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500)
  return t.replace(/[\\`*_{}\[\]()#+!|<>&~]/g, c => `&#${c.charCodeAt(0)};`)
}

const MARK: Record<string, string> = { allow: 'allow', block: '**block**', review: '_review_' }

export function renderSummary(o: Outcome): string {
  const lines = [
    `## INVARIANT gate: ${o.pass ? 'passed' : 'failed'}`,
    '',
    `**${cell(o.headline)}**`,
    '',
    `| | |`,
    `|---|---|`,
    `| Verdict | ${MARK[o.verdict]} |`,
    `| Member | ${o.context.member ? cell(o.context.member) : '(none)'} |`,
    `| Ref | ${cell(o.context.ref)} |`,
    `| PR author | ${o.context.author ? cell(o.context.author) : '(none)'} |`,
    `| Base..head | ${o.context.base.slice(0, 12)}..${o.context.head.slice(0, 12)} |`,
  ]
  if (o.approval) lines.push(`| Owner approval | ${o.approval.approved ? 'yes' : 'no'}: ${cell(o.approval.reason)} |`)
  lines.push('')
  const files = o.run.result?.files ?? []
  if (files.length) {
    lines.push('| File | Operation | Verdict | Decided by | Reason |', '|---|---|---|---|---|')
    for (const f of files) {
      lines.push(`| ${cell(f.path)} | ${cell(f.operation)} | ${MARK[f.verdict] ?? cell(f.verdict)} | ${cell(f.decided_by)} | ${cell(f.reason)} |`)
    }
  } else if (o.run.result) {
    lines.push('No changed files.')
  } else {
    lines.push(`No file verdicts: ${cell(o.run.failure)}`)
  }
  return lines.join('\n') + '\n'
}
