# Completion roadmap: sovereign FOSS PBX, AI contact center, agentic voice

Status: proposed, 2026-12-15.
Audience: engineering, telecom, security, and product leadership.
Basis: the master prompt, the current repository, and the live host state.
This is a multi-quarter program. It is not a single implementation task.

## 1. Requirements restatement

Deliver a production-grade, multi-tenant communications platform that combines:

1. FusionPBX and FreeSWITCH PBX and SIP capabilities with domain isolation.
2. Enterprise UC and omnichannel contact-center features, comparable to 3CX
   Enterprise/AI Edition.
3. VoiceStudio local TTS and STT integration with SoX transcoding.
4. Full-duplex conversational AI on live calls with barge-in, PCI controls,
   latency telemetry, and agent escalation.
5. Agentic workflows with strict schemas, RAG, tool execution, and human
   approval gates.
6. FOSS-only components, production hardening, Zero Trust security, and
   POPIA/GDPR/ISO 27001/ISO 42001/NIST AI RMF alignment.
7. Architecture, integration, gateway, contact-center, agentic, and
   deployment/verification deliverables.

## 2. Current state (verified 2026-12-15)

Implemented and tested:

- Thin core: Node 22 ESM, PostgreSQL RLS, Keycloak OIDC, widget tokens, agent
  inbox, admin token rotation, append-only audit, rate limits, structured logs,
  production configuration guards.
- Platform services: `voice-studio-adapter`, `voice-gateway`,
  `contact-center`, `agentic`, and `packages/shared`.
- VoiceStudio adapter: TTS through `/audio/speech` with `/generate` fallback,
  STT through `/transcribe`, SoX conversion, content-hash cache, health checks,
  separate circuit breakers.
- Voice gateway: ESL client, media WebSocket, energy VAD, barge-in abort,
  DTMF/PCI controller, validated call-control commands, latency telemetry,
  Ollama client, sentence chunking.
- Contact center: priority and skill queues, round robin and longest idle, SLA
  sweep, callbacks, supervisor command builder, wallboard SSE, omnichannel
  ingest with idempotency, signed CRM webhooks, tenant-scoped operations.
- Agentic: injection detection and sanitization, PII redaction, Ajv closed
  schemas, tool allowlist and risk classes, pgvector retrieval with tenant
  double-filter, approval store, hash-chained audit, orchestrator, workflow
  adapter.
- React + Carbon UI deployed at `https://ofapp.hostedservices.cloud` with
  Inbox, Wallboard, Queues, Approvals, and AI Console views.
- Deployment assets: platform Compose, shared Dockerfile, FreeSWITCH and
  FusionPBX templates, nginx vhost, systemd units, Node-RED and n8n workflow
  definitions, environment template, smoke and load scripts, runbook.

Current evidence:

- `npm run test:platform`: 62 tests, 62 passing.
- `omni-voice` stack running: PostgreSQL, Ollama, adapter, gateway, contact
  center, agentic.
- `ofapp` UI renders the sign-in screen; assets return 200; platform routes
  return 401 without a token.
- Ollama has no models pulled.
- `mod_audio_stream` was absent at the start. It is now installed and loaded,
  and the media handshake is verified. A two-way AI conversation is still
  pending.
- VoiceStudio and ESL are loopback-only, so containerized services cannot
  reach them.
- The current work is uncommitted on `phase0-oidc-audit`.

## 3. Gap matrix

Status: Done, Partial, Missing, Blocked.

### 3.1 PBX and SIP

