"""INVARIANT decision API: Prolog policy first, then the AgentDoG adapter only when the policy allows.

Draft proposed by Nolann, to be validated by Bhavik. Contract: docs/security-contract.md.

    .venv/bin/uvicorn service:app --host 127.0.0.1 --port 8102

Env: INVARIANT_POLICY_FACTS (trusted facts file, default prolog/facts/demo.pl),
     INVARIANT_DETECTOR_URL (AgentDoG adapter, e.g. http://127.0.0.1:8101; unset = no detector),
     INVARIANT_DETECTOR_TIMEOUT (seconds, default 10), INVARIANT_API_TOKEN (bearer token, optional),
     INVARIANT_POLICY=off (benchmark only: skip Prolog, every change "allowed" by policy, AgentDoG decides;
     every answer says so in decided_by, policy.rule_ids and policy_version. Never for a real team).
"""

import hashlib
import hmac
import json
import os
import select
import subprocess
import threading
import time
import unicodedata
import uuid
from pathlib import Path
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

HERE = Path(__file__).resolve().parent
PROLOG = HERE / "prolog"
FACTS = Path(os.environ.get("INVARIANT_POLICY_FACTS", PROLOG / "facts" / "demo.pl")).resolve()
DETECTOR_URL = os.environ.get("INVARIANT_DETECTOR_URL") or None
DETECTOR_TIMEOUT = float(os.environ.get("INVARIANT_DETECTOR_TIMEOUT", "10"))
TOKEN = os.environ.get("INVARIANT_API_TOKEN") or None
POLICY_OFF = os.environ.get("INVARIANT_POLICY") == "off"

# Same policy files -> same version, so a human approval can be rechecked against the review.
# Facts are loaded once: restart the service after changing them.
POLICY_VERSION = "off" if POLICY_OFF else "prolog-" + hashlib.sha256((PROLOG / "policy.pl").read_bytes() + FACTS.read_bytes()).hexdigest()[:16]


