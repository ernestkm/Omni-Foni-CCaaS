# Plan: authenticated platform UI at ofapp.hostedservices.cloud

Status: proposed, 2026-12-15.
Goal: one authenticated UI at `https://ofapp.hostedservices.cloud` for the
existing inbox plus the contact-center wallboard, queues, approvals, and
agentic console.

## Current state (verified)

- `ofapp.hostedservices.cloud` serves the Phase 0 core on `127.0.0.1:18080` and
  Keycloak on `127.0.0.1:18081` through host nginx. `/healthz` and `/api/config`
  return 200.
- The new platform routes return 404 at `ofapp`: `/wallboard/snapshot`,
  `/api/agentic/approvals`, `/api/queues`.
- The platform stack runs in the `omni-voice` Compose project on
  `127.0.0.1:18100` to `18103`.
- The SPA is `public/index.html`, 195 lines of vanilla JavaScript with
  Authorization Code + PKCE. The access token is held in memory as
  `agentToken`.
- Keycloak emits `tenant_id` and `roles` claims. Development roles are `agent`
  and `admin`. There is no `supervisor` role yet.
- `/wallboard/stream` and `/wallboard/snapshot` are currently unauthenticated.
- Contact-center routing state and agentic approvals are in memory and reset on
  restart.

## Progress (2026-12-15)

- Phase 1 complete: wallboard endpoints require auth, privileged routes enforce
  roles, and dequeue, release, and agent status are tenant-scoped. Platform
  tests: 62 passing. Live checks: 401 without a token, 200 for an agent on the
  wallboard, 403 for an agent on queue creation and approval decisions.
- Phase 2 complete: `/platform/`, `/platform/wallboard/`, and `/ai/` are routed
  on `ofapp`. `/platform/metrics`, `/ai/metrics`, and the ingest webhook are
  denied from the browser path.
- Phase 3 partial: the React + Carbon app builds and is deployed at `ofapp`
  from `/var/www/ofapp-ui/current`. Assets return 200. Browser sign-in and
  authenticated platform calls still need a real login test.
- OIDC path: the services use the public issuer with a host-gateway override,
  and JWKS fetch from inside both containers returns 200. Password grant is
  disabled on the production realm, so a browser PKCE login is required to
  verify a token end to end.
- VoiceStudio and FreeSWITCH ESL remain loopback-only, so the containerized
  adapter cannot reach them. OIDC does not have this problem because nginx
  listens on all interfaces.
- Unrelated nginx repairs were required before reload: `accounts` and `ofcf`
  pointed at deleted acme.sh certificates. They now use the existing PEM files
  under `/etc/ssl/private` and `/etc/ssl/ofcf`.
- Keycloak repair: the `tenant_id` user attribute was missing on all three
  users, so tokens could not satisfy the tenant checks. `tenant_id` was added to
  the realm user profile and set on `acme-admin`, `acme-agent` (Acme) and
  `globex-agent` (Globex). The `acme-admin` password was reset to the documented
  value and `post.logout.redirect.uris` was set on `ccaas-spa`.
- Logout repair: the UI now performs Keycloak RP-initiated logout with
  `id_token_hint` instead of only clearing the in-memory token.

## Decisions (approved 2026-12-15)

1. **UI stack.** React + Carbon, built with Vite into static assets served at
   `ofapp`.
2. **Supervisor actions.** Deferred to phase 2. The MVP ships wallboard,
   queues, approvals, and the AI console.
3. **Persistence.** Approvals and the agentic audit chain are persisted in
   PostgreSQL. Queue and agent state may remain in memory for the MVP.
4. **Exposure.** Same origin under `ofapp`, using `/platform/`, `/ai/`, and
   `/wallboard/` paths.

## Networking constraint (blocking for OIDC)

The platform services run in Docker, while Keycloak, VoiceStudio, and
FreeSWITCH ESL publish on host loopback only. Containers cannot reach
`127.0.0.1` on the host through `host.docker.internal`.

Recommended resolution for this single-host deployment:

- Run the platform services with host networking and `BIND_HOST=127.0.0.1`.
- Publish PostgreSQL on `127.0.0.1:15432` and Ollama on `127.0.0.1:11434` for
  those services.
- Verify OIDC with the public issuer
  `https://ofapp.hostedservices.cloud/auth/realms/ccaas` and the local JWKS URL
  `http://127.0.0.1:18081/auth/realms/ccaas/protocol/openid-connect/certs`.
- Keep nginx as the only public listener.

