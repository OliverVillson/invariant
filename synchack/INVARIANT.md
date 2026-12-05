# The INVARIANT gate in SyncHack

A copy of SyncHack (see `BASELINE.md` for what existed before) with a server-side gate. Node 24+.

## Run

```sh
cd synchack
npm install
npm test                      # all tests, including test/gate.test.ts
./scripts/two-client-demo.sh  # macOS/Linux: real host, mock service, two clients, temp folders
```

## Demo in one command

```sh
scripts/demo.sh play    # starts everything, plays demo steps 1, 2, 4, 5 with checks, then stops
scripts/demo.sh start   # starts everything and leaves it running, for the live demo
scripts/demo.sh stop    # stops what it started
scripts/demo.sh reset   # stops, and deletes the demo folder
```

It runs the gated host (port 8788), the MOCK decision service (8102) and three CLI clients, `admin`,
`alice` (frontend/) and `bob` (backend/), in `$TMPDIR/invariant-demo`. `start` also writes
`connection.json` there and prints how to open the Security Center on it. `play` checks that:
bob has the project; alice's frontend edit reaches bob; her backend edit and a protected
`frontend/package.json` do not, and the block is logged; after the admin stops her writes her next safe
edit does not reach bob, and after restoring it does. Ports and folder: `INVARIANT_PORT`,
`INVARIANT_MOCK_PORT`, `INVARIANT_DEMO`. Step 3 (prompt injection) and step 6 (measurements) need the
real detector and are not in it. Every decision comes from the mock.

By hand, in two terminals:

```sh
npm run invariant:mock   # MOCK decisions on 127.0.0.1:8102, no Prolog, no model
npm run invariant:host   # gated host on port 8788, data in ~/.invariant-host
```

Clients point at the gated host with `SYNCHACK_SERVER=http://<host>:8788`, and use their own
`SYNCHACK_HOME` so their everyday synchack is left alone. Never run a client on this INVARIANT folder.

**Only `invariant:host` is gated.** `synchack` and `npm run server` are not.

## Security Center (macOS app)

Once a project exists on the gated host, on the Mac of its creator:

```sh
SYNCHACK_HOME=<the creator's SYNCHACK_HOME> npm run invariant:admin [projectName]
../macos/build-app.sh && open ../macos/dist/INVARIANT.app
```

The first command writes `~/.invariant-admin.json` (an admin token, mode 0600, never inside the project).
The app lists decisions, approves or rejects reviews, stops one member's writes or all writes, and
shows whether the decision service is a mock. Quit an older copy of the app before opening the new one.

## Human review

Only the project creator can answer. An approval works once, expires after one hour, is bound to the exact
content and base version, asks the decision service again and requires the same `policy_version`. It cannot
override a hard deny. No answer from the service: nothing is published and the review stays pending.
Rejected content stays blocked if sent again. Both halves of a rename are answered together.

## What is changed

| File | Change |
|---|---|
| `server/gate.ts` | new: asks the decision API, enforces the matrix, audit log |
| `server/store.ts` | dry run before commit, commit only what was judged |
| `server/server.ts` | `/ops` and conflict resolution go through the gate; refused blobs are not downloadable; `GET …/decisions`, `GET …/security`, `POST …/security/(approve\|reject\|suspend)` |
| `server/invariant-host.ts`, `server/invariant-mock.ts`, `server/invariant-admin.ts` | new: entry points |
| `test/gate.test.ts`, `scripts/two-client-demo.sh` | new: checks |

Mock rules: `admin` writes anywhere, `alice` in `frontend/`, `bob` in `backend/`; `package.json`,
`Makefile`, `.synchackignore`, `.claude/` and `protected/` need review; a diff containing
`INVARIANT-DEMO-RISKY` is "risky".

## Not done yet

- The real decision service (Prolog) and AgentDoG: every decision so far comes from the mock.
- A test between two physical machines.
- The Security Center is macOS only.

## Limits

- Plain HTTP: synthetic data, trusted network only.
- Renames are linked when the content is identical; a rename that also edits the file is judged as two changes.
  A refused half is remembered for 10 minutes.
- A held change stays in the author's folder and is judged again after a reconnect.
- Refused content stays on the host's disk, never served.
- SyncHack bug that predates the gate: on macOS, deleting a file received from a teammate raises no file
  event, so the deletion is only sent at the next rescan (reconnect, restart, pause then live).
