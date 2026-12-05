// The GitHub action logic with a stub CLI, a fake git and a fake GitHub API.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APPROVAL_LABEL, cell, evaluate, renderSummary, type Deps, type Fetch, type IssueEvent } from './gate.ts'

const here = dirname(fileURLToPath(import.meta.url))
const STUB = join(here, 'test-fixtures', 'stub-cli.ts')

const BASE = 'b'.repeat(40)
const FORK = 'f'.repeat(40)
const HEAD = 'c'.repeat(40)
const OWNER = 'alice-human'
const COMMITTED = '2026-12-01T10:00:00Z'

const files = {
  allow: [{ path: 'src/app.ts', operation: 'modify', verdict: 'allow', reason: 'in scope', decided_by: 'policy' }],
  review: [{ path: 'package.json', operation: 'modify', verdict: 'review', reason: 'dependency change', decided_by: 'policy' }],
  block: [{ path: 'secrets/key.pem', operation: 'create', verdict: 'block', reason: 'protected path', decided_by: 'policy' }],
}
const EXIT = { allow: 0, block: 1, review: 2 }

function prEvent(action: string, label?: string) {
  return {
    action,
    number: 7,
    label: label ? { name: label } : undefined,
    pull_request: {
      number: 7,
      base: { sha: BASE, ref: 'main' },
      head: { sha: HEAD, ref: 'agents/alice/work' },
      user: { login: 'alice-bot' },
    },
  }
}

const labeled = (login: string, at: string, name = APPROVAL_LABEL): IssueEvent =>
  ({ event: 'labeled', created_at: at, actor: { login }, label: { name } })

function fakeFetch(events: IssueEvent[], calls: string[] = []): Fetch {
  return async (url, init) => {
    calls.push(url)
    assert.equal(init?.headers?.authorization, 'Bearer tok')
    assert.ok(url.startsWith('https://api.github.test/repos/acme/app/issues/7/events'))
    return new Response(JSON.stringify(events), { status: 200, headers: { 'content-type': 'application/json' } })
  }
}

function deps(verdict: keyof typeof EXIT, events: IssueEvent[] = [], extra: Partial<Deps> = {}, argvFile?: string): Deps {
  return {
    git: async args => {
      if (args[0] === 'merge-base') return FORK + '\n'
      if (args[0] === 'show' && args[1] === `${BASE}:.invariant/members.json`) return JSON.stringify({ owner: OWNER, members: {} })
      if (args[0] === 'show' && args[1] === '-s') return COMMITTED + '\n'
      throw new Error(`unexpected git ${args.join(' ')}`)
    },
    fetch: fakeFetch(events),
    cli: { cmd: process.execPath, args: [STUB] },
    cwd: here,
    env: {
      ...process.env,
      STUB_JSON: JSON.stringify({ verdict, member: 'alice-agent', files: files[verdict] }),
      STUB_EXIT: String(EXIT[verdict]),
      ...(argvFile ? { STUB_ARGV_FILE: argvFile } : {}),
    },
    token: 'tok',
    api: 'https://api.github.test',
    repo: 'acme/app',
    decisionUrl: 'https://decide.example/v1',
    ...extra,
  }
}

test('allow passes, and the CLI gets the contract arguments', async () => {
  const argvFile = join(mkdtempSync(join(tmpdir(), 'inv-action-')), 'argv.json')
  const o = await evaluate('pull_request_target', prEvent('opened'), deps('allow', [], {}, argvFile))
  assert.equal(o.pass, true)
  assert.equal(o.verdict, 'allow')
  const argv = JSON.parse(readFileSync(argvFile, 'utf8'))
  assert.deepEqual(argv, ['check', '--repo', here, '--base', FORK, '--head', HEAD, '--ref', 'refs/heads/agents/alice/work',
    '--members-rev', BASE, '--pr-author', 'alice-bot', '--decision-url', 'https://decide.example/v1', '--json'])
})

test('block fails, even with the owner label added after the head commit', async () => {
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL),
    deps('block', [labeled(OWNER, '2026-12-02T10:00:00Z')]))
  assert.equal(o.pass, false)
  assert.equal(o.verdict, 'block')
})

test('review fails without the label', async () => {
  const o = await evaluate('pull_request_target', prEvent('opened'), deps('review'))
  assert.equal(o.pass, false)
  assert.match(o.headline, /held for owner review/)
})

test('review fails on a labeled run when the label is not on the PR', async () => {
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL), deps('review', []))
  assert.equal(o.pass, false)
  assert.match(o.approval?.reason ?? "", /no `invariant-approved` label/)
})

test('review passes with the owner label added after the head commit', async () => {
  const calls: string[] = []
  const events = [labeled('alice-bot', '2026-12-01T09:00:00Z', 'wip'), labeled('Alice-Human', '2026-12-02T10:00:00Z')]
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL), deps('review', events, { fetch: fakeFetch(events, calls) }))
  assert.equal(o.pass, true, o.approval?.reason ?? "")
  assert.equal(o.approval?.approved, true)
  assert.equal(calls.length, 1)
})