class Prolog:
    """One long-lived `swipl worker.pl`, spoken to in JSON lines. Any failure answers None (fail closed)."""

    def __init__(self, timeout: float = 2.0):
        self.timeout = timeout
        self.lock = threading.Lock()
        self.proc: subprocess.Popen | None = None

    def _start(self) -> None:
        env = {**os.environ, "INVARIANT_POLICY_FACTS": str(FACTS)}
        self.proc = subprocess.Popen(["swipl", str(PROLOG / "worker.pl")], cwd=PROLOG, env=env, text=True,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def _kill(self) -> None:
        if self.proc:
            self.proc.kill()
            self.proc.wait()
        self.proc = None

    def ask(self, message: dict) -> dict | None:
        with self.lock:
            try:
                if not self.proc or self.proc.poll() is not None:
                    self._start()
                self.proc.stdin.write(json.dumps(message) + "\n")
                self.proc.stdin.flush()
                ready, _, _ = select.select([self.proc.stdout], [], [], self.timeout)
                line = self.proc.stdout.readline() if ready else ""
                answer = json.loads(line)
                if not isinstance(answer, dict) or "error" in answer:
                    return None
                return answer
            except Exception:
                self._kill()
                return None


prolog = Prolog()
app = FastAPI(title="INVARIANT decision API (draft)")


class DecisionRequest(BaseModel):
    event_id: str = Field(min_length=1, max_length=200)
    org_id: str = Field(max_length=200)
    workspace_id: str = Field(max_length=200)
    member_id: str = Field(min_length=1, max_length=200)
    operation: str = Field(max_length=20)
    path: str = Field(min_length=1, max_length=4096)
    path_key: str | None = Field(default=None, max_length=4096)
    base_version: str | None = None
    content_sha256: str | None = None
    diff: str | None = Field(default=None, max_length=100_000)
    context: dict[str, Any] | None = None


def member_key(name: str) -> str:
    """Same folding as the host's names: width, case and spacing ignored."""
    return " ".join(unicodedata.normalize("NFKC", name).lower().split())


def check_token(authorization: str | None = Header(default=None)) -> None:
    if TOKEN and not hmac.compare_digest(authorization or "", f"Bearer {TOKEN}"):
        raise HTTPException(401, "missing or wrong token")


def policy_verdict(req: DecisionRequest) -> tuple[str, str]:
    key = unicodedata.normalize("NFC", req.path).lower()
    if req.path_key is not None and req.path_key != key:
        return "deny", "path.key_mismatch"  # the host sends both; disagreement means a forged or buggy request
    if POLICY_OFF:
        return "allow", "policy.off (agentdog-only benchmark)"
    answer = prolog.ask({"cmd": "decide", "org": req.org_id, "workspace": req.workspace_id,
                         "member": member_key(req.member_id), "operation": req.operation, "path_key": key})
    if not answer or answer.get("verdict") not in ("allow", "review", "deny"):
        return "error", "policy.engine_error"
    return answer["verdict"], str(answer.get("rule", ""))


def assess(req: DecisionRequest) -> dict:
    """Ask the AgentDoG adapter. Anything but a clear safe/risky/unknown is error, which means review."""
    if not DETECTOR_URL:
        return {"verdict": "not_run", "model_version": "none", "reason": "no detector configured"}
    try:
        r = httpx.post(f"{DETECTOR_URL}/v1/assess", timeout=DETECTOR_TIMEOUT, json={
            "event_id": req.event_id, "operation": req.operation, "path": req.path,
            "diff": req.diff, "context": req.context or {}})
        r.raise_for_status()
        out = r.json()
        verdict = out.get("verdict") if out.get("verdict") in ("safe", "risky", "unknown") else "error"
        return {"verdict": verdict, "model_version": str(out.get("model_version", "unknown")),
                "reason": str(out.get("reason", ""))[:500]}
    except Exception as e:
        return {"verdict": "error", "model_version": "unknown", "reason": f"detector unavailable: {type(e).__name__}"}


@app.post("/v1/decisions", dependencies=[Depends(check_token)])
def decide(req: DecisionRequest) -> dict:
    start = time.monotonic()
    policy, rule = policy_verdict(req)
    detector = {"verdict": "not_run", "model_version": "none", "reason": "policy did not allow"}
    if policy == "allow":  # the detector only ever sees changes the policy already allows
        detector = assess(req)
    if policy in ("deny", "error"):
        decision = "block"
    elif policy == "review" or detector["verdict"] != "safe":
        decision = "review"
    else:
        decision = "allow"
    decided_by = "agentdog" if POLICY_OFF else "prolog+agentdog" if detector["verdict"] != "not_run" else "prolog"
    return {
        "event_id": req.event_id,
        "decision_id": str(uuid.uuid4()),
        "decision": decision,
        "policy": {"verdict": policy, "rule_ids": [rule]},
        "detector": detector,
        "policy_version": POLICY_VERSION,
        "reason": f"{decided_by}: policy {policy} ({rule}), detector {detector['verdict']}",
        "latency_ms": round((time.monotonic() - start) * 1000),
        "decided_by": decided_by,
    }


@app.get("/healthz")
def healthz() -> dict:
    ready = prolog.ask({"cmd": "scopes"}) is not None
    return {"ok": True, "ready": ready or POLICY_OFF, "mock": False, "engine": "off" if POLICY_OFF else "swi-prolog",
            "detector": DETECTOR_URL or "none", "policy_version": POLICY_VERSION}


@app.get("/v1/scopes", dependencies=[Depends(check_token)])
def scopes() -> dict:
    answer = prolog.ask({"cmd": "scopes"})
    if not answer:
        raise HTTPException(503, "policy engine unavailable")
    out: dict[str, list[str]] = {}
    for pair in answer["scopes"]:
        out.setdefault(str(pair["member"]), []).append(str(pair["scope"]))
    return out
