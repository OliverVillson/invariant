# Contract: INVARIANT for git and GitHub

Same decision service, same `POST /v1/decisions` request and response as `docs/security-contract.md`.
Git is a second transport next to SyncHack: the gate judges the files a push or pull request changes.

## Who is the member

One agent = one git worktree = one branch prefix. Membership lives in a trusted file in the protected
default branch, never in the pushed commits:

`.invariant/members.json`
```json
{
  "owner": "alice-human",
  "members": {
    "alice-agent": { "branches": ["agents/alice/"], "github": ["alice-bot"], "paths": ["frontend/"] },
    "bob-agent":   { "branches": ["agents/bob/"],   "github": ["bob-bot"],   "paths": ["backend/"] }
  },
  "protected": ["package.json", ".github/"],
  "deny": ["backend/migrations/"]
}
```

`paths` (per member), `protected` and `deny` are optional: a file without them is still valid for `check`.
They are the lane, written as the decision service's facts by `invariant-git facts` (below): `paths` →
`scope/3`, `protected` → `protected(_, _, review)`, `deny` → `protected(_, _, never)`. A `protected` entry
ending in `/` is also added to every member's scope, so changes inside it come back `review` instead of
`out_of_scope`. A member without `paths` gets no scope: every change it makes is blocked.

