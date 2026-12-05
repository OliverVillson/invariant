# INVARIANT

**A server-side checkpoint for teams running AI coding agents.** Every change an agent sends is checked
on the server before anyone else receives it, so one hijacked agent cannot push bad changes to the whole team.

Built at an AI safety hackathon (Track 4, team of 3) on top of SyncHack and AgentDoG, which existed before it.

## Who it is for

Small teams running several AI coding agents, either one git branch or worktree per agent, or several agents
and people sharing a SyncHack folder, who want a checkpoint that does not depend on the agents behaving.

Pull request review alone is not enough for them: agents push faster than people review, and a reviewer
skimming dozens of agent changes will eventually miss the one that edits CI, a lockfile or another agent's
folder. INVARIANT refuses out-of-scope and protected changes automatically, publishes what is clearly allowed,
and holds the rest for the owner. Review time goes to what was held.

## How it works

The server sends each changed file to a decision service and enforces its answer:

1. **Rules** (Prolog, written by people): who may write where, which files are protected or need review,
   who is revoked. Anything not proven allowed is refused.
2. **Model** (optional): [AgentDoG](https://github.com/AI45Lab/AgentDoG), a small open guard model, judges what
   the rules allow. In hybrid mode its `safe` is what publishes a change without a person, so a wrong `safe`
   gets through. `risky`, `unknown` or no answer holds the change.
3. **Owner**: approves a held change once (bound to the exact content, expires after an hour, cannot override
   a hard deny), or stops writes for one member or everyone.

| Rules | Model | Outcome |
|---|---|---|
| deny / error | not asked | block |
| review | not asked | held for the owner |
| allow | safe | published |
| allow | risky / unknown / error / unavailable | held for the owner |
| member revoked or writes stopped | any | block |

Identity comes from the server (the member's token, the pushed ref, the PR author), never from the request or
commit metadata. If the decision service is down or too slow, nothing is published. Decisions and approvals go
in a hash-chained audit log. Contract: [docs/security-contract.md](docs/security-contract.md).

## Two transports

- **SyncHack folder.** A gated SyncHack host in front of a shared folder, plus a macOS app to create or join
  a TLS workspace and review held changes. How to run: [synchack/INVARIANT.md](synchack/INVARIANT.md).
- **Git and GitHub.** One branch prefix or worktree per agent; a server `pre-receive` hook or a required GitHub
  check runs the same decision on the files a push changes. Being built: [docs/git.md](docs/git.md),
  contract in [docs/git-gate-contract.md](docs/git-gate-contract.md).

## Status

Works and tested (`cd synchack && npm test`, `scripts/demo.sh play`):
- the gated SyncHack host: path and identity checks, the decision matrix above, owner review, stopped writes,
  hash-chained audit log (`npm run invariant:verify-audit`), purge of never-published content after 7 days;
- the macOS app: create and join TLS workspaces, follow requests, approve or reject held changes.

Draft or in progress:
- **The macOS app runs neither Prolog nor the model.** Its host uses a local policy: every inspectable change is
  held for the owner; binary, oversized and conflicting changes are blocked. Rules and the model run only when a
  host is pointed at a decision service (`INVARIANT_DECISION_URL`).
- `policy/` (Prolog decision service) and `agentdog/` (AgentDoG adapter) run on test data but are not yet
  validated by their owners. `invariant-policy/` is Bhavik's engine, wired in behind `policy/`.
- The git and GitHub gate (see above).
- No signed build and no test between two physical machines yet.

## Run it

```sh
cd synchack && npm install
npm test
scripts/demo.sh play            # gated host + mock decision service + 3 clients, checks what arrived
cd ../macos && ./build-app.sh && open dist/INVARIANT.app   # Swift 6.2, Node 24+, interface in French
```

Real decision service (Prolog + AgentDoG): [policy/README.md](policy/README.md),
[docs/agentdog-setup.md](docs/agentdog-setup.md). Landing page: `node landing/build-site.mjs`, then serve `landing/`.

## Results

An end-to-end benchmark on 34 invented cases (T01–T27) compares plain sync, rules only, model only and hybrid.
In one pass, rules alone stopped none of the 8 attacks written inside the author's own folder; the model held 7
of them. The cost: a model "safe" publishes without a human (one such attack got through), one false positive,
and about 2 s per change. Numbers, method and per-case rows: [evaluation/README.md](evaluation/README.md).

## Limits

We only claim protection of tested operations that pass through the host (or the gated git remote), assuming
the host is trusted. It does **not**:

- block commands an agent runs on its own machine;
- control reads (each member already has a copy of the files);
- tell a human apart from their agent using the same identity;
- contain an agent running on the host machine;
- prove that a model is aligned, or any regulatory compliance.

A client-side git hook is advisory: an agent can skip it. Threats and known gaps: [docs/threat-model.md](docs/threat-model.md).

## Credit and owners

[SyncHack](synchack/BASELINE.md) and [AgentDoG](https://github.com/AI45Lab/AgentDoG)
([AgentDoG-Step 0.8B](https://huggingface.co/AI45Research/AgentDoG-Step-Qwen3.5-0.8B), Apache-2.0) existed
before the hackathon. The checkpoint, the rules and their integration are the new work.

| Who | Area |
|---|---|
| Sven | AI safety, AgentDoG integration, adversarial evaluation |
| Bhavik | Prolog policy engine (`invariant-policy/`), authorisation |
| Nolann | SyncHack integration, macOS app, synchronisation |

## Repository

```text
synchack/      SyncHack copy with the gate (synchack/INVARIANT.md); synchack/git/ for the git gate
macos/         macOS app (macos/build-app.sh)
policy/        draft Prolog decision service (policy/README.md)
invariant-policy/  Bhavik's policy engine
agentdog/      draft AgentDoG adapter (docs/agentdog-setup.md)
evaluation/    T01–T14 benchmark (evaluation/README.md)
landing/       static site, generated by landing/build-site.mjs
docs/          contracts, threat model, plan and test matrix (order-of-operations.txt)
```
