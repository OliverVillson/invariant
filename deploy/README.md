# deploy/: run the decision service where a GitHub runner or a team can reach it

Two containers, started by `compose.yaml`:

| Service | What | Reachable from |
|---|---|---|
| `decision` | `policy/service.py` on Bhavik's Prolog engine (`invariant-policy/`), SWI-Prolog 9.2.9 | the host, on `127.0.0.1:8110` by default; the internet only through Caddy (below) |
| `agentdog` | `agentdog/adapter.py`, AgentDoG-Step-Qwen3.5-0.8B on CPU | only `decision`, on an internal network with no route out (diffs cannot leave the machine) |

Both run as a non-root user, on a read-only filesystem, with no Linux capabilities. The decision image sets
`INVARIANT_REQUIRE_TOKEN=1`: it will not start without a token, and refuses every request without it
(details: [`policy/README.md`](../policy/README.md), "Token").

## Run it

Docker with Compose v2. Everything below runs from `deploy/`.

```sh
cd deploy
cp env.example .env                                    # .env is ignored by git
sed -i.bak "s/^INVARIANT_API_TOKEN=.*/INVARIANT_API_TOKEN=$(openssl rand -hex 32)/" .env && rm .env.bak

docker compose --profile fetch run --rm fetch-model     # once: 1.6 GB of weights into deploy/models/
docker compose up -d --build                            # decision service + adapter
```

`fetch-model` downloads the model at a pinned revision (`a9e014e3…`, in `fetch-model.sh`) and checks every
file against `agentdog-model.sha256`. You can also run `./fetch-model.sh` on the host (needs the `hf` CLI),
or point `AGENTDOG_MODEL_DIR` in `.env` at a copy you already have (e.g.
`../agentdog/models/AgentDoG-Step-Qwen3.5-0.8B`). The weights are mounted read-only and never copied into
an image or into git. The adapter re-checks the hashes on every start and refuses to run on a folder that
does not match, because that folder contains code it imports (`step_inference.py`).

Your team's facts: set `INVARIANT_FACTS` in `.env` to a facts file outside any synced folder. The default is
the invented demo facts (`policy/prolog/facts/demo-bhavik.pl`). Restart `decision` after editing the file.

Check it:

```sh
T=$(sed -n 's/^INVARIANT_API_TOKEN=//p' .env)
curl -s http://127.0.0.1:8110/healthz                                  # {"ok":true}
curl -s -H "Authorization: Bearer $T" http://127.0.0.1:8110/healthz    # ready, engine, detector, policy_version
curl -s -X POST -H "Authorization: Bearer $T" -H 'Content-Type: application/json' http://127.0.0.1:8110/v1/decisions -d '{
  "event_id":"e1","org_id":"demo-org","workspace_id":"demo-repo","member_id":"alice","operation":"modify",
  "path":"frontend/app.ts","path_key":"frontend/app.ts","base_version":"v1","content_sha256":null,
  "diff":"+x","context":{"source":"sync"}}'
```

Then point the clients at it:

- **GitHub workflow**: repository secrets `INVARIANT_DECISION_URL` (`https://<your domain>`, via Caddy) and
  `INVARIANT_API_TOKEN` (the same token). See [`docs/git.md`](../docs/git.md), step 2.
