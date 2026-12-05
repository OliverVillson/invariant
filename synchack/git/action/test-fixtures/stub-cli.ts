// Stand-in for synchack/git/invariant-git.ts in the action tests: prints STUB_JSON, exits with STUB_EXIT,
// and writes its argv as JSON to STUB_ARGV_FILE when set.
import { writeFileSync } from 'node:fs'

if (process.env.STUB_ARGV_FILE) writeFileSync(process.env.STUB_ARGV_FILE, JSON.stringify(process.argv.slice(2)))
process.stdout.write(process.env.STUB_JSON ?? '')
process.exitCode = Number(process.env.STUB_EXIT ?? 1)