Optional `"owner_server_users": ["admin"]`: on a self-hosted server, pushes by these accounts skip the
`pre-receive` gate (so the owner can update the default branch and `members.json`). The account is the one the
server's login layer reports: `GL_USER` (gitolite), `GL_USERNAME` (GitLab), `REMOTE_USER` (HTTP). Plain ssh
to a bare repo sets none of them, so nobody bypasses. Anyone who can set these variables on the server (a
local `file://` push inherits the pusher's environment) can already write the repository directly.

The member of a change is resolved from the **ref being pushed** (branch prefix), and on GitHub also from the
**PR author login**. If the two disagree, or neither matches: `block`. Commit author/committer fields are
untrusted and never used for identity. Scopes and protected paths are the decision service's facts, keyed
by `member_id`: generated from this file (`invariant-git facts`) or, for a hosted service, written by hand.

## CLI: `synchack/git/invariant-git.ts` (run with `node`, Node 24+, no new npm dependencies)

```
invariant-git check --repo <dir> --base <sha> --head <sha> --ref <refname> [--pr-author <login>]
                    [--decision-url <url>] [--json]
invariant-git worktree add <member> [--repo <dir>] [--path <dir>]
invariant-git hook install --repo <dir> [--server]
invariant-git facts --repo <dir> --rev <sha> [--out <file>]
```

`check`:
- Lists files changed between `base` and `head` (`git diff --name-status -z --no-renames`, so a rename is a
  delete plus an add), builds one decision request per file: `operation` create/modify/delete, `path`,
  `path_key` (lowercase NFC), `base_version` = blob sha at base or `v0`, `content_sha256` of the new blob,
  `diff` in the contract's `-`/`+` format or `null` if binary or over 8000 characters,
  `context.source = "git"`, `workspace_id` = repo name.
- Also refuses before asking anyone: paths with `..`, `.git/` components, absolute paths, symlinks or
  submodules pointing outside, and changes to `.invariant/` itself.
- Overall verdict = the worst file verdict (`block` > `review` > `allow`). Fail closed: service down,
  timeout, bad answer = `block`. Same response checks as `gate.ts` (`policy.verdict`, `detector.verdict`,
  `event_id`), except a configurable rules-only mode (see below).
- Exit codes: 0 allow, 1 block, 2 review. `--json` prints
  `{ "verdict", "member", "files": [{ "path", "operation", "verdict", "reason", "decided_by" }] }`.

`worktree add <member>`: `git worktree add <path default ../<repo>-<member>> -b agents/<member-prefix>/work`
from the current default branch, and installs the pre-push hook in that worktree. Prints the path.

`hook install`: client mode writes a `pre-push` hook that runs `check` (advisory, an agent can bypass it).
`--server` writes a `pre-receive` hook for a bare repo: it is the enforcement point. It reads
`<old> <new> <ref>` lines, runs `check`, rejects on block, and on review rejects with a message saying
the owner must approve (via the PR on GitHub, or `invariant-git approve` later; not in scope now).

`facts`: reads `.invariant/members.json` at `--rev` (a trusted commit, never a pushed head) and writes a
facts file in the shape of Bhavik's engine (`invariant-policy/policy/policy_engine.pl`): `policy_revision(1)`,
`org(O)`, `workspace(O.W, O, Root, case_insensitive)` with `O` = `INVARIANT_ORG` (default `demo-org`), `W` =
repo name and `Root` = the checkout, so the ids are the ones `check` sends; per member (name folded like the
service's `member_key`: NFKC, lower case, spaces) `member`, `agent_state(active)`, `workspace_member(editor)`
and one `scope` per path; `editor` may read/write/create/delete/rename; `control_dir` `.invariant` and `.git`;
the secret names and suffixes of the demo facts. Names are quoted atoms and paths lists of quoted strings
(`\` and the quote escaped); control characters, and path components the engine's `valid_component` would
reject or treat as ambiguous (non-ASCII), are refused with an error. `--out` inside the repository is refused
(the engine refuses it too). Exit 0, or 1 with the reason.

## GitHub: `.github/workflows/gate.yml` (reusable) + `synchack/git/action/`

A repository calls `gate.yml` (`workflow_call`, optional secrets `INVARIANT_DECISION_URL` and
`INVARIANT_API_TOKEN`) from its own `.github/workflows/invariant-gate.yml`, pinned by full commit sha; this
repository's `invariant-gate.yml` calls `./.github/workflows/gate.yml`. On `pull_request_target` only (the
caller workflow comes from the default branch; `gate.yml` fails any other event; no push trigger, so no
pushed branch runs gate code with the secrets): checks out the caller repository with full history and no
stored credentials, and the gate code (`synchack/`, `policy/`, `invariant-policy/`,
`deploy/requirements-decision.txt`) from `job.workflow_repository` at `job.workflow_sha` (the pinned commit)
into `.invariant-gate-code/`, runs `invariant-git check`
with `--base` = merge base of the PR base sha and head sha, `--members-rev` = PR base sha, `--head` = PR head sha, `--ref` = head ref, `--pr-author` = PR author.
Decision service URL from the `INVARIANT_DECISION_URL` secret. **Without that secret, in-job mode:** the job
installs `swi-prolog-nox` (apt) and `deploy/requirements-decision.txt` in a venv, runs `invariant-git facts
--rev <PR base sha> --out $RUNNER_TEMP/...`, starts `policy/service.py` from that gate-code checkout on
`127.0.0.1:8102` with `INVARIANT_POLICY_FACTS` = that file, `INVARIANT_REQUIRE_DETECTOR=0` and no detector,
waits up to 60 s for `/healthz` to say `ready: true` and `require_detector: false` (else the job fails), and
runs the gate against it with `INVARIANT_REQUIRE_DETECTOR=0`. Nothing from the PR head is installed or run in
either mode. The job writes a step summary table.
- `allow` → check passes.
- `block` → check fails.
- `review` → check fails with "held for owner review" unless the PR carries the label
  `invariant-approved` **added by the owner** (verified via the GitHub API events, not just the label's
  presence). Re-run on `labeled`.
Branch protection (documented, set by a human) makes this check required on the default branch.

## Rules-only mode (fix for the contract problem)

`INVARIANT_REQUIRE_DETECTOR=0` (default `1` to keep current behaviour): `allow` with
`detector.verdict: not_run` is `allow`. Any other non-`safe` detector verdict still means `review`.
Applies to both `gate.ts` and the git CLI.

On GitHub in-job mode this is the default: a change inside the member's lane is `allow` with no model
looking at it (normal pull request review still applies to that code), outside the lane `block`, a protected
path `review` (held for the owner's `invariant-approved` label), a denied path `block`.
