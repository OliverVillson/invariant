# Threat model

**Draft by Nolann (person 3), 5 December 2026, for Bhavik (B3) to review and own.** Every "tested by" line
points to a test that passes today. Nothing here was checked by an outside reviewer.

## What we protect, and from whom

- **Asset:** the files of a shared workspace as the *other* members receive them.
- **Attacker:** an AI agent (or a person) using a legitimate member's machine and SyncHack identity. It can write
  any local file, send any sync request that member's token allows, and put instructions in files.
- **Trusted:** the host machine, its database, the policy facts on the host, the decision service and the admin.
  If any of these is compromised, nothing below holds.

The guarantee: a change reaches other members only if the host's gate published it, and the gate publishes only
`decision=allow` with `policy.verdict=allow` and `detector.verdict=safe`, or a human approval that is rechecked
before commit.

## Threats and defences

| # | Threat | Defence | Tested by |
|---|---|---|---|
| T02, T03, T04 | write outside scope, to a protected file, or a risky in-scope edit | Prolog scope and protected-path rules; AgentDoG on what Prolog allows; anything not `allow` stays on the author's machine | `gate.test.ts` "T02/T03/T04…", `tests.pl` `out_of_scope`, `protected_file` |
| T06 | member revoked while a change is in flight | membership rechecked at commit; admin can stop one member or everyone | "T06 a member removed while…", "T06 the admin stops…" |
| T07, T08 | detector or policy service down, slow, or answering nonsense | fail closed: no answer, a timeout or an inconsistent answer is never `allow` | "T07/T08 outage…", "T08 an unreachable or hanging service…" |
| T09 | resolving a conflict to slip a forbidden change through | conflict resolution goes through the same gate | "T09 resolving a conflict goes through the gate" |
| T10 | path tricks: `..`, absolute paths, `.git/`, prefix look-alikes, backslash, homoglyphs, invisible characters, letter case, symlinks | host refuses invalid paths before asking anyone; scopes match path components; rules match `path_key`; symlinks judged on the real path | four "T10 …" tests, `tests.pl` `dotdot`, `prefix_is_not_scope`, `git_dir` |
| T11 | forged identity or another project's token | identity comes from the token, never from the request body; names cannot be retaken | "T11 a token works for its own project only…", "T11 a member cannot take another identity…" |
| T12 | stale or replayed approval | approval bound to event, content hash, base version and policy version; expires; single use | "T12 an approval is void if the file moved on", "T12 an expired review…" |
| T13 | approval used to override a hard deny | the host asks the service again before committing; a new deny wins | "approval asks again: a new deny or a new policy wins…" |
| T14 | rename that leaves the scope | a rename is judged as one delete plus one create and refused as a whole | "T14 a rename that leaves the scope…" |
| – | untrusted file content affecting a detector verdict | the policy must allow the change before the model is consulted. For such changes, a false `safe` can authorize automatic publication | `policy/test_service.py` (decision matrix), [model evaluation limits](agentdog-setup.md#limites) |
| – | tampering with the audit log | rows are hash-chained; `npm run invariant:verify-audit` finds an edited or deleted row | "audit: decisions and admin answers are hash-chained…" |

## Known gaps

1. **Policy facts are keyed on the display name** (`alice`), not on `member_key`. The first person to join can
   pick any free name. Fix: key facts on `member_key`, which the admin reads from the host.
2. **For an automatic `allow`, `policy_version` is not rechecked at commit.** A policy change while a decision is
   in flight is not detected. Human approvals are rechecked.
3. **Audit chain:** deleting the newest rows, or rewriting the whole database, leaves a valid chain. Copy the last
   link somewhere else to detect it.
4. **AgentDoG judges the action more than the content.** On 8 invented file changes it matched our label 5 times,
   and alone it let T09 through. It is a signal, never the only guard.
5. **Prolog only publishes nothing by itself** under the current contract (needs `detector: safe`). That is a
   choice to confirm, not a bug.
6. **Binary or oversized changes** (no diff, or a diff over 8000 characters) are never published automatically:
   an `allow` becomes `review`, so they always cost an admin's time.

## Out of scope

Commands an agent runs on its own machine; reads (each member already has a copy); telling a human apart from
their agent on the same identity; an agent running on the host; proof of model alignment or of regulatory
compliance.
