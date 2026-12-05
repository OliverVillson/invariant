# INVARIANT for git and GitHub

The same decision service that judges SyncHack changes can judge what a branch or pull request changes.
Each AI agent works in its own git worktree on its own branch prefix (`agents/<name>/`). Before a change
reaches the default branch, `invariant-git check` asks the decision service about every changed file and
answers `allow`, `review` or `block`. The spec is [git-gate-contract.md](git-gate-contract.md).

## What it protects, and what it does not

It does:

- Stop a pull request from merging into the default branch when any file it changes is `block`ed, as long as
  the `invariant-gate / invariant-gate` check is required there. The `invariant-approved` label cannot override a block.
- Hold a `review` until the owner approves. Approval is the `invariant-approved` label **added by the owner**
  named in `.invariant/members.json` on the base branch, checked with the GitHub issue events API (who added
  it, and when), not by the label's presence. Only the run started by the owner adding the label can pass,
  so a push after approval, or a force push, needs a new approval. To approve again, remove the label and
  add it back.
- Tie each change to a member through the branch prefix and the PR author login; if they disagree, `block`.
  Commit author fields are never used.
- Fail closed: decision service down, slow or answering nonsense, SWI-Prolog failing to install in the job,
  GitHub API errors, a missing or invalid `members.json`: the check fails.

It does not:

- **Client-side hooks are advisory.** The `pre-push` hook that `invariant-git worktree add` installs gives an
  agent early feedback, and any agent can skip it (`git push --no-verify`, or deleting the hook). The
  enforcement point is the required check on GitHub, or the `pre-receive` hook on a self-hosted server.
- **A repository admin can bypass branch protection** (merge anyway, turn the rule off, push directly).
  Turn on "Do not allow bypassing the above settings" and keep agents' tokens below admin, but the owner of
  the repository can always undo it.
- Protect branches other than the protected default branch. Agents can push what they like to their
  `agents/**` branches; they are judged when a pull request opens from them.
- Judge what a file *does* once merged. It judges each changed file against the lanes and, with a hosted
  service, the detector. In the default in-job mode there is no detector: inside its lane an agent's code
  passes, so keep normal pull request review for it.
- Protect secrets from an agent with write access. Any workflow file on any pushed branch runs with the
  repository's secrets (see hardening below).

### Why the workflow uses `pull_request_target`

With `pull_request`, GitHub runs the workflow file as it is **in the pull request**, so an agent could edit
`.github/workflows/invariant-gate.yml` to always pass (or to call a different gate).
`pull_request_target` runs it from the repository's **default branch**, whatever the PR's base branch is
(so the gate only exists for a repo once it is on the default branch). The reusable
`.github/workflows/gate.yml` refuses any other event. The PR's commits are fetched only as git objects and
diffed; nothing from the PR is checked out, installed or executed. Keep it that way if you edit the
workflow: never check out the PR head and run code from it in this job. Membership and lanes are still read
from the PR's base branch tip (`--members-rev`, and `facts --rev` for the in-job service).

The gate code itself (`synchack/`, and `policy/` + `invariant-policy/` for the in-job service) is not in
your repository: `gate.yml` checks it out from the repository and commit that define `gate.yml`, read from
`job.workflow_repository` and `job.workflow_sha` (for a job in a reusable workflow these name the called
workflow; `github.workflow_*` would name your caller). That is exactly the commit you pinned in `uses:`.
It goes in `.invariant-gate-code/` under the workspace, next to your checkout, which stays at the workspace
root without stored credentials (the two steps that fetch the PR's commits get the job's read-only token
through the environment).

**Public repositories:** since 2 December 2026 GitHub blocks `pull_request_target` on public repositories
unless an Actions policy allows it; without one every PR gets a `startup_failure` instead of a verdict
(tested on a fork). Add a policy (Settings > Actions > Policies) that allows the `pull_request_target`
event for your caller file `.github/workflows/invariant-gate.yml` only (the reusable `gate.yml` it calls
needs no entry: tested on a fork on 5 December 2026). Private repositories are not affected.

## Quick start: two files, one required check

No server to run, nothing of INVARIANT's code to copy. Without the `INVARIANT_DECISION_URL` secret, the workflow starts the decision service
**inside the GitHub job**, in rules-only mode: it installs SWI-Prolog and the service's pinned Python
packages, turns `.invariant/members.json` into Prolog facts, and asks that service about every changed file.

