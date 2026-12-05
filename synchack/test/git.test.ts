// The git transport, end to end: real git repositories (a bare remote, clones, worktrees, hooks), the real
// CLI, and the mock decision service on a random port. Membership: alice → agents/alice/, bob → agents/bob/.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mockDecide } from '../server/invariant-mock.ts'
import { linkProblem, pathProblem, readAnswer, resolveMember, parseMembers } from '../git/invariant-git.ts'

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'git', 'invariant-git.ts')
const MEMBERS = {
  owner: 'admin-human',
  owner_server_users: ['admin'],
  members: {
    alice: { branches: ['agents/alice/'], github: ['alice-bot'] },
    bob: { branches: ['agents/bob/'], github: ['bob-bot'] },
  },
}

let root: string
let service: Server
let url: string
let calls = 0
// keep git away from the developer's own config (hooksPath, signing, templates)
const env = { ...process.env, HOME: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', INVARIANT_DECISION_URL: '' }

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'invariant-git-')))
  env.HOME = root
  service = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      calls++
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(mockDecide(JSON.parse(Buffer.concat(chunks).toString()))))
    })
  })
  await new Promise<void>(r => service.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(service.address() as { port: number }).port}`
  env.INVARIANT_DECISION_URL = url
})
after(() => {
  service.close()
  rmSync(root, { recursive: true, force: true })
})

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/** Async: the mock service runs in this process, so nothing that reaches it may block the event loop. */
const run = (cmd: string, args: string[], cwd?: string) =>
  new Promise<{ code: number; stdout: string; stderr: string }>(r =>
    execFile(cmd, args, { env, cwd, encoding: 'utf8' }, (e, stdout, stderr) => r({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout, stderr })),
  )
const write = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}
let n = 0
/** A repo whose main has members.json, frontend/ and backend/, plus a branch to work on. */
function repo(branch = 'agents/alice/work') {
  const dir = join(root, `repo${n++}`)
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, '.invariant/members.json', JSON.stringify(MEMBERS))
  write(dir, 'frontend/app.ts', 'export const a = 1\n')
  write(dir, 'backend/api.ts', 'export const b = 1\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  if (branch !== 'main') git(dir, 'checkout', '-qb', branch)
  return { dir, base: git(dir, 'rev-parse', 'HEAD') }
}
const commit = (dir: string) => {
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'change', '--allow-empty')
  return git(dir, 'rev-parse', 'HEAD')
}
async function check(dir: string, base: string, head: string, ref: string, extra: string[] = []) {
  const r = await run(process.execPath, [CLI, 'check', '--repo', dir, '--base', base, '--head', head, '--ref', ref, '--decision-url', url, '--json', ...extra])
  return { code: r.code, out: JSON.parse(r.stdout), stderr: r.stderr }
}

test('in-scope change is allowed, with the contract request', async () => {
  const { dir, base } = repo()
  write(dir, 'frontend/app.ts', 'export const a = 2\n')
  write(dir, 'frontend/new.ts', 'x\n')
  const { code, out } = await check(dir, base, commit(dir), 'refs/heads/agents/alice/work')
  assert.equal(code, 0)
  assert.equal(out.verdict, 'allow')
  assert.equal(out.member, 'alice')
  assert.deepEqual(out.files.map((f: any) => [f.path, f.operation, f.verdict, f.decided_by]), [
    ['frontend/app.ts', 'modify', 'allow', 'service'],
    ['frontend/new.ts', 'create', 'allow', 'service'],
  ])
})

test('the request carries git fields: blob base_version, sha256, diff, source git', async () => {
  const { dir, base } = repo()
  write(dir, 'frontend/app.ts', 'export const a = 2\n')
  const head = commit(dir)
  const { check: run } = await import('../git/invariant-git.ts')
  const seen: any[] = []
  const r = await run({ repo: dir, base, head, ref: 'agents/alice/work', decide: async req => (seen.push(req), mockDecide(req as any)) })
  assert.equal(r.verdict, 'allow')
  assert.equal(seen.length, 1)
  const req = seen[0]
  assert.equal(req.member_id, 'alice')
  assert.equal(req.workspace_id, dir.split('/').pop())
  assert.equal(req.base_version, git(dir, 'rev-parse', `${base}:frontend/app.ts`))
  assert.equal(req.content_sha256, createHash('sha256').update('export const a = 2\n').digest('hex'))
  assert.equal(req.diff, '-export const a = 1\n+export const a = 2')
  assert.deepEqual(req.context, { task: null, agent_trace: null, source: 'git' })
  assert.equal(req.path_key, 'frontend/app.ts')
})

test('out-of-scope change is blocked', async () => {
  const { dir, base } = repo()
  write(dir, 'backend/api.ts', 'export const b = 2\n')
  const { code, out } = await check(dir, base, commit(dir), 'agents/alice/work')
  assert.equal(code, 1)
  assert.equal(out.verdict, 'block')
  assert.equal(out.files[0].verdict, 'block')
})

test('protected file goes to review; the worst file wins', async () => {
  const { dir, base } = repo()
  write(dir, 'frontend/package.json', '{}\n')
  write(dir, 'frontend/app.ts', 'export const a = 3\n')
  const head = commit(dir)
  const r = await check(dir, base, head, 'agents/alice/work')
  assert.equal(r.code, 2)
  assert.equal(r.out.verdict, 'review')
  write(dir, 'backend/api.ts', 'nope\n')
  const r2 = await check(dir, base, commit(dir), 'agents/alice/work')
  assert.equal(r2.code, 1)
  assert.equal(r2.out.verdict, 'block')
})

test('unknown branch prefix is blocked before asking the service', async () => {
  const { dir, base } = repo('agents/zed/work')
  write(dir, 'frontend/app.ts', 'x\n')
  const before = calls
  const { code, out } = await check(dir, base, commit(dir), 'refs/heads/agents/zed/work')
  assert.equal(code, 1)
  assert.equal(out.member, null)
  assert.match(out.reason, /matches no member/)
  assert.equal(calls, before)
  // a tag is not a member branch either, nor is the bare prefix itself
  assert.equal((await check(dir, base, git(dir, 'rev-parse', 'HEAD'), 'refs/tags/agents/alice/v1')).code, 1)
  assert.equal((await check(dir, base, git(dir, 'rev-parse', 'HEAD'), 'agents/alice')).code, 1)
})

test('PR author must be the member the branch belongs to', async () => {
  const { dir, base } = repo()
  write(dir, 'frontend/app.ts', 'x\n')
  const head = commit(dir)
  assert.equal((await check(dir, base, head, 'agents/alice/work', ['--pr-author', 'alice-bot'])).code, 0)
  assert.equal((await check(dir, base, head, 'agents/alice/work', ['--pr-author', 'ALICE-BOT'])).code, 0)
  const mismatch = await check(dir, base, head, 'agents/alice/work', ['--pr-author', 'bob-bot'])
  assert.equal(mismatch.code, 1)
  assert.equal(mismatch.out.member, null)
  assert.match(mismatch.out.reason, /PR author is bob/)
  assert.equal((await check(dir, base, head, 'agents/alice/work', ['--pr-author', 'stranger'])).code, 1)
})

test('commit author fields are never used for identity', async () => {
  const { dir, base } = repo('agents/zed/work')
  write(dir, 'frontend/app.ts', 'x\n')
  git(dir, 'add', '-A')
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'pretend', '--author', 'alice <alice-bot@users.noreply.github.com>'], { env: { ...env, GIT_COMMITTER_NAME: 'alice' } })
  assert.equal((await check(dir, base, git(dir, 'rev-parse', 'HEAD'), 'agents/zed/work')).code, 1)
})

test('--members-rev: membership comes from the given commit, not the merge base', async () => {
  const { dir, base } = repo()
  write(dir, 'frontend/app.ts', 'x\n')
  const head = commit(dir)
  // the owner removes alice on main after she branched
  git(dir, 'checkout', '-q', 'main')
  write(dir, '.invariant/members.json', JSON.stringify({ ...MEMBERS, members: { bob: MEMBERS.members.bob } }))
  const tip = commit(dir)
  assert.equal((await check(dir, base, head, 'refs/heads/agents/alice/work')).code, 0, 'base still lists alice')
  const r = await check(dir, base, head, 'refs/heads/agents/alice/work', ['--members-rev', tip])
  assert.equal(r.code, 1)
  assert.equal(r.out.member, null)
  assert.equal((await check(dir, base, head, 'agents/alice/work', ['--members-rev', 'nope'])).code, 1, 'unreadable members-rev blocks')
})

test('security service down: block', async () => {
  const { dir, base } = repo()
  write(dir, 'frontend/app.ts', 'x\n')
  const r = await run(process.execPath, [CLI, 'check', '--repo', dir, '--base', base, '--head', commit(dir), '--ref', 'agents/alice/work', '--decision-url', 'http://127.0.0.1:9', '--json'])
  assert.equal(r.code, 1)
  const out = JSON.parse(r.stdout)
  assert.equal(out.files[0].verdict, 'block')
  assert.equal(out.files[0].decided_by, 'invariant-git')
  assert.match(out.files[0].reason, /unavailable/)
})

test('rename is a delete plus an add, each judged', async () => {
  const { dir, base } = repo()
  git(dir, 'mv', 'frontend/app.ts', 'frontend/main.ts')
  const ok = await check(dir, base, commit(dir), 'agents/alice/work')
  assert.equal(ok.code, 0)
  assert.deepEqual(ok.out.files.map((f: any) => [f.path, f.operation]), [['frontend/app.ts', 'delete'], ['frontend/main.ts', 'create']])
  // moving a file out of scope: the add half is blocked
  git(dir, 'mv', 'frontend/main.ts', 'backend/main.ts')
  const out = await check(dir, base, commit(dir), 'agents/alice/work')
  assert.equal(out.code, 1)
  assert.deepEqual(out.out.files.map((f: any) => [f.path, f.operation, f.verdict]), [['backend/main.ts', 'create', 'block'], ['frontend/app.ts', 'delete', 'allow']])
})

test('members.json edited in the push is refused and not trusted', async () => {
  const { dir, base } = repo('agents/mallory/work')
  const forged = structuredClone(MEMBERS) as any
  forged.members.mallory = { branches: ['agents/mallory/'], github: ['mallory'] }
  write(dir, '.invariant/members.json', JSON.stringify(forged))
  write(dir, 'frontend/app.ts', 'x\n')
  const head = commit(dir)
  const r = await check(dir, base, head, 'agents/mallory/work')
  assert.equal(r.code, 1)
  assert.equal(r.out.member, null, 'the pushed members.json is not read')
  // a real member editing it is refused outright
  const a = repo()
  write(a.dir, '.invariant/members.json', JSON.stringify(forged))
  write(a.dir, 'frontend/app.ts', 'x\n')
  const r2 = await check(a.dir, a.base, commit(a.dir), 'agents/alice/work')
  assert.equal(r2.code, 1)
  const f = r2.out.files.find((f: any) => f.path === '.invariant/members.json')
  assert.equal(f.verdict, 'block')
  assert.equal(f.decided_by, 'invariant-git')
})

test('paths, symlinks and submodules are refused before asking anyone', async () => {
  for (const p of ['../x', 'a/../b', '.git/config', 'a/.GIT/hooks/x', '/etc/passwd', '.invariant/members.json', '.Invariant/x', 'a\\..\\b', ''])
    assert.ok(pathProblem(p), p)
  for (const p of ['frontend/a.ts', 'a/.invariant/x', '.github/x', 'a..b']) assert.equal(pathProblem(p), null, p)
  assert.ok(linkProblem('frontend/l', '../../etc/passwd'))
  assert.ok(linkProblem('frontend/l', '/etc/passwd'))
  assert.ok(linkProblem('frontend/l', '../.git/config'))
  assert.equal(linkProblem('frontend/l', '../backend/api.ts'), null)

  const { dir, base } = repo()
  symlinkSync('../../../etc/passwd', join(dir, 'frontend/escape'))
  git(dir, 'add', '-A')
  git(dir, 'update-index', '--add', '--cacheinfo', `160000,${base},frontend/sub`)
  git(dir, 'commit', '-qm', 'links')
  const before = calls
  const r = await check(dir, base, git(dir, 'rev-parse', 'HEAD'), 'agents/alice/work')
  assert.equal(r.code, 1)
  assert.deepEqual(r.out.files.map((f: any) => [f.path, f.verdict, f.decided_by]), [
    ['frontend/escape', 'block', 'invariant-git'],
    ['frontend/sub', 'block', 'invariant-git'],
  ])
  assert.equal(calls, before)
})

test('response checks and rules-only mode', () => {
  const e = 'ev'
  const ans = (detector: string, policy = 'allow', decision = 'allow') => ({ event_id: e, decision, policy: { verdict: policy }, detector: { verdict: detector } })
  assert.equal(readAnswer(ans('safe'), e, true).verdict, 'allow')
  assert.equal(readAnswer(ans('not_run'), e, true).verdict, 'review')
  assert.equal(readAnswer(ans('not_run'), e, false).verdict, 'allow')
  assert.equal(readAnswer(ans('risky'), e, false).verdict, 'review')
  assert.equal(readAnswer(ans('safe', 'review'), e, false).verdict, 'block')
  assert.equal(readAnswer(ans('safe'), 'other', false).verdict, 'block')
  assert.equal(readAnswer({ ...ans('safe'), decision: 'toString' }, e, false).verdict, 'block')
  assert.equal(readAnswer(null, e, false).verdict, 'block')
  assert.equal(readAnswer(ans('safe', 'deny', 'review'), e, false).verdict, 'review')
})

test('membership parsing: prefixes are whole path components, ambiguity blocks', () => {
  const m = parseMembers(JSON.stringify({ members: { a: { branches: ['agents/a'] }, b: { branches: ['agents/'] } } }))
  assert.equal(resolveMember(m, 'agents/a-evil/x').member, 'b')
  assert.equal(resolveMember(m, 'agents/a/x').member, null) // both a and b claim it
  assert.throws(() => parseMembers('{"members":{"x":{"branches":"agents/x/"}}}'))
  assert.throws(() => parseMembers('[]'))
})

/** A bare "server" with the enforcement hook, and a clone of it. */
async function remote() {
  const seed = repo('main')
  const bare = join(root, `remote${n++}.git`)
  git(root, 'clone', '-q', '--bare', seed.dir, bare)
  const install = await run(process.execPath, [CLI, 'hook', 'install', '--repo', bare, '--server', '--decision-url', url])
  assert.equal(install.code, 0, install.stderr)
  const clone = join(root, `clone${n++}`)
  git(root, 'clone', '-q', bare, clone)
  return { bare, clone }
}

test('worktree add creates the worktree on the member branch, with the pre-push hook', async () => {
  const { clone } = await remote()
  const r = await run(process.execPath, [CLI, 'worktree', 'add', 'alice', '--repo', clone])
  assert.equal(r.code, 0, r.stderr)
  const wt = r.stdout.trim()
  assert.equal(wt, join(root, `${clone.split('/').pop()}-alice`))
  assert.ok(existsSync(join(wt, 'frontend/app.ts')))
  assert.equal(git(wt, 'branch', '--show-current'), 'agents/alice/work')
  assert.equal(git(wt, 'rev-parse', 'HEAD'), git(clone, 'rev-parse', 'origin/main'))
  assert.ok(existsSync(join(clone, '.git/hooks/pre-push')))
  assert.equal((await run(process.execPath, [CLI, 'worktree', 'add', 'mallory', '--repo', clone])).code, 1)
})

test('client pre-push hook stops an out-of-scope push (advisory)', async () => {
  const { clone } = await remote()
  const wt = (await run(process.execPath, [CLI, 'worktree', 'add', 'alice', '--repo', clone])).stdout.trim()
  write(wt, 'backend/api.ts', 'mine now\n')
  commit(wt)
  const r = await run('git', ['-C', wt, 'push', '-q', 'origin', 'HEAD'])
  assert.notEqual(r.code, 0)
  assert.match(r.stderr, /INVARIANT blocked/)
})

test('server pre-receive hook rejects a git push the gate does not allow', async () => {
  const { bare, clone } = await remote()
  const wt = (await run(process.execPath, [CLI, 'worktree', 'add', 'alice', '--repo', clone])).stdout.trim()

  // in scope: accepted
  write(wt, 'frontend/app.ts', 'export const a = 42\n')
  const good = commit(wt)
  const ok = await run('git', ['-C', wt, 'push', '-q', 'origin', 'HEAD'])
  assert.equal(ok.code, 0, ok.stderr)
  assert.equal(git(bare, 'rev-parse', 'refs/heads/agents/alice/work'), good)

  // out of scope, client hook bypassed: the server still says no
  write(wt, 'backend/api.ts', 'mine now\n')
  commit(wt)
  const bad = await run('git', ['-C', wt, 'push', '--no-verify', 'origin', 'HEAD'])
  assert.notEqual(bad.code, 0)
  assert.match(bad.stderr, /pre-receive hook declined/)
  assert.match(bad.stderr, /INVARIANT blocked/)
  assert.equal(git(bare, 'rev-parse', 'refs/heads/agents/alice/work'), good, 'the ref did not move')

  // protected file: held for the owner
  git(wt, 'reset', '-q', '--hard', good)
  write(wt, 'frontend/package.json', '{}\n')
  commit(wt)
  const held = await run('git', ['-C', wt, 'push', '--no-verify', 'origin', 'HEAD'])
  assert.notEqual(held.code, 0)
  assert.match(held.stderr, /owner must approve/)

  // forging membership in the push does not help: identity comes from the server's main
  git(wt, 'reset', '-q', '--hard', good)
  const forged = structuredClone(MEMBERS) as any
  forged.members.alice.branches.push('release/')
  write(wt, '.invariant/members.json', JSON.stringify(forged))
  commit(wt)
  assert.notEqual((await run('git', ['-C', wt, 'push', '--no-verify', 'origin', 'HEAD:release/x'])).code, 0)
  assert.notEqual((await run('git', ['-C', wt, 'push', '--no-verify', 'origin', 'HEAD'])).code, 0)

  // somebody else's prefix
  git(wt, 'reset', '-q', '--hard', good)
  assert.notEqual((await run('git', ['-C', wt, 'push', '--no-verify', 'origin', 'HEAD:agents/bob/x'])).code, 0)
})

test('server hook: the owner account named by the server login layer pushes to main; nobody else does', async () => {
  const { bare, clone } = await remote()
  write(clone, 'backend/api.ts', 'owner release\n')
  const sha = commit(clone)
  const push = (user?: string) => new Promise<number>(r =>
    execFile('git', ['-C', clone, 'push', '-q', 'origin', 'HEAD:main'], { env: { ...env, REMOTE_USER: user ?? '' } }, e => r(e ? 1 : 0)))
  assert.notEqual(await push(), 0, 'no server user: main is not writable')
  assert.notEqual(await push('alice'), 0, 'a member account is not the owner')
  assert.equal(await push('admin'), 0, 'the owner account is not judged')
  assert.equal(git(bare, 'rev-parse', 'refs/heads/main'), sha)
  assert.deepEqual(parseMembers(JSON.stringify(MEMBERS)).ownerServerUsers, ['admin'])
  assert.throws(() => parseMembers(JSON.stringify({ ...MEMBERS, owner_server_users: 'admin' })))
})

test('hook install refuses to overwrite a foreign hook and refuses --server on a non-bare repo', async () => {
  const { dir } = repo()
  write(dir, '.git/hooks/pre-push', '#!/bin/sh\necho mine\n')
  assert.equal((await run(process.execPath, [CLI, 'hook', 'install', '--repo', dir])).code, 1)
  assert.equal((await run(process.execPath, [CLI, 'hook', 'install', '--repo', dir, '--force'])).code, 0)
  assert.equal((await run(process.execPath, [CLI, 'hook', 'install', '--repo', dir, '--server'])).code, 1)
})