test('review fails when a non-owner added the label', async () => {
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL),
    deps('review', [labeled('alice-bot', '2026-12-02T10:00:00Z')]))
  assert.equal(o.pass, false)
  assert.match(o.approval!.reason, /added by @alice-bot, not by the owner/)
})

test('review fails when a non-owner re-added the label after the owner', async () => {
  const events: IssueEvent[] = [
    labeled(OWNER, '2026-12-02T10:00:00Z'),
    { event: 'unlabeled', created_at: '2026-12-02T11:00:00Z', actor: { login: 'alice-bot' }, label: { name: APPROVAL_LABEL } },
    labeled('alice-bot', '2026-12-02T12:00:00Z'),
  ]
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL), deps('review', events))
  assert.equal(o.pass, false)
})

test('review fails when the label was added before the latest push (commit date)', async () => {
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL),
    deps('review', [labeled(OWNER, '2026-12-01T09:00:00Z')]))
  assert.equal(o.pass, false)
  assert.match(o.approval!.reason, /before the latest push/)
})

test('review fails when the label was added before the latest push (force push)', async () => {
  const events: IssueEvent[] = [
    labeled(OWNER, '2026-12-02T10:00:00Z'),
    { event: 'head_ref_force_pushed', created_at: '2026-12-02T11:00:00Z', actor: { login: 'alice-bot' } },
  ]
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL), deps('review', events))
  assert.equal(o.pass, false)
  assert.match(o.approval!.reason, /before the latest push/)
})

test('review fails on a push run (synchronize) even with a valid-looking owner label', async () => {
  const o = await evaluate('pull_request_target', prEvent('synchronize'), deps('review', [labeled(OWNER, '2026-12-02T10:00:00Z')]))
  assert.equal(o.pass, false)
})

test('review fails on a run started by another label, even with an earlier owner approval', async () => {
  const o = await evaluate('pull_request_target', prEvent('labeled', 'wip'), deps('review', [labeled(OWNER, '2026-12-02T10:00:00Z')]))
  assert.equal(o.pass, false)
})

test('review fails when the GitHub API errors', async () => {
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL),
    deps('review', [], { fetch: async () => new Response('nope', { status: 500 }) }))
  assert.equal(o.pass, false)
  assert.match(o.approval!.reason, /could not verify/)
})

test('review fails when members.json has no owner on the base', async () => {
  const d = deps('review', [labeled(OWNER, '2026-12-02T10:00:00Z')])
  const git = d.git
  d.git = async args => (args[0] === 'show' && args[1].endsWith(':.invariant/members.json') ? Promise.reject(new Error('missing')) : git(args))
  const o = await evaluate('pull_request_target', prEvent('labeled', APPROVAL_LABEL), d)
  assert.equal(o.pass, false)
  assert.match(o.approval!.reason, /no owner/)
})

test('review on a push to agents/** fails: approval only happens on a pull request', async () => {
  const d = deps('review')
  d.git = async args => (args[0] === 'rev-parse' ? BASE + '\n' : args[0] === 'merge-base' ? FORK + '\n' : '')
  const o = await evaluate('push', { ref: 'refs/heads/agents/alice/work', after: HEAD, repository: { default_branch: 'main' } }, d)
  assert.equal(o.pass, false)
})

test('fails closed on a CLI that disagrees with itself or prints garbage', async () => {
  for (const [json, exit] of [
    [JSON.stringify({ verdict: 'allow', member: 'a', files: [] }), '2'],
    [JSON.stringify({ verdict: 'allow', member: 'a', files: files.block }), '0'],
    ['not json', '0'],
    ['', '3'],
  ]) {
    const d = deps('allow')
    d.env = { ...d.env, STUB_JSON: json, STUB_EXIT: exit }
    const o = await evaluate('pull_request_target', prEvent('opened'), d)
    assert.equal(o.pass, false, `${json} / ${exit}`)
    assert.equal(o.verdict, 'block')
  }
  const missing = deps('allow', [], { cli: { cmd: process.execPath, args: [join(here, 'no-such-cli.ts')] } })
  assert.equal((await evaluate('pull_request_target', prEvent('opened'), missing)).pass, false)
})

test('the summary escapes untrusted paths and reasons', async () => {
  const d = deps('block')
  d.env = { ...d.env, STUB_JSON: JSON.stringify({ verdict: 'block', member: null, files: [
    { path: 'a|b\n## <img src=x onerror=alert(1)>', operation: 'create', verdict: 'block', reason: '[click](http://evil)', decided_by: 'gate' },
  ] }) }
  const md = renderSummary(await evaluate('pull_request_target', prEvent('opened'), d))
  assert.match(md, /## INVARIANT gate: failed/)
  assert.doesNotMatch(md, /<img/)
  assert.doesNotMatch(md, /\]\(http/)
  const row = md.split('\n').find(l => l.includes('onerror'))!
  assert.equal(row.split('|').length, 7, 'one row, five cells')
  assert.equal(cell('`x`'), '&#96;x&#96;')
})
