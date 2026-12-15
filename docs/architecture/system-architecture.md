# System architecture: sovereign voice and agentic contact center

Status: implementation baseline. Audience: platform, telecom, security, and AI
engineering. This document describes the Phase 1 voice and agentic slice added
on top of the existing thin core. It is a deployable reference architecture, not
a claim that every 3CX or FusionPBX feature is complete.

## 1. Design position

The platform keeps the existing Option C shape: a custom tenancy, routing, and
audit core surrounded by commodity FOSS components. Telephony stays with
FusionPBX and FreeSWITCH. Identity stays with Keycloak. The new services add
voice media orchestration, contact-center state, and guarded agentic execution.

Three constraints shape every boundary:

1. Media and signalling never share a process with AI inference.
2. Every tenant-scoped query runs with an explicit tenant context and fails
   closed when the context is absent.
3. Every tool call that can change external state is schema-validated and
   either allowlisted or held for human approval.

## 2. Component topology

```mermaid
flowchart TB
  subgraph Z0["Zone 0: public edge"]
    PSTN["PSTN / SIP trunk"]
    WEB["Browser / WebRTC client"]
    WA["WhatsApp / SMS / email providers"]
    CF["Cloudflare or host nginx<br/>TLS termination, rate limits"]
  end

  subgraph Z1["Zone 1: signalling and media"]
    KAM["Kamailio<br/>SIP edge, registrar, TLS, NAT"]
    FS["FreeSWITCH<br/>media, IVR, recording, conferencing"]
    FPBX["FusionPBX<br/>tenant domains, dialplans, voicemail, CDR"]
    ESL["Event Socket Layer<br/>127.0.0.1:8021"]
  end

  subgraph Z2["Zone 2: application services"]
    CORE["Thin core<br/>tenancy, auth, audit, widget API"]
    VG["Voice gateway<br/>WebSocket media bridge, barge-in, PCI"]
    CC["Contact center<br/>queues, routing, supervisor, wallboard"]
    AG["Agentic orchestrator<br/>RAG, tools, approvals, guardrails"]
    WF["Workflow engine<br/>Node-RED default, n8n optional"]
  end

  subgraph Z3["Zone 3: AI inference"]
    OLL["Ollama<br/>local LLM, embeddings"]
    VSA["VoiceStudio adapter<br/>TTS, STT, voice profiles"]
    VS["VoiceStudio<br/>127.0.0.1:3900"]
    SOX["SoX<br/>PCM / WAV / 8k-16k conversion"]
  end

  subgraph Z4["Zone 4: data"]
    PG[("PostgreSQL + pgvector<br/>tenants, queues, audit, RAG")]
    OBJ[("Recording store<br/>SeaweedFS or tenant-scoped volume")]
  end

  subgraph Z5["Zone 5: management"]
    OBS["OpenTelemetry collector<br/>Prometheus, Grafana, Loki"]
    BK["Backup and restore"]
  end

  PSTN --> KAM
  WEB --> CF
  WA --> CF
  CF --> CORE
  CF --> CC
  KAM --> FS
  FS <--> FPBX
  FS <--> ESL
  ESL <--> VG
  VG <--> VSA
  VSA <--> VS
  VSA <--> SOX
  VG <--> OLL
  VG <--> CC
  CC <--> PG
  AG <--> PG
  AG <--> WF
  AG <--> OLL
  AG <--> CC
  CORE <--> PG
  FS --> OBJ
  VG --> OBS
  CC --> OBS
  AG --> OBS
  PG --> BK
  OBJ --> BK
```

### 2.1 Component responsibilities

| Component | Owns | Must not own |
|---|---|---|
| FreeSWITCH | media, RTP/SRTP, conferencing, recording, DTMF, call state | tenant policy, LLM prompts, queue business rules |
| FusionPBX | tenant domains, extensions, dialplan authoring, voicemail, CDR views | AI session state, agent presence |
| Kamailio | SIP edge, TLS, registration, NAT handling, topology hiding | media processing |
| Thin core | tenant resolution, widget and OIDC auth, append-only audit | call media, queue assignment |
| Voice gateway | audio bridge, VAD, barge-in, STT/LLM/TTS pipeline, PCI masking, latency telemetry | long-term storage, routing policy |
| Contact center | queues, skills, SLA, callbacks, supervisor actions, wallboard, omnichannel ingestion | SIP signalling, model inference |
| Agentic | RAG, tool schemas, approval gates, prompt-injection controls, audit chain | direct database superuser access |
| VoiceStudio adapter | TTS/STT calls, audio conversion, caching, circuit breaking | tenant routing, call control |
| Ollama | local model serving and embeddings | data retention policy |
| Workflow engine | event-driven automation and integrations | privileged action without approval |

## 3. Trust boundaries

```mermaid
flowchart LR
  A["Untrusted<br/>SIP, browser, messaging"] -->|"TLS / SRTP<br/>SIP auth, WAF"| B["Semi-trusted edge<br/>Kamailio, nginx"]
  B -->|"internal mTLS<br/>or loopback"| C["Trusted app zone<br/>core, gateway, contact center, agentic"]
  C -->|"service credentials<br/>allowlisted endpoints"| D["AI zone<br/>Ollama, VoiceStudio"]
  C -->|"least-privilege DB role"| E["Data zone<br/>PostgreSQL, object store"]
  F["Management zone"] -->|"SSH, OTel, backups<br/>no inbound from app"| C
```

Rules enforced by configuration and code:

- No public listener on ESL, VoiceStudio, Ollama, PostgreSQL, or the internal
  service ports. Compose publishes loopback only; production nginx is the sole
  public entry point.
- The voice gateway is the only service allowed to talk to ESL.
- The VoiceStudio adapter is the only service allowed to hold the VoiceStudio
  API key.
