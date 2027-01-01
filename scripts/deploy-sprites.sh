#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Snowglobe — Fly.io Hack-mas 2026 Full Public Deploy (Free-Plan Safe: 3 Sprites)
#
# Deploys:
#   1. snowglobe-base    -> `http` (8080, public) Budget App + `control` (3000, public) Control Room PWA
#   2. snowglobe-fork-a  -> real `fly sprites fork` of snowglobe-base (Pragmatic CFO Terminal)
#   3. snowglobe-fork-b  -> real `fly sprites fork` of snowglobe-base (Diverged Wildcard)
#
# ZERO API keys on any Sprite! All 3 Sprites talk to Pinecone 2026-10 Documents API
# through the Fly.io Sprites Connector (`http://sprite.internal/v1/gateway/pinecone/...`).
# ==============================================================================

SPRITE_BASE="${SPRITE_BASE_NAME:-snowglobe-base}"
SPRITE_FORK_A="${SPRITE_FORK_A_NAME:-snowglobe-fork-a}"
SPRITE_FORK_B="${SPRITE_FORK_B_NAME:-snowglobe-fork-b}"
PINECONE_INDEX_NAME="${PINECONE_INDEX_NAME:-snowglobe-swarm}"
REMOTE_DIR="/home/sprite/snowglobe"

if ! command -v fly >/dev/null 2>&1; then
  echo "❌ fly CLI not found. Install it first: brew install flyctl && fly auth login"
  exit 1
fi

echo "❄️  1/8 Checking Fly.io login..."
fly auth whoami

echo "❄️  2/8 Ensuring base Sprite (${SPRITE_BASE}) exists..."
fly sprites create "${SPRITE_BASE}" 2>/dev/null || echo "   ✓ Using existing Sprite: ${SPRITE_BASE}"

echo "❄️  3/8 Verifying zero-key Pinecone Sprites Connector inside ${SPRITE_BASE}..."
fly sprites exec -s "${SPRITE_BASE}" -- sprite-env connectors find pinecone || true

echo "❄️  4/8 Uploading Snowglobe code to ${SPRITE_BASE}:${REMOTE_DIR} (excluding .env & local data — 0 keys on VM!)..."
COPYFILE_DISABLE=1 tar --exclude='node_modules' --exclude='data' --exclude='.git' --exclude='.env' -cf - . | \
  fly sprites exec -s "${SPRITE_BASE}" -- bash -lc "mkdir -p '${REMOTE_DIR}' && rm -rf '${REMOTE_DIR}/data' && tar -xf - -C '${REMOTE_DIR}'"

echo "❄️  5/8 Registering base 'http' Budget Service (port 8080, public)..."
fly sprites services unregister "${SPRITE_BASE}" control --yes 2>/dev/null || true
fly sprites services register "${SPRITE_BASE}" http \
  --port 8080 \
  --cwd "${REMOTE_DIR}" \
  --env SNOWGLOBE_MODE=sprites \
  --env BUDGET_PORT=8080 \
  --env SPRITE_ID=base \
  --env PINECONE_INDEX_NAME="${PINECONE_INDEX_NAME}" \
  -- bash -lc "exec node --no-warnings src/budget-app/server.mjs"

fly sprites config update "${SPRITE_BASE}" --url-auth public --yes

BASE_URL=$(fly sprites url -s "${SPRITE_BASE}" | grep -Eo 'https://[^ ]+' | head -n 1)
echo "   ✓ Waiting for ${BASE_URL}/health ..."
for i in $(seq 1 25); do
  if curl -sf "${BASE_URL}/health" >/dev/null 2>&1; then break; fi
  sleep 1
done

echo "❄️  6/8 Creating clean baseline checkpoint & running real 'fly sprites fork' for Fork A and Fork B..."
CKPT_OUT=$(fly sprites checkpoint create -s "${SPRITE_BASE}" --comment "Snowglobe clean Hack-mas baseline" 2>&1)
echo "${CKPT_OUT}"
CKPT_ID=$(echo "${CKPT_OUT}" | grep -Eo 'v[0-9]+' | head -n 1 || true)
if [ -z "${CKPT_ID}" ]; then
  CKPT_ID=$(fly sprites checkpoint list -s "${SPRITE_BASE}" | grep -Eo 'v[0-9]+' | head -n 1)
