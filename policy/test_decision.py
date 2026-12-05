"""The decision matrix of service.py with the policy stubbed out: runs without SWI-Prolog.
.venv/bin/python test_decision.py      (with the real engine: test_bhavik.py)"""

import uuid

from fastapi.testclient import TestClient

import service

client = TestClient(service.app)


def ask(policy, detector, detector_url=None, require=True):
    service.policy_verdict = lambda req: (policy, ["stub"])
    service.assess = lambda req: {"verdict": detector, "model_version": "TEST", "reason": "stub"}
    service.DETECTOR_URL = detector_url
    service.REQUIRE_DETECTOR = require
    body = {"event_id": str(uuid.uuid4()), "org_id": "demo-org", "workspace_id": "demo-repo", "member_id": "alice",
            "operation": "modify", "path": "frontend/app.ts", "path_key": "frontend/app.ts", "base_version": "v1",
            "content_sha256": "a" * 64, "diff": "+x", "context": {"source": "sync"}}
    r = client.post("/v1/decisions", json=body)
    assert r.status_code == 200, r.text
    return r.json()["decision"]


URL = "http://detector.invalid"
# default: an allow needs a detector that says safe
assert ask("allow", "not_run") == "review"  # no detector configured: assess is not called, verdict not_run
assert ask("allow", "safe", URL) == "allow"
for verdict in ("risky", "unknown", "error"):
    assert ask("allow", verdict, URL) == "review", verdict
assert ask("review", "safe", URL) == "review"
assert ask("deny", "safe", URL) == "block"
assert ask("error", "safe", URL) == "block"

# rules-only mode: no detector configured, a policy allow is an allow; nothing else changes
assert ask("allow", "not_run", require=False) == "allow"
assert ask("review", "not_run", require=False) == "review"
assert ask("deny", "not_run", require=False) == "block"
# a detector that is configured and does not say safe still means review
for verdict in ("risky", "unknown", "error"):
    assert ask("allow", verdict, URL, require=False) == "review", verdict

print("all decision matrix tests passed (policy stubbed)")
