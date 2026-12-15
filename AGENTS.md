# AGENTS.md

## Repository

Omni-Foni-CCaaS: a multi-tenant omnichannel contact-centre platform. This repo
is the Phase 0 thin-core vertical slice: Node 22 ESM core, PostgreSQL with
Row-Level Security, web chat, agent inbox API, Keycloak identity, and
append-only audit. Later blueprint phases (WhatsApp, email, voice, AI flows,
Temporal, NATS, React/Carbon inbox) are deferred.

- Proprietary software, Copyright (c) 2026 Hosted Cloud Services (Pty) Ltd.
  Not MIT and not FOSS. No license is granted except under a separate written
  agreement. Do not describe the project as open source.
- Git: default branch `main`, remote `git@github.com:ernestkm/Omni-Foni-CCaaS.git`.
- Never commit unless explicitly asked.
- Plain JavaScript ESM, `"type": "module"`, Node >= 22. No build step, bundler,
  lint, formatter, or typecheck is configured.

## Layout

- `src/server.js`: HTTP entrypoint, dispatch, `/healthz`, `/api/config`, static
  `/` serving, graceful shutdown.
- `src/http.js`: global route registry (`registerRoute`), JSON helpers, body
  parsing, validation. Route modules register themselves on import.
- `src/db.js`: `pg` pool, `resolveToken`, `withTenant` (transaction that sets
  `app.tenant_id`).
- `src/routes/widget.js`, `src/routes/agent.js`, `src/routes/admin.js`: channel,
  inbox, and admin endpoints.
- `src/auth.js`, `src/oidc.js`: widget-token auth and Keycloak OIDC verification.
- `src/config.js`: environment parsing and production guards.
- `db/schema.sql`, `db/seed.sql`: dev/test schema, RLS policies, and seed data.
- `db/migrations/`: forward-only migrations for existing databases.
- `scripts/`: `db-reset.js`, `migrate.js`, `backup.sh`, `restore.sh`,
  `entrypoint-prod.sh`.
- `test/*.test.js`: `node:test` suite; shared helpers in `test/helpers.js`.
- `keycloak/realm-export.json` (dev realm), `keycloak/realm-prod.json.template`
  (rendered at container start).
- `public/index.html`: web-chat widget and agent inbox SPA, no bundler.
- `packages/shared/`: cross-service config, logging, HTTP, tenant context,
  OIDC, metrics, and database scoping.
- `services/voice-studio-adapter/`, `services/voice-gateway/`,
  `services/contact-center/`, `services/agentic/`: voice, contact-center, and
  agentic platform services (ports 18100-18103).
- `web/`: React + Carbon agent workspace (Vite build to `web/dist`).
- `infra/`: platform Compose, shared Dockerfile, FreeSWITCH/FusionPBX templates,
  nginx, Node-RED/n8n workflows, and systemd units.
- `docs/architecture/`, `docs/runbooks/`, `docs/adr/`: platform design,
  operations, and decision records.
- `docs/blueprint.md`: full architecture blueprint. `docs/production.md`:
  production runbook and host layout.

## Commands

- `npm install`: install dependencies (`pg`, `jose`).
- `npm run services:up`: start Postgres and Keycloak with Docker Compose.
- `npm run kc:up`: start Keycloak only. `npm run db:up` is currently the same
  as `services:up`.
- `npm run db:reset`: destructive dev/test reset and seed. Guarded: refuses
  `NODE_ENV=production` and only allows localhost/127.0.0.1 databases named
  `ccaas` or `*_test`.
- `npm start`: run on `PORT` (default 8080). `npm run dev`: same with
  `node --watch`.
- `npm test`: runs `db:reset` then
  `node --test --test-concurrency=1 test/*.test.js`. Requires Postgres and
  Keycloak. The reset is destructive.
- Run one test file after a reset:
  `node scripts/db-reset.js && node --test test/isolation.test.js`.
  Keep `--test-concurrency=1` when running multiple files.
- `node scripts/migrate.js`: apply `db/migrations`. Uses
  `ADMIN_DATABASE_URL`, else `DATABASE_URL`, else the local dev default.
- `npm run test:platform`: run the new package/service tests. They use fakes
  and need no live database, Keycloak, FreeSWITCH, VoiceStudio, or Ollama.
- `npm run voice:up` / `voice:down` / `voice:logs`: manage the platform
  Compose stack with `.env.voice`.
- `scripts/smoke-voice-platform.sh`: check running platform services.
- `node scripts/load-voice-platform.js`: bounded load test (needs
  `CONTEXT_SECRET` and `TENANT_ID`).
- `npm run build -w @omni/web`: build the React + Carbon UI to `web/dist`.
  `npm run dev -w @omni/web`: Vite dev server with API proxies.

