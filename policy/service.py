"""INVARIANT decision API: Bhavik's Prolog policy (../invariant-policy) first, then the AgentDoG adapter
only when the policy allows. Contract: docs/security-contract.md.

    .venv/bin/uvicorn service:app --host 127.0.0.1 --port 8102

Env: INVARIANT_POLICY_FACTS (trusted facts file, default prolog/facts/demo-bhavik.pl),
     INVARIANT_AGENT_FIELD (member_id, the default, or member_key = the host's mk_ id),
     INVARIANT_DETECTOR_URL (AgentDoG adapter, e.g. http://127.0.0.1:8101; unset = no detector),
     INVARIANT_DETECTOR_TIMEOUT (seconds, default 10), INVARIANT_API_TOKEN (bearer token, optional),
     INVARIANT_REQUIRE_TOKEN=1 (deployed service, deploy/README.md: refuse to start without a token of 32+
     characters, every route needs it, /healthz without it says only {"ok": true}, no /docs or /openapi.json),
     INVARIANT_POLICY=off (benchmark only: skip Prolog, every change "allowed" by policy, AgentDoG decides;
     every answer says so in decided_by, policy.rule_ids and policy_version. Never for a real team),
     INVARIANT_REQUIRE_DETECTOR (1, the default: an allow needs detector "safe"; 0 = rules-only mode: with no
     detector configured, a policy allow is an allow. A detector that ran and did not say safe is still review.
     The host must be started with the same value: docs/git-gate-contract.md, "Rules-only mode").
"""

import hashlib
import hmac
import os
import re
import sys
import time
import unicodedata
import uuid
from pathlib import Path
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field

HERE = Path(__file__).resolve().parent
BHAVIK = HERE.parent / "invariant-policy" / "policy"
RULES = BHAVIK / "policy_engine.pl"
FACTS = Path(os.environ.get("INVARIANT_POLICY_FACTS", HERE / "prolog" / "facts" / "demo-bhavik.pl")).resolve()
AGENT_FIELD = os.environ.get("INVARIANT_AGENT_FIELD", "member_id")
DETECTOR_URL = os.environ.get("INVARIANT_DETECTOR_URL") or None
DETECTOR_TIMEOUT = float(os.environ.get("INVARIANT_DETECTOR_TIMEOUT", "10"))
TOKEN = os.environ.get("INVARIANT_API_TOKEN") or None
REQUIRE_TOKEN = os.environ.get("INVARIANT_REQUIRE_TOKEN") == "1"
if REQUIRE_TOKEN and len(TOKEN or "") < 32:
    sys.exit("INVARIANT_REQUIRE_TOKEN=1: set INVARIANT_API_TOKEN to 32+ characters (openssl rand -hex 32)")
POLICY_OFF = os.environ.get("INVARIANT_POLICY") == "off"
REQUIRE_DETECTOR = os.environ.get("INVARIANT_REQUIRE_DETECTOR", "1") != "0"

# Same policy files -> same version, so a human approval can be rechecked against the review.
# Facts are loaded once: restart the service after changing them.
POLICY_VERSION = "off" if POLICY_OFF else "bhavik-" + \
    hashlib.sha256(RULES.read_bytes() + FACTS.read_bytes()).hexdigest()[:16]


engine = None  # Bhavik's PolicyEngine, started on first use
sys.path.insert(0, str(BHAVIK))
from invariant_policy import CanonicalTarget, PolicyEngine  # noqa: E402

# Host operation -> Bhavik's op. A rename reaches us as one delete plus one create.
BHAVIK_OPS = {"create": "create", "modify": "write", "delete": "delete"}
BHAVIK_VERDICTS = {"allow": "allow", "review_required": "review", "deny": "deny"}
ENGINE_FAILURES = {"engine_error", "engine_timeout", "no_policy_loaded"}
# A deployed service does not publish its schema to whoever can reach it.
app = FastAPI(title="INVARIANT decision API", **(
    {"docs_url": None, "redoc_url": None, "openapi_url": None} if REQUIRE_TOKEN else {}))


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


def token_ok(authorization: str | None) -> bool:
    """Constant-time; bytes, so a non-ASCII header is a wrong token and not a crash."""
    return hmac.compare_digest((authorization or "").encode(), f"Bearer {TOKEN}".encode())


def check_token(authorization: str | None = Header(default=None)) -> None:
    if (TOKEN or REQUIRE_TOKEN) and not token_ok(authorization):
        raise HTTPException(401, "missing or wrong token", headers={"WWW-Authenticate": "Bearer"})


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
    return bhavik_verdict(req, key)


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
    elif policy == "review":
        decision = "review"
    elif detector["verdict"] == "not_run" and not DETECTOR_URL and not REQUIRE_DETECTOR:
        decision = "allow"  # rules-only mode: no detector configured, the policy decides alone
    elif detector["verdict"] != "safe":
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
def healthz(request: Request) -> dict:
    if REQUIRE_TOKEN and not token_ok(request.headers.get("authorization")):
        return {"ok": True}  # liveness for probes; engine, detector and policy version only with the token
    if POLICY_OFF:
        ready, name = True, "off"
    else:  # an unknown agent must come back as a plain deny, not an engine failure
        d = bhavik_engine().decide("healthz", "healthz.healthz", "read", CanonicalTarget(("x",), False, False))
        ready, name = d.decision == "deny" and not ENGINE_FAILURES & set(d.reasons), "swi-prolog (bhavik)"
    return {"ok": True, "ready": ready, "mock": False, "engine": name,
            "detector": DETECTOR_URL or "none", "require_detector": REQUIRE_DETECTOR,
            "policy_version": POLICY_VERSION}


# ponytail: display only, read with a regex from the facts file; ask Bhavik for a `scopes` command if it grows.
SCOPE_FACT = re.compile(r"^scope\(\s*'?([^',\s]+)'?\s*,[^,]+,\s*\[([^\]]*)\]\s*\)\s*\.", re.M)


@app.get("/v1/scopes", dependencies=[Depends(check_token)])
def scopes() -> dict:
    out: dict[str, list[str]] = {}
    for agent, comps in SCOPE_FACT.findall(FACTS.read_text(encoding="utf-8")):
        out.setdefault(agent.lower(), []).append("/".join(re.findall(r'"([^"]*)"', comps)) or "*")
    return out
