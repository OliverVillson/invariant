// `.invariant/members.json` -> a trusted facts file for Bhavik's Prolog engine
// (invariant-policy/policy/policy_engine.pl, "Accepted fact shapes"). One file configures a lane: its branch
// prefix (read by `check`) and its folders and protected paths (read by the engine, through these facts).
//
// Everything in members.json is data. Names become quoted atoms and paths lists of quoted strings, with `\`
// and the quote escaped; control characters are refused. Paths are also held to the engine's own component
// rules (valid_component/1), so a file that would fail to load is refused here, with the reason.
import type { Members } from './invariant-git.ts'

export interface FactsOptions {
  /** Organisation id, as `check` sends it in `org_id`. */
  org: string
  /** Workspace id, as `check` sends it in `workspace_id` (the repository's name). */
  workspace: string
  /** Host path of the checkout. The engine refuses a facts file inside it (keep the facts out of the repo). */
  root: string
  /** The commit members.json was read from, for the header comment (40 hex characters). */
  rev?: string
}

const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/

/** A Prolog quoted atom. Throws on control characters: they have no business in a name. */
export function prologAtom(s: string): string {
  if (CONTROL.test(s)) throw new Error(`control characters in ${JSON.stringify(s)}`)
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** A Prolog double-quoted string (the engine reads with double_quotes(string)). */
export function prologString(s: string): string {
  if (CONTROL.test(s)) throw new Error(`control characters in ${JSON.stringify(s)}`)
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** The agent id the decision service hands the engine: policy/service.py member_key() (NFKC, lower, spaces). */
export function memberKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean).join(' ')
}

/** What the engine accepts as an id in a request: anything else is denied as malformed. */
export const ENGINE_ID = /^[A-Za-z0-9_.-]{1,128}$/