## Testing quirks

- Tests fetch real JWTs from the Keycloak token endpoint
  (`grant_type=password`, client `ccaas-spa`). A JWKS stub is not enough.
- Dev identities in the realm: `acme-agent`, `globex-agent` (role agent),
  `acme-admin` (role admin), all with password `dev-password`.
- Dev widget tokens: `acme-widget-token`, `globex-widget-token`. Development
  only, never production.
- Tests share one database and mutate it, so concurrency 1 is intentional and
  a reset before the suite is required.
- CI (`.github/workflows/ci.yml`) starts a Postgres service and a Keycloak
  container, applies migrations, runs `npm test`, then applies migrations
  again. The second pass exists because `db:reset` drops `schema_migrations`.

## Schema changes

- `db:reset` drops schema `public` and reapplies `db/schema.sql` plus
  `db/seed.sql`. Any schema change must be present in `db/schema.sql`.
- Existing, CI, and production databases use forward-only
  `db/migrations/*.sql` with checksums. Add a new numbered migration; never
  edit an applied migration. The runner rejects checksum mismatches, missing
  applied files, and out-of-order migrations.
- Keep both paths working: fresh reset via `schema.sql` and incremental
  upgrade via `migrations/`.

## Architecture and security

- Every request resolves a bearer token to a tenant server-side through the
  `SECURITY DEFINER` function `resolve_token`. Queries run inside a transaction
  that sets `app.tenant_id`; RLS fails closed when it is unset. Never trust a
  client-supplied tenant identifier.
- Agent and admin routes require Keycloak OIDC bearer tokens (RS256, pinned
  issuer and audience). Widget routes use static widget tokens.
- `audit_events` is append-only: `app_user` has no UPDATE or DELETE grant.
  Privileged actions and cross-tenant denials are recorded.
- The agent panel signs in with Authorization Code + PKCE.

## Configuration and production

- Dev defaults live in `src/config.js`. With `NODE_ENV=production`,
  `DATABASE_URL`, `KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL`,
  `KEYCLOAK_AUDIENCE`, and `PUBLIC_BASE_URL` are required, and development
  credentials or localhost URLs are rejected.
- Dev Compose publishes Postgres on `127.0.0.1:5432`, Keycloak on `8081`, core
  on `8080` (`CORE_PORT` overrides the host port).
- Production (`docker-compose.prod.yml`) publishes only loopback ports:
  core `127.0.0.1:18080`, Keycloak `127.0.0.1:18081`. Host nginx owns 80/443.
  `PUBLIC_BASE_URL` drives the issuer, token URL, Keycloak hostname, and realm
  `frontendUrl`/redirect URIs; changing hosts means changing that one value and
  updating the live realm.
- `.env.production` is gitignored. Never commit secrets or dumps; `backups/`
  is also ignored. See `docs/production.md` before touching the production
  stack.

## Documentation rules

- Senior technical audience. Concise. No em-dashes. No hedging or buzzwords.
- Every external factual claim needs a source URL plus access date, or an
  explicit `[unverified]` tag. Baseline access date for existing citations:
  2026-11-23.
- Vendor parity claims must be rechecked against live vendor docs before any
  budget commitment. License and maintenance facts must be re-verified before
  procurement.
- Legal/regulatory content is a planning input, not legal advice; flag for
  qualified review.
- Do not guess URLs. If a URL cannot be verified, mark it `[unverified]`.

## Locked decisions (do not relitigate without user approval)

- Option C hybrid architecture: custom thin conversation/routing/tenancy core
  plus Keycloak, PostgreSQL + RLS, NATS JetStream, Temporal, vLLM, SeaweedFS,
  FreeSWITCH + Kamailio (voice phase 2), React Flow canvas, Carbon UI.
- Messaging-first MVP; voice is phase 2 and gated on ICASA licensing/partner.
- Hybrid AI: self-hosted open weights default; per-tenant commercial API opt-in
  with POPIA s72 safeguards.
- Excluded: MinIO (archived, AGPL), Flowise (EOL, unpatched CVEs), n8n
  (non-OSI license), Botpress cloud, Rasa OSS (frozen). Chatwoot and Langflow
  are references, not engines.

## REA tooling caveats

- `rea_analyze_web_bundle` requires `view: {kind: "javascript-routes",
  collection: "summary"}`; omitting it fails schema validation.
- `rea_analyze_javascript_application` is unusable on large bundles in this
  host: the ~60s host tool deadline cancels long runs. Do not repeat unchanged
  calls; use static extraction and label it as analyst observation.
- Vendor apps behind login (Sleekflow SSO, Voiceflow creator) are unobservable
  without accounts; label such behavior `[unverified]`.
