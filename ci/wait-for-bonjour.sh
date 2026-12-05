#!/bin/sh
# Waits until Bonjour on this Mac answers: a service registered with dns-sd -R shows up in dns-sd -B.
# A freshly booted macOS runner can take a while before mDNSResponder sees its own registrations, and
# synchack's invite tests give discovery only 10 s. This makes the wait explicit and prints how long it took.
set -u
name="ci-warmup-$$"
log="$(mktemp)"
dns-sd -R "$name" _synchack-ci._tcp local 9 >/dev/null 2>&1 &
reg=$!
dns-sd -B _synchack-ci._tcp >"$log" 2>&1 &
browse=$!
trap 'kill $reg $browse 2>/dev/null; rm -f "$log"' EXIT
start=$(date +%s)
limit=${1:-120}
while :; do
  if grep -q "$name" "$log"; then
    echo "Bonjour answered after $(( $(date +%s) - start )) s"
    exit 0
  fi
  if [ $(( $(date +%s) - start )) -ge "$limit" ]; then
    echo "Bonjour did not answer within $limit s:" >&2
    cat "$log" >&2
    exit 1
  fi
  sleep 1
done
