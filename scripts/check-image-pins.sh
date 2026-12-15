#!/usr/bin/env bash
# Reports container image pinning across Compose files.
# Fails on mutable :latest tags. Digest pinning is reported for follow-up.
set -euo pipefail

verbose=${VERBOSE:-0}
files=$(git ls-files | grep -E '(^|/)docker-compose[^/]*\.ya?ml$' || true)
if [ -z "$files" ]; then
  echo 'no Compose files found' >&2
  exit 1
fi

pinned=0
unpinned=0
floating=0
envManaged=0
while IFS= read -r line; do
  file=${line%%:*}
  rest=${line#*:}
  lineno=${rest%%:*}
  content=${rest#*:}
  image=$(printf '%s' "$content" | sed -nE 's/^[[:space:]]*image:[[:space:]]*//p')
  [ -n "$image" ] || continue
  case "$image" in
    '${'*)
      envManaged=$((envManaged + 1))
      ;;
    *:latest|*:latest@*)
      echo "FLOATING $file:$lineno $image"
      floating=$((floating + 1))
      ;;
    *@sha256:*)
      pinned=$((pinned + 1))
      ;;
    *)
      if [ "$verbose" = "1" ]; then echo "UNPINNED $file:$lineno $image"; fi
      unpinned=$((unpinned + 1))
      ;;
  esac
done < <(grep -nE '^[[:space:]]*image:' $files 2>/dev/null || true)

echo "image check: pinned=$pinned env-managed=$envManaged unpinned=$unpinned floating=$floating (set VERBOSE=1 to list unpinned)"
if [ "$floating" -gt 0 ]; then
  echo 'mutable :latest image tags are not allowed' >&2
  exit 1
fi