| Requirement | Status | Gap |
|---|---|---|
| Multi-tenant PBX domains | Partial | FusionPBX domains are not mapped to platform tenant IDs in code or tests |
| Dialplans and IVR | Partial | One AI dialplan template; no IVR builder, menus, schedules, or time conditions |
| Ring groups, voicemail, recordings | Partial | FusionPBX provides them, but the platform has no integration, storage policy, or retention job |
| SBC and SIP security | Partial | Kamailio runs on the host; no TLS/SRTP policy, ACL, fraud controls, or failover in this repo |
| ESL and Lua control | Partial | ESL client and Lua template exist; ESL is unreachable from the gateway container and no media module is installed |
| WebRTC voice/video | Missing | No SIP-over-WSS client, no softphone, no video |
| Outbound campaigns | Missing | No originate service, consent, do-not-call, pacing, or attempt policy in code |
| Number and trunk management | Missing | No carrier, DID, or trunk inventory |

### 3.2 Contact center

| Requirement | Status | Gap |
|---|---|---|
| Skill and round-robin queues | Done | Core logic and tests exist |
| Queue persistence | Missing | Queues, agents, and reservations are in memory |
| Agent presence | Partial | In-memory status; no persistence, heartbeat, or capacity model beyond a count |
| Callbacks | Partial | Stored in memory; no dialer or consent enforcement |
| SLA monitoring | Partial | Sweep exists; no alert delivery, escalation policy, or reporting |
| Live wallboard | Partial | SSE works; no heartbeat, history, or supervisor filtering |
| Supervisor listen/whisper/barge | Missing | Command builder only; not wired, not verified on this FreeSWITCH |
| Unified inbox | Partial | Web chat only; omnichannel ingest exists but no channel connectors |
| CRM screen-pop and logging | Partial | Signed webhook dispatcher only; no CRM adapters |
| Call and voicemail summaries | Partial | Agentic can summarize on request; no post-call pipeline |
| Reporting and QA | Missing | No CDR warehouse, scoring, or exports |
| Agent desktop | Partial | React pages exist; no softphone, hold, transfer, wrap-up, or disposition |

### 3.3 VoiceStudio and real-time AI

| Requirement | Status | Gap |
|---|---|---|
| VoiceStudio TTS | Partial | Adapter works from the host; container cannot reach 127.0.0.1:3900 |
| VoiceStudio STT | Partial | Utterance-level HTTP only; no streaming or partial transcripts |
| SoX transcoding | Done | Implemented and tested |
| Voice profiles and caching | Partial | Cache exists; no profile management, tenant isolation, or quota |
| Streaming TTS | Partial | Sentence chunking over HTTP; no WebSocket `/ws/tts` |
| Fallback handling | Partial | Circuit breakers exist; no pre-rendered fallback prompts deployed |
| WebSocket audio from FreeSWITCH | Blocked | No media module installed; no live call test |
| VAD and barge-in | Partial | Energy VAD and abort logic tested; no echo cancellation, noise suppression, or live tuning |
| DTMF/PCI masking | Partial | Unit-tested controller; no end-to-end call test |
| Latency telemetry | Partial | In-process stage marks; no exported metrics or live p95 evidence |
| Escalation and transfer | Partial | Call-control commands exist; ESL unreachable, no queue handoff test |
| Local LLM | Partial | Ollama client exists; no models pulled and no model license inventory |
| Multilingual support | Missing | No language policy or per-tenant voice and language configuration |

### 3.4 Agentic AI

| Requirement | Status | Gap |
|---|---|---|
| JSON schema validation | Done | Closed plan and tool schemas with tests |
| RAG pipeline | Partial | Retrieval exists; no ingestion, parsing, chunking job, document API, or citation verification |
| Tool execution | Partial | HTTP tool handlers; no MCP servers, no idempotency keys, no per-tool budgets |
| Ticket, CRM, callback, disposition | Partial | Interfaces only; no working connectors |
| Human-in-the-loop | Partial | In-memory approvals; no notification, role model, or persistence |
| Audit | Partial | In-memory hash chain; the Postgres audit table is not wired |
| Prompt-injection controls | Partial | Pattern detection and sanitization; no eval corpus or red-team suite |
| n8n workflows | Partial | Optional artifact; n8n is not OSI FOSS |
| Node-RED workflows | Partial | Minimal flow; not tested against the deployed Node-RED |
| Model governance | Missing | No model card, license inventory, eval, or budget controls |