/** Why the engine would refuse this path component (its valid_component/1), or null. */
function componentProblem(c: string): string | null {
  if (c === '' || c === '.' || c === '..') return 'empty, "." or ".." component'
  if (c.length > 255) return 'component longer than 255 characters'
  if (/[\x00-\x1f\x7f/\\:*?"<>|]/.test(c)) return 'control character or one of / \\ : * ? " < > |'
  if (/[ .]$/.test(c) || c.startsWith(' ')) return 'leading space, or trailing dot or space'
  if (/~[0-9]/.test(c)) return 'looks like a Windows short name (~1)'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(c.toLowerCase().split('.')[0])) return 'Windows device name'
  // The workspace is case-insensitive: the engine treats every non-ASCII component as ambiguous and denies it.
  if (/[^\x20-\x7e]/.test(c)) return 'non-ASCII component (the engine denies those as ambiguous, so it would never match)'
  return null
}

/**
 * `frontend/` -> ["frontend"], `.github/` -> [".github"], `/` (members only) -> [] = the whole repository.
 * Lower-cased: the service sends lower-case path keys, and the workspace is declared case-insensitive.
 */
export function pathComponents(path: string, { whole = false } = {}): string[] {
  if (typeof path !== 'string') throw new Error('a path must be a string')
  if (CONTROL.test(path)) throw new Error(`control characters in path ${JSON.stringify(path)}`)
  if (path === '/' && whole) return []
  const trimmed = path.replace(/^\.\//, '').replace(/\/$/, '')
  if (trimmed === '' || trimmed.startsWith('/')) throw new Error(`path ${JSON.stringify(path)}: must be relative to the repository root, like "frontend/"`)
  const parts = trimmed.split('/')
  for (const c of parts) {
    const bad = componentProblem(c)
    if (bad) throw new Error(`path ${JSON.stringify(path)}: ${bad}`)
  }
  if (parts.length > 64) throw new Error(`path ${JSON.stringify(path)}: more than 64 components`)
  return parts.map(c => c.toLowerCase())
}

const list = (cs: string[]) => `[${cs.map(prologString).join(', ')}]`

// Same lists as policy/prolog/facts/demo-bhavik.pl. `check` refuses .invariant/ and secrets itself too.
const CONTROL_DIRS = ['.invariant', '.git']
const SECRET_NAMES = ['.env', 'id_rsa', 'id_ed25519', 'credentials.json']
const SECRET_SUFFIXES = ['.pem', '.key', '.pfx']

/**
 * The facts text, and warnings for members the engine can never allow (names it would refuse as ids).
 * Throws on anything that cannot be written safely or would not load.
 */
export function membersToFacts(m: Members, o: FactsOptions): { text: string; warnings: string[] } {
  const ws = `${o.org}.${o.workspace}`
  const W = prologAtom(ws)
  const O = prologAtom(o.org)
  const warnings: string[] = []
  if (!ENGINE_ID.test(o.org) || !ENGINE_ID.test(ws)) warnings.push(`workspace id ${JSON.stringify(ws)} is not [A-Za-z0-9_.-]: the engine denies every request for it`)
  if (o.rev !== undefined && !/^[0-9a-f]{40,64}$/.test(o.rev)) throw new Error('rev must be a full commit id')

  const out: string[] = [
    '% Generated by `invariant-git facts` from .invariant/members.json' + (o.rev ? ` at ${o.rev}` : '') + '.',
    '% Trusted facts for Bhavik\'s engine (invariant-policy/policy/policy_engine.pl). Do not edit: regenerate.',
    '',
    'policy_revision(1).',
    '',
    `org(${O}).`,
    `workspace(${W}, ${O}, ${prologString(o.root)}, case_insensitive).`,
    '',
    ...['read', 'write', 'create', 'delete', 'rename'].map(op => `role_permits(editor, ${op}).`),
    '',
  ]

  const seen = new Map<string, string>()
  for (const [name, member] of Object.entries(m.members)) {
    if (CONTROL.test(name)) throw new Error(`member ${JSON.stringify(name)}: control characters in the name`)
    const agent = memberKey(name)
    if (agent === '') throw new Error(`member ${JSON.stringify(name)}: empty name`)
    const A = prologAtom(agent)
    if (seen.has(agent)) throw new Error(`members ${JSON.stringify(seen.get(agent))} and ${JSON.stringify(name)} are the same agent to the service (${JSON.stringify(agent)})`)
    seen.set(agent, name)
    if (!ENGINE_ID.test(agent)) warnings.push(`member ${JSON.stringify(name)}: the engine only accepts [A-Za-z0-9_.-] ids, so every change by it is blocked`)
    const paths = member.paths ?? []
    if (paths.length === 0) warnings.push(`member ${JSON.stringify(name)} has no "paths": every change by it is blocked`)
    out.push(`member(${A}, ${O}).`, `agent_state(${A}, active).`, `workspace_member(${A}, ${W}, editor).`)
    for (const p of paths) {
      try {
        out.push(`scope(${A}, ${W}, ${list(pathComponents(p, { whole: true }))}).`)
      } catch (e) {
        throw new Error(`member ${JSON.stringify(name)}: ${(e as Error).message}`)
      }
    }
    // The engine checks the lane before the protected list, so a protected path outside every lane would be a
    // plain block. A protected *folder* is opened to every member as a lane: each file in it is protected, so
    // every change there comes back `review`, held for the owner. A protected *file* outside a member's lane
    // stays blocked for that member: the engine cannot scope a single file without opening its whole folder.
    for (const p of m.protected.filter(p => p.endsWith('/')))
      out.push(`scope(${A}, ${W}, ${list(pathComponents(p))}).`)
    out.push('')
  }

  for (const [key, review] of [['protected', 'review'], ['deny', 'never']] as const)
    for (const p of m[key]) {
      try {
        out.push(`protected(${W}, ${list(pathComponents(p))}, ${review}).`)
      } catch (e) {
        throw new Error(`"${key}": ${(e as Error).message}`)
      }
    }
  out.push('', ...CONTROL_DIRS.map(d => `control_dir(${W}, ${list([d])}).`), '')
  out.push(...SECRET_NAMES.map(n => `secret_name(${prologString(n)}).`), ...SECRET_SUFFIXES.map(n => `secret_suffix(${prologString(n)}).`), '')
  return { text: out.join('\n'), warnings }
}
