#!/usr/bin/env bash
# Generates an internal CA and a SIP TLS certificate for the standalone
# FreeSWITCH instance. WebRTC still uses the public ofapp certificate at nginx.
set -euo pipefail

target=${OMNI_CERTS_DIR:-/opt/omni/freeswitch/certs}
domain=${OMNI_SIP_DOMAIN:-pbx.omni.local}

command -v openssl >/dev/null || { echo 'openssl is required' >&2; exit 1; }
install -d -o www-data -g www-data -m 750 "$target"

if [ ! -f "$target/ca.key" ] || [ ! -f "$target/ca.crt" ]; then
  openssl req -x509 -newkey rsa:3072 -nodes -days 3650 \
    -keyout "$target/ca.key" -out "$target/ca.crt" \
    -subj '/CN=Omni-Foni Internal CA' >/dev/null 2>&1
  echo 'generated internal CA'
fi

openssl req -newkey rsa:2048 -nodes \
  -keyout "$target/server.key" -out "$target/server.csr" \
  -subj "/CN=$domain" >/dev/null 2>&1
openssl x509 -req -in "$target/server.csr" \
  -CA "$target/ca.crt" -CAkey "$target/ca.key" -CAcreateserial \
  -out "$target/server.crt" -days 825 >/dev/null 2>&1

cat "$target/server.crt" "$target/ca.crt" > "$target/fullchain.pem"
cat "$target/fullchain.pem" "$target/server.key" > "$target/wss.pem"
# SIP TLS reads tls.pem, or agent.pem plus cafile.pem.
cat "$target/fullchain.pem" "$target/server.key" > "$target/tls.pem"
cat "$target/server.crt" "$target/server.key" > "$target/agent.pem"
cp "$target/ca.crt" "$target/cafile.pem"

chown -R www-data:www-data "$target"
chmod 600 "$target/ca.key" "$target/server.key"
chmod 640 "$target/wss.pem" "$target/tls.pem" "$target/agent.pem"
chmod 644 "$target/ca.crt" "$target/server.crt" "$target/fullchain.pem" "$target/cafile.pem"
echo "wrote SIP TLS material for $domain in $target"