1. **Write `.invariant/members.json` on the default branch** (one lane per agent, below).
2. **Add this caller workflow as `.github/workflows/invariant-gate.yml` on the default branch** (the
   workflow runs from there). Replace `<full sha>` with a full 40-character commit of `derka1385/invariant`:

   ```yaml
   name: invariant-gate
   on:
     pull_request_target:
       types: [opened, synchronize, reopened, labeled, unlabeled]
   permissions:
     contents: read
     pull-requests: read
     issues: read
   jobs:
     invariant-gate:
       uses: derka1385/invariant/.github/workflows/gate.yml@<full sha>
       secrets: inherit   # optional INVARIANT_DECISION_URL / INVARIANT_API_TOKEN; none = rules only, in the job
   ```

   **Pin a full commit sha, not a branch or tag.** The sha decides which gate code judges your pull
   requests: the workflow checks out INVARIANT's code at exactly that commit. With `@main` (or a tag, which
   can be moved) whoever can push to `derka1385/invariant` changes your gate, and its verdicts, without a
   change in your repository; a sha cannot be moved, and upgrading becomes a reviewed one-line change.
   Do not add `on: pull_request` or `push`: the gate refuses them (above).
3. **Make `invariant-gate / invariant-gate` a required check** (caller job / gate job: that is how GitHub
   names a check from a reusable workflow) and create the `invariant-approved` label
   ("Protect the default branch" below).
   Public repository: add the Actions policy for `pull_request_target` (above).

That is all. A run takes under a minute (about 25 s of it installing SWI-Prolog 9.2.9 from apt and the Python packages). Tested on a
fork on 5 December 2026 with no secret set: an in-lane edit passed, an out-of-lane edit and a protected file
outside the lane were blocked (`out_of_scope`), and a change in a protected folder was held for review, then
passed once the owner added the label. The reusable form was tested the same day on a fork whose default
branch held only `.invariant/members.json` and the caller above (pinned by full path and sha): in-lane
passed, out-of-lane blocked (`out_of_scope`), protected folder held for review (`protected_file`).

### What rules-only mode decides, on GitHub

- A change **inside the member's lane** (`paths`) is `allow`: the check passes. No model looks at the
  content (there is no detector in the job), so **normal pull request review still applies** to code inside
  a lane: the gate keeps agents in their folders, it does not judge what their code does.
- A change **outside the lane** is `block`: the check fails and no label can override it.
- A change to a **protected** path is `review`: the check fails with "held for owner review" until the owner
  adds the `invariant-approved` label (see "What it protects").
- A **denied** path is `block`, inside a lane too.
- `.invariant/`, `.git/` and secret-looking files (`.env`, `*.pem`, `*.key`, ...) are always `block`.

### `.invariant/members.json`: the lanes

```json
{
  "owner": "alice-human",
  "members": {
    "alice-agent": { "branches": ["agents/alice/"], "github": ["alice-bot"], "paths": ["frontend/"] },
    "bob-agent":   { "branches": ["agents/bob/"],   "github": ["bob-bot"],   "paths": ["backend/", "shared/"] }
  },
  "protected": ["package.json", "frontend/package.json", ".github/"],
  "deny": ["backend/migrations/"]
}
```

- `owner`: the GitHub login allowed to approve reviews.
- `branches`: the ref prefixes the member may push; `github`: the logins that may author its pull requests.
- `paths`: the member's lane, folders relative to the repository root (`"/"` = the whole repository).
  Matching is by whole path component (`frontend/` never matches `frontend-old/`) and case-insensitive.
  A member without `paths` can change nothing.
- `protected`: paths whose changes need the owner's approval. A path ending in `/` is a folder: every member
  may propose changes inside it, all held for review. A path without `/` (a file) is held for review when it
  is inside the member's lane; outside every lane it stays `block` (the engine checks the lane first and
  cannot open a single file without opening its folder). So protect `frontend/package.json` for alice, and
  leave the root `package.json` to the owner.
- `deny`: paths no member may change, approval or not. Useful inside lanes (outside a lane it is already a
  block).
