# The INVARIANT gate in SyncHack

A copy of SyncHack (see `BASELINE.md` for what existed before) with a server-side gate. Node 24+.

## Run

```sh
cd synchack
npm install
npm test                      # all tests, including test/gate.test.ts
./scripts/two-client-demo.sh  # macOS/Linux: real host, mock service, two clients, temp folders
```

By hand, in two terminals:

```sh
npm run invariant:mock   # MOCK decisions on 127.0.0.1:8102, no Prolog, no model
npm run invariant:host   # gated host on port 8788, data in ~/.invariant-host
```

Clients point at the gated host with `SYNCHACK_SERVER=http://<host>:8788`, and use their own
`SYNCHACK_HOME` so their everyday synchack is left alone. Never run a client on this INVARIANT folder.

**Only `invariant:host` is gated.** `synchack` and `npm run server` are not.

## Security Center (macOS app)

For a native workspace, open INVARIANT and choose **Créer un espace** or **Rejoindre un espace**.
The host's invitation identifies the TLS server. The owner can follow workspace requests under
**Suivi de l’espace** and approve, reject or suspend writes under **Modifications**.
The App can ship with its Node runtime by setting `INVARIANT_NODE_DISTRIBUTION` to an official Node.js
distribution root (containing `bin/node` and `LICENSE`) when running `macos/build-app.sh`.

Without `INVARIANT_DECISION_URL`, the native host holds inspectable changes for the owner and blocks
unreviewable changes, including binary or oversized diffs and conflicts. The local policy does not run
a detector. If configured, the external service remains mandatory and its failure blocks publication.

For a host managed through the CLI, on the workspace creator's Mac:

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

- Prolog and AgentDoG integrations.
- A test between two physical machines.
- The Security Center is macOS only.

## Limits

- CLI host launched without TLS: use synthetic data on trusted networks. Native hosts use TLS.
- Renames are linked when the content is identical; a rename that also edits the file is judged as two changes.
  A refused half is remembered for 10 minutes.
- A held change stays in the author's folder and is judged again after a reconnect.
- Refused content stays on the host's disk, never served.
- SyncHack bug that predates the gate: on macOS, deleting a file received from a teammate raises no file
  event, so the deletion is only sent at the next rescan (reconnect, restart, pause then live).
