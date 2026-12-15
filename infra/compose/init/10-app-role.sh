#!/bin/sh
# Runs after db/schema.sql during first Postgres volume initialisation.
# Rotates the development app_user password when APP_DB_PASSWORD is supplied.
set -eu
if [ -z "${APP_DB_PASSWORD:-}" ]; then
  echo "APP_DB_PASSWORD not set; app_user keeps the development password" >&2
  exit 0
fi
case "$APP_DB_PASSWORD" in
  *[!A-Za-z0-9_.-]*)
    echo "APP_DB_PASSWORD must match [A-Za-z0-9_.-]" >&2
    exit 1
    ;;
esac
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -c "ALTER ROLE app_user WITH PASSWORD '$APP_DB_PASSWORD';"
