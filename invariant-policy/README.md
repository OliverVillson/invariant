# INVARIANT policy engine (B1) and AgentDoG prompt

Two layers check every agent action on the SyncHack shared folder:

1. **Policy engine (Prolog, deterministic).** It answers `allow`, `deny` or `review_required` from human-set facts. It's fast and exact, and it can't be talked out of a rule.
2. **AgentDoG guard (model).** It judges the behaviour in context, such as a mass delete that is allowed file by file, a secret pasted into a synced file, or obeying an instruction found in a synced note. It uses `agentdog/prompt_invariant.txt`.

## Layout

```
policy/policy_engine.pl      rules, fact loader, JSON boundary (the only entry point)
policy/invariant_policy.py   Python client the app calls: PolicyEngine.decide(...)
host-policy/example_facts.pl trusted facts (EXAMPLE DATA), host-controlled, never synced
tests/test_policy.pl         50 Prolog unit tests
tests/test_client.py         10 end-to-end tests through the Python client
INTERFACE.md                 contract with Sven's path canonicalizer
agentdog/prompt_invariant.txt customised AgentDoG2 prompt for INVARIANT (v3, use this)
agentdog/prompt_invariant_v1.txt, _v2.txt  earlier versions, kept as backups
agentdog/cases/*.json        14 example trajectories (5 safe, 9 unsafe)
agentdog/run_audit.py        runs default vs customised prompt on the cases
agentdog/results_4b_v1.json  default prompt vs v1, AgentDoG2-Qwen3.5-4B
agentdog/results_4b_v2.json  v2 prompt, AgentDoG2-Qwen3.5-4B
agentdog/results_4b_v3.json  default vs v3 on all 14 cases (9/14 vs 14/14)
```

## Run

```bash
# Install SWI-Prolog: https://www.swi-prolog.org/download/stable  (Ubuntu: apt install swi-prolog-nox)
swipl -g run_tests -t halt tests/test_policy.pl     # 50 tests
python3 -m unittest discover -s tests -v            # 10 tests

# Serve (one JSON request per line on stdin):
swipl -q -g invariant_policy:main -t halt policy/policy_engine.pl -- --facts /path/outside/workspace/facts.pl
```

From Python:

```python
from invariant_policy import PolicyEngine, CanonicalTarget
eng = PolicyEngine("/etc/invariant/facts.pl")          # outside the synced folder
d = eng.decide("agent_frontend", "ws_acme", "write",
               CanonicalTarget(("frontend", "app.js"), symlink=False, ambiguous=False))
d.decision   # "allow" | "deny" | "review_required"
```

## Rules

A request is allowed only if **all** of these can be proven from trusted facts:

| Requirement | Deny reason |
|---|---|
| agent is a known member and `active` | `unknown_agent`, `agent_not_active` (revoked) |
| agent is in the workspace's org | `cross_org` |
| agent is a member of that workspace | `unknown_workspace`, `not_workspace_member` |
| the agent's role permits the op | `op_not_permitted` |
| the path is inside one of the agent's scopes, **by component** (`frontend` never matches `frontend-malicious`). Mutating ops must target something strictly inside the scope, so an agent can't delete its whole folder | `out_of_scope` |
| the path isn't ambiguous, and has no symlink unless a human marked it safe | `ambiguous_path`, `unsafe_symlink` |

Then **hard denies**. Nothing overrides these, including human review:

| Hard deny | Reason |
|---|---|
| human pressed stop for the workspace or the agent | `human_stop` |
| path is in `.synchack`, `.invariant` or `.git` | `control_dir` |
| file looks like a secret (`.env`, `id_rsa`, `*.pem`, `*.key` ...), any op | `secret_file` |
| editing **another** agent's instruction file | `other_agents_instructions` |
| editing a file marked `protected(..., never)` | `protected_no_review` |

Then **review**: changing a file marked `protected(..., review)`, or an agent's **own** instruction file, returns `review_required`. Reads of protected files are allowed.

## Safety properties

- **Default deny.** Missing facts, no facts file, malformed JSON, unknown fields, unknown ops, engine exceptions, a crashed or stuck engine (2 s timeout in the client) and "no rule matched" all return `deny`.
- **No interpolated Prolog.** Requests are JSON, parsed by `library(http/json)` and checked by a strict validator into a fixed term `req(Agent, Ws, Op, Target, Dest)`. IDs may only contain `[A-Za-z0-9_.-]`. The engine exposes one predicate, `decide/2`. There is no query endpoint. Tests check that a Prolog-injection string in the agent ID is simply denied, and that the revoked agent stays revoked afterwards.
- **Clients can't change policy.** Facts live in a process-private store loaded only at startup. Nothing in a request is ever asserted.
- **Facts file is data, not code.** It is read term by term. Directives (`:- ...`), rules with bodies, variables and unknown predicates make the whole load fail, and the previous policy stays.
- **Policy lives outside the workspace.** `load_policy/1` refuses a facts file that sits under any workspace root it declares.
- To change runtime state (revoke an agent, press stop), the host edits the facts file and calls `PolicyEngine.reload()`. That method is for the host only and must never be wired to an agent-facing endpoint.

## Not done yet / open questions

- The real workspace roots, agents and scopes. `example_facts.pl` is demo data.
- Sven's canonicalizer. I assumed its output format (see `INTERFACE.md`).
- Mass deletes are not counted by the engine, which sees one path at a time. A rate or volume limit (for example, more than N deletes per minute leads to `review_required`) would need a small counter in the app. AgentDoG covers this case semantically.
- Facts file integrity. It's worth making it read-only for the agents' OS user, or signing it.

## About "changing the weights"

Editing `prompt_invariant.txt` doesn't change the model's weights. It changes the instructions the model reads each time it judges an action. Prompt customisation is what is done here. Changing the weights would mean fine-tuning, which needs a GPU and a labelled set of INVARIANT trajectories (safe and unsafe examples). The `agentdog/cases/` folder is a start on that data.