### 3.5 Security, compliance, and operations

| Requirement | Status | Gap |
|---|---|---|
| Zero Trust segmentation | Partial | Internal Compose networks and loopback ports; no mTLS, no service mesh, no egress policy |
| Least privilege | Partial | Tenant-scoped roles and DB scoping; shared dev credentials remain in templates |
| TLS and SRTP | Partial | TLS at nginx; SIP TLS and SRTP are not configured |
| Container isolation | Partial | Non-root, cap drop, no-new-privileges; no gVisor, seccomp profile, or digest pinning for every image |
| Secret management | Partial | `.env` files only; no Vault or SOPS |
| Audit logging | Partial | Core and contact-center audit; agentic audit is in memory |
| Retention and deletion | Missing | Documented, not implemented |
| POPIA/GDPR data subject rights | Missing | No export, delete, consent, or processing register |
| ISO 27001/42001 and NIST AI RMF | Partial | Mapping documented; no evidence, DPIA, model cards, or internal audit |
| SBOM and vulnerability scanning | Missing | No SBOM, image scan, or dependency policy in CI |
| Observability | Partial | Health and metrics endpoints; no OTel collector, dashboards, or alerts |
| Backup and restore drill | Missing | Scripts exist; no tested restore |
| CI/CD and staging | Partial | CI runs tests; no deploy pipeline, staging environment, or signed artifacts |
| Load and soak testing | Missing | Scripts only; no voice call load evidence |
| Carrier and ICASA | Missing | Legal and commercial workstream, not code |

### 3.6 Licensing conflicts

These are decisions, not code defects.

1. **Project license.** Resolved 2026-12-15: the project is relicensed under
   AGPL-3.0. See `docs/adr/0005-relicense-agpl.md`. Legal review of contribution
   rights is still required.
2. **n8n.** n8n uses the Sustainable Use License, which is not OSI-approved.
   Node-RED (Apache-2.0) is the default. Keep n8n optional or drop it.
3. **Model weights.** Ollama is MIT, but each model has its own license. Every
   model needs a license record before use.
4. **VoiceStudio.** AGPL-3.0 is FOSS. It is integrated over the network, not
   linked.
5. **SoX.** Confirm the GPL/LGPL obligations for the distribution model.
6. **WhatsApp.** The official channel depends on Meta's proprietary service.
   It is an external integration, not a FOSS component. Decide whether a
   FOSS bridge is acceptable under its terms.

## 4. Critical path

```mermaid
flowchart LR
  A["Decisions<br/>license, hosting, scope"] --> B["Telephony foundation<br/>FusionPBX mapping, SIP, dialplan"]
  B --> C["Media path<br/>mod_audio_stream, ESL, VoiceStudio"]
  C --> D["Real-time AI<br/>STT, LLM, TTS, barge-in, PCI"]
  D --> E["Agent handoff<br/>queues, supervisor, desktop"]
  E --> F["Agentic and omnichannel<br/>RAG, tools, approvals, CRM"]
  F --> G["Security and compliance<br/>Zero Trust, evidence"]
  G --> H["Verification and launch<br/>load, DR, pen test, carrier"]
```

The fastest way to a real call is B to C to D. The fastest way to a usable
product is E. Do not start with UI polish.

## 5. Implementation phases

### Phase 0: decisions and repository hygiene (1 week)

- Decide the project license question.
- Confirm n8n is optional and Node-RED is the supported engine.
- Inventory model licenses and approve the first chat and embedding models.
- Merge `phase0-oidc-audit` to `main` after review, then create a staging branch.
- Pin every container image by digest and add SBOM generation.
- Add secret scanning and the platform and web builds to CI.
- Decide whether containers get host networking or the voice services run
  natively.

Exit criteria: written decisions in ADRs, green CI on `main`, a staging target.

