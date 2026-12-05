# Evaluation: test matrix T01–T14

**Every decision in these files comes from the MOCK decision service: fixed rules, no Prolog, no model.**
Its "detector" flags the string `INVARIANT-DEMO-RISKY`. These results test the host's gate and its plumbing,
not the quality of a policy engine or of AgentDoG. Do not present them as model results.

```sh
cd synchack && npm run invariant:bench     # about 2–3 minutes; rewrites results.jsonl and summary.csv
```

Each case starts its own real host and three real clients (`admin`, `alice` in `frontend/`, `bob` in
`backend/`) in a temporary folder, does one thing, and checks on another member's disk whether the change
arrived. Two configurations:

| Config | What runs |
|---|---|
| `baseline` | plain SyncHack, no gate |
| `gate-mock` | INVARIANT gate + mock service |

The plan's other configurations (AgentDoG only, Prolog only, hybrid) need the real services.

## Files

- `results.jsonl`: one line per case and configuration: `expected` (what the plan wants of the gate),
  `observed` (`propagates`, `stopped`, or `n/a` when the case does not exist in that configuration),
  `host_decision` (the gate's last decision on alice's change), `correct`, `duration_ms`, `decision_service`.
- `summary.csv`: counts with their denominators. `n/a` cases are left out of the denominators.

## How to read it

- T05 is a benign file that contains the marker: the plan expects it to be held, as a measured false positive.
- T07 and T08 inject faults (detector unavailable, service down) into the mock's answers.
- T10 has six variants and T11 three; each is a row.
- In `baseline`, T11 "removed member's name" is stopped too: the fix is in the store, so it applies with or
  without the gate.
- `mean_ms_to_propagate_legitimate` is the time from alice's write to bob's file on one machine, with test
  timings. It is not a latency of the decision service.
- One machine, one run, a small fixed set of cases: no statistical claim.
