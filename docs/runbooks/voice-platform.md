# Runbook: voice, contact center, and agentic platform

Scope: deploy, verify, operate, and roll back the platform services that run
with our own FreeSWITCH instance, Keycloak, and VoiceStudio.
This runbook is a procedure, not evidence that the procedure has been executed
on every host. Record command output when you run it.

## 1. Host prerequisites

Verified on this host on 2026-12-15:

- Debian 12, Node 22, npm 10, Docker and Docker Compose installed.
- Our standalone FreeSWITCH runs as `omni-freeswitch.service`, SIP on 5090,
  ESL on `127.0.0.1:8022`.
- VoiceStudio running at `127.0.0.1:3900` with its local API key in
  `/root/VoiceStudio/.env` (mode 600).
- `sox` and `ffmpeg` installed.
- `mod_audio_stream` is installed and loaded as of 2026-12-15, built from
  `amigniter/mod_audio_stream` against FreeSWITCH 1.11.4. The verified command
  form is `uuid_audio_stream <uuid> start <ws-url> mono 8000`. See
  `infra/telephony/freeswitch/`.

Required but not assumed:

- An Ollama install with the configured chat and embedding models pulled.
- A pgvector-capable PostgreSQL for the platform database.
- TLS material for nginx.

## 2. Port map

| Service | Bind | Purpose |
|---|---|---|
| thin core | `0.0.0.0:8080` | existing UI and API |
| contact center | `127.0.0.1:18100` | queues, wallboard, omnichannel |
| agentic | `127.0.0.1:18101` | RAG, tools, approvals |
| voice gateway | `127.0.0.1:18102` | media WebSocket and call control |
| voice studio adapter | internal `18103` | TTS/STT boundary |
| Ollama | internal `11434` | local inference |
| PostgreSQL | internal `5432` | platform data |
| Node-RED | `127.0.0.1:1880` | FOSS workflow engine |
| n8n | `127.0.0.1:5678` | optional, non-OSI workflow engine |
| nginx | `127.0.0.1:18443` | public TLS entry point |

Never publish ESL 8021, VoiceStudio 3900, Ollama 11434, or PostgreSQL 5432 to a
public interface.

## 3. Prepare configuration

```sh
cd /root/Omni-Foni-CCaaS-app
cp .env.voice.example .env.voice
chmod 600 .env.voice
openssl rand -hex 32   # one per secret: POSTGRES, APP_DB, CONTEXT, MEDIA, CALL_CONTEXT, INGEST, WEBHOOK, WORKFLOW
```

Fill `.env.voice`. Keep `PUBLIC_BASE_URL` without a trailing slash. Confirm the
file is ignored:

```sh
git check-ignore -v .env.voice
```

Read the VoiceStudio key without printing it:

```sh
sudo grep -q '^OMNIVOICE_API_KEY=' /root/VoiceStudio/.env && echo present
```

Copy the value into `VOICESTUDIO_API_KEY` in `.env.voice` with an editor. Do not
echo it into a terminal that records history.

## 4. Build and start

```sh
npm install
npm run test:platform
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice build
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice up -d postgres ollama
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice up -d
```

Ollama models must be present before the AI path works. Pull them with the
Ollama CLI on the host or a temporary non-internal network:

```sh
ollama pull qwen2.5:7b-instruct
ollama pull nomic-embed-text
```

The Compose network is internal by design. Model downloads need a deliberate,
temporary egress step, not a permanent open network.

## 5. Database

First bring-up on an empty Postgres volume applies `db/schema.sql`. For an
existing database, run the forward-only migrations:

```sh
set -a; . ./.env.voice; set +a
node scripts/migrate.js
```

`db:reset` is destructive and refuses production. It is only for development.

Verify tenant isolation and the new tables:

```sh
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice \
  exec -T postgres psql -U omni -d omni -c '\dt'
```

## 6. FreeSWITCH

Our own FreeSWITCH is configured from `infra/telephony/freeswitch/`.

```sh
set -a; . ./.env.voice; set +a
scripts/deploy-omni-freeswitch.sh
systemctl restart omni-freeswitch
fs_cli -H 127.0.0.1 -P 8022 -p "$OMNI_ESL_PASSWORD" -x 'module_exists mod_audio_stream'
fs_cli -H 127.0.0.1 -P 8022 -p "$OMNI_ESL_PASSWORD" -x 'sofia status'
```

