# policy/: decision API on Bhavik's Prolog engine

`service.py` is the decision API (`POST /v1/decisions`, `GET /healthz`, `GET /v1/scopes`) of the contract in
`docs/security-contract.md`. The policy is **Bhavik's engine** (`../invariant-policy/policy/`, through its
`PolicyEngine`), on the demo facts `prolog/facts/demo-bhavik.pl`. There is no other engine: the earlier draft
(a Prolog policy, its tests and worker, and their Python test) was deleted on 5 December.
All the data in the facts is invented.

| The server sends | What Bhavik's engine receives |
|---|---|
| `member_id` (lower-cased), or `member_key` if `INVARIANT_AGENT_FIELD=member_key` | `agent` |
| `org_id` + `workspace_id` | `workspace` = `"<org>.<workspace>"`: another organisation gives an unknown workspace, so a deny |
| `create` / `modify` / `delete` | `create` / `write` / `delete` (a rename arrives as a delete plus a create) |
| `path_key` | `components` = `path_key` split on `/`; `symlink` and `ambiguous` are `false`, because the server has already refused those cases (T10) |
| its answer `allow` / `review_required` / `deny` | `policy.verdict` `allow` / `review` / `deny`, with its reasons in `rule_ids` |

`engine_error`, `engine_timeout` and `no_policy_loaded` become `policy.verdict: error`, so `block`.
`/v1/scopes` reads the `scope/3` facts from the file, for display only. The API also checks that `path_key`
is `path` lower-cased: a mismatch is denied (`path.key_mismatch`).

## Run

```sh
cd policy
python3 -m venv .venv && .venv/bin/pip install fastapi uvicorn httpx
(cd ../invariant-policy && swipl -g run_tests -t halt tests/test_policy.pl)   # engine: 50 tests (SWI-Prolog 11.0.1 and 9.2.9: OK)
.venv/bin/python test_bhavik.py                      # API on Bhavik's engine (SWI-Prolog required)
.venv/bin/python test_decision.py                    # decision matrix, policy stubbed (no SWI-Prolog needed)
.venv/bin/python test_auth.py                        # bearer token, INVARIANT_REQUIRE_TOKEN (SWI-Prolog required)
.venv/bin/uvicorn service:app --host 127.0.0.1 --port 8102
cd ../synchack && npm run invariant:check-service http://127.0.0.1:8102
```

To run it on a server, in containers, with the token required: [`deploy/README.md`](../deploy/README.md).

Variables: `INVARIANT_POLICY_FACTS` (facts file), `INVARIANT_AGENT_FIELD`, `INVARIANT_DETECTOR_URL`
(AgentDoG adapter, for example `http://127.0.0.1:8101`), `INVARIANT_DETECTOR_TIMEOUT` (10 s),
`INVARIANT_API_TOKEN` (optional token), `INVARIANT_REQUIRE_TOKEN` (see below), `INVARIANT_REQUIRE_DETECTOR`
(see below), `INVARIANT_POLICY=off` (benchmark only).

## Token

With `INVARIANT_API_TOKEN` set, `POST /v1/decisions` and `GET /v1/scopes` need `Authorization: Bearer <token>`
(compared in constant time); `/healthz` stays open.

With `INVARIANT_REQUIRE_TOKEN=1` (set in the container image, `deploy/`), the token is mandatory:

- the service refuses to start without `INVARIANT_API_TOKEN`, or with one shorter than 32 characters
  (`openssl rand -hex 32`);
- every route needs it; a request without it gets `401` before its body is even validated;
- `/healthz` without the token answers only `{"ok": true}` (enough for a liveness probe); the engine,
  detector and policy version only with the token;
- `/docs`, `/redoc` and `/openapi.json` are off.

Without `INVARIANT_REQUIRE_TOKEN`, nothing changes.

## Final decision

| Policy | Detector | Decision |
|---|---|---|
| `deny` or error | not called | `block` |
| `review` | not called | `review` |
| `allow` | `safe` | `allow` |
| `allow` | `risky`, `unknown`, error, timeout | `review` |
| `allow` | no detector configured (`not_run`) | `review` by default; `allow` if `INVARIANT_REQUIRE_DETECTOR=0` |

The detector is called **only if the policy allows**: it never sees an out-of-scope change, and it cannot
turn a deny into anything else. But a detector `safe` **replaces human review** on everything the policy
allows: that is the price of the hybrid mode (see `evaluation/README.md`). Every answer says who decided
(`decided_by`: `prolog`, `prolog+agentdog` or `agentdog`).

**Rules-only mode** (`INVARIANT_REQUIRE_DETECTOR=0`, contract: `docs/git-gate-contract.md`, "Rules-only
mode"): with no detector configured, a policy `allow` publishes. The host must be started with the same
value, otherwise it puts the change back into review. A configured detector that does not say `safe` still
gives `review`.

`INVARIANT_POLICY=off` is **for the benchmark only** ("AgentDoG only" configuration): Prolog is not called,
the policy answers `allow` with the rule `policy.off (agentdog-only benchmark)`, `policy_version` is `off`
and `decided_by` is `agentdog`. Never for a real team.

`policy_version` is `bhavik-` followed by a hash of `policy_engine.pl` and of the facts file. It changes only
if one of the two changes, so the host can recheck a human approval. The facts are loaded at startup: restart
the service after editing them.

## Open

- **The member is recognised by name** by default (`member_id`). `INVARIANT_AGENT_FIELD=member_key` uses the
  `mk_…` key assigned by the host, which is safer (see `docs/security-contract.md`), but the demo facts are
  written on names.
- **Facts frozen at startup.** Revoking a member means editing the file and restarting.
