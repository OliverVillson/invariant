// Writes the connection file the macOS Security Center reads, from a SyncHack client's own state:
//   SYNCHACK_HOME=<home of the project creator> npm run invariant:admin
// The file holds that member's token: it stays in the user's home folder, readable by them only.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { rmSync, writeFileSync } from 'node:fs'
import { LocalState } from '../client-core/state.ts'

const home = process.env.SYNCHACK_HOME
if (!home) throw new Error('set SYNCHACK_HOME to the folder of the client that created the project on the gated host')
const projects = new LocalState(home).projects()
const p = projects.length === 1 ? projects[0] : projects.find(p => p.name === process.argv[2])
if (!p) throw new Error(`name one project: ${projects.map(p => p.name).join(', ') || 'none here'}`)

const file = process.env.INVARIANT_CONNECTION ?? join(homedir(), '.invariant-admin.json')
rmSync(file, { force: true }) // so the mode below applies
writeFileSync(file, JSON.stringify({ server: p.server, project: p.id, token: p.token }), { mode: 0o600 })
console.log(`${file}: ${p.name} on ${p.server}`)