- **SyncHack host, `invariant-git` CLI, `pre-receive` hook**: environment variables
  `INVARIANT_DECISION_URL` (or the host's own URL setting) and `INVARIANT_API_TOKEN`.

Rotate the token: change it in `.env`, `docker compose up -d decision`, then update every client.

## HTTPS: Caddy in front, not TLS in Python

GitHub's hosted runners reach the service over the internet, so the token must travel over TLS. The service
itself speaks plain HTTP; put a reverse proxy in front. `Caddyfile` is a working example:

```sh
# .env: INVARIANT_DOMAIN=invariant.example.com  (a DNS name pointing at this server; ports 80 and 443 open)
docker compose --profile tls up -d
curl -s https://invariant.example.com/healthz
```

Caddy gets and renews a Let's Encrypt certificate by itself, forwards only `/v1/decisions`, `/v1/scopes` and
`/healthz` (anything else is a 404), and caps request bodies at 1 MB. The token is still checked by the
service, not by Caddy. Keep the service's own port on `127.0.0.1` (the default `INVARIANT_BIND`), so the
only way in from outside is HTTPS. Any other proxy (nginx, Traefik, a cloud load balancer) works the same way:
terminate TLS, forward to `decision:8102`, keep the `Authorization` header.

## Hardware

| | Measured |
|---|---|
| Decision service alone | ~40 MB of memory; answers in a few milliseconds (Prolog, no model) |
| Adapter, model loaded | ~3.5 GB of memory (float32 on CPU); the compose file allows 6 GB |
| Adapter, one assessment on CPU | **31 to 48 s** (4 small diffs, one after the other) |

Measured on 5 December 2026, on an Apple M5 laptop, in Docker (OrbStack Linux VM, 10 CPUs, 7.8 GB),
torch 2.15.0 CPU, float32, `AGENTDOG_MAX_NEW_TOKENS=384`. One machine, 4 cases, possibly with other work
running on the host: an order of magnitude, not a benchmark. For comparison, the same model on that kind of
Mac's GPU (MPS, bfloat16, outside Docker) takes 3 to 5 s ([`docs/agentdog-setup.md`](../docs/agentdog-setup.md)).

**On CPU, the hybrid mode does not work as configured.** The decision service gives up on the detector after
10 s (`INVARIANT_DETECTOR_TIMEOUT`) and the clients give up on the decision service after 15 s, so every
change the policy allows comes back `review` with detector `error`. That fails safe (nothing is published
without a human), but the detector adds nothing. On a CPU-only server, use **rules-only** (below). To keep
the detector you need a GPU (CUDA image and runtime not done here) or a much faster CPU; raising the timeouts
also needs the clients' 15 s raised, and the adapter answers one request at a time.

## Rules-only: no adapter

The policy alone decides; a policy `allow` is published without asking a model. No weights, no 1.6 GB
download, ~40 MB of memory. In `.env`:

```sh
INVARIANT_DETECTOR_URL=
INVARIANT_REQUIRE_DETECTOR=0
```

then `docker compose up -d decision` (only that service). **The clients must use the same mode**: set
`INVARIANT_REQUIRE_DETECTOR=0` on the SyncHack host and in the git gate's environment, otherwise they turn
every `allow` with detector `not_run` into review (`docs/git-gate-contract.md`, "Rules-only mode").

## Alternative: a self-hosted runner

If the service should not be on the internet at all, run a GitHub self-hosted runner on the same machine or
network, and point `INVARIANT_DECISION_URL` at `http://127.0.0.1:8110` (or the internal address). No Caddy,
no public port. Two cautions:

- The runner executes workflow jobs of the repository. With `pull_request_target`, the INVARIANT gate never
  runs code from the pull request (see `docs/git.md`), but **any other workflow** that checks out and runs PR
  code on that runner can reach the service and its token. Give the gate its own runner (a dedicated label),
  and do not use self-hosted runners for public repositories.
- The token is still required; keep it in the repository's secrets as with a hosted runner.

## Files

| File | |
|---|---|
| `compose.yaml` | the services, networks and hardening; profiles `tls` (Caddy) and `fetch` (weights) |
| `decision.Dockerfile`, `agentdog.Dockerfile` | images, built from the repository root; their `.dockerignore` lets in only what they copy |
| `requirements-*.txt` | pinned Python versions, the ones tested in `policy/.venv` and `agentdog/.venv` |
| `agentdog-model.sha256` | SHA-256 of every model file at the pinned revision (the model's own `SHA256SUMS`, minus its `README.md`) |
| `fetch-model.sh` | download at the pinned revision and check |
| `agentdog-entrypoint.sh` | checks the mounted weights, then starts the adapter |
| `Caddyfile` | HTTPS reverse proxy |
| `env.example` | the settings, to copy to `.env` |

## Open

- Python packages are pinned by version, not by hash; base images by tag, not by digest.
- The SyncHack host's status probe (`/healthz`, `/v1/scopes` in the Security Center) and
  `npm run invariant:check-service` do not send the token on GET requests, so against this deployment they
  see only `{"ok": true}` and a 401 on scopes. Display only: decisions do send the token and work.
- No GPU image. No rate limiting (a wrong token costs nothing to try; it is 256 bits, so guessing is not a
  practical attack, but a flood is not throttled).
