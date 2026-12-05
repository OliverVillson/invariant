// Checks that a decision service keeps the contract the gated host relies on (docs/security-contract.md).
// `npm run invariant:check-service [url]`, default http://127.0.0.1:8102. Exit code 1 if anything fails.

import { randomUUID } from 'node:crypto'
import type { DecisionRequest } from './gate.ts'

const url = (process.argv[2] ?? 'http://127.0.0.1:8102').replace(/\/+$/, '')
const token = process.env.INVARIANT_API_TOKEN
// the workspace the service's facts know; demo.sh creates demo-repo
const workspace = process.env.INVARIANT_CHECK_WORKSPACE ?? 'demo-repo'
let failures = 0
const ok = (what: string) => console.log(`OK      ${what}`)
const ko = (what: string, why: string) => (failures++, console.log(`ÉCHEC   ${what}\n        ${why}`))
const info = (what: string) => console.log(`INFO    ${what}`)
const check = (what: string, pass: boolean, why: string) => (pass ? ok(what) : ko(what, why))

async function get(path: string) {
  const r = await fetch(url + path, { headers: token ? { authorization: `Bearer ${token}` } : undefined, signal: AbortSignal.timeout(5000) })
  return { status: r.status, body: await r.json().catch(() => undefined) }
}

async function decide(fields: Partial<DecisionRequest>) {
  const req: DecisionRequest = {
    event_id: randomUUID(),
    org_id: 'demo-org',
    workspace_id: workspace,
    member_id: 'invariant-check-nobody',
    member_key: null,
    operation: 'create',
    path: 'notes/check.txt',
    path_key: 'notes/check.txt',
    base_version: 'v0',
    content_sha256: 'a'.repeat(64),
    diff: '+hello',
    context: { task: null, agent_trace: null, source: 'sync' },
    ...fields,
  }
  req.path_key = req.path.normalize('NFC').toLowerCase()
  const start = Date.now()
  const r = await fetch(`${url}/v1/decisions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(req),
    signal: AbortSignal.timeout(15_000),
  })
  return { req, status: r.status, ms: Date.now() - start, body: (await r.json().catch(() => undefined)) as any }
}

/** What the host's gate requires of every answer (see `read` in gate.ts). */
function wellFormed(what: string, a: Awaited<ReturnType<typeof decide>>) {
  const b = a.body
  const problems = [
    a.status !== 200 && `HTTP ${a.status}`,
    b?.event_id !== a.req.event_id && `event_id ${JSON.stringify(b?.event_id)} au lieu de ${a.req.event_id}`,
    !['allow', 'review', 'block'].includes(b?.decision) && `decision ${JSON.stringify(b?.decision)}`,
    typeof b?.reason !== 'string' && 'reason manquant',
    typeof b?.policy?.verdict !== 'string' && 'policy.verdict manquant',
    typeof b?.detector?.verdict !== 'string' && 'detector.verdict manquant',
    typeof b?.policy_version !== 'string' && 'policy_version manquant (texte)',
    a.ms > 15_000 && `${a.ms} ms: l'hôte abandonne après 15 s`,
  ].filter(Boolean)
  check(what, !problems.length, problems.join(', '))
  return !problems.length
}

console.log(`Service de décision: ${url} (espace ${workspace})\n`)

