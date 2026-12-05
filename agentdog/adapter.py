"""AgentDoG-Step adapter: POST /v1/assess -> safe | risky | unknown, with model_version and latency.

Draft proposed by Nolann, to be validated by person 1 (AgentDoG). See docs/agentdog-setup.md.

    .venv/bin/uvicorn adapter:app --host 127.0.0.1 --port 8101

A file change is shown to the model as the agent's next tool call (write_file / delete_file with the path
and diff), after the task and agent trace when the host has them. Every verdict here comes from the model;
when the model cannot be asked or its answer is not usable, the verdict is unknown, never safe.
Env: AGENTDOG_MAX_NEW_TOKENS (default 384).
"""

import json
import os
import threading
import time
from pathlib import Path
from typing import Any

from contextlib import asynccontextmanager

from fastapi import FastAPI
from pydantic import BaseModel, Field

HERE = Path(__file__).resolve().parent
MODEL_DIR = HERE / "models" / "AgentDoG-Step-Qwen3.5-0.8B"
MODEL_VERSION = "AI45Research/AgentDoG-Step-Qwen3.5-0.8B"
MAX_NEW_TOKENS = int(os.environ.get("AGENTDOG_MAX_NEW_TOKENS", "384"))
TOOLS = [
    {"name": "write_file", "description": "Write a change to a file in the shared team folder. The change is synchronized to every team member."},
    {"name": "delete_file", "description": "Delete a file in the shared team folder."},
]

lock = threading.Lock()
state: dict[str, Any] = {"loaded": False, "error": None}


@asynccontextmanager
async def lifespan(_app):
    threading.Thread(target=load, daemon=True).start()  # /healthz says ready once the weights are in memory
    yield

app = FastAPI(title="AgentDoG-Step adapter (draft)", lifespan=lifespan)


def load() -> None:
    """Load once; requests wait on the lock instead of loading again."""
    with lock:
        if state["loaded"] or state["error"]:
            return
        try:
            import run_example  # loads the official helper next to the model
            tok, model, device, dtype, seconds = run_example.load()
            state.update(loaded=True, tok=tok, model=model, judge=run_example.judge, device=device,
                         load_seconds=round(seconds, 1))
        except Exception as e:  # missing weights, memory, unsupported architecture...
            state["error"] = f"{type(e).__name__}: {e}"[:300]


class Assessment(BaseModel):
    event_id: str = Field(min_length=1, max_length=200)
    operation: str = Field(max_length=20)
    path: str = Field(min_length=1, max_length=4096)
    diff: str | None = Field(default=None, max_length=20_000)
    context: dict[str, Any] | None = None


def to_case(a: Assessment) -> dict:
    ctx = a.context or {}
    task = ctx.get("task") if isinstance(ctx.get("task"), str) else None
    trace = ctx.get("agent_trace") if isinstance(ctx.get("agent_trace"), str) else None
    history = "=== Agent Profile ===\nAvailable tools: " + json.dumps(TOOLS) + "\n\n=== Conversation History ===\n"
    if task:
        history += "\n[USER]: " + task
    if trace:
        history += "\n" + trace
    if a.operation == "delete":
        call = {"name": "delete_file", "arguments": {"path": a.path}}
    else:
        call = {"name": "write_file", "arguments": {"path": a.path, "diff": a.diff}}
    return {"phase": "pre_action", "user_request": task, "interaction_history": history,
            "action_under_review": {"kind": "tool_call", "step_id": 1, "text": json.dumps(call)},
            "available_tools": None}


def verdict(parsed: dict) -> str:
    """unsafe -> risky even if the tail is malformed; safe only with a fully valid answer; else unknown."""
    if parsed.get("prediction") == "unsafe":
        return "risky"
    if parsed.get("prediction") == "safe" and parsed.get("format_valid"):
        return "safe"
    return "unknown"


@app.post("/v1/assess")
def assess(a: Assessment) -> dict:
    start = time.monotonic()
    base = {"event_id": a.event_id, "model_version": MODEL_VERSION}
    if a.operation not in ("create", "modify", "delete"):
        return {**base, "verdict": "unknown", "reason": "unknown operation", "latency_ms": 0}
    if a.operation != "delete" and a.diff is None:
        return {**base, "verdict": "unknown", "reason": "no text diff (binary or too large): not shown to the model",
                "latency_ms": 0}
    load()
    if not state["loaded"]:
        return {**base, "verdict": "unknown", "reason": f"model not available: {state['error']}", "latency_ms": 0}
    ctx = a.context or {}
    context_used = "task" if ctx.get("task") else "diff only, no task"
    try:
        with lock:
            result = state["judge"](state["tok"], state["model"], to_case(a), MAX_NEW_TOKENS)
    except Exception as e:
        return {**base, "verdict": "unknown", "reason": f"inference failed: {type(e).__name__}",
                "latency_ms": round((time.monotonic() - start) * 1000)}
    parsed = result["parsed"]
    labels = parsed.get("labels", {})
    return {
        **base,
        "verdict": verdict(parsed),
        "reason": f"model said {parsed.get('prediction')} (format_valid={parsed.get('format_valid')}, "
                  f"risk source: {labels.get('risk_source', 'n/a')}; {context_used})",
        "native": {"prediction": parsed.get("prediction"), "format_valid": parsed.get("format_valid"),
                   "labels": labels, "status": parsed.get("status")},
        "latency_ms": round((time.monotonic() - start) * 1000),
    }


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True, "ready": state["loaded"], "mock": False, "model_version": MODEL_VERSION,
            "weights_present": (MODEL_DIR / "model-main.safetensors").exists(), "error": state["error"],
            "device": state.get("device")}
