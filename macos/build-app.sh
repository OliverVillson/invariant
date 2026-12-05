#!/bin/bash
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
swift_args=(--package-path "$project_root" --configuration release --manifest-cache local)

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
codesign --force --sign - "$app"
printf '\n%s\n' "$app"