- The agentic service uses a database role that can read knowledge chunks and
  write audit and approval rows, but cannot read `api_tokens` or alter tenants.
- Workflow engines receive signed, scoped webhook payloads, never raw database
  credentials.

## 4. Deployment topology

Single host reference, expandable to a three-tier deployment:

```mermaid
flowchart TB
  subgraph HOST["Debian 12 host"]
    NG["nginx :80/:443"]
    subgraph DOCKER["Docker Compose, internal networks"]
      C1["contact-center :18100"]
      C2["agentic :18101"]
      C3["voice-gateway :18102"]
      C4["voice-studio-adapter :18103"]
      C5["workflow :1880 or :5678"]
      C6["ollama :11434"]
      C7["postgres :5432"]
    end
    subgraph NATIVE["Native services"]
      FS2["FreeSWITCH"]
      FP["FusionPBX / PHP-FPM"]
      KD["Keycloak"]
      VS2["VoiceStudio :3900"]
    end
  end
  NG --> C1
  NG --> C2
  NG --> C3
  C3 --> FS2
  C3 --> C4
  C4 --> VS2
  C2 --> C6
  C1 --> C7
  C2 --> C7
  C3 --> C1
```

Port allocation is deliberate: the existing FreeSWITCH ESL uses 8021,
FusionPBX uses the host web stack, Keycloak uses 8081 in development and
`/auth` in production, and VoiceStudio uses 3900. The new services use the
18100 to 18103 range to avoid collisions.

## 5. Capability mapping

| Capability | Primary component | Status in this slice |
|---|---|---|
| Multi-tenant PBX, domains, extensions | FusionPBX + FreeSWITCH | integrate, tenant mapping documented |
| IVR, ring groups, voicemail, recordings | FreeSWITCH dialplan + FusionPBX | templates and ESL hooks |
| WebRTC voice/video, softphone | FreeSWITCH + browser client | SIP-over-WSS guidance, client deferred |
| Skill and round-robin queues | contact center | implemented with tests |
| Callbacks and SLA monitoring | contact center | implemented with tests |
| Supervisor listen/whisper/barge | contact center + ESL | command layer implemented |
| Unified inbox, omnichannel | contact center | ingestion and routing implemented |
| Live wallboard | contact center | SSE metrics stream implemented |
| Real-time voice AI, barge-in | voice gateway | pipeline and state machine implemented |
| Local TTS/STT | VoiceStudio adapter | implemented with fallback |
| Local LLM | Ollama | adapter with streaming |
| Agentic workflows | agentic + Node-RED/n8n | orchestrator, schemas, approvals |
| RAG | agentic + pgvector | retrieval and tenant filter |
| Guardrails, audit | agentic | injection controls, hash-chained audit |

## 6. Data and event contracts

All inter-service payloads are JSON with a versioned envelope:

```json
{
  "v": 1,
  "id": "uuid",
  "type": "call.answered",
  "tenant_id": "uuid",
  "occurred_at": "2026-12-15T10:00:00.000Z",
  "trace_id": "hex",
  "data": {}
}
```

Rules:

- `tenant_id` is resolved server-side. It is never copied from an untrusted
  request body.
- Event IDs are idempotency keys. Consumers deduplicate on `(consumer, id)`.
- Audio is binary and never logged. Transcripts are redacted before persistence
  when PCI mode is active.
- Every state change writes an audit row with actor, action, target, decision,
  and a hash chain over the previous row.

## 7. Latency budget

The conversational loop targets a p95 response start under 1.2 seconds on local
hardware:

| Stage | Budget p95 |
|---|---|
| FreeSWITCH frame to gateway | 30 ms |
| VAD end-of-speech | 200 ms |
| STT first partial | 250 ms |
| LLM first token | 350 ms |
| TTS first audio chunk | 250 ms |
| SoX conversion and return | 50 ms |

The gateway records every stage and exposes percentiles. A stage that exceeds
its budget is logged with the call UUID, tenant, model, and chunk sizes, never
with raw audio or unmasked digits.

## 8. What is deliberately deferred

- Full React/Carbon agent desktop and React Flow flow builder.
- Video calling UI and SIP-over-WSS client implementation.
- Carrier interconnect, number portability, and ICASA licensing. Voice service
  provision is a regulated activity in South Africa and requires legal review.
- Model fine-tuning and multi-GPU inference scheduling.
- Cross-region active-active deployment.

## 9. References

Accessed 2026-12-15 unless stated otherwise.

- FreeSWITCH: https://github.com/signalwire/freeswitch (MPL-1.1)
- FusionPBX: https://github.com/fusionpbx/fusionpbx
- Kamailio: https://github.com/kamailio/kamailio (GPL-2.0)
- Ollama: https://github.com/ollama/ollama (MIT)
- VoiceStudio: https://github.com/debpalash/VoiceStudio (AGPL-3.0)
- Node-RED: https://github.com/node-red/node-red (Apache-2.0)
- n8n: https://github.com/n8n-io/n8n (Sustainable Use License, not OSI-approved)
- PostgreSQL: https://www.postgresql.org/
- pgvector: https://github.com/pgvector/pgvector
- SoX: https://sox.sourceforge.net/
- NIST AI Risk Management Framework: https://www.nist.gov/itl/ai-risk-management-framework
- ISO/IEC 42001: https://www.iso.org/standard/42001
- POPIA: https://www.gov.za/documents/protection-personal-information-act
- GDPR: https://eur-lex.europa.eu/eli/reg/2016/679/oj

Component license facts are a procurement input and must be re-verified against
the upstream repository before a release. n8n is not OSI-approved FOSS; see
`docs/adr/0002-workflow-engine-license.md`.
