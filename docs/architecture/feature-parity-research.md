# Feature parity research: FusionPBX, 3CX Contact Center AI, 3CX Enterprise

Date: 2026-12-15.
Purpose: define the feature baseline for Omni-Foni-CCaaS and the path to 90-100
percent coverage.

## Sources

- FusionPBX website: https://www.fusionpbx.com/, accessed 2026-12-15.
- FusionPBX application inventory: https://github.com/fusionpbx/fusionpbx/tree/master/app,
  accessed 2026-12-15. The `app` directory contains 76 applications.
- 3CX pages. Direct fetch returned HTTP 403 on 2026-12-15. Content was
  retrieved with Tavily on 2026-12-15 from these official URLs:
  - https://www.3cx.com/contact-center
  - https://www.3cx.com/pbx/ai-features
  - https://www.3cx.com/pbx/ai-analytics
  - https://www.3cx.com/phone-system/ai-edition
  - https://www.3cx.com/pbx/unified-communications
  - https://www.3cx.com/blog/unified-communications/call-management-wallboard
  - https://www.3cx.com/blog/releases/ai-set-up
  - https://www.3cx.com/ordering/pricing/features
- FusionPBX documentation:
  https://docs.fusionpbx.com/en/latest/features/features.html and
  https://docs.fusionpbx.com/en/latest/applications/call_center.html, accessed
  2026-12-15.

Vendor pages describe marketed capability, not a guarantee of what ships in a
given edition. Recheck before any parity commitment.

## Verified 3CX capability set (from official pages)

AI:

- AI Receptionist, AI PA, AI Agents, AI Transcription, AI Analytics, and AI
  Customer Service are all marketed as part of the platform.
- AI Analytics: sentiment scores across agents, queues, and ring groups,
  automatic summaries, trend reporting, and BI/analytics integrations.
- Transcription providers: Google, 3CX, Grok, and OpenAI Whisper, with speaker
  diarization.
- AI Agents handle first-line inquiries in voice and chat, transcribe
  voicemails, summarize calls, and detect sentiment.
- AI Edition adds advanced reports, real-time dashboards, sentiment tracking,
  failover, and start/stop recording rights.

Contact center:

- Live chat, WhatsApp, SMS, and Facebook messaging in one inbox.
- Skill-based routing and queue strategies.
- Wallboard metrics: busy agents, answered calls, waiting calls, talk time,
  callbacks, waiting time, and abandoned calls.
- Switchboard operations, projector display mode, and supervisor messages.
- CRM integrations such as Salesforce and HubSpot.

Unified communications:

- Business calling and routing, DIDs, extensions, queues.
- Presence, transfers, video meetings, voicemail, callbacks.
- Team and customer chat.
- Microsoft 365, Google Workspace, Microsoft Teams Direct Routing, Power BI,
  and Grafana integration.
- Hosted, self-hosted, and on-premise deployment on Windows or Linux.

FusionPBX:

- Call center queues with agent tiers and positions, hold music, time-base
  scores, maximum wait, abandoned-call handling, announce sounds, and exit
  keys.
- Agent login by phone or web, queue import, and BLF queue monitoring.
- Call recordings, routing, warm and blind transfers, call waiting, DND,
  follow-me, parking, and the wider 76-app inventory.

FusionPBX app inventory: aastra, access_controls, active_calls,
active_conferences, algo, avaya, basic_operator_panel, bridges, call_block,
call_broadcast, call_center_active, call_centers, call_flows, call_forward,
call_recordings, calls_active, cisco, click_to_call, conference_centers,
conference_controls, conference_profiles, conferences, conferences_active,
database_transactions, destinations, devices, dialplan_inbound,
dialplan_outbound, dialplans, domain_limits, email_queue, emergency,
event_guard, extension_settings, extensions, fanvil, fax, fax_queue, feature_codes,
fifo, fifo_list, flyingvoice, follow_me, gateways, grandstream, htek, ivr_menus,
log_viewer, modules, music_on_hold, number_translations, operator_panel,
paging_groups, phrases, pin_numbers, poly, polycom, provision, recordings,
registrations, ring_groups, sip_profiles, sip_status, snom, sofia_global_settings,
streams, swissvoice, switch, system, time_conditions, tones, vars, voicemail_greetings,
voicemails, xml_cdr, yealink.

## Status legend

