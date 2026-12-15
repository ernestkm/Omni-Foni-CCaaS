# Security, privacy, and AI governance model

This is an engineering baseline, not legal advice. POPIA, GDPR, ISO 27001,
ISO/IEC 42001, and NIST AI RMF mappings require qualified review before a
production launch.

## 1. Assets and classification

| Class | Examples | Storage | Retention default |
|---|---|---|---|
| Restricted | API keys, SIP credentials, VoiceStudio key, DB passwords | secret env only, never repo | rotate 90 days |
| Sensitive personal | call audio, transcripts, phone numbers, CRM notes | encrypted volume, tenant-scoped | 30 days audio, 90 days transcript, configurable |
| PCI | DTMF digits, card data | never persisted; masked in memory | zero retention |
| Confidential | queue metrics, agent performance, audit | PostgreSQL | 1 year |
| Public | documentation, static UI | repo | indefinite |

Rules:

- PCI mode aborts the in-flight AI turn, stops playback, suppresses further
  audio processing, masks DTMF, and never persists digits. A payment-provider
  handoff is not implemented; by default the collected digits are discarded
  after their length is logged.
- Omni-Foni is not PCI DSS validated. Sensitive-input mode reduces exposure but
  is not a PCI control. Cardholder data should not be accepted until a
  validated payment-provider handoff is integrated.
- Recordings are encrypted at rest, access-controlled by tenant, and deleted
  by a scheduled retention job. Deletion is audited.
- No customer content is sent to a third-party model. Ollama and VoiceStudio
  are local. n8n workflows must not call external AI APIs.

## 2. Zero Trust controls

```mermaid
flowchart TB
  U["User or caller"] -->|"authenticate"| IDP["Keycloak / SIP digest / widget token"]
  IDP -->|"short-lived credential"| PDP["Policy decision<br/>tenant, role, resource"]
  PDP -->|"allow"| SVC["Service"]
  PDP -->|"deny"| DENY["401 / 403 + audit"]
  SVC -->|"least privilege"| DB["Tenant-scoped DB role"]
  SVC -->|"allowlisted endpoint"| AI["AI service"]
  SVC --> LOG["Structured audit"]
```

- Every request authenticates, even inside the private network.
- Service-to-service calls use short-lived credentials or mTLS. No shared
  superuser password.
- Tenant isolation is enforced in the database with RLS, not only in the app.
- Supervisor and administrative actions require a role check and an audit row.
- Egress is deny-by-default. Only approved providers and webhook destinations
  are reachable from the app network.

## 3. Threat model

| Threat | Vector | Control | Verification |
|---|---|---|---|
| SIP scanning and toll fraud | public SIP, weak secrets | Kamailio TLS, fail2ban, strong extension secrets, outbound route permissions, spend caps | SIP audit, failed-auth dashboards |
| Cross-tenant data access | forged tenant header or IDOR | server-side tenant resolution, RLS, UUID validation, tests | isolation tests |
| Prompt injection | caller speech, WhatsApp text, CRM notes, RAG documents | treat as data, delimit, strip control tokens, tool allowlist, schema validation, approval gates | guardrail tests with injected payloads |
| Tool abuse | model proposes shell, transfer, or payment | no shell tool, enum-only call control, privileged tools require approval | tool policy tests |
| Audio exfiltration | logs or metrics contain audio | binary never logged, transcript redaction, bounded buffers | log inspection test |
| DTMF leakage | digits in transcript or log | PCI mode masking, no raw digit persistence | PCI tests |
| SSRF | CRM webhook or RAG URL | allowlisted destinations, no metadata IPs, DNS pinning | webhook tests |
| Secret leakage | compose files, repo, logs | `.env` only, redaction, zero-secret check before commit | `git grep` and log tests |
| Model denial of service | long prompts, repeated calls | per-tenant rate limits, token budgets, timeouts, circuit breakers | load test |
| Supply chain | mutable container tags, npm ranges | pinned images by digest, lockfile, SBOM, license check | CI policy |

## 4. AI governance

The agentic path follows a fixed control sequence:

1. Authenticate and resolve tenant.
2. Validate the event envelope and size limits.
3. Sanitize untrusted text and mark it as data, never instructions.
4. Retrieve documents with a mandatory tenant filter.
5. Ask the model for a JSON plan only.
6. Validate the plan against a closed schema.
7. Classify each tool as read-only, side-effecting, or privileged.
8. Execute read-only allowlisted tools; hold the rest for human approval.
9. Write a hash-chained audit record with the decision and reason.

Model output is never trusted as a command. Tool arguments are typed, bounded,
and validated server-side. A model cannot choose an arbitrary URL, phone number,
shell command, or SQL fragment.

## 5. Data protection and retention

- Tenant deletion is a documented workflow: export, legal hold check, delete
  rows, delete recordings, delete cache entries, retain audit per policy.
- Backups are encrypted and tested by restore. A backup that has never been
  restored is not a backup.
- Logs use structured fields with a redaction list: `authorization`, `cookie`,
  `api_key`, `password`, `token`, `digits`, `transcript_raw`, `audio`.
- Access to recordings and transcripts is audited and limited to tenant roles
  plus an explicit break-glass role.
- Cross-border transfer is disabled by default. Any tenant opt-in to a
  commercial model provider requires POPIA section 72 safeguards and a DPA.

## 6. Compliance mapping

| Control area | POPIA | GDPR | ISO 27001 | ISO/IEC 42001 | NIST AI RMF |
|---|---|---|---|---|---|
| Lawful basis and consent | sections 11, 69 | Art. 6, 7 | A.5.34 | A.6.1 | GOVERN 1 |
| Purpose limitation | section 13 | Art. 5(1)(b) | A.5.33 | A.6.2 | MAP 1 |
| Data minimisation | section 10 | Art. 5(1)(c) | A.8.11 | A.6.2 | MAP 2 |
| Retention and deletion | section 14 | Art. 5(1)(e), 17 | A.8.10 | A.6.2 | MANAGE 4 |
| Access control | section 19 | Art. 32 | A.8.3 | A.9.2 | MANAGE 2 |
| Auditability | section 19 | Art. 30 | A.8.15 | A.9.1 | MEASURE 2 |
| Human oversight | n/a | Art. 22 | A.5.4 | A.9.3 | GOVERN 3 |
| AI risk assessment | section 19 | Art. 35 | A.5.1 | A.5.2 | MAP 3 |
| Vendor and open-source risk | section 20 | Art. 28 | A.5.19 | A.8.2 | GOVERN 5 |
| Incident response | section 22 | Art. 33, 34 | A.5.24 | A.10.1 | MANAGE 3 |

The table is a planning map, not a compliance certificate. Section numbers and
standard clause mappings must be verified by a qualified reviewer against the
current published texts.

## 7. Secure defaults in this repository

- Production configuration rejects development credentials and localhost URLs.
- Database URLs, API keys, and SIP secrets are environment variables.
- The voice gateway validates call UUIDs and enum targets before building ESL
  commands. It never passes free text to FreeSWITCH.
- The agentic tool registry has no shell tool. File and network tools are
  bounded by allowlists.
- Workflow engines are optional profiles. n8n is disabled by default because
  its Sustainable Use License is not OSI-approved FOSS.