fi
echo "   ✓ Baseline checkpoint: ${CKPT_ID}"

# Clean up any old forks so we stay strictly <= 3 Sprites on Free Plan
fly sprites destroy "${SPRITE_FORK_A}" --yes --wait 2>/dev/null || true
fly sprites destroy "${SPRITE_FORK_B}" --yes --wait 2>/dev/null || true

fly sprites fork "${SPRITE_BASE}" --checkpoint "${CKPT_ID}" --name "${SPRITE_FORK_A}" --yes
fly sprites fork "${SPRITE_BASE}" --checkpoint "${CKPT_ID}" --name "${SPRITE_FORK_B}" --yes

fly sprites config update "${SPRITE_FORK_A}" --url-auth public --yes
fly sprites config update "${SPRITE_FORK_B}" --url-auth public --yes

FORK_A_URL=$(fly sprites url -s "${SPRITE_FORK_A}" | grep -Eo 'https://[^ ]+' | head -n 1)
FORK_B_URL=$(fly sprites url -s "${SPRITE_FORK_B}" | grep -Eo 'https://[^ ]+' | head -n 1)

echo "   ✓ Waiting for Fork A (${FORK_A_URL}) and Fork B (${FORK_B_URL})..."
for i in $(seq 1 25); do
  if curl -sf "${FORK_A_URL}/health" >/dev/null 2>&1 && curl -sf "${FORK_B_URL}/health" >/dev/null 2>&1; then break; fi
  sleep 1
done

echo "❄️  7/8 Registering public 'control' Control Room Service (port 3000) on ${SPRITE_BASE}..."
fly sprites services register "${SPRITE_BASE}" control \
  --port 3000 \
  --cwd "${REMOTE_DIR}" \
  --env SNOWGLOBE_MODE=sprites \
  --env PORT=3000 \
  --env PINECONE_INDEX_NAME="${PINECONE_INDEX_NAME}" \
  --env SPRITE_BASE_URL="${BASE_URL}" \
  --env SPRITE_FORK_A_URL="${FORK_A_URL}" \
  --env SPRITE_FORK_B_URL="${FORK_B_URL}" \
  -- bash -lc "exec node --no-warnings src/orchestrator/server.mjs"

fly sprites config update "${SPRITE_BASE}" --url-auth public --public-service control --yes

CONTROL_URL=$(fly sprites services list -s "${SPRITE_BASE}" | grep -Eo 'https://control[^ ]+' | head -n 1 || true)
if [ -z "${CONTROL_URL}" ]; then
  CONTROL_URL=$(fly sprites services list -s "${SPRITE_BASE}" --json | node -e "
    const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
    const list = Array.isArray(d) ? d : (d.services || []);
    const c = list.find(s => s.name === 'control');
    console.log(c?.url || c?.public_url || '');
  " 2>/dev/null || true)
fi

echo "   ✓ Waiting for Public Control Room (${CONTROL_URL})..."
if [ -n "${CONTROL_URL}" ]; then
  for i in $(seq 1 25); do
    if curl -sf "${CONTROL_URL}/health" >/dev/null 2>&1; then break; fi
    sleep 1
  done

  echo "❄️  8/8 Pre-warming live 3-Universe Pinecone Swarm Demo so judges see all 3 universes instantly..."
  curl -sf -X POST "${CONTROL_URL}/api/fork-mutate" \
    -H "Content-Type: application/json" \
    -d '{"prompt":"Audit zombie subscriptions unused for 30+ days and add a SQLite savings goals tracker"}' \
    | head -c 260 && echo "..."
fi

echo ""
echo "=============================================================================="
echo "🎉 SNOWGLOBE IS 100% LIVE ON FLY.IO SPRITES (0 API KEYS ON ANY VM!)"
echo "=============================================================================="
echo "🌐 PUBLIC HACK-MAS DEMO URL (Submit this!):"
echo "   ${CONTROL_URL:-(run: fly sprites services list -s ${SPRITE_BASE})}"
echo ""
echo "❄️  The 3 Live Forked Sprites (Free-Plan Safe: 3/3):"
echo "   1. Base   (Light Consumer Wallet):    ${BASE_URL}"
echo "   2. Fork A (Bloomberg CFO Terminal):   ${FORK_A_URL}"
echo "   3. Fork B (Neon Plum Kanban Studio):  ${FORK_B_URL}"
echo "=============================================================================="
