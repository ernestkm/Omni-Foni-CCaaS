#!/usr/bin/env bash
# Non-destructive smoke test for the voice platform.
# Requires the services to be running. Never prints secrets.
set -euo pipefail

CC="${CONTACT_CENTER_URL:-http://127.0.0.1:18100}"
AG="${AGENTIC_URL:-http://127.0.0.1:18101}"
VG="${VOICE_GATEWAY_URL:-http://127.0.0.1:18102}"
VA="${VOICE_STUDIO_ADAPTER_URL:-http://127.0.0.1:18103}"
OLLAMA="${OLLAMA_URL:-http://127.0.0.1:11434}"
TENANT="${TENANT_ID:-11111111-1111-1111-1111-111111111111}"

check() {
  local url=$1 label=$2
  curl -fsS --max-time 5 "$url" >/dev/null
  echo "ok   $label"
}

optional() {
  local url=$1 label=$2
  if curl -fsS --max-time 5 "$url" >/dev/null 2>&1; then
    echo "ok   $label"
  else
    echo "warn $label unavailable at $url"
  fi
}

echo "== health =="
check "$CC/healthz" "contact-center"
check "$AG/healthz" "agentic"
check "$VG/healthz" "voice-gateway"
optional "$VA/healthz" "voice-studio-adapter"
optional "$VA/readyz" "voice-studio upstream"
optional "$OLLAMA/api/tags" "ollama"

echo "== wallboard =="
if [ -n "${CONTEXT_SECRET:-}" ]; then
  CTX=$(node "$(dirname "$0")/mint-context.js" "$TENANT" smoke)
  curl -fsS --max-time 5 -H "x-omni-context: $CTX" "$CC/wallboard/snapshot" | node -e '
let raw=""; process.stdin.on("data",(c)=>raw+=c); process.stdin.on("end",()=>{
  const s=JSON.parse(raw);
  if (typeof s.waiting !== "number" || typeof s.available_agents !== "number") process.exit(1);
  console.log("ok   wallboard snapshot", JSON.stringify({waiting:s.waiting, agents:s.available_agents}));
});'
else
  echo "skip wallboard snapshot (CONTEXT_SECRET not set)"
fi

if [ "${RUN_AGENTIC:-0}" = "1" ]; then
  echo "== agentic handle =="
  if [ -z "${CONTEXT_SECRET:-}" ]; then
    echo "skip CONTEXT_SECRET not set"
  else
    CTX=$(node "$(dirname "$0")/mint-context.js" "$TENANT" smoke)
    curl -fsS --max-time 60 -X POST "$AG/api/agentic/handle" \
      -H "content-type: application/json" \
      -H "x-omni-context: $CTX" \
      -d '{"event":"smoke","text":"Where is my order?"}' \
      | node -e 'let r="";process.stdin.on("data",c=>r+=c);process.stdin.on("end",()=>{const j=JSON.parse(r); if(!j.status) process.exit(1); console.log("ok   agentic status", j.status);});'
  fi
else
  echo "skip agentic handle (set RUN_AGENTIC=1 to enable)"
fi

echo "smoke test passed"
