# Implementation status

Date: 2026-12-15.
Scope: the master prompt for a sovereign PBX, AI contact center, and agentic
voice platform.

Status: substantial implementation, not launch-ready. Every item below was
exercised in this repository or on this host unless marked otherwise.

## 1. Deliverables

| Master prompt deliverable | Status | Evidence |
|---|---|---|
| System architecture and topology | Done | `system-architecture.md`, `flows.md`, `security-model.md` |
| VoiceStudio integration layer | Done with capacity limit | Adapter with SoX, cache, circuits, health, fallback; live `readyz` 200; CPU inference is too slow for real-time use |
| Real-time conversational AI gateway | Partial | WS media bridge verified; VAD, barge-in, PCI, call control, latency telemetry tested; no completed two-way AI call |
| Contact center and omnichannel | Strong | Queues, skills, SLA, overflow, callbacks, supervisor actions, wallboard, inbox, CRM screen-pop, dispositions, reports, presence, persistence |
| Agentic workflows and guardrails | Strong | Closed schemas, RAG, tools, approvals, hash-chained audit, injection controls, post-call summaries, Node-RED intake |
| Deployment, verification, runbook | Strong | Compose, systemd, nginx, env template, smoke, load, backup verification, runbook |

## 2. Platform components

| Component | Port | Notes |
|---|---|---|
| Thin core | 8080 / 18080 | Tenancy, OIDC, widget auth, RLS, audit |
| Contact center | 18100 | Queues, supervisor, wallboard, inbox, reports |
| Agentic | 18101 | RAG, tools, approvals, audit, post-call, workflow intake |
| Voice gateway | 18102 | Media WS, VAD, barge-in, PCI, call control |
| VoiceStudio adapter | 18103 | TTS, STT, SoX, cache, circuits |
| Connectors | 18104 | CRM, tickets, callbacks, dispositions, outbound records |
| PBX control | 18105 | Domains, extensions, ring groups, IVR, conference, voicemail, CDR |
| Standalone FreeSWITCH | SIP 5090, TLS 5091, ESL 8022, WS 7444 | Owned by Omni-Foni, systemd |
| Node-RED | 1880 | FOSS workflow engine |
| n8n | 5678 | Optional, non-OSI license |
| Prometheus / Grafana | 9090 / 3000 | Metrics and dashboards |
| Web workspace | `ofapp` | React + Carbon |

## 3. Telephony

Implemented on our own FreeSWITCH:

- Multi-tenant SIP domains, extensions, and A1-hash credentials.
- Directory and dialplan served from the PBX control plane via
  `mod_xml_curl`.
- Ring groups, IVR menus, conference rooms, voicemail boxes, CDR, call
  recording, and recording playback.
- SIP over WebSocket, SIP digest registration, SIP TLS with an internal CA.
- Outbound trunk routing through a reference loopback gateway.
- Call control: hold, hangup, transfer, queue escalation.
- Supervisor listen, whisper, and barge.

Known telephony gaps:

- The public-context return path of the reference trunk does not complete.
- SRTP enforcement and mTLS are not configured.
- No carrier interconnect, number portability, or ICASA licensing.
- No video codec module.
- No high availability.

## 4. AI and agentic

Implemented:

- Local Ollama chat and embeddings, Apache-2.0 models, documented.
- RAG ingestion, chunking, embedding, search, deletion, and tenant filtering.
- Closed JSON schemas for plans and tool arguments.
- Tool allowlist with read/write risk classes and human approvals.
- Persisted approvals and hash-chained per-tenant audit with verification.
- Prompt-injection detection, sanitization, and PII redaction.
- Post-call summary, sentiment, and disposition.
- AI disclosure prompt with a press-zero human path.
- PCI DTMF collection, AI suppression, and masking in the voice gateway. A
  payment-provider handoff is not implemented.
- Node-RED event intake with token authentication.
- Browser softphone with registration, hold, and transfer.

Known AI gaps:

- Full-duplex AI conversation is not verified end to end.
- Streaming STT and TTS are partial.
- VoiceStudio CPU inference is too slow for real-time speech.
- No labelled bias or accuracy evaluation and no red-team corpus executed.
- No MCP tool servers beyond the HTTP tool handlers.

## 5. Security and compliance

Implemented:

- AGPL-3.0 project license with NOTICE.
- Tenant RLS, signed service contexts, role checks, and server-side tenant
  resolution.
- Secrets only in environment files, with secret scanning in CI.
- AGPL-3.0, MPL, GPL, Apache-2.0, MIT, and PostgreSQL-licensed components.
- Container hardening: read-only, non-root, capability drop, PID limits,
  `no-new-privileges`, digest-pinned images, gVisor-ready runtime switch.
- Structured logs, metrics, health endpoints, Prometheus alerts, Grafana.
- Retention job, privacy export and erasure tooling, backup verification.
- DPIA, model cards, AI impact assessment, and POPIA/GDPR/ISO/NIST mapping.

Gaps requiring work before production:

- Penetration test and remediation.
- SRTP enforcement, mTLS, and a secret manager.
- PCI DSS scope: the platform is not PCI validated and has no payment-provider
  handoff. Accepting cardholder data is out of scope until that exists.
- Audit anchor manifests must be shipped off-host; the verifier writes them
  locally.
- POPIA/GDPR data-subject request process owned by the controller.
- Legal review of licenses, recording consent, and AI use.
- Incident response exercise.
- High availability and disaster recovery for the full platform.

## 6. Verification

- `npm run test:platform`: 135 tests, 135 passing.
- Web build succeeds with Vite.
- Voice, observability, and development Compose configurations validate.
- Image check: 8 digest-pinned, 3 environment-managed, 0 floating.
- Backup restore verification passes for nine core tables.
- Load baseline: 300 requests at concurrency 20, 383 req/s, p95 112 ms on the
  wallboard snapshot.

## 7. Release state

The platform runs on this host and `ofapp.hostedservices.cloud` serves the
Carbon workspace. The remaining work is depth and production assurance, not
greenfield construction. The recommended next milestone is a verified
two-way AI voice call and a real carrier trunk, followed by the security
evidence work in section 5.

## 8. Update: 2026-12-15 evening

Since the matrix above:

- Track B security: fixed client-IP trust, added agentic role checks, bounded
  media WebSockets, removed FreeSWITCH default users, restricted trunk ACLs,
  enforced connector approvals against the approval record, added an audit
  chain verifier and anchor manifest, negotiated SRTP when offered, and
  corrected the PCI claims and scope.
- Product: QA scoring, extension DND and forwarding, recording consent
  disclosure, conference rooms, durable callbacks, outbound delivery worker,
  SBOM generation with a license gate, workflow intake UI, Copilot chat,
  CRM screen-pop, voicemail playback, and a three-pane agent inbox.
- Verification: 157 platform tests plus 5 core client-IP tests.

Remaining release blockers:

- A validated PCI payment handoff, or formal removal of card handling.
- Mandatory SRTP and mTLS.
- Off-host audit anchor storage.
- External penetration test and remediation.
- The P0 product gaps in `feature-parity-research.md`: real trunk, agent
  desktop, video, MWI, outbound senders, callback dialer, and speech latency.