### Phase 1: telephony foundation (2 to 4 weeks)

- Add a `pbx_domains` mapping table from FusionPBX domain UUID to platform
  tenant UUID, with a reconciliation job and tests.
- Harden Kamailio: TLS, SRTP policy, ACLs, fail2ban, outbound route
  permissions, spend caps, and topology hiding.
- Build dialplans for inbound DID, IVR menu, ring group, queue, voicemail, and
  AI transfer. Keep them in version control.
- Store recordings in a tenant-scoped object store with encryption and a
  retention job.
- Add an active-call inventory API backed by ESL.
- Test a real SIP registration, inbound call, hold, transfer, and voicemail.
- Add a SIP-over-WSS test client, then the WebRTC softphone.

Exit criteria: a real inbound call reaches an extension and a queue, is
recorded, and appears in the active-call inventory.

### Phase 2: media and AI loop (2 to 4 weeks)

- Install or build `mod_audio_stream`, or select a supported alternative, and
  verify the application syntax on this FreeSWITCH version.
- Make the gateway reach ESL and VoiceStudio. Preferred: run the gateway and
  adapter natively under systemd, or with host networking and `BIND_HOST`.
- Pull approved Ollama models. Record license and checksum.
- Connect the live media stream: caller audio to STT, LLM, TTS, and back.
- Add echo cancellation, noise suppression, and tunable VAD.
- Add streaming STT partials and WebSocket TTS where available.
- Complete PCI mode end to end: mute AI, collect DTMF, mask logs and
  transcripts, hand off securely.
- Wire transfer, hangup, hold, and queue escalation through ESL.
- Produce a latency report on real calls with p50/p95.

Exit criteria: a real call holds a two-turn conversation, handles barge-in,
masks PCI digits, and transfers to an agent.

### Phase 3: contact center and agent desktop (3 to 5 weeks)

- Persist queues, agents, presence, reservations, and callbacks in PostgreSQL.
- Add supervisor active-call views and verify eavesdrop flags on this build.
- Add wallboard heartbeats, SLA alerts, and per-queue history.
- Build agent desktop actions: answer, hold, transfer, conference, wrap-up,
  disposition, notes, and screen pop.
- Add CRM and ticketing connectors with idempotency and dead-letter handling.
- Add WhatsApp, SMS, email, and chat connectors with one inbox model.
- Add a callback dialer with consent and do-not-call enforcement.
- Add SLA policy, reporting, and QA exports.

Exit criteria: an agent handles a voice call and a chat from one desktop, and a
supervisor can monitor, whisper, and barge with audit.

### Phase 4: agentic and omnichannel intelligence (2 to 4 weeks)

- Build document ingestion: upload, parse, chunk, embed, store, cite, delete.
- Persist approvals and the audit chain. Verify the chain on startup.
- Implement MCP tool servers with schemas, timeouts, idempotency, and budgets.
- Wire post-call summary, sentiment, disposition, and ticket creation.
- Complete Node-RED workflows. Keep n8n optional.
- Add prompt eval and red-team corpora, plus a regression gate.
- Add per-tenant model budgets and rate limits.

Exit criteria: a completed call produces a cited summary, a disposition, and
an approval-gated ticket, with a verifiable audit trail.

### Phase 5: UI completion (3 to 6 weeks)

- Finish Carbon pages: agent desktop, supervisor, admin, queue management,
  approvals, knowledge base, and audit viewer.
- Add the WebRTC softphone component.
- Add role-aware navigation and tenant switching for authorized users.
- Accessibility at WCAG 2.2 AA, keyboard paths, and 360 px layout.
- Add i18n scaffolding and date, number, and timezone handling.

Exit criteria: every API action used in production has a UI path, and the
accessibility checks pass.

### Phase 6: security and compliance evidence (parallel, 4 to 6 weeks)

- Adopt a secret manager and rotate all credentials.
- Enforce mTLS or signed service identity, egress allowlists, and gVisor for
  untrusted workloads.
