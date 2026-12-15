# Production runbook (Phase 0 only)

This stack is still the Phase 0 thin-core slice: Node core, PostgreSQL with RLS,
a static dev UI, Keycloak identity, and append-only audit. It is not a full
CCaaS deployment. WhatsApp, email, voice, AI flows, Temporal, NATS, and the
full React/Carbon inbox are out of scope here.

## Host layout

- Public DNS name: **`ofapp.hostedservices.cloud`**.
- Cloudflare proxies the name (orange cloud); TLS at the edge is terminated by
  Cloudflare, which connects to this origin over HTTPS (Full, strict).
- Host **nginx** owns 80/443 and is the only public entry point. Apache and
  ISPConfig are not part of this app's routing.
- Docker publishes only loopback ports: core on `127.0.0.1:18080`, Keycloak on
  `127.0.0.1:18081`. Ports 8080/8081 on this host are already taken by other
  services, so they are not used.
- Keycloak listens on `/auth`, so its browser URLs are
  `https://ofapp.hostedservices.cloud/auth/realms/ccaas/...`.
- The realm's `frontendUrl` attribute is
  `https://ofapp.hostedservices.cloud/auth`. This is required because
  `KC_HOSTNAME_PATH` alone does not add `/auth` to the discovery document.
- Core's issuer is exactly
  `https://ofapp.hostedservices.cloud/auth/realms/ccaas`; JWKS is fetched
  internally over
  `http://keycloak:8080/auth/realms/ccaas/protocol/openid-connect/certs`.

`PUBLIC_BASE_URL` drives every host-dependent value: `KC_HOSTNAME`,
`KEYCLOAK_ISSUER`, `KEYCLOAK_TOKEN_URL`, and the realm template's
`frontendUrl`/redirect URIs. Changing hosts means changing that one value,
regenerating the realm, and updating the realm in a live Keycloak (realm import
is skipped when the realm already exists).

## DNS and TLS

1. At Cloudflare (the zone's nameservers are Cloudflare, not the registrar),
   keep a proxied `A` record for `ofapp` pointing at the origin IP.
2. Origin certificate: issue a Let's Encrypt certificate with an acme.sh
   DNS-01 challenge through the Cloudflare API. HTTP-01 through an orange-cloud
   proxy is unreliable, and the Cloudflare token on this host has no Origin CA
   write scope.

   ```sh
   set -a; . /root/.cloudflare.env; set +a
   ~/.acme.sh/acme.sh --issue --dns dns_cf \
       -d ofapp.hostedservices.cloud --keylength ec-256 --server letsencrypt

   ~/.acme.sh/acme.sh --install-cert -d ofapp.hostedservices.cloud --ecc \
       --key-file /etc/ssl/ofapp/privkey.pem \
       --fullchain-file /etc/ssl/ofapp/fullchain.pem \
       --reloadcmd "nginx -t && systemctl reload nginx"
   ```

   acme.sh stores `ACME_USE_IPV4_REQUESTS=1` in `account.conf`; the Cloudflare
   token used here is rejected from IPv6 egress, so keep IPv4 requests on for
   renewals.

3. Install the vhost as
   `/etc/nginx/sites-available/ofapp.hostedservices.cloud`, symlink it into
   `/etc/nginx/sites-enabled/`, then `nginx -t && systemctl reload nginx`.

Cloudflare sends its own client IPs, so the vhost restores the visitor address
from `CF-Connecting-IP` with `set_real_ip_from` for the published Cloudflare
ranges and `real_ip_header CF-Connecting-IP`. Without that block, rate limiting
and audit source IPs would all read as Cloudflare edge addresses.

## Host nginx vhost

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name ofapp.hostedservices.cloud;

    location ^~ /.well-known/acme-challenge/ {
        default_type "text/plain";
        root /var/www/dehydrated;
    }

    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name ofapp.hostedservices.cloud;

    ssl_certificate     /etc/ssl/ofapp/fullchain.pem;
    ssl_certificate_key /etc/ssl/ofapp/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;
    ssl_session_timeout 2h;
    ssl_session_tickets off;

    set_real_ip_from 103.21.244.0/22;
    set_real_ip_from 103.22.200.0/22;
    set_real_ip_from 103.31.4.0/22;
    set_real_ip_from 104.16.0.0/13;
    set_real_ip_from 104.24.0.0/14;
    set_real_ip_from 108.162.192.0/18;
    set_real_ip_from 131.0.72.0/22;
    set_real_ip_from 141.101.64.0/18;
    set_real_ip_from 162.158.0.0/15;
    set_real_ip_from 172.64.0.0/13;
    set_real_ip_from 173.245.48.0/20;
    set_real_ip_from 188.114.96.0/20;
    set_real_ip_from 190.93.240.0/20;
    set_real_ip_from 197.234.240.0/22;
    set_real_ip_from 198.41.128.0/17;
    set_real_ip_from 2400:cb00::/32;
    set_real_ip_from 2606:4700::/32;
    set_real_ip_from 2803:f800::/32;
    set_real_ip_from 2405:b500::/32;
    set_real_ip_from 2405:8100::/32;
    set_real_ip_from 2a06:98c0::/29;
    set_real_ip_from 2c0f:f248::/32;
    real_ip_header CF-Connecting-IP;

    client_max_body_size 2m;
    proxy_http_version 1.1;

    # Keycloak: KC_HTTP_RELATIVE_PATH=/auth, so the prefix is preserved.
    location /auth/ {
        proxy_pass http://127.0.0.1:18081;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Port 443;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_read_timeout 60s;
    }

    # Phase 0 core + static UI.
    location / {
        proxy_pass http://127.0.0.1:18080;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Port 443;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_read_timeout 60s;
    }
}
```

The `/auth/` block must come before `/`. It preserves the `/auth` prefix on the
backend because Keycloak runs with `KC_HTTP_RELATIVE_PATH=/auth`; proxying to
`http://127.0.0.1:18081/` without that prefix would make Keycloak return 404.
Keep both loopback targets reachable only from the host firewall; do not add
wildcard publishes to the compose file.

