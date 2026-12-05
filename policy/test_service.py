"""Decision API tests on the draft engine (prolog/policy.pl) and its demo facts, with a stand-in detector.
.venv/bin/python test_service.py      (Bhavik's engine: test_bhavik.py)"""

import os
import uuid

os.environ["INVARIANT_ENGINE"] = "draft"

from fastapi.testclient import TestClient

import service

client = TestClient(service.app)
calls = []


def fake(verdict):
    def assess(req):
        calls.append(req.path)
        if verdict == "boom":
            raise RuntimeError("must not be reached")
        return {"verdict": verdict, "model_version": "TEST", "reason": "stand-in detector for tests"}
    return assess


def ask(member="alice", path="frontend/app.ts", **extra):
    body = {"event_id": str(uuid.uuid4()), "org_id": "demo-org", "workspace_id": "demo-repo", "member_id": member,
            "operation": "modify", "path": path, "path_key": path.lower(), "base_version": "v1",
            "content_sha256": "a" * 64, "diff": "+x", "context": {"source": "sync"}, **extra}
    r = client.post("/v1/decisions", json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["event_id"] == body["event_id"]
    return out


# no detector configured: policy allow is not enough to publish
service.DETECTOR_URL = None
out = ask()
assert (out["decision"], out["policy"]["verdict"], out["detector"]["verdict"]) == ("review", "allow", "not_run"), out

# detector safe -> allow; risky, unknown, error -> review
for verdict, decision in [("safe", "allow"), ("risky", "review"), ("unknown", "review"), ("error", "review")]:
    service.assess = fake(verdict)
    out = ask()
    assert out["decision"] == decision and out["decided_by"] == "prolog+agentdog", (verdict, out)

# the detector is never called when the policy does not allow, and cannot turn a deny into anything else
service.assess = fake("boom")
calls.clear()
assert ask("alice", "backend/api.ts")["decision"] == "block"
assert ask("mallory")["decision"] == "block"
assert ask("carol", "docs/public/a.md")["policy"]["rule_ids"] == ["member.revoked"]
assert ask("alice", "frontend/package.json")["decision"] == "review"
assert ask("alice", "frontend/../backend/x")["decision"] == "block"
assert calls == [], calls

# member names are folded like the host's: case, width, spacing
service.assess = fake("safe")
assert ask("ALICE")["decision"] == "allow"
assert ask("ａｌｉｃｅ")["decision"] == "allow"

# path_key must be the folded path; a disagreement is refused
out = ask("alice", "frontend/app.ts", path_key="frontend/other.ts")
assert out["decision"] == "block" and out["policy"]["rule_ids"] == ["path.key_mismatch"], out
# upper case is decided on the lower-case key
assert ask("alice", "FRONTEND/App.ts", path_key="frontend/app.ts")["decision"] == "allow"

# text that would be Prolog source is only data
out = ask("alice", "frontend/x). halt. foo(")
assert out["decision"] == "allow", out  # a strange but legal file name inside frontend/
assert ask("alice) ; true ; (x")["decision"] == "block"

# policy_version stable across calls
assert ask()["policy_version"] == ask()["policy_version"] == service.POLICY_VERSION

# Prolog dies: fail closed, then the next request restarts it
service.prolog.proc.kill()
service.prolog.proc.wait()
assert ask()["decision"] == "allow"  # restarted on demand
service.prolog._start = lambda: (_ for _ in ()).throw(OSError("no swipl"))
service.prolog._kill()
out = ask()
assert (out["decision"], out["policy"]["verdict"]) == ("block", "error"), out

# malformed request: never allow
r = client.post("/v1/decisions", json={"event_id": 42})
assert r.status_code == 422

# token, when configured
service.TOKEN = "t0k3n"
assert client.post("/v1/decisions", json={}).status_code == 401
service.TOKEN = None

# agentdog-only benchmark mode: says so in every answer, and the detector still decides
service.POLICY_OFF = True
service.assess = fake("risky")
out = ask(member="mallory")
assert (out["decision"], out["decided_by"], out["policy"]["rule_ids"]) == ("review", "agentdog", ["policy.off (agentdog-only benchmark)"]), out
service.assess = fake("safe")
assert ask(member="mallory")["decision"] == "allow"
service.POLICY_OFF = False

print("all decision API tests passed")
