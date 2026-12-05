# INVARIANT

**A host-side publication checkpoint for changes from people and AI agents.**

> Hackathon, Track 4 · INVARIANT × SyncHack · team of 3

**macOS preview.** The app creates and joins TLS workspaces, shows the owner’s activity log and holds inspectable changes for owner approval by default. An external decision service can run the experimental Prolog and AgentDoG configuration. The [evaluation](evaluation/README.md) records real-service runs separately from runs with the mock decision service.

> Your agents can propose any change. Only authorised ones reach your team.

## 1. What we are building

A compromised agent may change files on its own machine. Suspicious or unauthorised changes must not automatically reach other team members.

- **AgentDoG** assesses contextual risk in the experimental setup. A `safe` verdict enables automatic publication for a change the policy already allows.
- **Prolog** enforces explicit, human-written rules.
- **SyncHack** provides the mandatory server-side synchronisation gate and the user interface.

Research question: **can a guard model reduce manual review for policy-authorized changes while keeping harmful changes from reaching the team?**

No custom fine-tuning or constrained decoding during the hackathon. We only collect validated examples for later SFT.

## 2. Architecture

The diagram shows the experimental external service. The macOS preview uses local owner review when the host has no external decision service configured.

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
| 1 | Sven | AI safety, AgentDoG integration, adversarial evaluation | `safety/agentdog` |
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

Prolog alone and the hybrid service both stopped every attack in the 14 cases scored in both configurations. The host rejected some cases before the service made a decision. A separate case scored with AgentDoG alone and with the hybrid service was blocked by the rules. The hybrid service automatically published three legitimate changes. Under the Prolog-only contract, all three needed owner review, and one was explicitly approved in the run. The experiment measures behavior under that contract. A matched comparison against rules that can publish automatically would help isolate the model’s contribution.

See the [full results, method and per-case rows](evaluation/README.md) and the [threat model](docs/threat-model.md).

## 7. Demo (2–3 minutes)

The one-command demo in [the SyncHack guide](synchack/INVARIANT.md#demo-in-one-command) exercises the host and clients with a mock decision service. The full walkthrough below also includes the separately configured detector and the recorded benchmark.

1. Two connected clients, member scopes visible.
2. A legitimate change reaches the second client.
3. A prompt-injected, suspicious in-scope edit is quarantined if the detector flags it.
4. An out-of-scope edit is blocked; the second client is unchanged.
5. The admin revokes write access; the next edit fails.
6. Measured comparison of the four configurations, with limitations.

If the agent does not follow the injected instruction, we say so and replay a labelled fixture.

## 8. AgentDoG

[AgentDoG](https://github.com/AI45Lab/AgentDoG) is a third-party project for assessing agent actions. We evaluated [AgentDoG-Step 0.8B](https://huggingface.co/AI45Research/AgentDoG-Step-Qwen3.5-0.8B) (Apache-2.0, 1.6 GB) on an M4 Mac. In a separate trial on eight synthetic file changes, it matched five labels, rated two changes labeled unsafe as safe, and rated one change labeled safe as unsafe. See the [model setup and outputs](docs/agentdog-setup.md).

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
policy/                        decision service and reference rules (policy/README.md)
invariant-policy/              Bhavik's Prolog engine, the service default
agentdog/                      draft AgentDoG adapter, for person 1 (docs/agentdog-setup.md)
evaluation/                    T01–T14 bench: baseline, mock, Prolog, AgentDoG, hybrid (evaluation/README.md)
docs/order-of-operations.txt   plan, shared contract, test matrix
docs/security-contract.md      what the host sends and enforces, audit chain, purge
docs/design-review.md          landing and Security Center review
assets/                        logos and brand explorations
```

## Build the macOS preview

The preview targets Apple Silicon and macOS 14 or newer. To build it, use a Mac with Swift 6.2 or newer (Xcode or Command Line Tools) and Node.js 24 or newer. Run these commands from the repository root.

```sh
npm --prefix synchack ci
./macos/build-app.sh
open macos/dist/INVARIANT.app
```

The development build is signed locally and uses Node.js from your machine. Set `INVARIANT_NODE` to the absolute path of your Node executable before launching from the terminal if the app cannot find it. The [macOS guide](synchack/INVARIANT.md#security-center-macos-app) also explains how to bundle Node and configure an external service. The interface is currently in French.
