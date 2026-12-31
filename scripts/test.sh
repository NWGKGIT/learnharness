#!/usr/bin/env bash
set -euo pipefail

# Passing a path runs just that suite. Keep Node's per-file process isolation.
if (( $# == 0 )); then
  set -- tests/*.test.ts tests/*.test.tsx
  if [[ ${CI:-} == true ]]; then set -- --test-reporter=dot "$@"; fi
fi

export NODE_ENV=test
export NODE_COMPILE_CACHE="$PWD/node_modules/.cache/node-test"
exec node --import tsx/esm --test --test-concurrency=8 "$@"
