"""Bearer token on the decision API (INVARIANT_REQUIRE_TOKEN, deploy/README.md), with Bhavik's engine.
SWI-Prolog required.  .venv/bin/python test_auth.py"""

import importlib
import os
import uuid

from fastapi.testclient import TestClient

GOOD = "t" * 40
for var in ("INVARIANT_API_TOKEN", "INVARIANT_REQUIRE_TOKEN", "INVARIANT_DETECTOR_URL", "INVARIANT_POLICY"):
    os.environ.pop(var, None)
os.environ["INVARIANT_REQUIRE_DETECTOR"] = "0"  # no detector: a policy allow is an allow

import service  # noqa: E402


def load(**env):
    """Re-import service.py with this environment; returns the module, or the SystemExit it raised."""
    for var in ("INVARIANT_API_TOKEN", "INVARIANT_REQUIRE_TOKEN"):
        os.environ.pop(var, None)
    os.environ.update(env)
    try:
        return importlib.reload(service)
    except SystemExit as e:
        return e


def body():
    return {"event_id": str(uuid.uuid4()), "org_id": "demo-org", "workspace_id": "demo-repo", "member_id": "alice",
            "operation": "modify", "path": "frontend/app.ts", "path_key": "frontend/app.ts", "base_version": "v1",
            "content_sha256": "a" * 64, "diff": "+x", "context": {"source": "sync"}}


def auth(token):
    return {"Authorization": f"Bearer {token}"}


# Default (nothing set): exactly as before, no token asked anywhere, full /healthz, docs served.
svc = load()
c = TestClient(svc.app)
assert not svc.REQUIRE_TOKEN and svc.TOKEN is None
assert c.post("/v1/decisions", json=body()).json()["decision"] == "allow"
assert c.get("/v1/scopes").status_code == 200
assert c.get("/healthz").json()["ready"] is True
assert c.get("/openapi.json").status_code == 200

# Optional token without INVARIANT_REQUIRE_TOKEN: decisions and scopes need it, /healthz stays open.
svc = load(INVARIANT_API_TOKEN="short-is-fine-here")
c = TestClient(svc.app)
assert c.post("/v1/decisions", json=body()).status_code == 401
assert c.post("/v1/decisions", json=body(), headers=auth("short-is-fine-here")).json()["decision"] == "allow"
assert c.get("/healthz").json()["ready"] is True

# INVARIANT_REQUIRE_TOKEN=1 refuses to start without a token, or with a short one.
for env in ({}, {"INVARIANT_API_TOKEN": ""}, {"INVARIANT_API_TOKEN": "x" * 31}):
    out = load(INVARIANT_REQUIRE_TOKEN="1", **env)
    assert isinstance(out, SystemExit) and "INVARIANT_API_TOKEN" in str(out.code), (env, out)
# Only "1" turns it on.
assert load(INVARIANT_REQUIRE_TOKEN="0").REQUIRE_TOKEN is False

svc = load(INVARIANT_REQUIRE_TOKEN="1", INVARIANT_API_TOKEN=GOOD)
c = TestClient(svc.app)
wrong = [None, {"Authorization": GOOD}, auth(""), auth(GOOD[:-1]), auth(GOOD + "x"), auth(GOOD.upper()),
         {"Authorization": f"Basic {GOOD}"}, {"Authorization": f"Bearer  {GOOD}"},
         {"Authorization": ("Bearer " + "é" * 40).encode("latin-1")}]
for headers in wrong:
    r = c.post("/v1/decisions", json=body(), headers=headers)
    assert r.status_code == 401 and r.headers["www-authenticate"] == "Bearer", (headers, r.status_code)
    assert c.get("/v1/scopes", headers=headers).status_code == 401, headers
    # /healthz answers liveness to anyone, and nothing else without the token
    assert c.get("/healthz", headers=headers).json() == {"ok": True}, headers
# a malformed body without the token is a 401, not a 422 that describes the schema
assert c.post("/v1/decisions", json={}).status_code == 401

r = c.post("/v1/decisions", json=body(), headers=auth(GOOD))
assert r.status_code == 200 and r.json()["decision"] == "allow", r.text
assert c.get("/v1/scopes", headers=auth(GOOD)).json()["alice"] == ["frontend"]
h = c.get("/healthz", headers=auth(GOOD)).json()
assert h["ready"] is True and h["policy_version"].startswith("bhavik-"), h
for path in ("/docs", "/redoc", "/openapi.json"):
    assert c.get(path, headers=auth(GOOD)).status_code == 404, path

print("test_auth: OK")
