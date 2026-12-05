// Entry point for .github/workflows/gate.yml (the reusable gate; invariant-gate.yml calls it). Exit 0 = check passes, anything else = fails.
// Inputs come only from the environment GitHub sets (GITHUB_*) plus the workflow's env: block.
import { execFile } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluate, renderSummary, type Git } from './gate.ts'

const env = process.env
const cwd = env.GITHUB_WORKSPACE || process.cwd()

const git: Git = args => new Promise((resolve, reject) => {
  execFile('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
})

// Prefix every line: text that came from the PR must never start a line with `::` (a workflow command).
const say = (s: string) => { for (const line of s.split('\n')) console.log(`| ${line}`) }

async function main(): Promise<number> {
  const eventName = env.GITHUB_EVENT_NAME ?? ''
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8'))

  // With pull_request_target the checkout is the base branch: bring in the PR's commits as objects only.
  // They are diffed, never checked out or executed.
  const prHead = event?.pull_request?.head?.sha
  if (typeof prHead === 'string' && /^[0-9a-f]{40}$/.test(prHead)) {
    try { await git(['cat-file', '-e', `${prHead}^{commit}`]) } catch {
      const n = Number(event.pull_request.number)
      try { await git(['fetch', '--no-tags', '--quiet', 'origin', prHead]) } catch {
        await git(['fetch', '--no-tags', '--quiet', 'origin', `+refs/pull/${n}/head:refs/remotes/invariant/pr-head`])
      }
      await git(['cat-file', '-e', `${prHead}^{commit}`])
    }
  }

  const here = dirname(fileURLToPath(import.meta.url))
  const cliPath = env.INVARIANT_GIT_CLI || join(here, '..', 'invariant-git.ts')
  const outcome = await evaluate(eventName, event, {
    git,
    fetch: (url, init) => fetch(url, init),
    cli: { cmd: process.execPath, args: [cliPath] },
    cwd,
    env,
    token: env.GITHUB_TOKEN ?? '',
    api: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, ''),
    repo: env.GITHUB_REPOSITORY ?? '',
    decisionUrl: env.INVARIANT_DECISION_URL ?? '',
  })

  const summary = renderSummary(outcome)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary)
  if (outcome.run.stderr.trim()) say(`invariant-git stderr:\n${outcome.run.stderr.trim()}`)
  // Plain text for the job log (the summary is markdown-escaped for the summary page).
  const clean = (v: unknown) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ')
  say([`INVARIANT gate: ${outcome.pass ? 'passed' : 'failed'} (${clean(outcome.verdict)}): ${clean(outcome.headline)}`,
    ...(outcome.run.result?.files ?? []).map((f: any) =>
      `  ${clean(f.verdict).toUpperCase().padEnd(6)} ${clean(f.operation).padEnd(6)} ${clean(f.path)}  ${clean(f.reason)}`)].join('\n'))
  return outcome.pass ? 0 : 1
}

main().then(code => { process.exitCode = code }, err => {
  const msg = `## INVARIANT gate: failed\n\n**The gate could not run, so the change is blocked.** ${String(err?.message ?? err).replace(/[<>|`]/g, ' ')}\n`
  try { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, msg) } catch {}
  say(msg)
  process.exitCode = 1
})
