#!/usr/bin/env bash
# Builds the app, starts it with a FAKE cover source and a throw-away database, runs the browser checks, stops it.
#
#   bash e2e/run.sh                 smoke + motion + graph + theory + lab + owner + owner-bound + storage + accounts + stream
#   bash e2e/run.sh smoke graph     only the named ones
#   E2E_PORT=3100 SHOTS=./shots bash e2e/run.sh
#
# Needs Chromium for Playwright:  npx playwright install chromium   (the first time only)
set -u
cd "$(dirname "$0")/.."

PORT="${E2E_PORT:-3100}"
TMP="$(mktemp -d)"
export SHOTS="${SHOTS:-$PWD/e2e/shots}"
export BASE="http://127.0.0.1:${PORT}"
mkdir -p "$SHOTS"
SUITES=("$@")
[ ${#SUITES[@]} -eq 0 ] && SUITES=(smoke motion liquid graph theory lab owner owner-bound storage accounts stream)

node scripts/build.ts >/dev/null || { echo "build failed"; exit 1; }

# a throw-away owner key for this run only (the server hashes it, the owner suite types it into the key screen)
export E2E_OWNER_KEY="${E2E_OWNER_KEY:-e2e-owner-key-Qm4x9Zt7Lp2c}"

# the suites share one server and one IP: without this the global limit of 120 requests a minute stops a later suite
NODE_ENV=production COOKIE_SECURE=false PORT="$PORT" HOST=127.0.0.1 LOG_LEVEL="${LOG_LEVEL:-warn}" AI_DEFAULT_PROVIDER=local RATE_GLOBAL_PER_MIN=100000 OWNER_KEY="$E2E_OWNER_KEY" \
  DATABASE_PATH="$TMP/e2e.sqlite" COVER_CACHE_DIR="$TMP/covers" \
  node --disable-warning=ExperimentalWarning e2e/server.mjs >"$TMP/server.log" 2>&1 &
SERVER=$!
SERVER2=""
SERVER3=""
SERVER4=""
SERVER5=""
trap 'kill $SERVER $SERVER2 $SERVER3 $SERVER4 $SERVER5 2>/dev/null; cp "$TMP/server.log" "$SHOTS/server.log" 2>/dev/null; rm -rf "$TMP"' EXIT

for _ in $(seq 1 60); do
  curl -sf "$BASE/api/config" >/dev/null && break
  kill -0 $SERVER 2>/dev/null || { echo "the server did not start:"; cat "$TMP/server.log"; exit 1; }
  sleep 0.25
done

# a panel tied to one account (OWNER_LOGIN) needs a server of its own: the main one lets the key alone in.
# This one also keeps a copy of its data in a folder (STORAGE_PROVIDER=file), so the «Копия данных» rows and the "save now" button have something to show.
if [[ " ${SUITES[*]} " == *" owner-bound "* ]]; then
  BOUND_PORT=$((PORT + 1))
  export BASE_BOUND="http://127.0.0.1:${BOUND_PORT}"
  export E2E_OWNER_LOGIN="${E2E_OWNER_LOGIN:-aesox}"
  mkdir -p "$TMP/copy-bound"
  NODE_ENV=production COOKIE_SECURE=false PORT="$BOUND_PORT" HOST=127.0.0.1 LOG_LEVEL="${LOG_LEVEL:-warn}" AI_DEFAULT_PROVIDER=local RATE_GLOBAL_PER_MIN=100000 OWNER_KEY="$E2E_OWNER_KEY" OWNER_LOGIN="$E2E_OWNER_LOGIN" \
    STORAGE_PROVIDER=file STORAGE_DIR="$TMP/copy-bound" REGISTRATION_ENABLED=auto \
    DATABASE_PATH="$TMP/bound.sqlite" COVER_CACHE_DIR="$TMP/covers-bound" \
    node --disable-warning=ExperimentalWarning e2e/server.mjs >"$TMP/server-bound.log" 2>&1 &
  SERVER2=$!
  for _ in $(seq 1 60); do
    curl -sf "$BASE_BOUND/api/config" >/dev/null && break
    kill -0 $SERVER2 2>/dev/null || { echo "the second server did not start:"; cat "$TMP/server-bound.log"; exit 1; }
    sleep 0.25
  done
fi

# a server whose copy of the data cannot be read (the manifest in the folder is junk): it must stop the writes and say why, not start "fresh" over it.
# No OWNER_LOGIN here: the key alone opens the panel, which is how the owner sees what is wrong.
if [[ " ${SUITES[*]} " == *" storage "* ]]; then
  BLOCKED_PORT=$((PORT + 2))
  export BASE_BLOCKED="http://127.0.0.1:${BLOCKED_PORT}"
  mkdir -p "$TMP/copy-blocked"
  printf 'this is not a manifest of a copy' >"$TMP/copy-blocked/solvex%3Amanifest"
  NODE_ENV=production COOKIE_SECURE=false PORT="$BLOCKED_PORT" HOST=127.0.0.1 LOG_LEVEL="${LOG_LEVEL:-warn}" AI_DEFAULT_PROVIDER=local RATE_GLOBAL_PER_MIN=100000 OWNER_KEY="$E2E_OWNER_KEY" \
    STORAGE_PROVIDER=file STORAGE_DIR="$TMP/copy-blocked" REGISTRATION_ENABLED=auto \
    DATABASE_PATH="$TMP/blocked.sqlite" COVER_CACHE_DIR="$TMP/covers-blocked" \
    node --disable-warning=ExperimentalWarning e2e/server.mjs >"$TMP/server-blocked.log" 2>&1 &
  SERVER3=$!
  for _ in $(seq 1 60); do
    curl -sf "$BASE_BLOCKED/api/config" >/dev/null && break
    kill -0 $SERVER3 2>/dev/null || { echo "the third server did not start:"; cat "$TMP/server-blocked.log"; exit 1; }
    sleep 0.25
  done
fi

# several people and two devices: a server of its own, because its registrations and solved tasks would run into the limits of the shared one
if [[ " ${SUITES[*]} " == *" accounts "* ]]; then
  ACCOUNTS_PORT=$((PORT + 3))
  export BASE_ACCOUNTS="http://127.0.0.1:${ACCOUNTS_PORT}"
  NODE_ENV=production COOKIE_SECURE=false PORT="$ACCOUNTS_PORT" HOST=127.0.0.1 LOG_LEVEL="${LOG_LEVEL:-warn}" AI_DEFAULT_PROVIDER=local RATE_GLOBAL_PER_MIN=100000 RATE_SOLVE_PER_MIN=1000 \
    DATABASE_PATH="$TMP/accounts.sqlite" COVER_CACHE_DIR="$TMP/covers-accounts" \
    node --disable-warning=ExperimentalWarning e2e/server.mjs >"$TMP/server-accounts.log" 2>&1 &
  SERVER4=$!
  for _ in $(seq 1 60); do
    curl -sf "$BASE_ACCOUNTS/api/config" >/dev/null && break
    kill -0 $SERVER4 2>/dev/null || { echo "the accounts server did not start:"; cat "$TMP/server-accounts.log"; exit 1; }
    sleep 0.25
  done
fi

# the answer while it is being written: the AI of this server is a stand-in that the suite starts itself (e2e/stream.mjs)
if [[ " ${SUITES[*]} " == *" stream "* ]]; then
  STREAM_PORT=$((PORT + 4))
  export BASE_STREAM="http://127.0.0.1:${STREAM_PORT}"
  export MOCK_AI_PORT=$((PORT + 5))
  NODE_ENV=production COOKIE_SECURE=false PORT="$STREAM_PORT" HOST=127.0.0.1 LOG_LEVEL="${LOG_LEVEL:-warn}" RATE_GLOBAL_PER_MIN=100000 RATE_SOLVE_PER_MIN=1000 \
    AI_DEFAULT_PROVIDER=openai OPENAI_BASE_URL="http://127.0.0.1:${MOCK_AI_PORT}/v1" OPENAI_API_KEY=e2e-stand-in-not-a-key OPENAI_DEFAULT_MODEL=mock-model \
    DATABASE_PATH="$TMP/stream.sqlite" COVER_CACHE_DIR="$TMP/covers-stream" \
    node --disable-warning=ExperimentalWarning e2e/server.mjs >"$TMP/server-stream.log" 2>&1 &
  SERVER5=$!
  for _ in $(seq 1 60); do
    curl -sf "$BASE_STREAM/api/config" >/dev/null && break
    kill -0 $SERVER5 2>/dev/null || { echo "the stream server did not start:"; cat "$TMP/server-stream.log"; exit 1; }
    sleep 0.25
  done
fi

STATUS=0
for s in "${SUITES[@]}"; do
  echo "── $s ──────────────────────────────"
  node "e2e/$s.mjs" || STATUS=1
done
if [ $STATUS -eq 0 ]; then
  echo "e2e: all suites passed"
else
  echo "e2e: FAILED. Last lines of the server log (LOG_LEVEL=info shows every request):"
  tail -n 12 "$TMP/server.log" | cut -c1-220
fi
exit $STATUS