The instance uses SIP 5090, ESL 8022, and RTP 20000-20099. It has its own
configuration, SQLite database, recordings, storage, and logs under
`/opt/omni/freeswitch`. It does not read the host FusionPBX configuration.

ESL is bound to loopback. Run the voice gateway with host networking, as the
host-services Compose overlay does, or as a native systemd service.

## 7. Verify

```sh
scripts/smoke-voice-platform.sh
```

Expected: every required health check prints `ok`. The VoiceStudio upstream and
Ollama checks print `warn` when not running, not a false success.

Agentic end-to-end with a signed context:

```sh
set -a; . ./.env.voice; set +a
RUN_AGENTIC=1 scripts/smoke-voice-platform.sh
```

Load test:

```sh
set -a; . ./.env.voice; set +a
TENANT_ID=11111111-1111-1111-1111-111111111111 REQUESTS=50 CONCURRENCY=5 \
  node scripts/load-voice-platform.js
```

Record p50, p95, p99, and error statuses. The conversational latency budget is
in `docs/architecture/system-architecture.md`.

Unit and integration tests:

```sh
npm run test:platform
npm test            # existing thin-core suite, needs Postgres and Keycloak
```

## 8. First test call

1. Create a domain and extension in the Omni PBX admin page, then register a
   SIP client with the one-time password.
2. Call the extension or the AI range. The dialplan answers and starts the
   media stream.
3. Watch the gateway and FreeSWITCH logs:

```sh
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice logs -f voice-gateway
sudo fs_cli -x 'console loglevel 6'
```

4. Confirm the media upgrade returns 101, not 401 or 403. A 403 means a missing
   or invalid call context. A 401 means the media token mismatch.
5. Speak one sentence. Confirm a transcript, an LLM response, and TTS audio.
6. Interrupt the bot. Confirm `barge_in` increments and audio stops.
7. Press digits during a PCI test. Confirm no digits appear in logs.

## 9. Operations

Logs:

```sh
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice logs -f --tail=200
journalctl -u voice-gateway -u contact-center -u agentic -f
```

Metrics:

```sh
curl -fsS http://127.0.0.1:18100/metrics
curl -fsS http://127.0.0.1:18101/metrics
curl -fsS http://127.0.0.1:18102/metrics
curl -fsS http://127.0.0.1:18103/metrics
curl -fsS http://127.0.0.1:18104/metrics
curl -fsS http://127.0.0.1:18105/metrics
```

Observability stack:

```sh
docker compose -f infra/compose/docker-compose.observability.yml \
  --env-file .env.voice up -d
```

- Prometheus: `http://127.0.0.1:9090`
- Grafana: `http://127.0.0.1:3000`

Prometheus scrapes ports 18100 to 18105. Alert rules are in
`infra/observability/alert.rules.yml`. The Grafana datasource and the Omni
Platform Overview dashboard are provisioned from
`infra/observability/grafana/`.

Backups:

```sh
mkdir -p backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice \
  exec -T postgres pg_dump -Fc -U omni -d omni > "backups/omni-$stamp.dump"
```

Store dumps off-host. Test a restore into a scratch database before relying on
one:

```sh
ADMIN_DATABASE_URL=postgres://... scripts/verify-backup.sh
```

The script dumps the database, restores it into a temporary database, compares
row counts for the core tables, and always drops the temporary database.

Retention:

- Audio recordings: 30 days by default.
- Transcripts and dispositions: 90 days by default.
- Audit: 1 year.
- PCI digits: never persisted.

Change the defaults per tenant contract and document the legal basis.

Run the retention job as a dry run first:

```sh
set -a; . ./.env.voice; set +a
ADMIN_DATABASE_URL=postgres://... node scripts/retention.js
```

Apply deletions only after reviewing the counts:

```sh
RETENTION_CONFIRM=1 ADMIN_DATABASE_URL=postgres://... node scripts/retention.js --apply
```

Policies are tunable with `RETENTION_CDR_DAYS`, `RETENTION_SUMMARY_DAYS`,
`RETENTION_APPROVAL_DAYS`, `RETENTION_AUDIT_DAYS`, `RETENTION_MESSAGE_DAYS`,
and `RETENTION_RECORDING_DAYS`. The `omni-retention.timer` runs the job daily
at 03:15 with a randomized delay.

