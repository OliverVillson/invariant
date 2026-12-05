#!/bin/sh
# Check the mounted weights against the pinned hashes, then start the adapter. The model folder holds code
# that the adapter imports (step_inference.py), so a folder that does not match is refused, not used.
set -eu
MODEL=/app/agentdog/models/AgentDoG-Step-Qwen3.5-0.8B
if ! (cd "$MODEL" && sha256sum --check --quiet /app/deploy/agentdog-model.sha256); then
  echo "agentdog: $MODEL is missing or does not match deploy/agentdog-model.sha256; run deploy/fetch-model.sh" >&2
  exit 1
fi
exec uvicorn adapter:app --host 0.0.0.0 --port 8101 --no-server-header