## Environment

    cp .env.production.example .env.production
    openssl rand -hex 24   # run once per password below

Fill `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `WIDGET_TOKEN`,
`KEYCLOAK_DB_PASSWORD`, `KEYCLOAK_ADMIN_PASSWORD`, `AGENT_PASSWORD`, and
`ADMIN_PASSWORD`.
Passwords must match `[A-Za-z0-9_.-]+` (the Postgres init SQL and realm
entrypoint validate this, and `DATABASE_URL` needs URL-safe values). Keep
`PUBLIC_BASE_URL=https://ofapp.hostedservices.cloud` without a trailing slash.
`.gitignore` ignores `.env.*` and re-includes `.env.production.example`; still
check `git status` before committing anything.

`KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL`, `KEYCLOAK_TOKEN_URL`,
`KEYCLOAK_AUDIENCE`, `PUBLIC_BASE_URL`, `TRUST_PROXY`, and `RATE_LIMIT_ENABLED`
are all set on the core container by the compose file.

## Bring up

    docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
    docker compose --env-file .env.production -f docker-compose.prod.yml ps

Postgres init scripts only run on an empty data volume. Use a fresh
`postgres_data` volume for the first prod bring-up; on an existing volume the
seeded passwords below are not applied and must be rotated manually.

On first volume init Postgres applies `db/schema.sql`, then a generated init
file sets the `app_user` password, creates the separate `keycloak` role/database,
inserts the Acme/Globex tenant rows, and seeds one widget token hashed from
`WIDGET_TOKEN`. `db/seed.sql` is deliberately not mounted in production, so no
dev token exists there. The UI no longer ships a default widget token. Keycloak
imports the rendered realm from `keycloak/realm-prod.json.template`; realm keys
are generated by Keycloak on first import.

If the data volume already exists but the tenants/token rows are missing, seed
them as the `postgres` superuser (RLS blocks `app_user` inserts):

    set -a; . ./.env.production; set +a
    hash=$(printf '%s' "$WIDGET_TOKEN" | sha256sum | awk '{print $1}')
    docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres \
      psql -U postgres -d ccaas -c "
        INSERT INTO tenants (id, name) VALUES
          ('11111111-1111-1111-1111-111111111111','Acme'),
          ('22222222-2222-2222-2222-222222222222','Globex')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO api_tokens (tenant_id, token_hash, role)
        VALUES ('11111111-1111-1111-1111-111111111111','$hash','widget')
        ON CONFLICT (token_hash) DO NOTHING;"

