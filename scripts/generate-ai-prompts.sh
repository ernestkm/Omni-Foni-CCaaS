#!/usr/bin/env bash
# Generates the AI disclosure prompt with local FOSS speech synthesis.
set -euo pipefail

command -v espeak-ng >/dev/null || { echo 'espeak-ng is required (apt-get install espeak-ng)' >&2; exit 1; }
command -v sox >/dev/null || { echo 'sox is required' >&2; exit 1; }

target=${OMNI_PROMPTS_DIR:-/opt/omni/freeswitch/prompts}
install -d -o www-data -g www-data -m 755 "$target"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

make_prompt() {
  local name=$1 text=$2
  espeak-ng -v en -s 150 -w "$tmp/$name.wav" "$text"
  sox "$tmp/$name.wav" -r 8000 -c 1 -e signed-integer -b 16 "$target/$name.wav"
  chown www-data:www-data "$target/$name.wav"
  chmod 644 "$target/$name.wav"
  echo "wrote $target/$name.wav"
}

make_prompt ai-disclosure \
  "This call is handled by an AI assistant. Press zero at any time to speak with a person."
make_prompt recording-disclosure \
  "This call may be recorded for quality and training purposes."
