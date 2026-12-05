#!/bin/bash
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
swift_args=(--package-path "$project_root" --configuration release --manifest-cache local "$@")

swift build "${swift_args[@]}"
products="$(swift build "${swift_args[@]}" --show-bin-path)"

app="$project_root/dist/INVARIANT.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
install -m 755 "$products/InvariantMac" "$app/Contents/MacOS/InvariantMac"
install -m 644 "$project_root/Info.plist" "$app/Contents/Info.plist"
ditto "$products/InvariantMac_InvariantMac.bundle" "$app/Contents/Resources/InvariantMac_InvariantMac.bundle"
engine="$project_root/../synchack"
runtime="$app/Contents/Resources/SyncHack"
mkdir -p "$runtime/node_modules"
for item in client-core server shared package.json; do
    ditto "$engine/$item" "$runtime/$item"
done
ditto "$engine/node_modules/ws" "$runtime/node_modules/ws"
film="$project_root/../landing/assets/film"
if [[ -f "$film/invariant-macos.mp4" && -f "$film/invariant-macos.webp" ]]; then
    mkdir -p "$app/Contents/Resources/Motion"
    install -m 644 "$film/invariant-macos.mp4" "$film/invariant-macos.webp" "$app/Contents/Resources/Motion"
fi
if [[ -n "${INVARIANT_NODE_DISTRIBUTION:-}" ]]; then
    distribution="$INVARIANT_NODE_DISTRIBUTION"
    node="$distribution/bin/node"
    executable="$app/Contents/MacOS/node"
    if [[ ! -x "$node" || ! -f "$distribution/LICENSE" ]]; then
        printf 'Use an official Node.js distribution containing bin/node and LICENSE.\n' >&2
        exit 1
    fi
    if [[ "$("$node" -p 'Number(process.versions.node.split(".")[0]) >= 24')" != true ]]; then
        printf 'The bundled runtime must be Node.js 24 or newer.\n' >&2
        exit 1
    fi
    install -m 755 "$node" "$executable"
    install -m 644 "$distribution/LICENSE" "$app/Contents/Resources/Node-LICENSE.txt"
    codesign --force --sign - "$executable"
fi
codesign --force --sign - "$app"
printf '\n%s\n' "$app"
