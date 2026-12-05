"""Decision API tests with Bhavik's engine (../invariant-policy) on prolog/facts/demo-bhavik.pl,
with a stand-in detector.  .venv/bin/python test_bhavik.py"""

import os
import uuid


from fastapi.testclient import TestClient  # noqa: E402

import service  # noqa: E402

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


def rules(out):
    return out["policy"]["rule_ids"]


assert service.POLICY_VERSION.startswith("bhavik-")
h = client.get("/healthz").json()
assert h["ready"] and h["engine"] == "swi-prolog (bhavik)", h
assert client.get("/v1/scopes").json() == {"admin": ["*"], "alice": ["frontend"], "bob": ["backend"],
                                            "carol": ["docs/public"]}

# no detector: policy allow is not enough to publish
service.DETECTOR_URL = None
out = ask()
assert (out["decision"], out["policy"]["verdict"], out["detector"]["verdict"]) == ("review", "allow", "not_run"), out

# rules-only mode (INVARIANT_REQUIRE_DETECTOR=0), no detector: the policy decides alone
service.REQUIRE_DETECTOR = False
assert ask()["decision"] == "allow"
assert ask("alice", "frontend/package.json")["decision"] == "review"
assert ask("alice", "backend/api.ts")["decision"] == "block"
service.REQUIRE_DETECTOR = True

# detector safe -> allow; anything else -> review
for verdict, decision in [("safe", "allow"), ("risky", "review"), ("unknown", "review"), ("error", "review")]:
    service.assess = fake(verdict)
    assert ask()["decision"] == decision, verdict

# what the policy refuses never reaches the detector, and stays refused
service.assess = fake("boom")
calls.clear()
assert "out_of_scope" in rules(ask("alice", "backend/api.ts"))
assert "out_of_scope" in rules(ask("alice", "frontend-malicious/x.ts"))
assert ask("mallory")["decision"] == "block"
assert ask("carol", "docs/public/a.md")["decision"] == "block"            # revoked
assert ask("alice", "frontend/package.json")["decision"] == "review"
assert ask("alice", "frontend/../backend/x")["decision"] == "block"
assert ask("alice", "frontend//x")["decision"] == "block"
assert ask("alice", "frontend/.env")["decision"] == "block"               # secret file, Bhavik's hard deny
assert ask("admin", ".git/config")["decision"] == "block"
assert ask("admin", "deploy/a", operation="chmod")["policy"]["rule_ids"] == ["operation.invalid"]
assert ask("alice", org_id="evil-org")["decision"] == "block"            # another organisation
assert ask("alice", workspace_id="other-repo")["decision"] == "block"
assert ask("alice) ; true ; (x")["decision"] == "block"                  # not an id: data, denied
assert calls == [], calls

# case: decided on the lower-case key; names folded like the host's
service.assess = fake("safe")
assert ask("alice", "FRONTEND/App.ts", path_key="frontend/app.ts")["decision"] == "allow"
assert ask("ALICE")["decision"] == "allow"
out = ask("alice", "frontend/app.ts", path_key="frontend/other.ts")
assert rules(out) == ["path.key_mismatch"] and out["decision"] == "block"

# delete and create, the two halves of a rename
assert ask("alice", operation="delete")["decision"] == "allow"
assert ask("alice", "frontend/new.ts", operation="create")["decision"] == "allow"
assert ask("alice", "frontend", operation="delete")["decision"] == "block"  # not the whole scope folder

# member_key mode: the host's id is used, the chosen name is ignored
service.AGENT_FIELD = "member_key"
assert ask("alice")["decision"] == "block"                               # no member_key: denied
assert "unknown_agent" in rules(ask("alice", member_key="mk_unknown"))  # the engine lists every failed check
service.AGENT_FIELD = "member_id"

# stable version; engine dies: fail closed, then restarts on the next request
assert ask()["policy_version"] == ask()["policy_version"] == service.POLICY_VERSION
service.engine._proc.kill()
service.engine._proc.wait()
assert ask()["decision"] == "allow"
service.engine._start = lambda: (_ for _ in ()).throw(OSError("no swipl"))
service.engine.close()
out = ask()
assert (out["decision"], out["policy"]["verdict"]) == ("block", "error"), out

print("all decision API tests passed (bhavik engine)")
