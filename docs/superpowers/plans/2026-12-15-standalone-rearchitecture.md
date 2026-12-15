# Standalone re-architecture plan: independent Omni-Foni-CCaaS

Status: proposed, 2026-12-15.
Audience: product owner, telecom architect, engineering, security.
Decision requested: confirm what "standalone" means for the telephony engine.

## 1. Why this plan exists

The current implementation integrates with the host's shared FusionPBX and
FreeSWITCH instance. The product owner wants Omni-Foni-CCaaS to be an
independent platform, not an add-on to that shared PBX. The current UI also
reads as a backend console: raw JSON, developer forms, and operational tables.
It is not an agent or supervisor workspace.

The master prompt names FusionPBX + FreeSWITCH, but the product direction now
takes priority. The contradiction must be resolved explicitly.

## 2. The one contradiction to resolve

- The master prompt says: "Multi-tenant PBX and SIP telephony capabilities of
  FusionPBX + FreeSWITCH".
- The product owner says: "Stand alone Omni-Foni-CCaaS and not a system that
  works with FusionPBX/FreeSwitch".

"Standalone" can mean three different things:

| Option | Meaning | Effort | Recommendation |
|---|---|---|---|
| A | Our own embedded FreeSWITCH, no FusionPBX. Omni-Foni owns the control plane. | High | Recommended |
| B | Our own embedded FusionPBX + FreeSWITCH, isolated from the host. | Medium | Fallback |
| C | No FreeSWITCH at all. Build SIP and media on another stack. | Very high | Not recommended |
| D | Purge the repo and start over. | Very high | Not recommended |

Option A is the only one that makes Omni-Foni-CCaaS the product while keeping a
proven media engine that we own and deploy ourselves. Option B is faster but
keeps FusionPBX as a shadow product. Option C needs a different media server
(Asterisk, Janus, RTPengine, or a custom stack), which is still a telephony
engine and much more work.

Recommendation: **Option A**, with the FreeSWITCH instance fully owned by this
project: its own container, configuration, database, ports, SIP profiles,
dialplan, recordings, and ESL. No host FusionPBX. No host ESL. No shared
FreeSWITCH.

If the owner literally wants zero FreeSWITCH, stop and update the master prompt
before engineering continues.

## 3. Current state audit

Host-coupled, must be replaced:

- `infra/fusionpbx/dialplans/omni_ai_contact_center.xml`.
- Host-oriented `infra/freeswitch/` dialplan, Lua, and event socket templates.
- The runbook sections that install into `/etc/freeswitch` and import into
  FusionPBX.
- Any architecture statement that treats the host FusionPBX as the PBX.
- Host ESL reachability assumptions. The gateway now runs host-networked and
  connects to the host ESL, which is exactly what the owner does not want.

Reusable, keep:

- `src/` thin core: tenancy, OIDC, widget auth, RLS, audit, rate limits.
- `packages/shared`: config, logging, tenant context, HTTP, metrics, DB scoping.
- `services/voice-gateway`: media protocol, VAD, barge-in, PCI, call-control
  validation, ESL client, latency telemetry. Only the ESL target changes.
- `services/voice-studio-adapter`: TTS/STT/SoX/cache/circuit breaker. VoiceStudio
  is an explicitly requested host integration.
- `services/contact-center`: queues, routing, SLA, wallboard, omnichannel
  ingest, webhooks, supervisor command builder.
- `services/agentic`: RAG, schemas, tools, approvals, audit chain, post-call.
- `services/connectors`: CRM and ticketing data plane.
- `web/`: React + Carbon shell. The page design must be rebuilt for real roles.
- `db/`: core schema and the platform migrations.
- Test suites: 88 platform tests currently pass.

Host-only changes to unwind or document as reference-host changes:

- `mod_audio_stream` was installed into the host FreeSWITCH.
- The host nginx `ofapp` vhost now serves this project.
- The host Keycloak realm was repaired.
- These are deployment facts, not product architecture. The product must ship
  its own stack.

## 4. Target architecture (Option A)

