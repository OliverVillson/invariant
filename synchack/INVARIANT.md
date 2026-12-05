# The INVARIANT gate in SyncHack

A copy of SyncHack (see `BASELINE.md` for what existed before) with a server-side gate. Node 24+.
This page covers the SyncHack folder transport; the git and GitHub gate is in `../docs/git.md`.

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

For a native workspace, open INVARIANT and choose **Create a workspace** or **Join a workspace**.
The host's invitation identifies the TLS server. The owner can follow workspace requests under
**Workspace activity** and approve, reject or suspend writes under **Changes**.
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

## Real decision service

`policy/` holds the Prolog decision service (it runs Bhavik's engine in `invariant-policy/`) and `agentdog/`
the experimental AgentDoG adapter. The host uses whichever service `INVARIANT_DECISION_URL` points at:

```sh
(cd ../agentdog && .venv/bin/uvicorn adapter:app --port 8101)
(cd ../policy && INVARIANT_DETECTOR_URL=http://127.0.0.1:8101 .venv/bin/uvicorn service:app --port 8102)
npm run invariant:check-service http://127.0.0.1:8102
```

Lanes are written the same way as for git, in a members file (schema in `docs/git-gate-contract.md`: per
member `paths`, top-level `protected` and `deny`). Member names are the names people joined with. Keep the file
on the host, outside the shared folder, and turn it into facts for the service:

```sh
npm run invariant:git -- facts --members ~/invariant-members.json --workspace <project name> \
  --root <project folder on the host> --out ~/invariant-facts.pl
(cd ../policy && INVARIANT_POLICY_FACTS=~/invariant-facts.pl INVARIANT_REQUIRE_DETECTOR=0 .venv/bin/uvicorn service:app --port 8102)
```

Run the host with `INVARIANT_REQUIRE_DETECTOR=0` too for rules-only mode (what a lane allows is published,
protected paths wait for the owner); without it every allowed change waits. Facts load at start: restart the
service after editing the file.

Setup and limits: `policy/README.md`, `docs/agentdog-setup.md`.

## Audit log and refused content

Each member gets a `member_key` (`mk_…`) from the host when they join: they cannot choose it, it stays the
same when they join again, and it is sent to the decision service with every change.

Decisions and admin answers are hash-chained. Check the chain of a host's data folder:

```sh
npm run invariant:verify-audit ~/.invariant-host
```

Deleting the newest rows or rewriting the whole database leaves a valid chain: note the last link it prints
somewhere else. Refused or held content that was never published is deleted 7 days after it was last sent;
each deletion is logged (`action: purge`). Published content is never deleted.

## Human review

Only the project creator can answer. An approval works once, expires after one hour, is bound to the exact
content and base version, asks the decision service again and requires the same `policy_version`. It cannot
override a hard deny. No answer from the service: nothing is published and the review stays pending.
Rejected content stays blocked if sent again. Both halves of a rename are answered together.

## What is changed

| File | Change |
|---|---|
| `server/gate.ts` | new: asks the decision API, enforces the matrix, hash-chained audit log, purge of refused content |
| `server/store.ts` | dry run before commit, commit only what was judged, `member_key`, deletion of unpublished content only |
| `server/invariant-verify-audit.ts`, `server/invariant-check.ts` | new: check the audit chain, check a decision service |
| `server/server.ts` | `/ops` and conflict resolution go through the gate; refused blobs are not downloadable; `GET …/decisions`, `GET …/security`, `POST …/security/(approve\|reject\|suspend)` |
| `server/invariant-host.ts`, `server/invariant-mock.ts`, `server/invariant-admin.ts` | new: entry points |
| `test/gate.test.ts`, `scripts/two-client-demo.sh` | new: checks |

Mock rules: `admin` writes anywhere, `alice` in `frontend/`, `bob` in `backend/`; `package.json`,
`Makefile`, `.synchackignore`, `.claude/` and `protected/` need review; a diff containing
`INVARIANT-DEMO-RISKY` is "risky".

## Not done yet

- The Prolog service (`policy/`) and the AgentDoG adapter (`agentdog/`) are not yet reviewed by their owners
  (Bhavik, Sven) and not started by the native app. Without a detector, set `INVARIANT_REQUIRE_DETECTOR=0`
  (rules-only) or every allowed change waits for review.
- A test between two physical machines.
- The Security Center is macOS only.
- The macOS app's own host uses the local policy above: it runs neither Prolog nor the model.

## Limits

- CLI host launched without TLS: use synthetic data on trusted networks. Native hosts use TLS.
- Renames are linked when the content is identical; a rename that also edits the file is judged as two changes.
  A refused half is remembered for 10 minutes.
- A held change stays in the author's folder and is judged again after a reconnect.
- Refused content stays on the host's disk for 7 days, never served, then is deleted.
- SyncHack bug that predates the gate: on macOS, deleting a file received from a teammate raises no file
  event, so the deletion is only sent at the next rescan (reconnect, restart, pause then live).
