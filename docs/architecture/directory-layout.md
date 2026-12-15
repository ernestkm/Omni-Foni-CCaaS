# Directory layout

The repository keeps the existing thin core and adds a workspace for the voice,
contact-center, and agentic services. Every directory below has one owner and
one reason to change.

```text
Omni-Foni-CCaaS-app/
|-- AGENTS.md                     agent operating rules
|-- README.md                     product and run entry points
|-- package.json                  core package plus workspace and platform scripts
|-- src/                          existing thin core, unchanged except integration points
|-- public/                       existing widget and inbox UI
|-- db/
|   |-- schema.sql                dev/test schema source of truth
|   |-- seed.sql                  dev/test seed data
|   `-- migrations/
|       |-- 001_baseline.sql
|       |-- 002_audit_index.sql
|       |-- 003_contact_center.sql
|       `-- 004_agentic_ai.sql
|-- packages/
|   `-- shared/                   cross-service config, logging, HTTP, tenant, OIDC, DB
|       |-- package.json
|       |-- src/
|       `-- test/
|-- services/
|   |-- voice-studio-adapter/     VoiceStudio TTS/STT, SoX conversion, cache, circuits
|   |-- voice-gateway/            FreeSWITCH ESL and WebSocket media bridge, AI loop
|   |-- contact-center/          queues, routing, supervisor, wallboard, omnichannel
|   `-- agentic/                  RAG, tools, approvals, guardrails, workflow adapter
|-- infra/
|   |-- compose/
|   |   |-- docker-compose.voice.yml
|   |   `-- init/
|   |-- docker/
|   |   `-- Dockerfile.platform     one runtime image, compose sets the command
|   |-- telephony/freeswitch/
|   |   |-- conf/                 our own FreeSWITCH configuration
|   |   `-- scripts/              dialplan Lua
|   |-- nginx/
|   |   `-- voice-platform.conf
|   |-- nodered/
|   |   `-- flows.json
|   |-- n8n/
|   |   `-- workflows/
|   `-- systemd/
|       |-- omni-freeswitch.service
|       |-- omni-retention.service
|       |-- omni-retention.timer
|       |-- voice-gateway.service
|       |-- contact-center.service
|       `-- agentic.service
|-- scripts/
|   |-- smoke-voice-platform.sh
|   |-- load-voice-platform.js
|   `-- generate-fallback-prompts.sh
|-- docs/
|   |-- architecture/
|   |   |-- system-architecture.md
|   |   |-- flows.md
|   |   |-- directory-layout.md
|   |   `-- security-model.md
|   |-- adr/
|   |-- runbooks/
|   |   `-- voice-platform.md
|   |-- blueprint.md
|   `-- production.md
`-- .env.voice.example
```

## Ownership rules

- `src/` remains the tenancy, auth, audit, and widget core. Voice and contact
  center services call it over HTTP or share only the `shared` package, never
  internal modules.
- `packages/shared` has no business logic. If a helper encodes a queue or AI
  policy, it belongs in the service that owns that policy.
- Each service owns its schema migration and its tests. A service never reads
  another service's tables directly; it uses the published API or an event.
- `infra/` is declarative. Secrets are referenced by environment variable and
  never written into compose files, dialplans, or Lua.
- `docs/architecture` is the design record. `docs/runbooks` is the operational
  record. An architecture change updates both or states why the runbook is
  unaffected.

## Service entry points

| Service | Entry | Default port | Health |
|---|---|---|---|
| thin core | `src/server.js` | 8080 | `/healthz` |
| voice gateway | `services/voice-gateway/src/server.js` | 18102 | `/healthz`, `/metrics` |
| contact center | `services/contact-center/src/server.js` | 18100 | `/healthz`, `/metrics` |
| agentic | `services/agentic/src/server.js` | 18101 | `/healthz`, `/metrics` |
| voice studio adapter | `services/voice-studio-adapter/src/server.js` | 18103 | `/healthz`, `/metrics` |

## Test layout

Each service uses `node:test` with `test/*.test.js`. Tests that need Postgres,
FreeSWITCH, VoiceStudio, or Ollama are gated by an environment variable and skip
with a clear message when the dependency is absent. Pure logic tests always
run.

```sh
npm run test:platform          # all new service tests
npm test                       # existing core suite, unchanged
node --test services/agentic/test/guardrails.test.js
```