## 10. Troubleshooting

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| Media upgrade 401 | media token mismatch | gateway log `unauthorized` | align `MEDIA_TOKEN` with `vars.xml` |
| Media upgrade 403 | missing or expired call context | gateway log `forbidden` | mint a fresh context; check `CALL_CONTEXT_SECRET` |
| Call answers then silence | `mod_audio_stream` missing or wrong command syntax | `fs_cli -x "module_exists mod_audio_stream"` | load the module, use `uuid_audio_stream <uuid> start <ws-url> mono 8000` |
| Gateway cannot reach ESL | ESL bound to loopback, container network | `nc -vz 127.0.0.1 8021` on host, then inside container | run gateway on host or move ESL with an ACL |
| STT 503 | VoiceStudio adapter circuit open | `curl 18103/healthz` | check `VA/readyz`, VoiceStudio at 3900, API key |
| TTS 503 | VoiceStudio TTS engine unavailable | adapter logs | check VoiceStudio model/engine, then retry |
| `sox exited 1` | unsupported input format | adapter log | confirm the VoiceStudio response format and conversion args |
| Ollama 404 | model tag missing | `curl 11434/api/tags` | pull the pinned model |
| Embedding dimension error | model changed | `\d ai_knowledge_chunks` | re-embed with a migration, keep 768 dimensions |
| `relation ai_knowledge_chunks does not exist` | migrations not applied or no pgvector | `\dt`, `\dx` | use a pgvector image, run `scripts/migrate.js` |
| Agentic plan rejected | model returned invalid JSON or a disallowed tool | agentic logs, audit table | inspect the schema error, keep the tool enum closed |
| Approval never executes | approval expired or tenant mismatch | `GET /api/agentic/approvals` | decide before TTL, use the same tenant |
| Wallboard blank | SSE buffering | `curl -N 18100/wallboard/stream` | disable proxy buffering, as in the nginx config |
| n8n license warning | Sustainable Use License | `docs/adr/0002-workflow-engine-license.md` | use Node-RED, or acknowledge n8n terms |

## 11. Rollback

```sh
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice down
# keep volumes unless a migration must be reverted
docker compose -f infra/compose/docker-compose.voice.yml --env-file .env.voice up -d
```

Migrations are forward-only. If a schema change must be undone, restore the
matching database dump or volume snapshot. Do not run an older image against a
newer schema.

## 12. Security operations

- Rotate `MEDIA_TOKEN`, `CONTEXT_SECRET`, `CALL_CONTEXT_SECRET`, `INGEST_SECRET`,
  `WEBHOOK_SECRET`, and `WORKFLOW_SECRET` on a schedule and after any suspected
  exposure.
- Review `ai_audit_chain` and `cc_audit` for rejected plans, cross-tenant
  denials, and barge actions.
- Keep fail2ban and the SIP firewall rules active.
- Container hardening: stateless services run read-only, non-root, with all
  capabilities dropped, `no-new-privileges`, a PID limit, and `runc` by default.
  Set `CONTAINER_RUNTIME=runsc` to use gVisor where it is installed. Stateful
  services stay on `runc`.
- `scripts/check-image-pins.sh` fails on mutable `:latest` tags. Compose images
  are pinned by digest. Images supplied through environment variables must be
  pinned in the environment file too.
- Generate SBOMs for the repository and each image before a release:
  `SBOM_DIR=/secure/path scripts/generate-sbom.sh 'dir:.' omni-repo` and
  `SBOM_DIR=/secure/path scripts/generate-sbom.sh 'omni-voice-agentic' omni-agentic`.
  Keep them outside the repo; `sbom/` is ignored.
- Re-verify component licenses before a release. n8n is not OSI FOSS.
- Check TLS renewal and the nginx configuration after every change.

## 13. Known gaps

- `mod_audio_stream` is installed and the media handshake is verified. A
  two-way AI conversation is still pending.
- Supervisor eavesdrop flags need verification against the deployed
  FreeSWITCH version.
- Approvals persist in PostgreSQL when `DATABASE_URL` is set. A single-node
  deployment remains the reference; high availability is not implemented.
- The React/Carbon agent desktop and the React Flow flow builder are deferred.
- Carrier interconnect and voice licensing are legal and commercial workstreams,
  not code.
