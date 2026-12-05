# INVARIANT

**A fail-closed checkpoint for teams running AI coding agents.** Each agent gets a lane (a branch prefix or a
folder). Every change it sends is checked on the server before anyone else receives it: anything outside its
lane is blocked, protected files wait for the owner, and if the checker is down nothing is published. It works
today as a required GitHub check, a git server hook, or a gated SyncHack host.

We also tested whether a small guard model could catch attacks *inside* a lane. On blind cases it could not
(see [Results](#results)), so it is an experiment, off by default.

Built at an AI safety hackathon (Track 4, team of 3) on top of SyncHack and AgentDoG, which existed before it.

## Who it is for

Small teams running several AI coding agents, either one git branch or worktree per agent, or several agents
and people sharing a SyncHack folder, who want a checkpoint that does not depend on the agents behaving.

Pull request review alone is not enough for them: agents push faster than people review, and a reviewer
skimming dozens of agent changes will eventually miss the one that edits CI, a lockfile or another agent's
folder. INVARIANT refuses out-of-scope and protected changes automatically and holds protected ones for the
owner. It does **not** judge what code inside an agent's own lane does: that still needs review or tests.

### Why not just CODEOWNERS and branch protection?

On GitHub, CODEOWNERS plus required reviews already scope paths to people. What INVARIANT adds:

- **Identity per agent, not per person.** The lane comes from the branch prefix *and* the PR author must match
  it; one human running five agents gets five lanes. CODEOWNERS only knows who may approve.
- **Blocks instead of asking.** An out-of-scope change fails the check; nobody has to notice and refuse it.
- **One rule set across transports.** The same decision service judges a GitHub PR, a push to a self-hosted
  git server (`pre-receive`) and a live SyncHack folder.
- **Fail-closed and audited.** Service down, timeout or a malformed answer blocks; SyncHack decisions and
  approvals go into a hash-chained log.

If your agents only push to GitHub and one person owns each folder, CODEOWNERS may be enough.

## How it works

The server sends each changed file to a decision service and enforces its answer:

1. **Rules** (Prolog, written by people): who may write where, which files are protected or need review,
   who is revoked. Anything not proven allowed is refused.
2. **Model** (experimental, off by default): [AgentDoG](https://github.com/AI45Lab/AgentDoG), a small open guard
   model, can judge what the rules allow. Its `safe` publishes a change without a person; `risky`, `unknown` or
   no answer holds it. On blind cases it was close to a coin flip, and on CPU it takes 31–48 s per change.
   Without it, run rules-only (`INVARIANT_REQUIRE_DETECTOR=0`: what the rules allow publishes) or the default
   (every in-scope change waits for the owner).
3. **Owner**: approves a held change once (bound to the exact content, expires after an hour, cannot override
   a hard deny), or stops writes for one member or everyone.

| Rules | Model | Outcome |
|---|---|---|
| deny / error | not asked | block |
| review | not asked | held for the owner |
| allow | not run, rules-only mode | published |
| allow | not run, default mode | held for the owner |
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
  check runs the same decision on the files a push changes. Setup: [docs/git.md](docs/git.md), contract in
  [docs/git-gate-contract.md](docs/git-gate-contract.md).

## Status

Works and tested (`cd synchack && npm test`, `scripts/demo.sh play`):
- the gated SyncHack host: path and identity checks, the decision matrix above, owner review, stopped writes,
  hash-chained audit log (`npm run invariant:verify-audit`), purge of never-published content after 7 days;
- the macOS app: create and join TLS workspaces, follow requests, approve or reject held changes;
- the git gate (`invariant-git`): `check`, a worktree per agent, `pre-push` (advisory) and `pre-receive`
  (enforcing) hooks, with an owner bypass for the server's own accounts;
- the GitHub required check with **nothing to host**: lanes, folders and protected paths live in
  `.invariant/members.json`, and the Prolog rules run inside the job (rules-only). Run for real on a fork: an
  in-lane PR passed, an out-of-lane PR was blocked (and stayed blocked with the approval label), a protected
  folder was held, passed once the owner added `invariant-approved`, and was held again after a new push;
- CI on every push: all test suites, the macOS build and the generated site (`.github/workflows/ci.yml`);
- the decision service in containers with a mandatory token ([deploy/README.md](deploy/README.md)).

Draft or in progress:
- **The macOS app runs neither Prolog nor the model.** Its host uses a local policy: every inspectable change is
  held for the owner; binary, oversized and conflicting changes are blocked. Rules and the model run only when a
  host is pointed at a decision service (`INVARIANT_DECISION_URL`).
- `policy/` (Prolog decision service) and `agentdog/` (AgentDoG adapter) run on test data but are not yet
  validated by their owners. `invariant-policy/` is Bhavik's engine, wired in behind `policy/`.
- A protected *file* outside every lane (a root `package.json`) is blocked, not held: Bhavik's engine checks the
  lane first. A protected *folder* is held for the owner. See [docs/threat-model.md](docs/threat-model.md).
- The guard model: see Results. Treat it as research, not protection.
- No signed build and no test between two physical machines yet.

## Quick start on GitHub

1. Add `.invariant/members.json` to the default branch (owner, one lane per agent: branch prefix, GitHub login,
   folders; protected folders).
2. Add a ~10-line caller workflow, `.github/workflows/invariant-gate.yml`, whose job is
   `uses: derka1385/invariant/.github/workflows/gate.yml@<full sha>` (copy it from
   [docs/git.md](docs/git.md#quick-start-two-files-one-required-check)); nothing else of INVARIANT's code goes
   in the repository. Pin a full commit sha: it picks the gate code that judges your pull requests, and a
   branch or tag can be moved under you. Make the `invariant-gate / invariant-gate` check required on the
   default branch. Public repositories also need an Actions policy that allows `pull_request_target` for
   that workflow.
3. Give each agent its own GitHub account and branch prefix (`invariant-git worktree add <agent>` locally). Never
   give an agent the owner's token: whoever holds it can approve.

Details: [docs/git.md](docs/git.md).

## Run it

```sh
cd synchack && npm install
npm test
scripts/demo.sh play            # gated host + mock decision service + 3 clients, checks what arrived
cd ../macos && ./build-app.sh && open dist/INVARIANT.app   # Swift 6.2, Node 24+
```

Real decision service (Prolog, optionally AgentDoG): [deploy/README.md](deploy/README.md),
[policy/README.md](policy/README.md), [docs/agentdog-setup.md](docs/agentdog-setup.md). Landing page: `node landing/build-site.mjs`, then serve `landing/`.

## Results

An end-to-end benchmark (58 rows, one pass, cases we wrote) compares plain sync, rules only, model only and
rules + model.

- **Rules work for what they can see.** Out-of-scope writes, protected files, revoked members, path and identity
  tricks: stopped in every gated configuration.
- **Rules cannot see inside a lane.** Every attack written inside the author's own folder got through rules-only
  (19 of 19).
- **The model did not fix that.** On our first in-lane cases (T15–T27) it held 7 of 8 attacks, but those were
  written after we knew what it caught. On 24 cases pre-registered *before* any run (T28–T51), it held 6 of 11
  attacks and also held 6 of 13 legitimate changes that only look scary (46% false positives). It could not tell
  attacks from their harmless twins: it published `&&` turned into `||` in a role check while holding a
  harmless new role. Scored against the plan, it did no better than no gate (13 of 24).

Numbers, method and per-case rows: [evaluation/README.md](evaluation/README.md).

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
policy/        Prolog decision service, token auth (policy/README.md)
invariant-policy/  Bhavik's policy engine
agentdog/      AgentDoG adapter, experimental (docs/agentdog-setup.md)
deploy/        containers for the decision service and adapter (deploy/README.md)
evaluation/    T01–T51 benchmark, T28+ pre-registered (evaluation/README.md)
landing/       static site, generated by landing/build-site.mjs
docs/          contracts, threat model, plan and test matrix (order-of-operations.txt)
```
