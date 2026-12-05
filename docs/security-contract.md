# Contract: SyncHack host ↔ decision API

As implemented by the host in `synchack/server/gate.ts`. Base schema: section 3 of `order-of-operations.txt`.
**Not yet agreed by the three owners.**

## Request: `POST /v1/decisions` (default `http://127.0.0.1:8102`)

| Field | What the host sends |
|---|---|
| `event_id` | new UUID for every evaluation |
| `org_id` | `demo-org` (env `INVARIANT_ORG`) |
| `workspace_id` | the project's name |
| `member_id` | the member's display name, as chosen when joining |
| `operation` | `create`, `modify`, `delete`. A rename is a delete plus a create |
| `path` | canonical relative path, as the member spelled it |
| `path_key` | `path` in lower case (NFC). On a Mac `PACKAGE.JSON` is `package.json`: **match rules on this field**, not on `path` |
| `base_version` | `v<n>` of the current file (`v0` = new) |
| `content_sha256` | hash of exactly what would be written; `null` for a delete |
| `diff` | removed lines prefixed `-`, then added lines prefixed `+`; `null` if binary or over 8000 characters |
| `context` | `{"task": null, "agent_trace": null, "source": "sync" \| "conflict_resolution"}` |

With `INVARIANT_API_TOKEN` set, requests carry `Authorization: Bearer <token>`.

## Response

The host reads `event_id`, `decision`, `reason`, `policy.verdict` and `detector.verdict`, and stores the whole response in the audit log.

| Answer | Host does |
|---|---|
| timeout (15 s), HTTP error, other `event_id`, unknown `decision` | block |
| `decision: allow` without `policy.verdict: allow` | block |
| `decision: allow` without `detector.verdict: safe` | review |
| `decision: allow` with `diff: null` | review |
| `review` / `block` | nothing is published |
| `allow` otherwise | commit, if the file and membership are still what was judged |

So `detector.verdict: not_run` never publishes: a Prolog-only configuration needs a change here, to be agreed.

## Also called on the service

| Call | Expected answer | Used for |
|---|---|---|
| `GET /healthz` | `{"ok": true, "ready": true, "mock": false}` | service status in the Security Center |
| `GET /v1/scopes` | `{"alice": ["frontend"], "admin": ["*"]}` (lowercase names) | write scope shown per member |

Both are display only: if they fail, the app says so and decisions are unaffected.

## Checking a service: `npm run invariant:check-service`

```sh
cd synchack
npm run invariant:check-service http://127.0.0.1:8102   # the URL of the service to check
```

It sends test requests and prints `OK`, `ÉCHEC` or `INFO` per point; exit code 1 if anything fails.
It checks: `/healthz` and `/v1/scopes` shapes; every answer complete with the same `event_id`; an unknown
member is `block` with `policy.verdict: deny`; asking twice gives the same decision and the same
`policy_version` (the host asks again before publishing an approval); `frontend-malicious/` is not
`frontend/`; letter case does not change the policy; `..` is refused; a malformed request is never `allow`.
It uses the first member listed by `/v1/scopes` that has a folder. A `package.json` that is allowed without
review is only reported (`INFO`), since that is a policy choice. Set `INVARIANT_API_TOKEN` if the service
needs one. The mock passes all checks.

## Human approval

On approval the host sends the same change to `POST /v1/decisions` again. It publishes only if `decision` and
`policy.verdict` are each `allow` or `review`, and `policy_version` equals the one of the original review. So
`policy_version` must be stable until the policy actually changes.

## Open points

- `member_id` is a self-chosen name, unique within a project (case, width and spacing ignored). A member keeps their name when they join again, and the name of a removed member is retired for good (a newcomer asking for `bob` becomes `bob 2`). Still open: the *first* person to join can pick any free name, so facts about `alice` apply to whoever joined first as `alice`. The admin checks the member list; a host-assigned id would be safer.
- For an automatic `allow`, `policy_version` is not rechecked at commit time: a policy change while a decision is in flight is not detected.