- Member names, paths and logins are data: `invariant-git facts` writes them as quoted Prolog atoms and
  strings and refuses control characters and paths the engine would reject (`..`, absolute, `C:`, trailing
  dots, non-ASCII, ...). The service's member ids allow `[A-Za-z0-9_.-]` only: keep names to that.

The gate always reads this file from the PR's **base** commit, never from the pull request, and a pull
request that changes anything under `.invariant/` is refused, so an agent cannot widen its lane or make
itself owner. To see the facts it produces:

```sh
cd synchack
node git/invariant-git.ts facts --repo .. --rev origin/main --out /tmp/invariant-facts.pl
```

The facts file must be outside the repository (the engine refuses one inside a workspace). Its ids are the
ones `check` sends: `org_id` = `INVARIANT_ORG` (default `demo-org`), `workspace_id` = the repository's folder
name.

## Setup with a hosted decision service (optional)

Use this when you want the AgentDoG detector, or one service for several repositories.

### 1. Write `.invariant/members.json` on the default branch

As above. The hosted service does not read `paths`/`protected`/`deny` from it: write its facts with
`invariant-git facts` and start it with `INVARIANT_POLICY_FACTS` pointing at them (`policy/README.md`).
Commit it and protect the branch (below) before agents start.

### 2. Give the workflow the decision service

Run the decision service where the workflow can reach it: [`deploy/README.md`](../deploy/README.md) has the
containers (decision service, AgentDoG adapter on an internal network), the token, HTTPS with Caddy, the
rules-only option without the adapter, and the self-hosted runner alternative.

In the repository's **Settings > Secrets and variables > Actions**, add:

- `INVARIANT_DECISION_URL`: the decision service, e.g. `https://invariant.example.com` (it must be reachable
  from GitHub's runners over HTTPS, or use a self-hosted runner next to it).
- `INVARIANT_API_TOKEN`: the service's bearer token. The deployed service (`INVARIANT_REQUIRE_TOKEN=1`)
  refuses every request without it.

With the URL set, the workflow uses it and runs nothing in the job; a service that is down, slow or answers
nonsense fails the check. Without the URL, the in-job mode above.

## Protect the default branch with the check required

**Settings > Branches** (or **Rules > Rulesets**) for the default branch:

- Require a pull request before merging.
- Require status checks to pass, and add **`invariant-gate / invariant-gate`** (it appears after the workflow
  has run once).
- Do not allow bypassing the above settings; restrict who can push to the branch.
- Create the label `invariant-approved` and give agents' accounts at most write access (not admin, not
  maintain).

Hardening (recommended): an agent with write access can push a branch with its *own* workflow that reports a
check named `invariant-gate / invariant-gate`. Where available, use a ruleset with **Require workflows to pass before
merging** pointing at `.github/workflows/invariant-gate.yml` on the default branch, so only this workflow
counts. With a hosted service, put the two secrets in an environment restricted to the default branch if you need
to keep them away from agents' branches (the in-job mode has no secret to leak).

## One worktree per agent

```sh
cd synchack
node git/invariant-git.ts worktree add alice-agent --repo ..
```

It creates `../<repo>-alice-agent` on a new branch `agents/alice/work` from the default branch, installs the
advisory `pre-push` hook there, and prints the path. Point that agent at that folder; it opens pull requests
from its branch, authored by its own GitHub login.

## Self-hosted git: the server-side hook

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

- `.github/workflows/gate.yml`: the reusable gate workflow (`workflow_call`) other repositories call.
- `.github/workflows/invariant-gate.yml`: this repository's caller of it (`uses: ./.github/workflows/gate.yml`).
- `synchack/git/action/run.ts`: what the workflow runs; `gate.ts` holds the logic, `gate.test.ts` its tests
  (`cd synchack && node --test "git/action/*.test.ts"`).
- `synchack/git/invariant-git.ts`: the CLI (`check`, `worktree add`, `hook install`, `facts`);
  `synchack/git/facts.ts` turns members.json into the engine's facts (tests in `synchack/test/git.test.ts`).
- `policy/service.py` + `invariant-policy/policy/`: the decision service and Bhavik's Prolog engine, run in
  the job (`INVARIANT_POLICY_FACTS`, `INVARIANT_REQUIRE_DETECTOR=0`) or hosted.
