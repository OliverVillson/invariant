# INVARIANT for git and GitHub

The same decision service that judges SyncHack changes can judge what a branch or pull request changes.
Each AI agent works in its own git worktree on its own branch prefix (`agents/<name>/`). Before a change
reaches the default branch, `invariant-git check` asks the decision service about every changed file and
answers `allow`, `review` or `block`. The spec is [git-gate-contract.md](git-gate-contract.md).

## What it protects, and what it does not

It does:

- Stop a pull request from merging into the default branch when any file it changes is `block`ed, as long as
  the `invariant-gate` check is required there. The `invariant-approved` label cannot override a block.
- Hold a `review` until the owner approves. Approval is the `invariant-approved` label **added by the owner**
  named in `.invariant/members.json` on the base branch, checked with the GitHub issue events API (who added
  it, and when), not by the label's presence. Only the run started by the owner adding the label can pass,
  so a push after approval, or a force push, needs a new approval. To approve again, remove the label and
  add it back.
- Tie each change to a member through the branch prefix and the PR author login; if they disagree, `block`.
  Commit author fields are never used.
- Fail closed: decision service down, slow or answering nonsense, GitHub API errors, a missing
  `members.json`: the check fails.

It does not:

- **Client-side hooks are advisory.** The `pre-push` hook that `invariant-git worktree add` installs gives an
  agent early feedback, and any agent can skip it (`git push --no-verify`, or deleting the hook). The
  enforcement point is the required check on GitHub, or the `pre-receive` hook on a self-hosted server.
- **A repository admin can bypass branch protection** (merge anyway, turn the rule off, push directly).
  Turn on "Do not allow bypassing the above settings" and keep agents' tokens below admin, but the owner of
  the repository can always undo it.
- Protect branches other than the protected default branch. Agents can push what they like to their
  `agents/**` branches; they are judged when a pull request opens from them.
- Judge what a file *does* once merged. It judges each changed file against the policy and the detector;
  scopes and protected paths are whatever the decision service's facts say.
- Protect secrets from an agent with write access. Any workflow file on any pushed branch runs with the
  repository's secrets (see hardening below).

### Why the workflow uses `pull_request_target`

With `pull_request`, GitHub runs the workflow file and the gate code as they are **in the pull request**,
so an agent could edit `.github/workflows/invariant-gate.yml` or `synchack/git/` to always pass.
`pull_request_target` runs both from the repository's **default branch**, whatever the PR's base branch is
(so the gate only exists for a repo once it is on the default branch). The PR's commits are fetched only as
git objects and diffed; nothing from the PR is checked out, installed or executed. Keep it that way if you
edit the workflow: never check out the PR head and run code from it in this job. Membership is still read
from the PR's base branch tip (`--members-rev`).

**Public repositories:** since 2 December 2026 GitHub blocks `pull_request_target` on public repositories
unless an Actions policy allows it; without one every PR gets a `startup_failure` instead of a verdict
(tested on a fork). Add a policy (Settings > Actions > Policies) that allows the `pull_request_target`
event for `.github/workflows/invariant-gate.yml` only. Private repositories are not affected.

## Setup in 5 steps

### 1. Write `.invariant/members.json` on the default branch

```json
{
  "owner": "alice-human",
  "members": {
    "alice-agent": { "branches": ["agents/alice/"], "github": ["alice-bot"] },
    "bob-agent":   { "branches": ["agents/bob/"],   "github": ["bob-bot"] }
  }
}
```

`owner` is the GitHub login allowed to approve reviews. Each member's `branches` are the ref prefixes it may
push and `github` the logins that may author its pull requests. The gate always reads this file from the
base branch, and a pull request that changes anything under `.invariant/` is refused, so an agent cannot
make itself owner. Commit it and protect the branch (step 3) before agents start.

### 2. Give the workflow the decision service

Run the decision service where the workflow can reach it: [`deploy/README.md`](../deploy/README.md) has the
containers (decision service, AgentDoG adapter on an internal network), the token, HTTPS with Caddy, the
rules-only option without the adapter, and the self-hosted runner alternative.

In the repository's **Settings > Secrets and variables > Actions**, add:

- `INVARIANT_DECISION_URL`: the decision service, e.g. `https://invariant.example.com` (it must be reachable
  from GitHub's runners over HTTPS, or use a self-hosted runner next to it).
- `INVARIANT_API_TOKEN`: the service's bearer token. The deployed service (`INVARIANT_REQUIRE_TOKEN=1`)
  refuses every request without it.

Without the URL the check fails closed: every pull request is blocked.

### 3. Protect the default branch with the check required

**Settings > Branches** (or **Rules > Rulesets**) for the default branch:

- Require a pull request before merging.
- Require status checks to pass, and add **`invariant-gate`** (it appears after the workflow has run once).
- Do not allow bypassing the above settings; restrict who can push to the branch.
- Create the label `invariant-approved` and give agents' accounts at most write access (not admin, not
  maintain).

Hardening (recommended): an agent with write access can push a branch with its *own* workflow that reports a
check named `invariant-gate`. Where available, use a ruleset with **Require workflows to pass before
merging** pointing at `.github/workflows/invariant-gate.yml` on the default branch, so only this workflow
counts. Put the two secrets in an environment restricted to the default branch if you need to keep them
away from agents' branches.

### 4. One worktree per agent

```sh
cd synchack
node git/invariant-git.ts worktree add alice-agent --repo ..
```

It creates `../<repo>-alice-agent` on a new branch `agents/alice/work` from the default branch, installs the
advisory `pre-push` hook there, and prints the path. Point that agent at that folder; it opens pull requests
from its branch, authored by its own GitHub login.

### 5. Self-hosted git: the server-side hook

Without GitHub, the enforcement point is a `pre-receive` hook in the bare repository everyone pushes to:

```sh
node synchack/git/invariant-git.ts hook install --repo /srv/git/app.git --server
```

It runs `check` on every pushed ref, rejects the push on `block`, and on `review` rejects it with a message
saying the owner must approve. Set `INVARIANT_DECISION_URL` (and `INVARIANT_API_TOKEN`) in the environment
of the git server process. Agents must not have shell access to the server, or they can remove the hook.

## Reading the result

The workflow's run page shows a summary: the overall verdict, the member, the ref, the PR author, the owner
approval status, and one row per file with its verdict, what decided it and why. Exit codes of the CLI:
0 allow, 1 block, 2 review.

## Files

- `.github/workflows/invariant-gate.yml`: the workflow.
- `synchack/git/action/run.ts`: what the workflow runs; `gate.ts` holds the logic, `gate.test.ts` its tests
  (`cd synchack && node --test git/action/`).
- `synchack/git/invariant-git.ts`: the CLI (`check`, `worktree add`, `hook install`).
