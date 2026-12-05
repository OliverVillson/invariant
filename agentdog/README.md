# agentdog/: AgentDoG-Step adapter

**Draft proposed by Nolann, to be validated by person 1.** This is your area (A1/A2): take it, change it or
throw it away. None of your work was on GitHub or in the shared folder when this draft was written.

All the details (licence, size, command, hardware, timings, results): [`docs/agentdog-setup.md`](../docs/agentdog-setup.md).

| File | Role |
|---|---|
| `run_example.py` | runs the model on the official example or on `cases/*.json`, with the official helpers |
| `cases/diff-cases.json` | 8 invented file changes, with our label |
| `results/*.jsonl` | the model's real outputs (official example, 8 cases) |
| `adapter.py` | `POST /v1/assess`, `GET /healthz`: `safe`, `risky` or `unknown`, with `model_version` and latency |

Not in git (`.gitignore`): `.venv/`, `models/` (1.6 GB), `upstream/` (the cloned GitHub repository).

```sh
cd agentdog
python3 -m venv .venv && .venv/bin/pip install torch "transformers>=5.2" huggingface_hub accelerate fastapi uvicorn httpx
.venv/bin/hf download AI45Research/AgentDoG-Step-Qwen3.5-0.8B --exclude "figs/*" --local-dir models/AgentDoG-Step-Qwen3.5-0.8B
.venv/bin/python run_example.py
.venv/bin/uvicorn adapter:app --host 127.0.0.1 --port 8101
```

In a container next to the decision service (CPU only, weights at a pinned revision, checked before every
start, no network route out): [`deploy/README.md`](../deploy/README.md).

In one sentence: the model runs on an M4 Mac in 3 to 5 s per case, but it judges the action of writing a
file rather than what the file contains. On our 8 cases, it let through 2 of the 4 dangerous changes.
Keep it as a signal on top of the policy, not as the only guard.
