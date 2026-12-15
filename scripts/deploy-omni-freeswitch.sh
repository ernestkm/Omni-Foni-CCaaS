#!/usr/bin/env bash
# Render the standalone FreeSWITCH configuration into OMNI_FS_HOME.
# Secrets come from the environment and are never printed.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
target=${OMNI_FS_HOME:-/opt/omni/freeswitch}

: "${OMNI_ESL_PASSWORD:?set OMNI_ESL_PASSWORD}"
: "${OMNI_EXTENSION_PASSWORD:?set OMNI_EXTENSION_PASSWORD}"
: "${OMNI_SIP_DOMAIN:?set OMNI_SIP_DOMAIN}"
: "${OMNI_SIP_PORT:?set OMNI_SIP_PORT}"
: "${OMNI_SIP_TLS_PORT:?set OMNI_SIP_TLS_PORT}"
: "${OMNI_WSS_PORT:?set OMNI_WSS_PORT}"
: "${XML_CURL_TOKEN:?set XML_CURL_TOKEN}"

esc() { printf '%s' "$1" | sed 's/[&|\\]/\\&/g'; }

install -d -o www-data -g www-data -m 750 \
  "$target"/{conf,db,log,run,recordings,storage,cache,certs,scripts}

rm -rf "$target/conf.new"
cp -a "$root/infra/telephony/freeswitch/conf" "$target/conf.new"

find "$target/conf.new" -type f -print0 | xargs -0 sed -i \
  -e "s|__ESL_PASSWORD__|$(esc "$OMNI_ESL_PASSWORD")|g" \
  -e "s|__EXTENSION_PASSWORD__|$(esc "$OMNI_EXTENSION_PASSWORD")|g" \
  -e "s|__SIP_DOMAIN__|$(esc "$OMNI_SIP_DOMAIN")|g" \
  -e "s|__SIP_PORT__|$(esc "$OMNI_SIP_PORT")|g" \
  -e "s|__SIP_TLS_PORT__|$(esc "$OMNI_SIP_TLS_PORT")|g" \
  -e "s|__WSS_PORT__|$(esc "$OMNI_WSS_PORT")|g" \
  -e "s|__XML_CURL_TOKEN__|$(esc "$XML_CURL_TOKEN")|g"

if grep -RInE '__[A-Z_]+__' "$target/conf.new" >/tmp/omni-fs-unrendered.txt 2>/dev/null; then
  echo 'unrendered placeholders remain in the FreeSWITCH config' >&2
  cut -d: -f1,2 /tmp/omni-fs-unrendered.txt >&2
  exit 1
fi

rm -rf "$target/conf.old"
if [ -d "$target/conf" ]; then mv "$target/conf" "$target/conf.old"; fi
mv "$target/conf.new" "$target/conf"
cp "$root/infra/telephony/freeswitch/scripts/omni_ai_agent.lua" "$target/scripts/omni_ai_agent.lua"
chown -R www-data:www-data "$target"
chmod 750 "$target/conf"
# The PBX service reads recordings through a read-only mount as a different user.
chmod 755 "$target/recordings"
echo "rendered FreeSWITCH config to $target"
