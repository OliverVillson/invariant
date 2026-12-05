#!/bin/sh
# Real processes: gated host + MOCK decision service + two CLI clients, all in a temp folder.
# Does not touch your everyday synchack (own ports, own SYNCHACK_HOME). Run from anywhere.
cd "$(dirname "$0")/.." || exit 1
D=$(mktemp -d)
export SYNCHACK_DISCOVER=0 SYNCHACK_SERVER=http://localhost:8788
mkdir -p "$D/admin/frontend" && echo "app v1" > "$D/admin/frontend/app.ts"
trap 'kill $HOST $MOCK $ADMIN $ALICE 2>/dev/null' EXIT

INVARIANT_HOME="$D/host" node server/invariant-host.ts > "$D/host.log" 2>&1 & HOST=$!
node server/invariant-mock.ts > "$D/mock.log" 2>&1 & MOCK=$!
sleep 2
SYNCHACK_HOME="$D/h-admin" node client-core/cli.ts create "$D/admin" --user admin > "$D/admin.log" 2>&1 & ADMIN=$!
sleep 3
CODE=$(grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}' "$D/admin.log" | head -1)
SYNCHACK_HOME="$D/h-alice" node client-core/cli.ts join "$CODE" "$D/alice" --user alice > "$D/alice.log" 2>&1 & ALICE=$!
sleep 4

check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2'"; FAILED=1; fi; }
check "alice receives the project" "$(cat "$D/alice/frontend/app.ts" 2>/dev/null)" "app v1"
echo "app v2" > "$D/alice/frontend/app.ts"
mkdir -p "$D/alice/backend" && echo "backdoor" > "$D/alice/backend/x.ts"
sleep 3
check "allowed edit reaches admin" "$(cat "$D/admin/frontend/app.ts")" "app v2"
check "out-of-scope file stays away" "$(cat "$D/admin/backend/x.ts" 2>/dev/null)" ""
kill $MOCK; sleep 1
echo "app v3" > "$D/alice/frontend/app.ts"
sleep 3
check "decision service down: nothing syncs" "$(cat "$D/admin/frontend/app.ts")" "app v2"
echo; grep INVARIANT "$D/alice.log"
echo "logs in $D"
[ -z "$FAILED" ]