- Add image digest pinning, SBOM, vulnerability scanning, and a patch policy.
- Implement data classification, retention, deletion, and data-subject export.
- Write the DPIA, AI impact assessment, model cards, and incident response plan.
- Run a penetration test and remediate critical and high findings.
- Test backup and restore, and document RPO/RTO.
- Map controls to POPIA, GDPR, ISO 27001, ISO/IEC 42001, and NIST AI RMF with
  evidence, not just tables.

Exit criteria: no critical or high security finding open, restore drill passed,
and the compliance evidence register is reviewable.

### Phase 7: verification and launch (2 to 4 weeks)

- Deploy a staging environment with production-like data and SIP.
- Run smoke, load, soak, failover, and chaos tests. Publish results.
- Add OpenTelemetry, Prometheus, Loki, Grafana, and alert rules.
- Complete runbooks, on-call, training, and support handover.
- Resolve carrier, ICASA, number portability, and emergency-calling matters.
- Cut over with a rollback plan and a post-launch review.

Exit criteria: signed launch checklist, tested rollback, and monitored service.

## 6. Recommended next milestone: minimum production slice

Scope: one tenant, one inbound DID, AI greeting, skill queue, agent handoff,
recording, transcript, wallboard, persisted audit, and supervisor read-only
monitoring.

Deliverables: working call path, agent desktop, 80 percent test coverage on new
logic, load evidence for ten concurrent calls, and a rollback runbook.

Estimate: 6 to 8 weeks for a small team, assuming SIP trunk access and approved
models.

## 7. Dependencies

- Host access: FreeSWITCH, FusionPBX, VoiceStudio, Keycloak, nginx.
- A WebSocket media module compatible with this FreeSWITCH build.
- Approved Ollama chat and embedding models.
- A SIP trunk or test carrier, and ICASA guidance for production voice.
- Keycloak realm administration and role design.
- Legal review for POPIA, GDPR, PCI, recording consent, and AI governance.
- Staging hardware or a clearly bounded single-host deployment.

## 8. Risks

HIGH:

- No media module and loopback-only services block the core voice loop.
- The "100% FOSS" requirement conflicts with n8n and possibly the project
  license and model weights.
- Voice service is regulated and carrier-dependent.
- PCI or payment data would expand compliance scope significantly.
- Production changes are being made without a staging environment.

MEDIUM:

- In-memory queue, approval, and audit state is lost on restart.
- RAG quality and prompt-injection resistance need measured evals.
- Latency targets are unproven on this hardware.
- Eavesdrop command semantics may differ on this FreeSWITCH version.
- Single-host deployment has no HA.
- Keycloak roles and tenant claims need a stable model.

LOW:

- UI polish, theming, and i18n.
- Report formatting.

## 9. Estimated complexity

HIGH.

- Minimum production slice: 6 to 8 weeks.
- Full master-prompt scope: 6 to 9 months for a small cross-functional team,
  plus carrier and regulatory lead time.
- Security and compliance evidence is not a one-off: it needs an owner and a
  recurring audit cycle.

These are engineering estimates, not commitments.

## 10. Immediate next ten actions

1. Merge the current branch after review and tag a release.
2. Stand up staging.
3. Decide the FOSS/license interpretation and record it.
4. Install and verify the FreeSWITCH media module.
5. Move the gateway and adapter to a topology that can reach VoiceStudio and ESL.
6. Pull approved models and record their licenses.
7. Persist approvals and audit to PostgreSQL.
8. Add active-call inventory and finish supervisor read-only monitoring.
9. Build the RAG ingestion pipeline.
10. Add CI steps for the web build, platform tests, SBOM, and secret scanning.

## 11. Waiting for confirmation

Per the ECC plan workflow, no further production implementation should start
until the following are confirmed:

- The license interpretation.
- The hosting topology for the voice services.
- The first production slice and the models to approve.
