// Checks the hash chain of the gated host's audit log (decisions and admin answers).
// `npm run invariant:verify-audit [data dir]`, default INVARIANT_HOME or ~/.invariant-host. Exit code 1 if a chain is broken.

import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { verifyAudit } from './gate.ts'

const dir = resolve(process.argv[2] ?? process.env.INVARIANT_HOME ?? join(homedir(), '.invariant-host'))
const file = join(dir, 'server.db')
if (!existsSync(file)) {
  console.log(`ÉCHEC   pas de base ${file}`)
  process.exit(1)
}
const db = new DatabaseSync(file, { readOnly: true })
let broken = 0
for (const r of verifyAudit(db)) {
  const where = `${r.table}, projet ${r.project}`
  if (r.broken !== null) {
    broken++
    console.log(`ÉCHEC   ${where}: la ligne ${r.broken} ne correspond pas à la chaîne (modifiée, supprimée ou insérée)`)
  } else console.log(`OK      ${where}: ${r.rows - r.unchained} lignes chaînées, dernier maillon ${r.head.slice(0, 16)}`)
  if (r.unchained) console.log(`INFO    ${where}: ${r.unchained} lignes écrites avant la chaîne, non vérifiables`)
}
console.log(broken ? `\n${broken} chaîne(s) cassée(s).` : '\nJournal intact. Note le dernier maillon ailleurs : supprimer les lignes les plus récentes ne casse pas la chaîne.')
process.exit(broken ? 1 : 0)