- Done: implemented and exercised.
- Partial: implemented but incomplete.
- Missing: not implemented.
- Ref: reference capability only.

## 1. PBX and unified communications

| Capability | Reference | Omni status | Next step |
|---|---|---|---|
| Multi-tenant domains | FusionPBX | Done | Domain lifecycle UI |
| Extensions and credentials | FusionPBX, 3CX | Done | Self-service password reset |
| Ring groups | FusionPBX, 3CX | Done | Strategy and timeouts UI |
| IVR menus | FusionPBX, 3CX | Done | Visual IVR builder |
| Voicemail | FusionPBX, 3CX | Partial | MWI, greetings, delete and forward |
| Conference rooms | FusionPBX, 3CX | Done | PIN and moderator controls |
| Call recording | FusionPBX, 3CX | Done | Consent policy per tenant |
| CDR and call history | FusionPBX, 3CX | Done | Export, filters, retention UI |
| SIP trunks | FusionPBX, 3CX | Partial | Real carrier gateway and DID mapping |
| Outbound routes | FusionPBX, 3CX | Partial | Trunk selection, prefixes, failover |
| Phone provisioning | FusionPBX, 3CX | Missing | Templates for supported vendors |
| Paging groups | FusionPBX, 3CX | Missing | Dialplan and multicast RTP |
| Call parking | FusionPBX, 3CX | Partial | Valet parking lots and retrieval codes |
| Fax | FusionPBX | Missing | T.38 or spandsp path |
| Music on hold | FusionPBX, 3CX | Missing | Tenant media library |
| Time conditions | FusionPBX, 3CX | Missing | Office hours and holidays |
| Follow-me and forwarding | FusionPBX, 3CX | Missing | Per-extension rules |
| DND and presence | FusionPBX, 3CX | Partial | BLF and presence subscriptions |
| Feature codes | FusionPBX, 3CX | Missing | `*` code registry |
| Number translation | FusionPBX | Missing | Regex rewrite table |
| Hotdesking | 3CX `[unverified]` | Missing | Device to user binding |
| Fax and voicemail to email | FusionPBX | Missing | SMTP worker |
| Device management | FusionPBX | Missing | Inventory and firmware policy |
| WebRTC softphone | 3CX | Partial | Media verification, video |
| Video calling | 3CX `[unverified]` | Missing | VP8/H264 modules and UI |
| Mobile clients | 3CX | Missing | Out of current scope |
| High availability | FusionPBX, 3CX | Missing | Postgres replication and FS failover |

## 2. Contact center

| Capability | Reference | Omni status | Next step |
|---|---|---|---|
| Skill and round-robin queues | 3CX, FusionPBX | Done | Per-queue scoring |
| Queue waiting list | 3CX | Done | Abandon and priority controls |
| SLA and overflow | 3CX | Done | Policies per queue |
| Callbacks | 3CX | Done | Dialer that places callbacks |
| Wallboard | 3CX | Done | History and per-supervisor filters |
| Supervisor listen/whisper/barge | 3CX | Done | Verify all eavesdrop modes on this build |
| Unified inbox | 3CX | Partial | Connectors are inbound-only |
| WhatsApp, SMS, email senders | 3CX | Partial | Provider adapters and templates |
| Web chat | 3CX | Done | Rich messages and attachments |
| CRM screen pop | 3CX | Done | More CRM adapters |
| CRM activity logging | 3CX | Partial | Write notes on disposition |
| Agent desktop | 3CX | Partial | Queue state, wrap-up, notes, history |
| Queue and agent reports | 3CX | Done | Export and historical ranges |
| QA and call scoring | 3CX | Partial | Rule-based rubric shipped; LLM rubric and human calibration next |
| Predictive or progressive dialer | 3CX | Missing | Consent, pacing, and DNC |
| Callback dialer | 3CX | Missing | Originate due callbacks |
| Live chat AI assistant | 3CX | Missing | See section 3 |
| Agent assist | 3CX | Missing | See section 3 |
| Workforce management | 3CX `[unverified]` | Missing | Forecast and scheduling |

## 3. AI and agentic capabilities

