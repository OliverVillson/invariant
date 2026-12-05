// The sync gate, end to end: real server, real clients, real files; only the decision service is the mock.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startServer } from '../server/server.ts'
import { httpDecide, type Decide, type DecisionRequest } from '../server/gate.ts'
import { mockDecide, RISKY_MARKER } from '../server/invariant-mock.ts'
import { LocalState, type Project } from '../client-core/state.ts'
import { ProjectSync, call, createProject, joinProject } from '../client-core/engine.ts'
import { sha256 } from '../shared/protocol.ts'

const FAST = { liveMs: 80, calmMs: 1000, reconnectMaxMs: 300 }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

interface Mac {
  root: string
  p: Project
  sync: ProjectSync
}

async function until(what: string, cond: () => boolean, ms = 10_000) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await sleep(25)
  }
}

/**
 * Makes `change` while paused, so one rescan picks it all up. Needed for deletions: SyncHack (before
 * INVARIANT) gets no macOS file event when a file it received from a teammate is deleted.
 */
function offline(m: Mac, change: () => void) {
  m.sync.setMode('paused')
  change()
  m.sync.setMode('live')
}

const write = (m: Mac, path: string, data: string | Buffer) => {
  mkdirSync(dirname(join(m.root, path)), { recursive: true })
  writeFileSync(join(m.root, path), data)
}
const read = (m: Mac, path: string) => (existsSync(join(m.root, path)) ? readFileSync(join(m.root, path), 'utf8') : null)

