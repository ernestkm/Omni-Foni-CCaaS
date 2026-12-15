#!/usr/bin/env bash
# Generates the AI disclosure prompt with local FOSS speech synthesis.
set -euo pipefail

command -v espeak-ng >/dev/null || { echo 'espeak-ng is required (apt-get install espeak-ng)' >&2; exit 1; }
command -v sox >/dev/null || { echo 'sox is required' >&2; exit 1; }

target=${OMNI_PROMPTS_DIR:-/opt/omni/freeswitch/prompts}
install -d -o www-data -g www-data -m 755 "$target"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

espeak-ng -v en -s 150 -w "$tmp/disclosure.wav" \
  "This call is handled by an AI assistant. Press zero at any time to speak with a person."
sox "$tmp/disclosure.wav" -r 8000 -c 1 -e signed-integer -b 16 "$target/ai-disclosure.wav"
chown www-data:www-data "$target/ai-disclosure.wav"
chmod 644 "$target/ai-disclosure.wav"
echo "wrote $target/ai-disclosure.wav"
