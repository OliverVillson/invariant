// Local, per-launch adapter for the native app. Project credentials remain in the SyncHack engine.
import { timingSafeEqual } from 'node:crypto'
import { mkdirSync, realpathSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { call, NetError, refuseRoot } from './engine.ts'
import { Hub, listFiles, parseInvite, refreshInvite } from './hub.ts'
import { hostIdentity, pinnedCert, request } from './net.ts'
import { LocalState, type Project } from './state.ts'
import { httpDecide, httpProbe } from '../server/gate.ts'
import { localReview, localReviewProbe } from '../server/invariant-local-policy.ts'
import { startServer } from '../server/server.ts'
import { cleanPath, within } from '../shared/paths.ts'

const ready = process.env.INVARIANT_NATIVE_READY
const secret = process.env.INVARIANT_NATIVE_TOKEN
if (!ready || !secret || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('Native app handshake required')

const state = new LocalState(process.env.INVARIANT_NATIVE_HOME ?? join(homedir(), 'Library', 'Application Support', 'INVARIANT', 'SyncHack'))
const hub = new Hub(state, { server: 'https://127.0.0.1', discover: false })
const decisionURL = process.env.INVARIANT_DECISION_URL

async function ensureHost() {
  if (hub.hosting) return
  const tls = hostIdentity(join(state.home, 'tls'))
  if (!tls) throw new Error('Could not create the host certificate. Check that OpenSSL is available.')
  const server = await startServer({
    port: Number(state.meta('native.host.port') || 0),
    host: process.env.INVARIANT_NATIVE_LOOPBACK === '1' ? '127.0.0.1' : undefined,
    dataDir: join(state.home, 'storage'),
    localCreateOnly: true,
    serveInstaller: false,
    tls,
    decide: decisionURL === undefined ? localReview : httpDecide(decisionURL, { token: process.env.INVARIANT_API_TOKEN }),
    probe: decisionURL === undefined ? localReviewProbe : httpProbe(decisionURL, { token: process.env.INVARIANT_API_TOKEN }),
    org: process.env.INVARIANT_ORG,
  })
  state.setMeta('native.host.port', String(server.port))
  hub.hosting = server
  hub.serverCert = tls.cert
}

await hub.start()
if (state.meta('native.host.port')) await ensureHost().catch(() => undefined)
if (hub.hosting) hub.serverUrl = hub.hosting.url

function workspace(obj: Record<string, unknown>): Project {
  const p = typeof obj.id === 'string' ? state.project(obj.id) : undefined
  if (!p) throw new Error('This workspace is no longer available on this Mac.')
  return p
}

function field(obj: Record<string, unknown>, key: string, max = 2048) {
  const value = typeof obj[key] === 'string' ? obj[key].trim() : ''
  if (!value || value.length > max) throw new Error(`Enter a valid ${key}.`)
  return value
}

function destination(obj: Record<string, unknown>) {
  const name = field(obj, 'name', 64).normalize('NFC')
  if (basename(name) !== name || /[\\:\u0000-\u001f]/u.test(name) || name.startsWith('.')) {
    throw new Error('Choose a folder name without a slash, colon, or leading dot.')
  }
  const parent = realpathSync(field(obj, 'parent'))
  const path = join(parent, name)
  refuseRoot(path, realpathSync(state.home))
  const overlap = state.projects().some(p => within(p.root, path) || within(path, p.root))
  if (overlap) throw new Error('Choose a folder outside the workspaces already synced on this Mac.')
  return { name, path }
}

async function inNewFolder<T>(path: string, work: () => Promise<T>) {
  try { mkdirSync(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('A folder with that name already exists. Choose a new name.')
    throw error
  }
  try { return await work() } catch (error) {
    try { rmdirSync(path) } catch { /* Preserve any files already written. */ }
    throw error
  }
}

function projects() {
  return state.projects().map(p => ({
    id: p.id, name: p.name, root: p.root, online: hub.engines.get(p.id)?.online ?? false,
  }))
}

type AuditRow = {
  event_id: string; device: string; member: string; path: string; at: number
  decision: string; reason: string; response: string | null; outcome: string
}

function event(row: AuditRow, status?: { action: string; outcome: string }) {
  let response
  try { response = JSON.parse(row.response ?? 'null') } catch { response = null }
  const resolved = status?.action === 'approve' && status.outcome === 'published'
    ? { decision: 'allow', outcome: 'published' }
    : status?.action === 'reject' ? { decision: 'block', outcome: 'rejected' } : row
  return {
    id: row.event_id, memberID: row.device, actor: row.member, path: row.path, at: row.at,
    decision: resolved.decision, reason: row.reason, outcome: resolved.outcome,
    policyVerdict: typeof response?.policy?.verdict === 'string' ? response.policy.verdict : null,
    policyRule: Array.isArray(response?.policy?.rule_ids)
      ? response.policy.rule_ids.filter((rule: unknown) => typeof rule === 'string').join(', ') : null,
    detectorVerdict: typeof response?.detector?.verdict === 'string' ? response.detector.verdict : null,
    latency: Number.isFinite(response?.latency_ms) ? Math.round(response.latency_ms) : null,
  }
}

async function details(p: Project) {
  const [rosterReply, securityReply] = await Promise.allSettled([
    call(p, 'GET', '/members'),
    call(p, 'GET', '/security'),
  ])
  const roster = rosterReply.status === 'fulfilled' ? rosterReply.value : null
  const security = securityReply.status === 'fulfilled' ? securityReply.value : null
  const unreachable = [rosterReply, securityReply].every(reply =>
    reply.status === 'rejected' && reply.reason instanceof NetError && reply.reason.status === undefined)
  const tracking = security?.admin === true ? await call(p, 'GET', '/activity').catch(() => null) : null
  const answers = (security?.answers ?? []) as { event_id: string; action: string; outcome: string }[]
  return {
    online: roster !== null,
    unreachable,
    manager: security?.admin === true,
    monitoringAvailable: security !== null,
    mock: security?.service?.health?.mock === true,
    reviewOnly: security?.service?.health?.mode === 'human_review',
    gate: security === null ? 'unavailable' : security.stopped ? 'stopped'
      : security.service?.health?.ready === true ? 'ready'
      : security.service?.health ? 'check' : 'unavailable',
    members: (roster?.members ?? hub.engines.get(p.id)?.members ?? []).map(
      (member: { device: string; name: string; online: boolean; owner?: boolean }) => ({
        id: member.device, name: member.name, presence: roster ? member.online ? 'online' : 'offline' : 'unknown',
        owner: member.owner === true, you: member.device === state.device,
      }),
    ),
    events: ((security?.events ?? []) as AuditRow[]).slice(0, 100).map(row =>
      event(row, answers.find(answer => answer.event_id === row.event_id))),
    tracking,
  }
}

function folder(p: Project, relative: string) {
  // Only list folders physically under the registered root, including after a rename or symlink.
  const root = realpathSync(p.root)
  if (root !== p.root) throw new Error('The workspace folder has moved. Locate it in Finder before continuing.')
  const candidate = realpathSync(join(root, relative))
  if (!within(root, candidate) || candidate !== join(root, relative) || !statSync(candidate).isDirectory()) {
    throw new Error('This folder is outside the workspace.')
  }
  return listFiles(root, relative).filter(entry => entry.shared && !entry.secret)
}

let mutations: Promise<unknown> = Promise.resolve()
function mutate<T>(work: () => Promise<T>) {
  const result = mutations.then(work)
  mutations = result.catch(() => {})
  return result
}

async function action(method: string, obj: Record<string, unknown>) {
  switch (method) {
    case 'projects': return { projects: projects() }
    case 'details': return details(workspace(obj))
    case 'workspaceSecurity': return call(workspace(obj), 'GET', '/security')
    case 'workspaceApprove':
    case 'workspaceReject': {
      const path = method === 'workspaceApprove' ? '/security/approve' : '/security/reject'
      return call(workspace(obj), 'POST', path, { event: field(obj, 'event', 128) })
    }
    case 'workspaceSuspend': {
      if (obj.on !== 'true' && obj.on !== 'false') throw new Error('Choose whether to pause or restore syncing.')
      return call(workspace(obj), 'POST', '/security/suspend', { device: field(obj, 'device', 200), on: obj.on === 'true' })
    }
    case 'files': {
      const relative = typeof obj.path === 'string' && obj.path ? cleanPath(obj.path) : ''
      return { files: folder(workspace(obj), relative) }
    }
    case 'create': return mutate(async () => {
      const { name, path } = destination(obj)
      return inNewFolder(path, async () => {
        await ensureHost()
        hub.serverUrl = hub.hosting!.url
        const project = await hub.create(path, name)
        return { id: project.id }
      })
    })
    case 'join': return mutate(async () => {
      const invitation = field(obj, 'invitation', 320)
      const { server, pin } = parseInvite(invitation)
      const address = new URL(server)
      if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash || address.pathname !== '/') {
        throw new Error('Paste a complete HTTPS invitation from your team.')
      }
      const cert = pin ? await pinnedCert(server, pin, 5000) : undefined
      const health = await request({ server, cert }, 'GET', '/health', { timeoutMs: 5000 })
      if (health.status !== 200 || JSON.parse(health.body.toString())?.invariant !== true) {
        throw new Error('This host does not advertise an INVARIANT sync gate. Ask your team for an invitation from a compatible host.')
      }
      const { path } = destination(obj)
      return inNewFolder(path, async () => ({ id: (await hub.join(invitation, path)).id }))
    })
    case 'invite': return mutate(async () => ({ invitation: await refreshInvite(state, workspace(obj)) }))
    default: throw new Error('Unknown action.')
  }
}

async function input(req: IncomingMessage): Promise<Record<string, unknown>> {
  const data: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > 16_384) throw new Error('The request is too large.')
    data.push(chunk)
  }
  const parsed = JSON.parse(Buffer.concat(data).toString())
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid request.')
  return parsed
}

const auth = Buffer.from(`Bearer ${secret}`)
const http = createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json')
  res.setHeader('cache-control', 'no-store')
  const supplied = Buffer.from(req.headers.authorization ?? '')
  if (req.method !== 'POST' || req.headers.host !== `127.0.0.1:${(http.address() as AddressInfo).port}`
    || supplied.length !== auth.length || !timingSafeEqual(supplied, auth)) {
    res.writeHead(403).end('{"error":"Access denied."}')
    return
  }
  try {
    const result = await action((req.url ?? '').slice(1), await input(req))
    res.end(JSON.stringify(result))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.'
    res.writeHead(400).end(JSON.stringify({ error: message }))
  }
})

await new Promise<void>((resolve, reject) => http.once('error', reject).listen(0, '127.0.0.1', resolve))
writeFileSync(ready, String((http.address() as AddressInfo).port), { flag: 'wx', mode: 0o600 })

let closing = false
async function stop() {
  if (closing) return
  closing = true
  http.close()
  http.closeAllConnections()
  await hub.close()
  state.db.close()
  process.exit(0)
}
process.stdin.resume()
process.stdin.on('end', () => void stop())
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
