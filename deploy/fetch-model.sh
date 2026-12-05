#!/bin/sh
# Download AgentDoG-Step-Qwen3.5-0.8B at a pinned revision and check every file against
# deploy/agentdog-model.sha256. Usage: deploy/fetch-model.sh [target folder]
# (default: deploy/models/AgentDoG-Step-Qwen3.5-0.8B). Needs the `hf` CLI (pip install huggingface_hub),
# or run it in the adapter image: docker compose --profile fetch run --rm fetch-model
set -eu
REPO=AI45Research/AgentDoG-Step-Qwen3.5-0.8B
REVISION=a9e014e317319a6a4a3b862542619dca0590013e   # the commit the checksums below were taken from
HERE=$(cd "$(dirname "$0")" && pwd)
DEST=${1:-$HERE/models/AgentDoG-Step-Qwen3.5-0.8B}
SUMS=$HERE/agentdog-model.sha256
FILES=$(awk '{print $2}' "$SUMS")

mkdir -p "$DEST"
# shellcheck disable=SC2086  # FILES is a list of plain file names
hf download "$REPO" $FILES --revision "$REVISION" --local-dir "$DEST"
cd "$DEST"
if command -v sha256sum >/dev/null; then sha256sum --check "$SUMS"; else shasum -a 256 --check "$SUMS"; fi
echo "OK: $REPO@$REVISION in $DEST"
