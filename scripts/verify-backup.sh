#!/usr/bin/env bash
# Dumps the configured database, restores it into a scratch database, and
# compares row counts. The scratch database is always dropped.
# Usage: ADMIN_DATABASE_URL=postgres://... scripts/verify-backup.sh
set -euo pipefail

url=${ADMIN_DATABASE_URL:-${DATABASE_URL:-}}
[ -n "$url" ] || { echo 'ADMIN_DATABASE_URL or DATABASE_URL is required' >&2; exit 1; }
for tool in pg_dump psql; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

base=${url%/*}
source_db=${url##*/}
scratch="omni_verify_$(date -u +%Y%m%d%H%M%S)_$$"
dump=$(mktemp)
restore_log=$(mktemp)
tables=${VERIFY_TABLES:-'tenants pbx_domains pbx_extensions cc_messages ai_audit_chain pbx_cdr ai_call_summaries cc_queues cc_agents'}

cleanup() {
  rm -f "$dump" "$restore_log"
  psql "$base/postgres" -v ON_ERROR_STOP=0 \
    -c "DROP DATABASE IF EXISTS \"$scratch\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "dumping $source_db"
pg_dump -Fp --no-owner --no-privileges -d "$url" -f "$dump"
# A newer pg_dump can emit settings the server version does not know.
sed -i '/^SET transaction_timeout/d' "$dump"

echo "restoring into $scratch"
psql "$base/postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$scratch\";" >/dev/null
if ! psql "${base}/${scratch}" -v ON_ERROR_STOP=1 -f "$dump" >"$restore_log" 2>&1; then
  echo 'restore failed:' >&2
  tail -10 "$restore_log" >&2
  exit 1
fi

failed=0
for table in $tables; do
  source_count=$(psql "$url" -tA -c "SELECT count(*) FROM $table")
  restored_count=$(psql "${base}/${scratch}" -tA -c "SELECT count(*) FROM $table")
  if [ "$source_count" = "$restored_count" ]; then
    echo "ok $table $source_count"
  else
    echo "MISMATCH $table source=$source_count restored=$restored_count"
    failed=1
  fi
done

if [ "$failed" -ne 0 ]; then
  echo 'backup verification failed' >&2
  exit 1
fi
echo 'backup verification passed'
