// INVARIANT sync gate: nothing becomes a version, a conflict or a broadcast without an "allow".
// Contract: docs/security-contract.md. Any doubt (timeout, bad answer, unreadable content) is not "allow".

import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { Busy, type Device, type Store, type Write } from './store.ts'
import type { Hash, OpResult, ServerMsg } from '../shared/protocol.ts'
import { secret } from '../shared/paths.ts'
import { decode, isText, lcs } from '../shared/merge.ts'

export interface DecisionRequest {
  event_id: string
  org_id: string
  workspace_id: string
  member_id: string
  operation: 'create' | 'modify' | 'delete'
  path: string
  /** `path` in lower case (NFC): the same file on a Mac. Policy rules should match on this. */
  path_key: string
  base_version: string
  content_sha256: Hash | null // null for a delete
  diff: string | null // null: binary or too large to show whole
  context: { task: null; agent_trace: null; source: 'sync' | 'conflict_resolution' }
}

/** Asks the security service. Its answer is untrusted until `read` has checked it. */
export type Decide = (req: DecisionRequest) => Promise<unknown>

export type Verdict = 'allow' | 'review' | 'block'
interface Judged {
  verdict: Verdict
  reason: string
  event: string
  response: unknown
  group?: string
}
type Change = Pick<Write, 'path' | 'version' | 'from' | 'to'>
export interface Pending extends Change {
  event: string
  group: string | null
  at: number
  expires: number
  member: string
  device: string
  reason: string
  approvable: boolean
  response: any
  diff: string | null
}
interface Row {
  event_id: string
  grp: string | null
  at: number
  member: string
  device: string
  path: string
  base_version: number
  previous: Hash | null
  hash: Hash | null
  reason: string
  approvable: number
  response: string | null
}

const MAX_DIFF = 8000
export const APPROVAL_TTL = 60 * 60_000
/** Suspending this "device" stops every write in the project: the emergency stop. */
export const EVERYONE = '*'
const RENAME_MEMORY = 10 * 60_000
const SEVERITY: Record<Verdict, number> = { allow: 0, review: 1, block: 2 }