```mermaid
flowchart TB
  subgraph Edge["Public edge"]
    NG["nginx, our container"]
  end
  subgraph Identity["Identity"]
    KC["Keycloak, our realm"]
  end
  subgraph App["Application plane"]
    CORE["Core API<br/>tenancy, auth, audit"]
    PBX["PBX control<br/>domains, extensions, trunks, IVR, voicemail"]
    CC["Contact center<br/>queues, supervisor, wallboard, omnichannel"]
    AG["Agentic<br/>RAG, tools, approvals, post-call"]
    CON["Connectors<br/>CRM, tickets, callbacks"]
    WF["Node-RED workflow"]
  end
  subgraph Media["Media plane, ours"]
    FS["FreeSWITCH container<br/>Sofia, ESL, Lua, mod_audio_stream"]
    VG["Voice gateway<br/>WS media, VAD, barge-in, PCI"]
    TURN["coturn<br/>WebRTC NAT traversal"]
  end
  subgraph AI["AI plane"]
    OLL["Ollama"]
    VSA["VoiceStudio adapter"]
    VS["Existing VoiceStudio"]
    SOX["SoX"]
  end
  subgraph Data["Data plane"]
    PG[("PostgreSQL + pgvector")]
    REC[("Recordings volume or object store")]
  end
  subgraph Clients["Clients"]
    AGENT["Agent workspace<br/>React + Carbon + WebRTC softphone"]
    SUP["Supervisor workspace"]
    ADM["Admin console"]
  end

  AGENT --> NG
  SUP --> NG
  ADM --> NG
  NG --> CORE
  NG --> CC
  NG --> AG
  NG --> PBX
  CORE --> KC
  PBX --> FS
  FS <--> VG
  VG <--> VSA
  VSA <--> VS
  VSA <--> SOX
  VG <--> OLL
  VG <--> CC
  AG <--> PG
  CC <--> PG
  PBX <--> PG
  CORE <--> PG
  AG <--> CON
  FS --> REC
  AGENT -. SIP over WSS .-> TURN
  TURN -. media .-> FS
```

Every box in this diagram is deployed by this project, except the explicitly
requested VoiceStudio instance.

## 5. PBX control plane

New service: `services/pbx`, port 18105.

Owns the tenant-level PBX model:

- `pbx_domains`: tenant, SIP domain, settings, WebRTC profile.
- `pbx_extensions`: domain, extension, display name, credential hash, presence,
  voicemail box, codecs, recording policy.
- `pbx_trunks`: carrier, termination and origination hosts, credentials
  encrypted at rest, caller ID policy, spend cap.
- `pbx_inbound_routes`: DID, destination type and ID, schedule, recording.
- `pbx_ring_groups` and members.
- `pbx_ivr_menus` and options.
- `pbx_voicemail_boxes` and messages.
- `pbx_queues` and members, or reuse the contact-center queue engine.
- `pbx_cdr`: call records, disposition, recording reference.
- `pbx_recordings`: path, checksum, retention, tenant.

FreeSWITCH integration:

- `mod_xml_curl` calls our PBX service for `directory`, `dialplan`, and
  `configuration` with a shared internal token.
- Or generate static XML and `reloadxml` on change. XML curl is preferred for
  dynamic tenants.
- Our dialplan owns inbound DID, extension, IVR, queue, ring group, voicemail,
  transfer, and outbound trunk routes.
- No FusionPBX files, database, or UI anywhere.

Security:

- ESL only on the internal media network with a per-deployment password.
- Sofia TLS for SIP and WSS for WebRTC. DTLS-SRTP for media.
- RTP range bounded and firewalled.
- Trunk credentials encrypted with a key from the secret manager.
- Dialplan input is validated. Never interpolate caller input into XML or shell.

## 6. UI direction

The current UI is an operations console. Replace it with three role-based
workspaces:

Agent workspace:

- WebRTC softphone: register, call, answer, hold, mute, transfer, conference.
- Presence and status.
- Unified inbox: voice, chat, email, WhatsApp/SMS when connectors exist.
- Contact panel and screen pop.
- History, notes, wrap-up, disposition.
- Keyboard-first operation and accessible focus.

Supervisor workspace:

- Live wallboard and per-queue SLA.
- Active calls with agent and queue context.
- Listen, whisper, barge with a reason and audit.
- Agent state management and queue controls.
- Reports and exports.

Admin workspace:

- Tenant, users, roles, extensions, trunks, numbers.
- Queues, skills, IVR builder, ring groups, voicemail.
- Knowledge base, model inventory, approvals, audit.
- No raw JSON in default views. A developer view can expose it.

Design rules:

- Carbon components, one layout system, responsive to 360 px.
- Every view has loading, empty, error, and permission states.
- Role-aware navigation. No page that the user cannot use.
- No secret or raw transcript is rendered.
- Tenant context is always visible.

## 7. Migration phases

### Phase 0: decisions and freeze (1 week)

- Confirm Option A, B, or C.
- Confirm VoiceStudio remains a host integration.
- Write ADR 0006 superseding ADR 0001.
- Mark the host FusionPBX integration deprecated in docs.
- Do not touch the host FusionPBX.

Exit: written decision, updated Architecture doc, no open interpretation.

### Phase 1: isolated telephony stack (2 to 4 weeks)

- Add a `freeswitch` service to our Compose stack with our own config and
  volumes.
- Build `mod_audio_stream` into the image, not the host.
- Configure Sofia internal and external profiles, WSS for WebRTC, ESL,
  RTP range, and a test certificate.
- Add `coturn` for WebRTC NAT traversal.
- Create two test extensions and an echo test.
- Verify two browser clients register and call each other with no host PBX.

Exit: isolated registration, call, echo, and recording.

### Phase 2: PBX control plane (4 to 8 weeks)