The realm import only applies to an empty Keycloak database. Changing seeded
user passwords, `frontendUrl`, or redirect URIs later requires the Keycloak
admin API/console, for example:

    docker compose --env-file .env.production -f docker-compose.prod.yml exec keycloak \
      /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080/auth \
        --realm master --user "$KEYCLOAK_ADMIN_USERNAME" --password "$KEYCLOAK_ADMIN_PASSWORD"
    docker compose --env-file .env.production -f docker-compose.prod.yml exec keycloak \
      /opt/keycloak/bin/kcadm.sh update realms/ccaas \
        -s attributes.frontendUrl=https://ofapp.hostedservices.cloud/auth

Restart `keycloak` and `core` after changing `PUBLIC_BASE_URL` in
`.env.production` so the issuer, token URL, and JWKS validation all move
together.

## Health checks

    curl -fsS http://127.0.0.1:18080/healthz
    curl -fsS https://ofapp.hostedservices.cloud/healthz
    curl -fsS https://ofapp.hostedservices.cloud/api/config
    curl -fsS https://ofapp.hostedservices.cloud/auth/realms/ccaas/.well-known/openid-configuration | grep issuer

The issuer in the discovery document must be
`https://ofapp.hostedservices.cloud/auth/realms/ccaas`. To test the origin
directly while host DNS lags, add
`--resolve ofapp.hostedservices.cloud:443:<origin-ip>`.

Logs:

    docker compose --env-file .env.production -f docker-compose.prod.yml logs -f core keycloak postgres

Container health lives on internal networks; do not publish Keycloak's port
9000 management interface.

## Backup and restore

The repo includes `scripts/backup.sh` and `scripts/restore.sh`. They call
`pg_dump` and `pg_restore` from the host and need a host-reachable
`ADMIN_DATABASE_URL` (or `DATABASE_URL`). Production publishes no database
port, so the reliable path is to run the dump inside the postgres container:

    mkdir -p backups
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres pg_dump -Fc -U postgres -d ccaas > "backups/ccaas-$stamp.dump"
    docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres pg_dump -Fc -U postgres -d keycloak > "backups/keycloak-$stamp.dump"

Restore after stopping core and keycloak, and take a volume snapshot before
schema changes:

    docker compose --env-file .env.production -f docker-compose.prod.yml stop core keycloak
    docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres pg_restore --clean --if-exists --exit-on-error -U postgres -d ccaas < backups/ccaas-STAMP.dump
    docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres pg_restore --clean --if-exists --exit-on-error -U postgres -d keycloak < backups/keycloak-STAMP.dump
    docker compose --env-file .env.production -f docker-compose.prod.yml start core keycloak

If a host-reachable admin URL is available, the scripts can be used directly:

    ADMIN_DATABASE_URL=postgres://postgres:PASSWORD@db-host:5432/ccaas BACKUP_DIR=./backups scripts/backup.sh
    CONFIRM_RESTORE=1 ADMIN_DATABASE_URL=postgres://postgres:PASSWORD@db-host:5432/ccaas scripts/restore.sh backups/ccaas-STAMP.dump

Store dumps off-host; never keep them in the repo. The `.gitignore` already
ignores `backups/`.

## Rollback

    docker compose --env-file .env.production -f docker-compose.prod.yml down
    # restore the previous compose/env revision and, if the schema changed, the volume snapshot
    docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build

`down` without `-v` keeps named volumes. If a schema migration ran, restore the
matching volume snapshot instead of starting an older image against a newer
schema.

## Remaining gaps

- No CI deploy pipeline; updates are manual on the host.
- No product channels or full inbox UI (Phase 0 scope).
- No secret manager; secrets live in `.env.production`.
- Rate limiting is enabled by default; tune `RATE_LIMIT_*` before large traffic.
- No scheduled backups; the scripts above need a host-reachable admin URL.
- Keycloak admin console is reachable under `/auth/admin/`; restrict it at
  nginx if it must not be public.
- The production widget token is hashed in the DB but must still be pasted into
  the UI; do not embed it in static assets.
- The origin certificate is renewed by the acme.sh cron entry; confirm
  `~/.acme.sh/acme.sh --cron` still runs after host upgrades.
