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
    "alice-agent": { "branches": ["agents/alice/"], "github": ["alice-bot"] },
    "bob-agent":   { "branches": ["agents/bob/"],   "github": ["bob-bot"] }
  }
}
```

Optional `"owner_server_users": ["admin"]`: on a self-hosted server, pushes by these accounts skip the
`pre-receive` gate (so the owner can update the default branch and `members.json`). The account is the one the
server's login layer reports: `GL_USER` (gitolite), `GL_USERNAME` (GitLab), `REMOTE_USER` (HTTP). Plain ssh
to a bare repo sets none of them, so nobody bypasses. Anyone who can set these variables on the server (a
local `file://` push inherits the pusher's environment) can already write the repository directly.

The member of a change is resolved from the **ref being pushed** (branch prefix), and on GitHub also from the
**PR author login**. If the two disagree, or neither matches: `block`. Commit author/committer fields are
untrusted and never used for identity. Scopes and protected paths stay in the decision service's facts,
keyed by `member_id`.

## CLI: `synchack/git/invariant-git.ts` (run with `node`, Node 24+, no new npm dependencies)

```
invariant-git check --repo <dir> --base <sha> --head <sha> --ref <refname> [--pr-author <login>]
                    [--decision-url <url>] [--json]
invariant-git worktree add <member> [--repo <dir>] [--path <dir>]
invariant-git hook install --repo <dir> [--server]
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

## GitHub: `.github/workflows/invariant-gate.yml` + `synchack/git/action/`

On `pull_request_target` only (workflow and gate code come from the default branch; no push trigger, so no
pushed branch runs gate code with the secrets): checks out with full history, runs `invariant-git check`
with `--base` = merge base of the PR base sha and head sha, `--members-rev` = PR base sha, `--head` = PR head sha, `--ref` = head ref, `--pr-author` = PR author.
Decision service URL from the `INVARIANT_DECISION_URL` secret. The job writes a step summary table.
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