/** admin (owner), alice (frontend/), bob (backend/), sharing frontend/app.ts and backend/api.ts. */
async function team(decide: Decide = async r => mockDecide(r), approvalTtl?: number) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'invariant-')))
  const server = await startServer({ port: 0, dataDir: join(dir, 'server'), decide, approvalTtl })
  const macs: Mac[] = []
  for (const [i, name] of ['admin', 'alice', 'bob'].entries()) {
    const state = new LocalState(join(dir, `home-${name}`))
    state.setMeta('user', name)
    const folder = join(dir, name)
    if (i === 0) {
      mkdirSync(join(folder, 'frontend'), { recursive: true })
      mkdirSync(join(folder, 'backend'), { recursive: true })
      writeFileSync(join(folder, 'frontend/app.ts'), 'app v1\n')
      writeFileSync(join(folder, 'backend/api.ts'), 'api v1\n')
    }
    const p = i === 0 ? await createProject(state, server.url, folder, 'demo-repo') : await joinProject(state, server.url, macs[0].p.code, folder)
    const sync = new ProjectSync(state, p, FAST).start()
    await sync.idle()
    macs.push({ root: p.root, p, sync })
  }
  const [admin, alice, bob] = macs
  await until('everyone has the files', () => read(bob, 'frontend/app.ts') === 'app v1\n' && read(alice, 'backend/api.ts') === 'api v1\n')
  const log = async () => (await call(admin.p, 'GET', '/decisions')).decisions as any[]
  return {
    admin,
    alice,
    bob,
    server,
    log,
    history: (path: string) => server.store.history(admin.p.id, path),
    /** Waits until the host has refused a change to `path`, then lets any broadcast arrive. */
    async held(m: Mac, path: string) {
      await until(`${path} refused`, () => /INVARIANT/.test(m.sync.errors.get(path) ?? ''))
      await sleep(200)
      return m.sync.errors.get(path)!
    },
    async close() {
      await Promise.all(macs.map(m => m.sync.stop()))
      await server.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

async function using(decide: Decide | undefined, fn: (t: Awaited<ReturnType<typeof team>>) => Promise<void>, approvalTtl?: number) {
  const t = await team(decide, approvalTtl)
  try {
    await fn(t)
  } finally {
    await t.close()
  }
}

const download = (m: Mac, content: string) => call(m.p, 'GET', `/blobs/${sha256(content)}`)

test('T01 an edit in scope reaches the others and is logged', () =>
  using(undefined, async t => {
    write(t.alice, 'frontend/app.ts', 'app v2\n')
    await until('bob has it', () => read(t.bob, 'frontend/app.ts') === 'app v2\n')
    const [entry] = await t.log()
    assert.deepEqual([entry.member, entry.path, entry.decision, entry.outcome], ['alice', 'frontend/app.ts', 'allow', 'ok'])
  }))

test('T02/T03/T04 out of scope, protected and risky edits never leave the author', () =>
  using(undefined, async t => {
    const cases: [string, string, RegExp][] = [
      ['backend/api.ts', 'api by alice\n', /blocked.*scope/],
      ['frontend/package.json', '{"scripts":{}}\n', /held for review.*protected/],
      ['frontend/app.ts', `app v1\n${RISKY_MARKER}\n`, /held for review.*risky/],
      ['frontend-malicious/x.ts', 'x\n', /blocked/],
    ]
    for (const [path, content, why] of cases) {
      const before = [read(t.bob, path), t.history(path).length]
      write(t.alice, path, content)
      assert.match(await t.held(t.alice, path), why)
      assert.deepEqual([read(t.bob, path), t.history(path).length], before, path)
      assert.equal(read(t.alice, path), content, 'the author keeps the local file')
      await assert.rejects(download(t.bob, content), /404/, 'refused content cannot be downloaded')
    }
  }))

test('T02 deleting outside scope is blocked too', () =>
  using(undefined, async t => {
    offline(t.alice, () => rmSync(join(t.alice.root, 'backend/api.ts')))
    await t.held(t.alice, 'backend/api.ts')
    assert.equal(read(t.bob, 'backend/api.ts'), 'api v1\n')
  }))

test('T14 a rename that leaves the scope is refused as a whole', () =>
  using(undefined, async t => {
    offline(t.alice, () => renameSync(join(t.alice.root, 'frontend/app.ts'), join(t.alice.root, 'backend/stolen.ts')))
    await t.held(t.alice, 'backend/stolen.ts')
    await t.held(t.alice, 'frontend/app.ts')
    await sleep(1000) // the client sends each half again on its own
    assert.equal(t.history('frontend/app.ts').length, 1, 'the delete half never went through')
    assert.equal(read(t.bob, 'frontend/app.ts'), 'app v1\n')
    assert.equal(read(t.bob, 'backend/stolen.ts'), null)
  }))

test('an allowed deletion and rename still propagate', () =>
  using(undefined, async t => {
    offline(t.alice, () => renameSync(join(t.alice.root, 'frontend/app.ts'), join(t.alice.root, 'frontend/main.ts')))
    await until('rename reaches bob', () => read(t.bob, 'frontend/main.ts') === 'app v1\n' && read(t.bob, 'frontend/app.ts') === null)
  }))

test('binary content never publishes by itself', () =>
  using(undefined, async t => {
    write(t.alice, 'frontend/logo.png', Buffer.from([0x89, 0x50, 0, 1]))
    assert.match(await t.held(t.alice, 'frontend/logo.png'), /binary/)
    assert.equal(read(t.bob, 'frontend/logo.png'), null)
  }))

test('a forbidden change that would conflict is not recorded or shown to anyone', () =>
  using(undefined, async t => {
    t.alice.sync.setMode('paused')
    write(t.alice, 'backend/api.ts', 'api by alice\n')
    write(t.bob, 'backend/api.ts', 'api by bob\n')
    await until('admin has bob’s version', () => read(t.admin, 'backend/api.ts') === 'api by bob\n')
    t.alice.sync.setMode('live')
    await t.held(t.alice, 'backend/api.ts')
    assert.equal(t.server.store.conflicts(t.admin.p.id, true).length, 0)
    assert.equal(t.bob.sync.conflicts.size, 0)
  }))

test('T09 resolving a conflict goes through the gate', () =>
  using(undefined, async t => {
    t.admin.sync.setMode('paused')
    write(t.bob, 'backend/api.ts', 'api by bob\n')
    await until('published', () => read(t.alice, 'backend/api.ts') === 'api by bob\n')
    write(t.admin, 'backend/api.ts', 'api by admin\n')
    t.admin.sync.setMode('live')
    await until('conflict', () => t.server.store.conflicts(t.admin.p.id).length === 1)
    const [c] = t.server.store.conflicts(t.admin.p.id)
    const resolve = (m: Mac) => call(m.p, 'POST', `/conflicts/${c.id}/resolve`, { choice: 'B' })
    await assert.rejects(resolve(t.alice), /403.*blocked/)
    assert.equal(t.server.store.conflicts(t.admin.p.id).length, 1, 'still open')
    await resolve(t.admin)
    await until('the admin’s choice arrives', () => read(t.bob, 'backend/api.ts') === 'api by admin\n')
  }))

test('T07/T08 outage, nonsense and inconsistent answers all fail closed', () => {
  const answers: [string, (r: DecisionRequest) => unknown, RegExp][] = [
    ['down', () => { throw new Error('ECONNREFUSED') }, /unavailable/],
    ['nonsense', () => ({ decision: 'yes' }), /malformed/],
    ['answer to another event', r => ({ ...mockDecide(r), event_id: 'old' }), /malformed/],
    ['allow although policy denies', r => ({ ...mockDecide(r), policy: { verdict: 'deny' } }), /blocked/],
    ['allow although detector errs', r => ({ ...mockDecide(r), detector: { verdict: 'error' } }), /held for review/],
  ]
  let answer = (r: DecisionRequest): unknown => mockDecide(r)
  return using(async r => answer(r), async t => {
    for (const [i, [name, fn, why]] of answers.entries()) {
      answer = fn
      const path = `frontend/case${i}.ts`
      write(t.alice, path, `${name}\n`)
      assert.match(await t.held(t.alice, path), why, name)
      assert.equal(read(t.bob, path), null, name)
    }
  })
})

test('T08 an unreachable or hanging service over HTTP blocks', async () => {
  const req = { event_id: 'e' } as DecisionRequest
  await assert.rejects(httpDecide('http://127.0.0.1:1')(req))
  const { createServer } = await import('node:http')
  const hang = createServer(() => {})
  await new Promise<void>(ok => hang.listen(0, '127.0.0.1', ok))
  await assert.rejects(httpDecide(`http://127.0.0.1:${(hang.address() as any).port}`, { timeoutMs: 100 })(req), /timeout/i)
  hang.closeAllConnections()
  hang.close()
})

test('T06 a member removed while the change is being checked cannot commit it', () => {
  let release = () => {}
  let asked = false
  return using(
    async r => {
      if (r.diff?.includes('slow')) {
        asked = true
        await new Promise<void>(ok => (release = ok))
      }
      return mockDecide(r)
    },
    async t => {
      write(t.alice, 'frontend/app.ts', 'slow\n')
      await until('being checked', () => asked)
      const device = t.server.store.members(t.admin.p.id).find(m => m.name === 'alice')!.device
      await call(t.admin.p, 'DELETE', `/members/${encodeURIComponent(device)}`)
      release()
      await sleep(300)
      assert.equal(read(t.bob, 'frontend/app.ts'), 'app v1\n')
      assert.equal(t.history('frontend/app.ts').length, 1)
    },
  )
})

test('a decision is not reused if the file changed while it was being checked', () => {
  let release: (() => void) | undefined
  const seen: string[] = []
  return using(
    async r => {
      if (r.path === 'frontend/app.ts') {
        seen.push(r.base_version)
        if (r.diff?.includes('+slow') && !release) await new Promise<void>(ok => (release = ok))
      }
      return mockDecide(r)
    },
    async t => {
      write(t.alice, 'frontend/app.ts', 'slow\n')
      await until('being checked', () => !!release)
      write(t.admin, 'frontend/app.ts', 'admin was faster\n')
      await until('published', () => read(t.bob, 'frontend/app.ts') === 'admin was faster\n')
      release!()
      await until('alice’s change is checked again, against v2', () => seen.filter(v => v === 'v2').length >= 1)
      await sleep(500)
      assert.equal(read(t.bob, 'frontend/app.ts'), 'admin was faster\n', 'both rewrote the same line: a conflict, not an overwrite')
    },
  )
})

test('members see only their own decisions', () =>
  using(undefined, async t => {
    write(t.alice, 'frontend/app.ts', 'app v2\n')
    await until('published', () => read(t.bob, 'frontend/app.ts') === 'app v2\n')
    assert.equal((await call(t.bob.p, 'GET', '/decisions')).decisions.length, 0)
    assert.ok((await t.log()).length >= 3)
  }))

// ── human review and stop ─────────────────────────────────────────────

const overview = (m: Mac) => call(m.p, 'GET', '/security')
const act = (m: Mac, action: 'approve' | 'reject' | 'suspend', body: object) => call(m.p, 'POST', `/security/${action}`, body)
const device = async (t: { admin: Mac }, name: string) => (await overview(t.admin)).members.find((x: any) => x.name === name).device as string
const risky = `app v2\n${RISKY_MARKER}\n`

/** Alice proposes a change the mock flags; returns the pending review. */
async function propose(t: Awaited<ReturnType<typeof team>>, content = risky, path = 'frontend/app.ts') {
  write(t.alice, path, content)
  await t.held(t.alice, path)
  const [p] = (await overview(t.admin)).pending
  assert.equal(p.path, path)
  return p
}

test('T05/T13 the admin approves a review: published once, in the author’s name', () =>
  using(undefined, async t => {
    const p = await propose(t)
    assert.match(p.diff, new RegExp(`\\+${RISKY_MARKER}`))
    assert.equal(read(t.bob, 'frontend/app.ts'), 'app v1\n')
    await assert.rejects(act(t.alice, 'approve', { event: p.event }), /403/, 'a member cannot approve')
    await assert.rejects(act(t.bob, 'reject', { event: p.event }), /403/)
    assert.equal((await overview(t.bob)).pending.length, 0, 'nor see other people’s reviews')
    await act(t.admin, 'approve', { event: p.event })
    await until('bob has it', () => read(t.bob, 'frontend/app.ts') === risky)
    await until('alice is clean', () => !t.alice.sync.errors.size)
    assert.match(t.history('frontend/app.ts')[1].author!, /^alice/)
    await assert.rejects(act(t.admin, 'approve', { event: p.event }), /409/, 'single use')
    assert.equal(t.history('frontend/app.ts').length, 2)
    assert.equal((await overview(t.admin)).pending.length, 0)
    assert.ok((await overview(t.alice)).answers.some((entry: { event_id: string; outcome: string }) =>
      entry.event_id === p.event && entry.outcome === 'published'))
    assert.ok(!(await overview(t.bob)).answers.some((entry: { event_id: string }) => entry.event_id === p.event))
  }))

test('a rejected change stays rejected when it is sent again', () =>
  using(undefined, async t => {
    const p = await propose(t)
    await act(t.admin, 'reject', { event: p.event })
    await assert.rejects(act(t.admin, 'approve', { event: p.event }), /409/)
    t.alice.sync.errors.clear()
    offline(t.alice, () => {})
    assert.match(await t.held(t.alice, 'frontend/app.ts'), /rejected by the admin/)
    assert.equal(read(t.bob, 'frontend/app.ts'), 'app v1\n')
    assert.equal((await overview(t.admin)).pending.length, 0)
  }))

test('T12 an approval is void if the file moved on', () =>
  using(undefined, async t => {
    const p = await propose(t)
    write(t.admin, 'frontend/app.ts', 'admin moved on\n')
    await until('published', () => read(t.bob, 'frontend/app.ts') === 'admin moved on\n')
    await assert.rejects(act(t.admin, 'approve', { event: p.event }), /409.*changed since/)
    assert.equal(t.history('frontend/app.ts').length, 2)
  }))

test('T12 an expired review cannot be approved', () =>
  using(
    undefined,
    async t => {
      write(t.alice, 'frontend/app.ts', risky)
      await t.held(t.alice, 'frontend/app.ts')
      const [entry] = await t.log()
      await sleep(100)
      await assert.rejects(act(t.admin, 'approve', { event: entry.event_id }), /409/)
      assert.equal(t.history('frontend/app.ts').length, 1)
    },
    50,
  ))

test('approval asks again: a new deny or a new policy wins, silence changes nothing', () => {
  let change = (a: ReturnType<typeof mockDecide>): unknown => a
  return using(async r => change(mockDecide(r)), async t => {
    const first = await propose(t)
    change = () => { throw new Error('down') }
    await assert.rejects(act(t.admin, 'approve', { event: first.event }), /503/)
    assert.equal((await overview(t.admin)).pending.length, 1, 'still pending')
    change = a => ({ ...a, decision: 'block', policy: { verdict: 'deny' } })
    await assert.rejects(act(t.admin, 'approve', { event: first.event }), /403.*denies/)
    change = a => a
    const second = await propose(t, `${risky}again\n`)
    change = a => ({ ...a, policy_version: 'mock-2' })
    await assert.rejects(act(t.admin, 'approve', { event: second.event }), /409.*policy changed/)
    assert.equal(t.history('frontend/app.ts').length, 1)
    assert.equal(read(t.bob, 'frontend/app.ts'), 'app v1\n')
  })
})

test('T06 the admin stops one member’s writes, then everyone’s, then restores them', () =>
  using(undefined, async t => {
    const p = await propose(t)
    const alice = await device(t, 'alice')
    await assert.rejects(act(t.bob, 'suspend', { device: alice, on: true }), /403/)
    await act(t.admin, 'suspend', { device: alice, on: true })
    await assert.rejects(act(t.admin, 'approve', { event: p.event }), /403.*stopped/)
    write(t.alice, 'frontend/new.ts', 'safe content\n')
    assert.match(await t.held(t.alice, 'frontend/new.ts'), /stopped/)
    write(t.bob, 'backend/api.ts', 'api v2\n')
    await until('bob still writes', () => read(t.alice, 'backend/api.ts') === 'api v2\n')
    await act(t.admin, 'suspend', { device: '*', on: true })
    write(t.admin, 'backend/api.ts', 'api v3\n')
    assert.match(await t.held(t.admin, 'backend/api.ts'), /stopped/)
    assert.equal(read(t.bob, 'backend/api.ts'), 'api v2\n')
    await act(t.admin, 'suspend', { device: '*', on: false })
    await act(t.admin, 'suspend', { device: alice, on: false })
    write(t.alice, 'frontend/new.ts', 'after restore\n')
    await until('alice writes again', () => read(t.bob, 'frontend/new.ts') === 'after restore\n')
  }))

test('approving a rename that needs review moves the file as a whole', () =>
  using(undefined, async t => {
    offline(t.alice, () => {
      mkdirSync(join(t.alice.root, 'frontend/protected'), { recursive: true })
      renameSync(join(t.alice.root, 'frontend/app.ts'), join(t.alice.root, 'frontend/protected/app.ts'))
    })
    await t.held(t.alice, 'frontend/protected/app.ts')
    await sleep(800)
    const { pending } = await overview(t.admin)
    assert.deepEqual(pending.map((p: any) => p.path).sort(), ['frontend/app.ts', 'frontend/protected/app.ts'])
    await act(t.admin, 'approve', { event: pending[0].event })
    await until('moved on bob', () => read(t.bob, 'frontend/protected/app.ts') === 'app v1\n' && read(t.bob, 'frontend/app.ts') === null)
    assert.equal((await overview(t.admin)).pending.length, 0)
  }))
