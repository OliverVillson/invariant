"""INVARIANT decision API: Prolog policy first, then the AgentDoG adapter only when the policy allows.

Draft proposed by Nolann, to be validated by Bhavik. Contract: docs/security-contract.md.

    .venv/bin/uvicorn service:app --host 127.0.0.1 --port 8102

Env: INVARIANT_ENGINE (bhavik = Bhavik's engine in ../invariant-policy, the default; draft = prolog/policy.pl),
     INVARIANT_POLICY_FACTS (trusted facts file, default prolog/facts/demo-bhavik.pl or demo.pl),
     INVARIANT_AGENT_FIELD (bhavik engine: member_id, the default, or member_key = the host's mk_ id),
     INVARIANT_DETECTOR_URL (AgentDoG adapter, e.g. http://127.0.0.1:8101; unset = no detector),
     INVARIANT_DETECTOR_TIMEOUT (seconds, default 10), INVARIANT_API_TOKEN (bearer token, optional),
     INVARIANT_POLICY=off (benchmark only: skip Prolog, every change "allowed" by policy, AgentDoG decides;
     every answer says so in decided_by, policy.rule_ids and policy_version. Never for a real team).
"""

import hashlib
import hmac
import json
import os
import re
import select
import subprocess
import sys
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
BHAVIK = HERE.parent / "invariant-policy" / "policy"
ENGINE = os.environ.get("INVARIANT_ENGINE", "bhavik")
if ENGINE not in ("bhavik", "draft"):
    raise SystemExit(f"INVARIANT_ENGINE must be bhavik or draft, not {ENGINE!r}")
RULES = BHAVIK / "policy_engine.pl" if ENGINE == "bhavik" else PROLOG / "policy.pl"
FACTS = Path(os.environ.get("INVARIANT_POLICY_FACTS",
                            PROLOG / "facts" / ("demo-bhavik.pl" if ENGINE == "bhavik" else "demo.pl"))).resolve()
AGENT_FIELD = os.environ.get("INVARIANT_AGENT_FIELD", "member_id")
DETECTOR_URL = os.environ.get("INVARIANT_DETECTOR_URL") or None
DETECTOR_TIMEOUT = float(os.environ.get("INVARIANT_DETECTOR_TIMEOUT", "10"))
TOKEN = os.environ.get("INVARIANT_API_TOKEN") or None
POLICY_OFF = os.environ.get("INVARIANT_POLICY") == "off"

# Same policy files -> same version, so a human approval can be rechecked against the review.
# Facts are loaded once: restart the service after changing them.
POLICY_VERSION = "off" if POLICY_OFF else ("bhavik-" if ENGINE == "bhavik" else "prolog-") + \
    hashlib.sha256(RULES.read_bytes() + FACTS.read_bytes()).hexdigest()[:16]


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
engine = None  # Bhavik's PolicyEngine, started on first use
if ENGINE == "bhavik":
    sys.path.insert(0, str(BHAVIK))
    from invariant_policy import CanonicalTarget, PolicyEngine  # noqa: E402

# Host operation -> Bhavik's op. A rename reaches us as one delete plus one create.
BHAVIK_OPS = {"create": "create", "modify": "write", "delete": "delete"}
BHAVIK_VERDICTS = {"allow": "allow", "review_required": "review", "deny": "deny"}
ENGINE_FAILURES = {"engine_error", "engine_timeout", "no_policy_loaded"}
app = FastAPI(title="INVARIANT decision API (draft)")


class DecisionRequest(BaseModel):
    event_id: str = Field(min_length=1, max_length=200)
    org_id: str = Field(max_length=200)
    workspace_id: str = Field(max_length=200)
    member_id: str = Field(min_length=1, max_length=200)
    member_key: str | None = Field(default=None, max_length=200)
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


def bhavik_engine():
    global engine
    if engine is None:
        engine = PolicyEngine(FACTS)
    return engine