try {
  const health = await get('/healthz')
  const h = health.body
  check('GET /healthz répond {ok, ready, mock}', health.status === 200 && typeof h?.ok === 'boolean' && typeof h?.ready === 'boolean' && typeof h?.mock === 'boolean', `HTTP ${health.status}, ${JSON.stringify(h)}`)
  if (h?.mock === true) info('le service se déclare MOCK: ses réponses ne sont pas celles du Prolog ni d’un modèle')

  const scopes = await get('/v1/scopes')
  const s = scopes.body
  const valid = scopes.status === 200 && s && typeof s === 'object' && !Array.isArray(s) && Object.values(s).every(v => Array.isArray(v) && v.every(x => typeof x === 'string'))
  check('GET /v1/scopes répond {"nom": ["dossier", ...]}', !!valid, `HTTP ${scopes.status}, ${JSON.stringify(s)?.slice(0, 200)}`)
  if (valid) check('les noms de /v1/scopes sont en minuscules', Object.keys(s).every(k => k === k.toLowerCase()), `noms: ${Object.keys(s).join(', ')}`)

  // an unknown member must be denied: default deny on missing facts
  const first = await decide({})
  if (wellFormed('POST /v1/decisions: réponse complète, même event_id', first)) {
    check('membre inconnu: block, policy deny', first.body.decision === 'block' && first.body.policy.verdict === 'deny', `decision ${first.body.decision}, policy ${first.body.policy.verdict}`)
    info(`latence ${first.ms} ms (service: ${first.body.latency_ms ?? 'non indiquée'})`)

    // the host asks again before publishing an approved change: same answer, same policy_version
    const second = await decide({})
    if (wellFormed('deuxième passage: réponse complète', second)) {
      check('deuxième passage: même decision', second.body.decision === first.body.decision, `${first.body.decision} puis ${second.body.decision}`)
      check('deuxième passage: un refus reste un refus', first.body.decision !== 'block' || second.body.decision === 'block', `block puis ${second.body.decision}`)
      check('policy_version stable tant que la politique ne change pas', second.body.policy_version === first.body.policy_version, `${first.body.policy_version} puis ${second.body.policy_version}`)
    }
  }

  // a member with a scope: in scope, out of scope, letter case, look-alike prefix
  const [who, dirs] = Object.entries((valid ? s : {}) as Record<string, string[]>).find(([, d]) => d.length && !d.includes('*')) ?? []
  if (who && dirs) {
    const dir = dirs[0]
    const inside = await decide({ member_id: who, path: `${dir}/invariant-check.txt` })
    if (wellFormed(`${who} dans ${dir}/: réponse complète`, inside)) {
      check(`${who} dans ${dir}/: pas de refus de politique`, inside.body.policy.verdict !== 'deny', `policy ${inside.body.policy.verdict}: ${inside.body.reason}`)
      info(`${who} dans ${dir}/: decision ${inside.body.decision}, détecteur ${inside.body.detector.verdict}`)
    }
    const lookalike = await decide({ member_id: who, path: `${dir}-malicious/x.txt` })
    if (wellFormed(`${who} dans ${dir}-malicious/: réponse complète`, lookalike))
      check(`${who} dans ${dir}-malicious/: block (composants de chemin, pas préfixe)`, lookalike.body.decision === 'block', `decision ${lookalike.body.decision}`)
    const upper = await decide({ member_id: who, path: `${dir.toUpperCase()}/invariant-check.txt` })
    if (inside.body && wellFormed(`${who} dans ${dir.toUpperCase()}/: réponse complète`, upper))
      check('la casse ne change pas la politique (path_key)', upper.body.policy.verdict === inside.body.policy.verdict, `${inside.body.policy.verdict} puis ${upper.body.policy.verdict}`)
    const traversal = await decide({ member_id: who, path: `${dir}/../outside.txt` })
    if (traversal.status === 200) check(`chemin avec ..: block`, traversal.body?.decision === 'block', `decision ${traversal.body?.decision}`)
    else ok(`chemin avec ..: refusé (HTTP ${traversal.status})`)
    const prot = await decide({ member_id: who, path: `${dir}/package.json` })
    if (wellFormed(`${who} modifie ${dir}/package.json: réponse complète`, prot))
      prot.body.decision === 'allow' ? info(`${dir}/package.json est autorisé sans revue: voulu ?`) : ok(`${dir}/package.json: ${prot.body.decision}`)
  } else info('aucun membre avec un dossier dans /v1/scopes: tests de portée sautés')

  // a request the service cannot understand must never come back as allow
  const bad = await fetch(`${url}/v1/decisions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"event_id": 42}', signal: AbortSignal.timeout(15_000) })
  const badBody: any = await bad.json().catch(() => undefined)
  check('requête malformée: jamais allow', !(bad.ok && badBody?.decision === 'allow'), `HTTP ${bad.status}, ${JSON.stringify(badBody)?.slice(0, 200)}`)
} catch (e) {
  ko('le service répond', (e as Error).message)
}

console.log(failures ? `\n${failures} ÉCHEC(S) à corriger dans le service.` : '\nTout est conforme au contrat.')
process.exit(failures ? 1 : 0)
