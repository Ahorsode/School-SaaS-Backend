#!/usr/bin/env bash
# Smoke test for the built Cloudflare Worker (run `npm run build:worker` first).
# Serves .cloudflare/output in the local Workers runtime (workerd) and checks that:
#   - NestJS answers GET /health
#   - repeated and parallel GET /health/ready calls all reach the database
#     (a Worker may not reuse a connection across requests; see src/database/db-client-source.ts)
# Needs a throwaway Postgres in LOCAL_DATABASE_URL (or `npm run dev:db`). Never a real database.
set -euo pipefail

PORT="${WORKER_SMOKE_PORT:-8789}"
BASE="http://localhost:${PORT}"
LOG="$(mktemp)"

npx vite preview --port "$PORT" --strictPort >"$LOG" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

fail() {
  echo "Worker smoke test failed: $1"
  echo "--- worker log ---"
  cat "$LOG"
  exit 1
}

for _ in $(seq 1 60); do
  curl -sf -o /dev/null "$BASE/health" && break
  sleep 2
done
curl -sf "$BASE/health" >/dev/null || fail "GET /health did not return 200"

for i in 1 2 3 4 5 6; do
  curl -sf -o /dev/null "$BASE/health/ready" || fail "sequential GET /health/ready #$i"
done

pids=()
for _ in 1 2 3 4; do
  curl -sf -o /dev/null "$BASE/health/ready" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do
  wait "$pid" || fail "parallel GET /health/ready"
done

echo "Worker smoke test passed: /health, 6 sequential and 4 parallel /health/ready"