- Implement `services/pbx` and its schema.
- Implement the XML curl provider.
- Provision a tenant, extensions, ring group, IVR, queue, voicemail.
- Route an inbound test call through IVR to a queue.
- Store CDR and recordings with retention.

Exit: a test tenant is fully provisioned from our API.

### Phase 3: reconnect media and AI (2 to 3 weeks)

- Point the voice gateway at our FreeSWITCH ESL and media stream.
- Re-run the media, barge-in, PCI, call-control, and transfer tests.
- Keep VoiceStudio behind the adapter.

Exit: AI receptionist answers an internal call and transfers to an agent.

### Phase 4: contact center and supervisor (3 to 5 weeks)

- Persist queue and agent state.
- Active calls, supervisor listen/whisper/barge against our FreeSWITCH.
- Wallboard and SLA.
- Agent desktop actions.

Exit: queue call to agent, supervisor monitoring with audit.

### Phase 5: workspace UI (4 to 6 weeks)

- Rebuild the Carbon app around the three workspaces.
- WebRTC softphone with a FOSS SIP library.
- Replace JSON panels with task-focused views.

Exit: an agent handles a voice call and a chat from one UI.

### Phase 6: omnichannel and agentic depth (3 to 5 weeks)

- Channel connectors, CRM and ticketing, workflow engine, post-call.
- Knowledge management and approvals in the UI.
- Prompt evals and red-team corpus.

Exit: one inbox across voice and chat, with post-call automation.

### Phase 7: hardening and launch (4 to 6 weeks)

- Zero Trust, mTLS, secret manager, gVisor, SBOM, image scanning.
- Load, soak, failover, backup and restore.
- POPIA/GDPR data subject flows, DPIA, model cards.
- Runbooks and on-call.
- Carrier and ICASA work.

Exit: launch checklist and tested rollback.

## 8. What to remove, replace, keep

Remove:

- `infra/fusionpbx/`.
- Host-dialplan deployment instructions.
- Any doc claim that FusionPBX is the PBX of this product.

Replace:

- Host FreeSWITCH templates with containerized FreeSWITCH configuration.
- Host ESL target with our own ESL service.
- The operations-console UI with role-based workspaces.
- ADR 0001 with ADR 0006.

Keep:

- The core, shared package, platform services, connector service, RAG,
  agentic pipeline, tests, and the Carbon toolchain.

## 9. Should we purge and start a new project?

No. The host-specific PBX layer is a small fraction of the work. Purging would
discard 88 passing tests, the tenancy and RLS core, the voice gateway protocol,
the VoiceStudio adapter, the contact-center engine, the RAG pipeline, the
agentic guardrails, the connector service, and the React/Carbon build.

If a clean public history is wanted, create a new repository from a curated
subset after the re-architecture, and archive the current one. Do not delete
working code to solve a scope problem.

## 10. Dependencies

- Decision on FreeSWITCH versus another media engine.
- SIP trunk or test carrier, and ICASA guidance for production.
- WebRTC certificate and TURN reachability.
- VoiceStudio remains available on the host.
- Keycloak realm and role model.
- A GPU or lighter speech engine for usable VoiceStudio latency.

## 11. Risks

HIGH:

- Interpretations diverge and engineering builds the wrong thing again.
- A full PBX control plane is a large product.
- WebRTC and NAT traversal are hard to get right.
- VoiceStudio CPU latency blocks real-time voice.
- Carrier and regulatory work is outside code.

MEDIUM:

- FreeSWITCH containerization and module builds are version-sensitive.
- The existing UI needs a real redesign, not more panels.
- Data migration from the current host mapping is not worth doing; start the
  standalone stack with a clean tenant model.
- Running two stacks on one host needs port and resource planning.

LOW:

- Existing services need small adaptation to a new ESL target.

## 12. Effort

| Phase | Estimate |
|---|---|
| 0 decisions | 1 week |
| 1 isolated telephony | 2 to 4 weeks |
| 2 PBX control plane | 4 to 8 weeks |
| 3 media and AI reconnect | 2 to 3 weeks |
| 4 contact center | 3 to 5 weeks |
| 5 workspace UI | 4 to 6 weeks |
| 6 omnichannel and agentic | 3 to 5 weeks |
| 7 hardening and launch | 4 to 6 weeks |

Total: roughly 4 to 7 months for a small team, with parallelism. This is an
engineering estimate, not a commitment.

## 13. Decisions required before continuing

1. Telephony engine: Option A (own FreeSWITCH, no FusionPBX), Option B (own
   FusionPBX + FreeSWITCH), or Option C (no FreeSWITCH)?
2. VoiceStudio: keep the existing host instance as requested, or make it a
   pluggable external service with the host as one deployment?
3. UI: confirm the three-workspace direction (agent, supervisor, admin).
4. Repository: refactor in place (recommended) or create a new repo after the
   re-architecture?

Per the ECC plan workflow, no implementation starts until these are confirmed.