Alternative: keep bridge networking and add a loopback-to-bridge proxy for each
host service. That is more moving parts and a wider attack surface.

## Approved MVP

Same origin, React + Carbon, direct OIDC to the platform services, no
supervisor actions, persistent approvals and audit.

### Phase 1: security and authentication

Must be complete before the services are reachable from the internet.

- Require authentication on `/wallboard/stream` and `/wallboard/snapshot`.
- Enforce roles: `agent` for read, `admin` or `supervisor` for queue and agent
  administration, `supervisor` for approvals and barge.
- Configure the platform services with `KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL`,
  and `KEYCLOAK_AUDIENCE` so the SPA bearer token is accepted.
- Add a `supervisor` realm role, or explicitly map `admin` to supervisor
  privileges. Assign it in the dev realm and the production realm.
- Keep `tenant_id` as the only tenant source. Add isolation tests for every new
  route.
- Add nginx rate limits, HSTS, CSP, and the existing proxy headers.

### Phase 2: nginx routing

- `/platform/` to `127.0.0.1:18100`.
- `/ai/` to `127.0.0.1:18101`.
- `/wallboard/` to `127.0.0.1:18100` with proxy buffering off for SSE.
- Keep `/auth/` to Keycloak and `/` to the core.
- Publish no new host ports. Back up the vhost, run `nginx -t`, reload, and keep
  the previous file for rollback.

### Phase 3: React + Carbon UI

New workspace `web/` built with Vite:

- Dependencies: `react`, `react-dom`, `@carbon/react`,
  `@carbon/icons-react`, `vite`, `@vitejs/plugin-react`.
- Shell: Carbon `Header`, side navigation, and a tenant and user indicator.
- Auth: Authorization Code + PKCE against the existing Keycloak realm, token
  held in memory, refresh by re-login or silent renewal.
- Wallboard: SSE over authenticated `fetch` streaming with reconnect, waiting
  and available counts, agent states, SLA alerts, per-queue cards.
- Queues: queue list, waiting items, agent status toggle, dequeue and release.
- Approvals: pending list with redacted arguments, approve or reject with a
  reason, and an audit reference.
- AI Console: event type and text input, run `POST /api/agentic/handle`, show the
  reply, tool outcomes, pending approvals, and the audit hash.
- Inbox: Carbon data table over the existing conversation and reply APIs.
- Accessibility: WCAG 2.2 AA, keyboard navigation, visible focus, 360 px
  minimum width.
- Build output is served by nginx from a versioned directory such as
  `/var/www/ofapp-ui/current`.

### Phase 4: persistence

- Add `cc_queues`, `cc_agents`, and `cc_reservations` or an event-sourced
  equivalent.
- Add `ai_approvals` with tenant, tool, redacted arguments, status, expiry, and
  decision metadata.
- Write the in-memory audit chain to `ai_audit_chain` and verify the hash chain
  on startup.
- Retention and deletion jobs follow `docs/architecture/security-model.md`.

### Phase 5: deploy and verify

1. Run `npm run test:platform`, the core suite, and new browser checks.
2. Rebuild and restart `omni-foni-ccaas-app` from the release commit.
3. Restart the platform services with the OIDC configuration.
4. Verify through the public URL:
   - sign in at `ofapp`,
   - wallboard updates after a queue event,
   - a non-supervisor cannot approve,
   - tenant A cannot read tenant B,
   - no platform port answers directly from a public interface.
5. Record the image tag and nginx file for rollback.

## Acceptance criteria

- A signed-in agent sees Inbox, Wallboard, Queues, Approvals, and AI Console at
  `https://ofapp.hostedservices.cloud`.
- Unauthenticated API requests return 401. Unauthorized privileged actions
  return 403 and are audited.
- Wallboard events appear within one second of the queue event.
- Tenant isolation tests pass for every list and detail route.
- Only nginx is publicly reachable. ESL, VoiceStudio, Ollama, PostgreSQL, and
  the platform APIs are not.
- The deployment has a tested rollback.

## Estimate

| Slice | Effort |
|---|---|
| Phase 1 auth and roles | 1 to 2 days |
| Phase 2 nginx routing | 0.5 day |
| Phase 3 React + Carbon UI | 5 to 8 days |
| Phase 4 persistence | 2 days |
| Phase 5 deploy and verification | 1 day |

These are engineering estimates, not commitments.

## Out of scope

- Full 3CX/FusionPBX parity, WebRTC softphone, React Flow builder.
- Carrier interconnect and voice licensing.
- Multi-region deployment.
