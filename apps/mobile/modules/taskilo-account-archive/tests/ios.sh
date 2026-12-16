#!/bin/bash
set -euo pipefail
taskRoot="$(cd "$(dirname "$0")/.." && pwd)"
taskOutput="$(mktemp -d "${TMPDIR:-/tmp}/taskilo-archive-test.XXXXXX")"
taskFixture=""
cleanup() {
  taskExit=$?
  trap - EXIT
  if [ -n "$taskFixture" ]; then
    kill "$taskFixture" 2>/dev/null || true
    wait "$taskFixture" 2>/dev/null || true
  fi
  rm -rf "$taskOutput"
  exit "$taskExit"
}
trap cleanup EXIT
swiftc -swift-version 6 -module-cache-path "$taskOutput/modules" \
  "$taskRoot/ios/AccountArchiveTransfers.swift" "$taskRoot/tests/AccountArchiveTransfersTests.swift" \
  -o "$taskOutput/tests"
node "$taskRoot/tests/fixture.mjs" "$taskOutput/endpoint" &
taskFixture=$!
for taskAttempt in {1..100}; do
  if [ -s "$taskOutput/endpoint" ]; then break; fi
  sleep 0.05
done
test -s "$taskOutput/endpoint"
"$taskOutput/tests" "$(cat "$taskOutput/endpoint")"
