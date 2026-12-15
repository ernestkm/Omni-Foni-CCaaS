# Omni-Foni-CCaaS

A multi-tenant omnichannel contact-centre platform. This repository contains the
thin-core vertical slice: a conversation, routing, and tenancy service with
PostgreSQL Row-Level Security tenant isolation, a web-chat channel, and an agent
inbox API. See `docs/blueprint.md` for the full multi-year architecture.

Developed by **Ernest Manamela** for **Hosted Cloud Services (Pty) Ltd**.

## Scope of this slice

Included: thin core, PostgreSQL with RLS, web chat, agent inbox API, cross-tenant
isolation tests, web UI, Keycloak identity, and append-only audit.
Deferred: WhatsApp, email, voice, AI flows, Temporal, NATS, SeaweedFS, and the
full React/Carbon inbox. These are later blueprint phases.

## Requirements

- Node >= 22
- Docker + Docker Compose

## Run (development)

    npm install
    docker compose up -d postgres
    npm run db:reset
    npm start

Open http://localhost:8080. Widget tokens (development only, never production):
`acme-widget-token`, `globex-widget-token`. Agent and admin routes require a
Keycloak OIDC sign-in via the web UI. See "Phase 0 identity and audit" below.

## Run (full stack via Compose)

    docker compose up -d --build

Core on http://localhost:8080, Postgres on localhost:5432. If host port 8080 is
already taken, override it: `CORE_PORT=8090 docker compose up -d --build`.

## Test

    npm test

Resets the development/test database, then runs the built-in node:test suite,
including cross-tenant isolation tests. `db:reset` is destructive and intended
for development/test environments only.

## Security model

Every request resolves a bearer token to a tenant server-side via a
SECURITY DEFINER function. Queries run inside a transaction that sets
`app.tenant_id`; PostgreSQL RLS filters every tenant table and fails closed
when the tenant is unset. Client-supplied tenant identifiers are never trusted.

## Phase 0 identity and audit

Keycloak supplies identity for agent and admin routes. Start it with
`npm run kc:up` (Keycloak only) or `npm run services:up` (Postgres and Keycloak).
The realm is `ccaas`, the SPA client is `ccaas-spa`, and the development users are
`acme-agent` and `globex-agent` (role agent) plus `acme-admin` (role admin).
All three use password `dev-password`. These are development identities only.

The core verifies RS256 access tokens against a remote JWKS with `jose`, pinning
issuer and audience. Configuration uses these environment variables:

- `KEYCLOAK_ISSUER`: default `http://localhost:8081/realms/ccaas`
- `KEYCLOAK_JWKS_URL`: default `${ISSUER}/protocol/openid-connect/certs`
- `KEYCLOAK_AUDIENCE`: default `ccaas-spa`
- `KEYCLOAK_TOKEN_URL`: default `${ISSUER}/protocol/openid-connect/token`

Agent and admin API routes require a Keycloak OIDC bearer token. Widget routes
keep static widget-token auth. The SPA signs in with Authorization Code + PKCE
against `http://localhost:8081/realms/ccaas/protocol/openid-connect/auth`.

Audit rows are append-only in the `audit_events` table. Privileged actions and
cross-tenant denials are recorded. Rotate a tenant's widget token with
`POST /api/admin/tokens/rotate`, which requires an admin OIDC token.

`npm test` requires both Postgres and Keycloak running. It resets the
development/test database before running the node:test suite.

## Production deployment

The Phase 0 deployment is served at **https://ofapp.hostedservices.cloud**
(Cloudflare edge, host nginx, loopback Docker services).

See `docs/production.md` for the production runbook, including DNS, TLS,
the container stack, and rollback procedures.

## Layout

- `src/server.js` HTTP core, dispatch, healthz, static serving.
- `src/http.js` shared helpers: route registry, body parsing, validation.
- `src/db.js` pool, `resolveToken`, `withTenant` (RLS transaction scope).
- `src/auth.js` bearer-token hashing and authentication.
- `src/routes/widget.js`, `src/routes/agent.js` channel and inbox endpoints.
- `db/schema.sql`, `db/seed.sql` schema, RLS policies, seed data.
- `scripts/db-reset.js` destructive development/test reset.
- `public/index.html` web-chat widget and agent inbox.
- `test/` node:test suite including isolation tests.

## Voice, contact center, and agentic platform

This repository also contains the platform services that sit beside FreeSWITCH,
FusionPBX, Keycloak, and VoiceStudio:

- `services/voice-studio-adapter`: local TTS/STT boundary with SoX conversion,
  caching, and circuit breakers.
- `services/voice-gateway`: FreeSWITCH ESL and WebSocket media bridge with VAD,
  barge-in, PCI masking, call control, and latency telemetry.
- `services/contact-center`: skill-based queues, SLA tracking, supervisor
  actions, wallboard SSE, omnichannel ingestion, and CRM webhooks.
- `services/agentic`: RAG over pgvector, closed-schema tool calls, approval
  gates, prompt-injection controls, and hash-chained audit.
- `packages/shared`: configuration, structured logging, tenant context, OIDC,
  HTTP helpers, and database scoping.

Design: `docs/architecture/system-architecture.md`, `flows.md`,
`security-model.md`. Operations: `docs/runbooks/voice-platform.md`.

```sh
npm install
npm run test:platform
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice up -d
```

Node-RED is the default workflow engine. n8n is optional and is not OSI-approved
FOSS; see `docs/adr/0002-workflow-engine-license.md`.

## Copyright

Copyright (c) 2026 Hosted Cloud Services (Pty) Ltd. All rights reserved.
Developed by Ernest Manamela for Hosted Cloud Services (Pty) Ltd.

Proprietary and confidential. See `LICENSE` for the full notice. No license is
granted except under a separate written agreement.