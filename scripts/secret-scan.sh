#!/usr/bin/env bash
# Repository secret scan. Checks tracked files only and never prints matches
# with surrounding content beyond the file and line number.
set -euo pipefail

patterns='BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|xox[baprs]-|AIza[0-9A-Za-z_-]{35}'

if git grep -InE "$patterns" -- . ':!package-lock.json' >/tmp/omni-secret-hits.txt 2>/dev/null; then
  echo 'potential secret found in tracked files:' >&2
  cut -d: -f1,2 /tmp/omni-secret-hits.txt >&2
  exit 1
fi

if git ls-files | grep -E '(^|/)\.env($|\.)' | grep -vE '\.example$'; then
  echo 'a real environment file is tracked; remove it and rotate its secrets' >&2
  exit 1
fi

echo 'secret scan clean'