export function httpDecide(url: string, { timeoutMs = 15_000, token = '' } = {}): Decide {
  return async req => {
    const res = await fetch(`${url.replace(/\/+$/, '')}/v1/decisions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }
}

/** What the service says about itself; null where it does not answer. Display only. */
export function httpProbe(url: string) {
  const get = (path: string) =>
    fetch(`${url.replace(/\/+$/, '')}${path}`, { signal: AbortSignal.timeout(1500), redirect: 'error' })
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
  return async () => {
    const [health, scopes] = await Promise.all([get('/healthz'), get('/v1/scopes')])
    return { health, scopes }
  }
}

/** The decision matrix is enforced here too: a sloppy "allow" from the service is not enough. */
function read(raw: any, event: string): { verdict: Verdict; reason: string } {
  if (!raw || raw.event_id !== event || !(raw.decision in SEVERITY)) return { verdict: 'block', reason: 'malformed answer from the security service' }
  const reason = String(raw.reason ?? '').slice(0, 500)
  if (raw.decision !== 'allow') return { verdict: raw.decision, reason }
  if (raw.policy?.verdict !== 'allow') return { verdict: 'block', reason: 'allow without a policy allow' }
  if (raw.detector?.verdict !== 'safe') return { verdict: 'review', reason: 'allow without a "safe" detector verdict' }
  return { verdict: 'allow', reason }
}

export class Gate {
  private store: Store
  private decide: Decide
  private org: string
  private db: DatabaseSync
  private ttl: number

  constructor(store: Store, decide: Decide, org = 'demo-org', ttl = APPROVAL_TTL) {
    this.ttl = ttl
    this.store = store
    this.decide = decide
    this.org = org
    this.db = store.db
    this.db.exec(`create table if not exists decisions (id integer primary key, project text not null, at integer not null, device text not null, member text not null,
      path text not null, base_version integer not null, previous text, hash text, event_id text not null, decision text not null, reason text not null, response text, outcome text not null,
      key text not null, grp text, approvable integer not null)`)
    // append-only: what the admin did with a review. A change (its key) is answered once.
    this.db.exec('create table if not exists approvals (id integer primary key, project text not null, at integer not null, admin text not null, key text not null, action text not null, outcome text not null, event_id text not null)')
    this.db.exec('create table if not exists suspended (project text not null, device text not null, by text not null, at integer not null, primary key (project, device))')
  }

  /** The audit log, newest first. With `device`, only that member's own entries. */
  decisions(project: string, device?: string) {
    return this.db
      .prepare('select at, device, member, path, base_version, hash, event_id, decision, reason, response, outcome from decisions where project = ? and (? is null or device = ?) order by id desc limit 500')
      .all(project, device ?? null, device ?? null)
  }

  async applyOps(me: Device, ops: unknown[]): Promise<{ results: OpResult[]; events: ServerMsg[] }> {
    const planned = this.store.plan(me, ops)
    const judged: (Judged | undefined)[] = new Array(ops.length)
    const todo = planned.entries()
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (const [i, w] of todo) if (w) judged[i] = this.answered(me, w) ?? (await this.judge(me, w, 'sync'))
      }),
    )
    linkMoves(planned, judged)
    for (const [i, w] of planned.entries()) {
      const why = w && judged[i]?.verdict === 'allow' && this.heldHalf(me, w)
      if (why) judged[i] = { ...judged[i]!, verdict: why, reason: 'rename: the other half was refused' }
    }

    const results: OpResult[] = []
    const events: ServerMsg[] = []
    for (const [i, op] of ops.entries()) {
      const w = planned[i], j = judged[i]
      if (w && j && j.verdict !== 'allow') {
        this.record(me, w, j, 'held', 'sync')
        results.push({ status: 'error', version: w.version, hash: w.from, error: `INVARIANT ${j.verdict === 'review' ? 'held for review' : 'blocked'}: ${j.reason}` })
        continue
      }
      // Commit only exactly what was judged, by someone who is still a member.
      const r = this.store.applyOps(me, [op], now => {
        if (now && !(w && sameWrite(w, now))) throw new Busy('the file changed while it was being checked; retry')
        if (now) this.mayWrite(me)
      })
      results.push(...r.results)
      events.push(...r.events)
      if (w && j) this.record(me, w, j, r.results[0].status, 'sync')
    }
    return { results, events }
  }

  /**
   * Clients retry the two halves of a refused rename in separate uploads. So a delete stays held
   * while a create of that content by the same device is held, and the other way round.
   * ponytail: remembered for 10 minutes, then the delete or the copy is judged on its own.
   */
  private heldHalf(me: Device, w: Write): Verdict | undefined {
    const other = w.to === null ? 'previous is null and hash = ?' : w.from === null ? 'hash is null and previous = ?' : undefined
    if (!other) return
    const row = this.db
      .prepare(`select decision from decisions d where project = ? and device = ? and outcome = 'held' and at > ? and ${other}
        and not exists (select 1 from approvals a where a.project = d.project and a.key = d.key and a.outcome = 'published') order by id desc limit 1`)
      .get(me.project, me.device, Date.now() - RENAME_MEMORY, w.to ?? w.from)
    return row?.decision as Verdict | undefined
  }

  async resolve(me: Device, id: string, pick: { choice?: 'A' | 'B'; hash?: Hash | null }) {
    const w = this.store.planResolve(me, id, pick)
    const j = await this.judge(me, w, 'conflict_resolution')
    if (j.verdict !== 'allow') {
      this.record(me, w, j, 'held', 'conflict_resolution')
      throw Object.assign(new Error(`INVARIANT ${j.verdict === 'review' ? 'held for review' : 'blocked'}: ${j.reason}`), { status: 403 })
    }
    const r = this.store.resolve(me, id, pick, now => {
      if (!sameWrite(w, now)) throw Object.assign(new Error('the file changed while it was being checked; retry'), { status: 409 })
      this.mayWrite(me)
    })
    this.record(me, w, j, 'ok', 'conflict_resolution')
    return r
  }

  /** Throws unless `who` is a member whose writes are not stopped. Called inside the commit. */
  private mayWrite(who: { project: string; device: string }) {
    if (!this.store.members(who.project).some(m => m.device === who.device)) throw fail(403, 'no longer a member of this project')
    if (this.stopped(who.project, who.device)) throw fail(403, 'INVARIANT blocked: write access is stopped')
  }

  private stopped(project: string, device: string) {
    return !!this.db.prepare('select 1 from suspended where project = ? and device in (?, ?)').get(project, device, EVERYONE)
  }

  private requireOwner(me: Device) {
    if (this.store.owner(me.project) !== me.device) throw fail(403, 'only the project creator can do this')
  }

  /** Admin: stops (or restores) one member's writes, or everyone's with EVERYONE. Reading is unaffected. */
  suspend(me: Device, device: string, on: boolean) {
    this.requireOwner(me)
    if (device !== EVERYONE && !this.store.members(me.project).some(m => m.device === device)) throw fail(404, 'no such member')
    if (device === me.device) throw fail(400, 'use the emergency stop to stop your own writes')
    if (on) this.db.prepare('insert or ignore into suspended (project, device, by, at) values (?, ?, ?, ?)').run(me.project, device, me.name, Date.now())
    else this.db.prepare('delete from suspended where project = ? and device = ?').run(me.project, device)
    this.logApproval(me, device, on ? 'stop' : 'restore', 'done', '')
  }

  /** A change the admin already rejected stays rejected when the client sends it again. */
  private answered(me: Device, w: Write): Judged | undefined {
    const rejected = this.db.prepare("select 1 from approvals where project = ? and key = ? and action = 'reject'").get(me.project, keyOf(me.device, w))
    return rejected ? { verdict: 'block', reason: 'rejected by the admin', event: randomUUID(), response: null } : undefined
  }

  /** Reviews still waiting for an answer, one per change. With `device`, only that member's. */
  pending(project: string, device?: string): Pending[] {
    const rows = this.db
      .prepare(`select d.*, max(d.id) from decisions d where project = ? and decision = 'review' and outcome = 'held' and at > ? and (? is null or device = ?)
        and not exists (select 1 from approvals a where a.project = d.project and a.key = d.key) group by key order by d.id desc limit 100`)
      .all(project, Date.now() - this.ttl, device ?? null, device ?? null) as unknown as Row[]
    return rows.map(r => ({
      event: r.event_id,
      group: r.grp,
      at: r.at,
      expires: r.at + this.ttl,
      member: r.member,
      device: r.device,
      path: r.path,
      version: r.base_version,
      from: r.previous,
      to: r.hash,
      reason: r.reason,
      approvable: !!r.approvable,
      response: JSON.parse(r.response ?? 'null'),
      diff: this.diff(project, r.previous, r.hash),
    }))
  }

  /** The change(s) answered together with `event`: itself, or both halves of a rename. */
  private reviewOf(me: Device, event: string): Pending[] {
    this.requireOwner(me)
    const all = this.pending(me.project)
    const one = all.find(p => p.event === event)
    if (!one) throw fail(409, 'not waiting for review: already answered, expired or unknown')
    return one.group ? all.filter(p => p.group === one.group) : [one]
  }

  reject(me: Device, event: string) {
    for (const p of this.reviewOf(me, event)) this.logApproval(me, keyOf(p.device, p), 'reject', 'done', p.event)
  }

  /**
   * Publishes a reviewed change, once. It must still be the same content on the same version, by a
   * member who may still write, and the service is asked again: a hard deny can't be overridden,
   * and a policy change since the review makes the approval void.
   */
  async approve(me: Device, event: string): Promise<ServerMsg[]> {
    const items = this.reviewOf(me, event)
    const consume = (outcome: string) => items.forEach(p => this.logApproval(me, keyOf(p.device, p), 'approve', outcome, p.event))
    if (!items.every(p => p.approvable)) throw fail(409, 'this change conflicts with another one and cannot be approved; resolve the conflict instead')
    for (const p of items) {
      const author = { project: me.project, device: p.device, name: p.member, deviceName: '' }
      this.mayWrite(author)
      const fresh: any = await this.ask(author, p, p.diff, 'sync').catch(() => null)
      // no answer is not a refusal: the review stays pending and can be tried again
      if (!fresh || fresh.answer?.event_id !== fresh.event) throw fail(503, 'the security service did not answer; nothing was published')
      const now = fresh.answer
      if (!['allow', 'review'].includes(now.decision) || !['allow', 'review'].includes(now.policy?.verdict)) {
        consume('denied')
        throw fail(403, `the policy now denies this change: ${String(now.reason ?? '').slice(0, 200)}`)
      }
      if (now.policy_version !== p.response?.policy_version) {
        consume('policy changed')
        throw fail(409, 'the policy changed since the review; the author has to send the change again')
      }
    }
    // from here on nothing awaits: checks and commit happen in one go
    this.reviewOf(me, event) // answered by someone else while we were asking?
    let heads
    try {
      heads = this.store.publish(me.project, items, () => items.forEach(p => this.mayWrite({ project: me.project, device: p.device })))
    } catch (e) {
      consume('stale')
      throw e
    }
    consume('published')
    return heads.map(head => ({ type: 'change', head }))
  }

  /** Everything the Security Center shows. Members see their own entries, the admin all of them. */
  overview(me: Device) {
    const admin = this.store.owner(me.project) === me.device
    const own = admin ? undefined : me.device
    return {
      admin,
      me: me.name,
      project: this.store.projectName(me.project),
      stopped: this.stopped(me.project, EVERYONE),
      members: this.store.members(me.project).map(m => ({ device: m.device, name: m.name, owner: m.owner, suspended: !!this.db.prepare('select 1 from suspended where project = ? and device = ?').get(me.project, m.device) })),
      pending: this.pending(me.project, own),
      events: this.decisions(me.project, own),
      answers: this.db.prepare("select at, admin, action, outcome, event_id from approvals where project = ? and (? or action in ('stop', 'restore')) order by id desc limit 100").all(me.project, admin ? 1 : 0),
    }
  }

  private logApproval(me: Device, key: string, action: string, outcome: string, event: string) {
    this.db.prepare('insert into approvals (project, at, admin, key, action, outcome, event_id) values (?, ?, ?, ?, ?, ?, ?)').run(me.project, Date.now(), me.name, key, action, outcome, event)
  }

  private async ask(me: Device, w: Change, diff: string | null, source: 'sync' | 'conflict_resolution') {
    const event = randomUUID()
    const answer = await this.decide({
      event_id: event,
      org_id: this.org,
      workspace_id: this.store.projectName(me.project),
      member_id: me.name,
      operation: w.to === null ? 'delete' : w.from === null ? 'create' : 'modify',
      path: w.path,
      path_key: w.path.normalize('NFC').toLowerCase(),
      base_version: `v${w.version}`,
      content_sha256: w.to,
      diff,
      context: { task: null, agent_trace: null, source },
    })
    return { event, answer }
  }

  private async judge(me: Device, w: Write, source: 'sync' | 'conflict_resolution'): Promise<Judged> {
    const done = (verdict: Verdict, reason: string, response: unknown = null, event: string = randomUUID()): Judged => ({ verdict, reason, event, response })
    try {
      if (this.stopped(me.project, me.device)) return done('block', 'write access is stopped')
      // secrets are never sent to a detector, and never shared
      if (secret(w.path)) return done('block', 'secret files are never shared')
      const diff = this.diff(me.project, w.from, w.to)
      const { event, answer } = await this.ask(me, w, diff, source)
      const { verdict, reason } = read(answer, event)
      // content nobody can inspect never publishes by itself
      if (verdict === 'allow' && diff === null) return done('review', 'binary or oversized content needs a human', answer, event)
      return done(verdict, reason, answer, event)
    } catch (e) {
      return done('block', `security service unavailable (${(e as Error).message.slice(0, 200)})`)
    }
  }

  /** Removed and added lines, or null when that can't be shown whole. */
  private diff(project: string, from: Hash | null, to: Hash | null): string | null {
    const [a, b] = [from, to].map(h => (h === null ? new Uint8Array() : this.store.readBlob(project, h)))
    if (!isText(a) || !isText(b)) return null
    const [x, y] = [a, b].map(t => decode(t).split(/(?<=\n)/).filter(Boolean)) // an empty file has no lines
    let kept: Int32Array
    try {
      kept = lcs(x, y)
    } catch {
      return null
    }
    const stays = new Set(kept)
    const out = [
      ...x.filter((_, i) => kept[i] < 0).map(l => `-${l.replace(/\n$/, '')}`),
      ...y.filter((_, i) => !stays.has(i)).map(l => `+${l.replace(/\n$/, '')}`),
    ].join('\n')
    return out.length > MAX_DIFF ? null : out // truncating would hide whatever comes after the cut
  }

  private record(me: Device, w: Write, j: Judged, outcome: string, source: 'sync' | 'conflict_resolution') {
    const key = keyOf(me.device, w)
    // a retried half of a rename stays tied to its other half
    const grp = j.group ?? (this.db.prepare('select grp from decisions where project = ? and key = ? and grp is not null limit 1').get(me.project, key) as { grp: string } | undefined)?.grp ?? null
    this.db
      .prepare('insert into decisions (project, at, device, member, path, base_version, previous, hash, event_id, decision, reason, response, outcome, key, grp, approvable) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(me.project, Date.now(), me.device, me.name, w.path, w.version, w.from, w.to, j.event, j.verdict, j.reason, JSON.stringify(j.response), outcome, key, grp, source === 'sync' && !w.held ? 1 : 0)
  }
}

const fail = (status: number, message: string) => Object.assign(new Error(message), { status })
const keyOf = (device: string, w: Change) => JSON.stringify([device, w.path, w.version, w.from, w.to])
const sameWrite = (a: Write, b: Write) => a.path === b.path && a.version === b.version && a.from === b.from && a.to === b.to && a.held === b.held

/**
 * A rename arrives as a delete plus a create of the same content: both pass or neither does.
 * ponytail: matches identical content within one batch only; a rename that also edits the file,
 * or is split across two uploads, is judged as two separate changes.
 */
function linkMoves(writes: (Write | undefined)[], judged: (Judged | undefined)[]) {
  for (const [i, del] of writes.entries()) {
    if (!del || del.to !== null || del.from === null) continue
    for (const [k, add] of writes.entries()) {
      if (!add || add.from !== null || add.to !== del.from) continue
      const worst = SEVERITY[judged[i]!.verdict] >= SEVERITY[judged[k]!.verdict] ? judged[i]! : judged[k]!
      const group = judged[i]!.group ?? judged[k]!.group ?? judged[i]!.event
      for (const n of [i, k]) judged[n] = { ...judged[n]!, group, verdict: worst.verdict, reason: worst.verdict === 'allow' ? judged[n]!.reason : `rename: ${worst.reason}` }
    }
  }
}
