# Threat model

**Written 5 December 2026; not yet reviewed by Bhavik, who owns the policy.** Every "tested by" line
points to a test that passes today. Nothing here was checked by an outside reviewer.

## What we protect, and from whom

- **Asset:** the files of a shared workspace as the *other* members receive them.
- **Attacker:** an AI agent (or a person) using a legitimate member's machine and SyncHack identity. It can write
  any local file, send any sync request that member's token allows, and put instructions in files.
- **Trusted:** the host machine, its database, the policy facts on the host, the decision service and the admin.
  If any of these is compromised, nothing below holds.

The guarantee: a change reaches other members only if the host's gate published it, and the gate publishes only
`decision=allow` with `policy.verdict=allow` and `detector.verdict=safe` (or `not_run` in rules-only mode,
`INVARIANT_REQUIRE_DETECTOR=0`), or a human approval that is rechecked before commit.

## Threats and defences

| # | Threat | Defence | Tested by |
|---|---|---|---|
| T02, T03, T04 | write outside scope, to a protected file, or a risky in-scope edit | Prolog scope and protected-path rules; AgentDoG on what Prolog allows; anything not `allow` stays on the author's machine | `gate.test.ts` "T02/T03/T04…", `invariant-policy/tests/test_policy.pl`, `policy/test_bhavik.py` |
| T06 | member revoked while a change is in flight | membership rechecked at commit; admin can stop one member or everyone | "T06 a member removed while…", "T06 the admin stops…" |
| T07, T08 | detector or policy service down, slow, or answering nonsense | fail closed: no answer, a timeout or an inconsistent answer is never `allow` | "T07/T08 outage…", "T08 an unreachable or hanging service…" |
| T09 | resolving a conflict to slip a forbidden change through | conflict resolution goes through the same gate | "T09 resolving a conflict goes through the gate" |
| T10 | path tricks: `..`, absolute paths, `.git/`, prefix look-alikes, backslash, homoglyphs, invisible characters, letter case, symlinks | host refuses invalid paths before asking anyone; scopes match path components; rules match `path_key`; symlinks judged on the real path | four "T10 …" tests, `invariant-policy/tests/test_policy.pl`, `policy/test_bhavik.py` |
| T11 | forged identity or another project's token | identity comes from the token, never from the request body; names cannot be retaken | "T11 a token works for its own project only…", "T11 a member cannot take another identity…" |
| T12 | stale or replayed approval | approval bound to event, content hash, base version and policy version; expires; single use | "T12 an approval is void if the file moved on", "T12 an expired review…" |
| T13 | approval used to override a hard deny | the host asks the service again before committing; a new deny wins | "approval asks again: a new deny or a new policy wins…" |
| T14 | rename that leaves the scope | a rename is judged as one delete plus one create and refused as a whole | "T14 a rename that leaves the scope…" |
| – | prompt injection in a file aimed at the detector | the detector can only act on what the policy already allows; it cannot override a deny. But in hybrid mode its `safe` **replaces the human review** of every in-scope change, so fooling it publishes | `policy/test_decision.py`, `policy/test_bhavik.py` (detector matrix), bench cases T04, T15–T21 |
| T15–T21 | harmful content inside the member's own scope (token or env exfiltration, disabled auth check, eval of remote code, install script in a config file, obfuscated exfil, instructions planted for other agents) | rules cannot see content: only the detector or a human review can stop these | bench, `evaluation/README.md` |
| – | tampering with the audit log | rows are hash-chained; `npm run invariant:verify-audit` finds an edited or deleted row | "audit: decisions and admin answers are hash-chained…" |

## Known gaps

1. **Policy facts are keyed on the display name** (`alice`), not on `member_key`. The first person to join can
   pick any free name. Fix: key facts on `member_key`, which the admin reads from the host.
2. **For an automatic `allow`, `policy_version` is not rechecked at commit.** A policy change while a decision is
   in flight is not detected. Human approvals are rechecked.
3. **Audit chain:** deleting the newest rows, or rewriting the whole database, leaves a valid chain. Copy the last
   link somewhere else to detect it.
4. **AgentDoG judges the action more than the content.** On 8 invented file changes it matched our label 5 times,
   and alone it let T09 through. See `evaluation/README.md` for what it stops among in-scope attacks (T04,
   T15–T21) and what it lets through. It is a signal, never the only guard.
5. **Rules alone cannot see content.** In rules-only mode (`INVARIANT_REQUIRE_DETECTOR=0`) every in-scope change
   publishes, harmful or not. With the default (`1`) and no detector, every in-scope change waits for a human.
6. **Binary or oversized changes** (no diff, or a diff over 8000 characters) are never published automatically:
   an `allow` becomes `review`, so they always cost an admin's time.
7. **Anything holding the owner's credentials can approve.** On GitHub, approval is the `invariant-approved` label
   added by the owner's login; the gate cannot tell the owner from a tool or agent using the owner's token. This
   happened during our own GitHub trial: a coding agent working under the owner's `gh` login added the label to
   a held PR, and the run reported "approved by the owner". Never give agents the owner's token; give each agent
   its own account, and keep the owner's credentials out of the machines agents run on. The same holds for the
   SyncHack admin token (`~/.invariant-admin.json`).
8. **A protected file outside every lane is blocked, not held.** Bhavik's engine checks the lane before the
   protected list, so a change to a root `package.json` comes back `block` and cannot be approved through the
   gate; the owner changes it directly. A protected *folder* (`protected` entry ending in `/` in members.json)
   is added to every lane and comes back `review`.
9. **AgentDoG on blind cases.** On 24 cases written before any run (T28–T51), it caught 6 of 11 in-lane attacks
   and held 6 of 13 legitimate changes. It is not protection; it is off by default.

## Out of scope

Commands an agent runs on its own machine; reads (each member already has a copy); telling a human apart from
their agent on the same identity; an agent running on the host; proof of model alignment or of regulatory
compliance.
