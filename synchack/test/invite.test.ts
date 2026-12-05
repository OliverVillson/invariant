// Inviting someone from the Nearby list: Bonjour lookup, TLS-pinned delivery, code check, join.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalState } from '../client-core/state.ts'
import { Hub, addFile, instanceName, listFiles, setShared } from '../client-core/hub.ts'

const FAST = { liveMs: 80, calmMs: 1000, reconnectMaxMs: 300 }

async function until(what: string, cond: () => boolean, ms = 10_000) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await new Promise(r => setTimeout(r, 25))
  }
}

test('invite a nearby teammate: they join with the code on your screen, never with a wrong or forged one', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'synchack-inv-')))
  const hub = (i: number, user: string) => {
    const state = new LocalState(join(dir, `home-${i}`))
    state.setMeta('user', user)
    return new Hub(state, { port: 0, sync: FAST }).start()
  }
  const giles = await hub(0, 'Giles')
  const oliver = await hub(1, 'Oliver')
  try {
    mkdirSync(join(dir, 'orvect'))
    writeFileSync(join(dir, 'orvect', 'api.py'), 'app = 1\n')
    const p = await giles.create(join(dir, 'orvect'))
    await until('Giles sees Oliver nearby', () => giles.nearby.has(oliver.me))

    const code = await giles.invite(p.id, oliver.me)
    await until('the invitation reaches Oliver', () => oliver.inbox.length === 1)
    const [inv] = oliver.inbox
    assert.equal(inv.project, 'orvect')
    assert.match(inv.from, /^Giles/)

    await assert.rejects(oliver.accept(inv.id, 'ZZZ-ZZZ'), /wrong code/)
    // someone on the Wi-Fi forging an invitation to their own server gets nowhere without the code
    const forged = { ...inv, address: '10.6.6.6:8787' }
    oliver.inbox.push({ ...forged, id: 'forged' })
    await assert.rejects(oliver.accept('forged', code), /wrong code/)

    const q = await oliver.accept(inv.id, code.toLowerCase().replace('-', ''), join(dir, 'oliver-copy')) // typed loosely
    assert.equal(q.name, 'orvect')
    await until('the files arrive', () => existsSync(join(q.root, 'api.py')))
    assert.equal(oliver.inbox.some(i => i.id === inv.id), false)
  } finally {
    await Promise.all([giles.close(), oliver.close()])
    rmSync(dir, { recursive: true, force: true })
  }
})

test('join with only the code on the host’s screen: found on the Wi-Fi, never sent to a Mac that only claims the project', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'synchack-code-')))
  const hub = (i: number, user: string) => {
    const state = new LocalState(join(dir, `home-${i}`))
    state.setMeta('user', user)
    return new Hub(state, { port: 0, sync: FAST }).start()
  }
  const giles = await hub(0, 'Giles')
  const oliver = await hub(1, 'Oliver')
  const mallory = await hub(2, 'Mallory')
  try {
    mkdirSync(join(dir, 'orvect'))
    writeFileSync(join(dir, 'orvect', 'api.py'), 'app = 1\n')
    const p = await giles.create(join(dir, 'orvect'))
    // Mallory, on the same Wi-Fi, republishes Giles's offers as her own and records any code she gets
    mallory['offers'] = () => giles['offers']()
    const received: string[] = []
    const store = mallory.hosting!.store
    const real = store.join.bind(store)
    store.join = (code, ...rest) => (received.push(code), real(code, ...rest))
    await until('Oliver sees both', () => oliver.nearby.has(giles.me) && oliver.nearby.has(mallory.me))

    await assert.rejects(oliver.join('ZZZZ-ZZZZ'), /no Mac on this Wi-Fi has a project with that code/)
    // with only Mallory in reach, the real code still never leaves Oliver's Mac
    const seen = oliver.nearby.get(giles.me)!
    oliver.nearby.delete(giles.me)
    await assert.rejects(oliver.join(p.code), /no Mac on this Wi-Fi has a project with that code/)
    oliver.nearby.set(giles.me, seen)
    const q = await oliver.join(p.code.toLowerCase().replace('-', ''), join(dir, 'oliver-copy')) // typed loosely
    assert.equal(q.name, 'orvect')
    assert.equal(new URL(q.server).port, String(giles.hosting!.port))
    await until('the files arrive', () => existsSync(join(q.root, 'api.py')))
    assert.deepEqual(received, [], 'the code never reached Mallory')
  } finally {
    await Promise.all([giles.close(), oliver.close(), mallory.close()])
    rmSync(dir, { recursive: true, force: true })
  }
})

test('share toggles write .synchackignore; secrets can never be shared; new files land in the folder', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'synchack-files-')))
  try {
    mkdirSync(join(root, 'backend/.venv'), { recursive: true })
    mkdirSync(join(root, 'docs'))
    writeFileSync(join(root, '.env'), 'KEY=1\n')
    writeFileSync(join(root, 'app.db'), 'x')
    const shared = (path: string) => listFiles(root, path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '').find(e => e.path === path)?.shared
    assert.equal(shared('docs'), true)
    setShared(root, 'docs', true, false)
    assert.equal(shared('docs'), false)
    setShared(root, 'app.db', false, true) // re-include a default-ignored file
    assert.equal(shared('app.db'), true)
    setShared(root, 'docs', true, true)
    assert.equal(shared('docs'), true)
    assert.equal(readFileSync(join(root, '.synchackignore'), 'utf8'), '!/app.db\n')
    assert.throws(() => setShared(root, '.env', false, true), /secrets/)
    assert.throws(() => setShared(root, 'backend/.venv/x', false, true), /inside a folder/)
    assert.equal(addFile(root, 'notes/todo.md', '# todo\n'), 'notes/todo.md')
    assert.equal(readFileSync(join(root, 'notes/todo.md'), 'utf8'), '# todo\n')
    assert.throws(() => addFile(root, 'notes/todo.md'), /already exists/)
    assert.throws(() => addFile(root, '../escape.txt'), /invalid path/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('nearby names fit the 63-byte DNS label Bonjour uses, shortening the device first', () => {
  const host = 'sjc22-bm209-d75bf49a-2b8f-4f2e-9f63-6a0c3e1d8b2a-462D7C1A9F4A'
  const name = instanceName('Giles', host)
  assert.ok(Buffer.byteLength(name) <= 63, name)
  assert.match(name, /^Giles \(sjc22-.*…\)$/)
  assert.equal(instanceName('Oliver', 'MacBook-Air'), 'Oliver (MacBook-Air)')
  const accents = instanceName('Zoé', 'Ordinateur-de-Zoé-avec-un-nom-vraiment-très-très-long-é')
  assert.ok(Buffer.byteLength(accents) <= 63 && !accents.includes('�'))
  assert.ok(Buffer.byteLength(instanceName('x'.repeat(80), 'mac')) <= 63)
})
