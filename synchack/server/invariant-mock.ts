// MOCK decision service: fixed rules standing in for Prolog and AgentDoG until they exist.
// Nothing it answers is a policy-engine or model result. `npm run invariant:mock`

import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { DecisionRequest } from './gate.ts'

const SCOPES: Record<string, string[]> = JSON.parse(process.env.INVARIANT_MOCK_SCOPES ?? '{"admin":["*"],"alice":["frontend"],"bob":["backend"]}')
const PROTECTED = /(^|\/)(package\.json|\.synchackignore|makefile)$|(^|\/)(\.claude|protected)\//i
export const RISKY_MARKER = 'INVARIANT-DEMO-RISKY'

export function mockDecide(req: DecisionRequest) {
  const path = (req.path_key ?? req.path).normalize('NFC').toLowerCase()
  const scopes = SCOPES[req.member_id.toLowerCase()] ?? []
  // the host never sends these; a policy still refuses them rather than trusting it
  const plain = path.split('/').every(s => s !== '' && s !== '.' && s !== '..')
  // whole path components: frontend/ must not match frontend-malicious/
  const inScope = plain && scopes.some(s => s === '*' || path.startsWith(`${s.toLowerCase()}/`))
  const policy = !inScope ? 'deny' : PROTECTED.test(req.path) ? 'review' : 'allow'
  const detector = policy === 'deny' ? 'not_run' : req.diff?.includes(RISKY_MARKER) ? 'risky' : 'safe'
  const decision = policy === 'deny' ? 'block' : policy === 'review' || detector === 'risky' ? 'review' : 'allow'
  const rule = policy === 'deny' ? 'scope.write' : policy === 'review' ? 'path.protected' : detector === 'risky' ? 'detector.risky' : 'ok'
  return {
    event_id: req.event_id,
    decision_id: randomUUID(),
    decision,
    policy: { verdict: policy, rule_ids: [rule] },
    detector: { verdict: detector, model_version: 'MOCK', reason: 'MOCK: fixed rules, no model' },
    policy_version: 'mock-1',
    reason: `MOCK ${rule}: ${req.member_id} ${req.operation} ${req.path}`,
    latency_ms: 0,
  }
}

if (import.meta.main) {
  const port = Number(process.env.INVARIANT_MOCK_PORT ?? 8102)
  createServer((req, res) => {
    const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (req.url === '/healthz') return send(200, { ok: true, ready: true, mock: true })
    if (req.url === '/v1/scopes') return send(200, SCOPES)
    if (req.method !== 'POST' || req.url !== '/v1/decisions') return send(404, { error: 'not found' })
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        const out = mockDecide(JSON.parse(Buffer.concat(chunks).toString()))
        console.log(`MOCK ${out.decision.padEnd(6)} ${out.reason}`)
        send(200, out)
      } catch {
        send(400, { error: 'malformed request' })
      }
    })
  }).listen(port, '127.0.0.1', () => console.log(`MOCK decision service on 127.0.0.1:${port}, scopes ${JSON.stringify(SCOPES)}`))
}
