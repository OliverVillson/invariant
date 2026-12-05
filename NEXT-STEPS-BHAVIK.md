# Next steps for Bhavik (person 2: Prolog policy and decision API)

From Nolann, 5 December 2026. Nolann covers persons 1 and 3 in the meantime. You own `policy/` and
`docs/threat-model.md`. Everything below is in this shared folder.

This handoff records the state before Bhavik's engine was integrated. The decision service now uses his
engine by default. See [the current policy guide](policy/README.md) for both engine configurations.

## Where we are

- The project is **Track 4, INVARIANT × SyncHack** (plan: `docs/order-of-operations.txt`). Your note from last
  night (`WHATS_DONE_AND_NEEDED.md`, the coffee shop for Track 2) is a different project: please drop it.
- The host gate, the macOS Security Center, the AgentDoG adapter and the benchmark all work.
- **Your part exists only as a draft written by Nolann** in `policy/`: Prolog rules (25 tests pass), the
  FastAPI service, and its tests. It is yours: change it or replace it, but keep the contract.
- No GPU is needed for your part. Prolog answers in under 1 ms.

## 1. Run the draft on your laptop (30 min)

Windows: install SWI-Prolog from swi-prolog.org (tick "add to PATH") and Python 3.11+.

```
cd policy
py -m venv .venv
.venv\Scripts\pip install fastapi uvicorn httpx
swipl -g run_tests -t halt prolog/tests.pl
.venv\Scripts\python test_service.py
.venv\Scripts\uvicorn service:app --host 127.0.0.1 --port 8102
```

All tests must pass. Read `policy/README.md` (rules in order, decision table) and `docs/security-contract.md`
(the exact fields the host sends and expects).

## 2. Fix known gap #1: key the facts on `member_key` (1–2 h)

Today the facts say `alice`, which is the name a member picks when joining: the first person to join can take
it. The host now sends `member_key` (`mk_…`, assigned by the host, cannot be chosen). Change
`prolog/facts/demo.pl` and `policy.pl` so membership, role, scope and revocation are matched on `member_key`,
with `member_id` kept for display only. Missing or unknown `member_key` must give `deny`. Add tests.

## 3. Decide one rule with Nolann (10 min, message him)

**Prolog alone publishes nothing**: with no detector, an allowed change goes to review. Keep that (safer, slower
demo) or let Prolog `allow` publish when no detector is configured? Your call, then tell Nolann so the host
contract matches.

## 4. Own the threat model (B3, 1–2 h)

`docs/threat-model.md` is a draft: each threat, its defence and the test that proves it. Check every line,
fix what is wrong, add what is missing. Then add Prolog tests for the B3 cases not yet covered, for example
policy change during review, unicode look-alike scope names, very long paths.

## 5. Check against the host

Send Nolann the URL of your running service, or run it yourself if you have Node 26:

```
cd synchack
npm run invariant:check-service http://127.0.0.1:8102
```

Every line must say OK.

## Rules

- Invented data only: no real names, files or keys from the team.
- Unknown, error or timeout is never `allow`. The detector can only turn `allow` into `review`.
- When you change the API or the facts format, post it to the team before pushing.
- When you finish a step, add one line at the bottom of this file: what you did and what is next.

## Log

- 2026-12-05 Nolann: file created.
- 2026-12-05 Nolann: your engine (`invariant-policy/`) now runs behind `policy/service.py` by default; tests:
  your 50 + 10 pass, `policy/test_bhavik.py` passes, `invariant:check-service` all OK. How requests are
  translated for your engine: `policy/README.md`, section "Moteur". Demo facts in your format:
  `policy/prolog/facts/demo-bhavik.pl`. For step 2, `INVARIANT_AGENT_FIELD=member_key` already sends the host's
  `mk_…` id as `agent`: only the facts need the keys. Your `INTERFACE.md` waits for "Sven's canonicalizer": the
  host gate does that job (it refuses `..`, symlinks out and ambiguous paths before asking you), so
  `symlink` and `ambiguous` always arrive `false`.
