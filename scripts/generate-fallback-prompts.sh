#!/usr/bin/env bash
# Pre-render fallback prompts through the running VoiceStudio adapter.
# Usage: VOICE_STUDIO_ADAPTER_URL=http://127.0.0.1:18103 scripts/generate-fallback-prompts.sh
set -euo pipefail

VA="${VOICE_STUDIO_ADAPTER_URL:-http://127.0.0.1:18103}"
OUT="${FALLBACK_DIR:-infra/fallback-prompts}"
mkdir -p "$OUT"

texts=(
  "I did not catch that. Let me connect you to an agent."
  "One moment please."
  "I am having trouble hearing you. Please hold while I transfer you."
)

index=0
for text in "${texts[@]}"; do
  index=$((index + 1))
  body=$(node -e 'const t=process.argv[1]; process.stdout.write(JSON.stringify({text:t, format:"wav"}))' "$text")
  curl -fsS --max-time 60 -X POST "$VA/v1/tts" \
    -H 'content-type: application/json' \
    -d "$body" \
    -o "$OUT/fallback-$index.wav"
  echo "wrote $OUT/fallback-$index.wav"
done