| Capability | Reference | Omni status | Next step |
|---|---|---|---|
| AI receptionist | 3CX | Partial | Streaming speech and low latency |
| Voice agent | 3CX | Partial | Full-duplex call verification |
| Call transcription | 3CX | Partial | Streaming STT, speaker labels |
| Call summary | 3CX | Done | Tenant-specific templates |
| Sentiment | 3CX | Done | Per-segment sentiment |
| AI chatbot | 3CX | Missing | Customer-facing channel bot. Copilot exists for agents. |
| Agent assist | 3CX | Partial | Copilot with RAG and tools; no live-call suggestions yet |
| Knowledge base and RAG | 3CX | Done | Document ACLs and evaluation |
| Tool calling and approvals | Custom | Done | MCP servers and budgets |
| Workflow automation | Custom | Done | Node-RED visibility in UI |
| AI QA scoring | 3CX | Missing | Rubric and calibration |
| Live translation | 3CX `[unverified]` | Missing | Per-tenant language policy |
| Model evaluation and red team | Custom | Missing | Regression corpus and bias checks |

## 4. Administration, security, and operations

| Capability | Reference | Omni status | Next step |
|---|---|---|---|
| Role-based access | 3CX, FusionPBX | Done | Supervisor role in the realm |
| Audit log | 3CX, FusionPBX | Done | Export and immutable retention |
| Retention | Custom | Done | Per-tenant policy |
| Privacy export and erasure | GDPR/POPIA | Done | Controller-facing workflow |
| Backup verification | Custom | Done | Off-host storage |
| Observability | Custom | Done | Dashboards and log aggregation |
| SRTP and mTLS | 3CX | Partial | Enforce media encryption |
| Container isolation | Custom | Done | gVisor option |
| Penetration test | Required | Missing | Pre-launch |
| Upgrade and rollback | FusionPBX, 3CX | Partial | Versioned releases |

## 5. Path to 90-100 percent

Phase A: telephony depth, 4 to 6 weeks.

- Real SIP trunk, DID mapping, outbound failover.
- Provisioning templates and device inventory.
- MWI, voicemail greetings and management.
- Time conditions, follow-me, forwarding, feature codes, parking.
- Video codec modules and softphone video.

Phase B: contact center depth, 4 to 6 weeks.

- Outbound channel senders and templates.
- Callback dialer with consent and DNC.
- Full agent desktop: queue state, wrap-up, notes, history.
- QA scoring and reporting exports.
- Predictive dialer after consent design.

Phase C: AI depth, 4 to 6 weeks.

- Streaming STT and TTS, echo cancellation, full-duplex verification.
- AI chatbot and agent assist with citations.
- Live translation and AI QA.
- Evaluation harness, red-team corpus, and bias checks.

Phase D: production assurance, 4 weeks.

- HA and disaster recovery.
- SRTP enforcement, mTLS, secret manager.
- Penetration test and remediation.
- Carrier and ICASA readiness.

## 6. What this means for the current build

The platform is strong in tenancy, security plumbing, AI orchestration, and
contact-center data. It is basic in telephony breadth, device management,
omnichannel senders, and the agent desktop. The fastest visible gains are the
workflow UI, the conversational AI surface, and a branded reporting UI. The
hardest are carrier integration, media verification, and HA.

## 7. Prioritized implementation backlog

P0, required for a credible contact-center product:

1. Real SIP trunk, DID mapping, and outbound failover.
2. Agent desktop: queue state, wrap-up, notes, history, and transfer in one view.
3. Video calling and verified WebRTC media.
4. Voicemail MWI and mailbox management.
5. Outbound channel senders for WhatsApp, SMS, and email.
6. Callback dialer with consent and do-not-call enforcement.
7. Real-time speech latency: GPU inference or a lighter STT/TTS engine.

P1, required for competitive depth:

8. Live transcription with speaker labels.
9. Agent assist with live suggestions and citations.
10. Customer-facing AI chatbot on web chat.
11. LLM-assisted QA with human calibration.
12. Wallboard history, per-supervisor filters, and report export.
13. AI receptionist with streaming speech and multilingual prompts.
14. More CRM adapters and automatic activity logging.
15. Teams Direct Routing, Microsoft 365, and Google Workspace.
16. Provisioning templates and device inventory.

P2, enterprise and scale:

17. Predictive or progressive dialer after consent design.
18. Workforce management: forecast, schedule, adherence.
19. Live translation.
20. High availability and disaster recovery.
21. SRTP enforcement, mTLS, and a secret manager.
22. Penetration test and compliance evidence.

The next build should take P0 items in order, starting with the real trunk and
the agent desktop.