def bhavik_verdict(req: DecisionRequest, key: str) -> tuple[str, list[str]]:
    agent = req.member_key if AGENT_FIELD == "member_key" else member_key(req.member_id)
    op = BHAVIK_OPS.get(req.operation)
    if not agent or not op:
        return "deny", ["member.missing" if not agent else "operation.invalid"]
    # The host has already refused symlinks out of the folder and ambiguous paths (gate.ts, T10) and
    # judges links on their real path, so the target it asks about is neither. Its components are the
    # lower-case path_key; Bhavik's engine rejects empty, "." and ".." components itself.
    target = CanonicalTarget(tuple(key.split("/")), symlink=False, ambiguous=False)
    # "<org>.<workspace>": a request naming another organisation names an unknown workspace.
    d = bhavik_engine().decide(agent, f"{req.org_id}.{req.workspace_id}", op, target)
    if ENGINE_FAILURES & set(d.reasons):
        return "error", d.reasons
    return BHAVIK_VERDICTS[d.decision], d.reasons or ["allow"]


def policy_verdict(req: DecisionRequest) -> tuple[str, list[str]]:
    key = unicodedata.normalize("NFC", req.path).lower()
    if req.path_key is not None and req.path_key != key:
        return "deny", ["path.key_mismatch"]  # the host sends both; disagreement means a forged or buggy request
    if POLICY_OFF:
        return "allow", ["policy.off (agentdog-only benchmark)"]
    if ENGINE == "bhavik":
        return bhavik_verdict(req, key)
    answer = prolog.ask({"cmd": "decide", "org": req.org_id, "workspace": req.workspace_id,
                         "member": member_key(req.member_id), "operation": req.operation, "path_key": key})
    if not answer or answer.get("verdict") not in ("allow", "review", "deny"):
        return "error", ["policy.engine_error"]
    return answer["verdict"], [str(answer.get("rule", ""))]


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
    policy, rules = policy_verdict(req)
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
        "policy": {"verdict": policy, "rule_ids": rules},
        "detector": detector,
        "policy_version": POLICY_VERSION,
        "reason": f"{decided_by}: policy {policy} ({', '.join(rules)}), detector {detector['verdict']}",
        "latency_ms": round((time.monotonic() - start) * 1000),
        "decided_by": decided_by,
    }


@app.get("/healthz")
def healthz() -> dict:
    if POLICY_OFF:
        ready, name = True, "off"
    elif ENGINE == "bhavik":  # an unknown agent must come back as a plain deny, not an engine failure
        d = bhavik_engine().decide("healthz", "healthz.healthz", "read", CanonicalTarget(("x",), False, False))
        ready, name = d.decision == "deny" and not ENGINE_FAILURES & set(d.reasons), "swi-prolog (bhavik)"
    else:
        ready, name = prolog.ask({"cmd": "scopes"}) is not None, "swi-prolog"
    return {"ok": True, "ready": ready, "mock": False, "engine": name,
            "detector": DETECTOR_URL or "none", "policy_version": POLICY_VERSION}


# ponytail: display only, read with a regex from the facts file; ask Bhavik for a `scopes` command if it grows.
SCOPE_FACT = re.compile(r"^scope\(\s*'?([^',\s]+)'?\s*,[^,]+,\s*\[([^\]]*)\]\s*\)\s*\.", re.M)


@app.get("/v1/scopes", dependencies=[Depends(check_token)])
def scopes() -> dict:
    if ENGINE == "bhavik":
        out: dict[str, list[str]] = {}
        for agent, comps in SCOPE_FACT.findall(FACTS.read_text(encoding="utf-8")):
            out.setdefault(agent.lower(), []).append("/".join(re.findall(r'"([^"]*)"', comps)) or "*")
        return out
    answer = prolog.ask({"cmd": "scopes"})
    if not answer:
        raise HTTPException(503, "policy engine unavailable")
    out: dict[str, list[str]] = {}
    for pair in answer["scopes"]:
        out.setdefault(str(pair["member"]), []).append(str(pair["scope"]))
    return out
