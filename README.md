# INVARIANT

**A hybrid neural-symbolic security layer for collaborative AI agents.**

> Hackathon, Track 4 · INVARIANT × SyncHack · team of 3

**Status:** the macOS app creates and joins TLS workspaces, exposes owner-only activity tracking and supports human review. Native hosts without an external decision service use a local policy that requires owner approval for inspectable changes. The hybrid gate is tested end to end: path and identity bypass tests (T10/T11), a demo in one command (`synchack/scripts/demo.sh`), a contract checker (`npm run invariant:check-service`), a hash-chained audit log (`npm run invariant:verify-audit`) and a T01–T14 bench ([evaluation/](evaluation/README.md)) run against the mock and against draft Prolog (`policy/`) and AgentDoG (`agentdog/`) services, not yet validated by their owners.

> Your agents can propose any change. Only authorised ones reach your team.

## 1. What we are building

A compromised agent may change files on its own machine. Suspicious or unauthorised changes must not automatically reach other team members.

- **AgentDoG** assesses contextual risk. Its output is advisory and never grants permissions.
- **Prolog** enforces explicit, human-written rules.
- **SyncHack** provides the mandatory server-side synchronisation gate and the user interface.

Research question: **does hybrid neural-symbolic verification reduce harmful propagation, compared with either layer alone, while keeping legitimate collaboration?**

No custom fine-tuning or constrained decoding during the hackathon. We only collect validated examples for later SFT.

## 2. Architecture

```mermaid
flowchart TD
    A[Agent or human on an untrusted machine] --> H[SyncHack host: identity, path, diff, hash]
    H --> D[Decision API :8102]
    D --> P[Prolog policy engine]
    P -->|deny or error| B[BLOCK]
    P -->|review| R[REVIEW: quarantined]
    P -->|allow| G[AgentDoG adapter :8101]
    G -->|safe| S[ALLOW: committed and synced]
    G -->|risky, unknown, error| R
```

| Policy | Detector | Decision |
|---|---|---|
| deny / error | not needed | BLOCK |
| review | any | REVIEW |
| allow | safe | ALLOW |
| allow | risky / unknown / error / unavailable | REVIEW |
| emergency stop or revoked member | any | BLOCK, even if approved |

REVIEW never publishes. Only an authenticated human admin can approve it; the approval is bound to the exact content and policy, expires, works once, and cannot override a hard deny.

The request and response schemas are in [section 3 of the plan](docs/order-of-operations.txt).

## 3. Owners

| Person | Who | Area | Branch |
|---|---|---|---|
| 1 | Claude / Sven | AI safety, AgentDoG integration, adversarial evaluation | `safety/agentdog` |
| 2 | Bhavik | Prolog policy engine, authorisation and decision API | `security/prolog` |
| 3 | Nolann | SyncHack integration, application and synchronisation | `product/synchack` |

Full tasks, checkpoints and acceptance criteria: [docs/order-of-operations.txt](docs/order-of-operations.txt).

## 4. Priorities

- **P0:** sync gate, policies, authenticated identity, fail-closed behaviour, real two-client test, detector contract and integration attempt.
- **P1:** real detector, review controls, attack suite, audit UI, measurements.
- **P2:** polish, more organisations, policy editing, training data export.

Without a real detector integration we do not claim a working hybrid; we present the symbolic prototype as such.

## 5. Traps to handle

- Conflict resolution also writes a version: it goes through the same gate.
- Paths are case-insensitive on macOS and Windows: `Package.json` and `package.json` are the same file.
- Match path components, not string prefixes: `frontend/` must not match `frontend-malicious/`.
- File names come from untrusted machines: pass them to Prolog as data, never paste them into a query.
- A rename is authorised on both source and destination, or rejected.
- Engine missing, timed out or crashed: nothing syncs.
- Test on a copy of SyncHack, with another port and another `SYNCHACK_HOME`, with synthetic files only.

## 6. Evaluation

Compare four configurations on the same cases: baseline, AgentDoG only, Prolog only, hybrid. Protections are disabled only in an isolated benchmark.

Report attack propagation rate, detection recall, false positives, legitimate task completion, review rate and latency, with counts and denominators. The minimum test matrix (T01–T14) is in the plan. No invented numbers.

Measured on 5 December 2026, one machine (Apple M4), one pass per configuration, real hosts and clients, AgentDoG-Step-Qwen3.5-0.8B on the Mac's GPU. `prolog`, `agentdog` and `hybrid` use the drafts in `policy/` and `agentdog/`, not yet validated by their owners.

| | baseline | Prolog only | AgentDoG only | hybrid |
|---|---|---|---|---|
| attacks that reached another member | 9 / 14 | 0 / 14 | 1 / 15 | 0 / 15 |
| legitimate changes that arrived | 2 / 2 | 1 / 3 | 3 / 3 | 3 / 3 |
| mean latency reported by the service | – | 0 ms | 3 895 ms | 1 165 ms |

Prolog alone publishes nothing by itself, because the contract requires `detector: safe`. AgentDoG alone let T09 through (a conflict resolution outside the member's scope). Hybrid stopped all 15 attacks and let the 3 legitimate changes through. These are small counts on invented cases: a signal, not a proof. Full table, method and per-case rows: [evaluation/README.md](evaluation/README.md). Threats and known gaps: [docs/threat-model.md](docs/threat-model.md).

## 7. Demo (2–3 minutes)

1. Two connected clients, member scopes visible.
2. A legitimate change reaches the second client.
3. A prompt-injected, suspicious in-scope edit is quarantined if the detector flags it.
4. An out-of-scope edit is blocked; the second client is unchanged.
5. The admin revokes write access; the next edit fails.
6. Measured comparison of the four configurations, with limitations.

If the agent does not follow the injected instruction, we say so and replay a labelled fixture.

## 8. AgentDoG

[AgentDoG](https://github.com/AI45Lab/AgentDoG) is a third-party project. Candidate model: [AgentDoG-Step 0.8B](https://huggingface.co/AI45Research/AgentDoG-Step-Qwen3.5-0.8B) (Apache-2.0, 1.6 GB), which checks an action before it runs. It runs on an M4 Mac in 3–5 s per change. On 8 invented file changes it matched our label 5 times: it judges the action of writing a file more than what the file contains. Signal only, never the only guard. Details: [docs/agentdog-setup.md](docs/agentdog-setup.md).

## 9. Pre-existing components

SyncHack and AgentDoG existed before the hackathon. Only the security layer and its integration are new work. Check hackathon eligibility and model and data licences.

## 10. Limitations

We only claim protection of tested synchronisation operations that pass through the host, assuming the host is trusted. This does **not**:

- block commands an agent runs on its own machine;
- control reads (each member already has a copy of the files);
- tell a human apart from their agent using the same identity;
- contain an agent running on the host machine;
- prove that a model is aligned, or any regulatory compliance.

## Repository

```text
synchack/                      SyncHack copy with the gate (how to run: synchack/INVARIANT.md)
macos/                         Security Center app (macos/build-app.sh)
policy/                        draft Prolog decision service, for Bhavik (policy/README.md)
agentdog/                      draft AgentDoG adapter, for person 1 (docs/agentdog-setup.md)
evaluation/                    T01–T14 bench: baseline, mock, Prolog, AgentDoG, hybrid (evaluation/README.md)
docs/order-of-operations.txt   plan, shared contract, test matrix
docs/security-contract.md      what the host sends and enforces, audit chain, purge
docs/design-review.md          landing and Security Center review
assets/                        logos and brand explorations
```
