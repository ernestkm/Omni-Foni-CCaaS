# Data Protection Impact Assessment (DPIA)

Status: working draft for legal review, 2026-12-15.
Controller and DPO details must be completed by the accountable organisation.
This is an engineering assessment, not legal advice.

## 1. Processing description

Omni-Foni-CCaaS processes communications and AI outputs for tenant contact
centres. The deployment can run on customer premises or as a hosted service.
PostgreSQL holds tenant metadata, messages, CDRs, summaries, approvals, audit,
and knowledge chunks. Recordings and voicemail audio live on the filesystem or
an object store. Local models run through Ollama. VoiceStudio provides speech.

## 2. Roles

| Party | Role |
|---|---|
| Tenant organisation | Controller for its customer communications |
| Omni-Foni operator | Processor, or controller for account and billing data |
| Hosting provider | Sub-processor for infrastructure |
| Model providers | Not recipients of tenant data. Models run locally. |

## 3. Data subjects and categories

Data subjects: callers, chat and messaging users, email senders, agents and
supervisors, administrators.

Categories:

- Identification and contact data: names, phone numbers, email addresses.
- Communications content: message bodies, transcripts, summaries.
- Audio: call and voicemail recordings.
- Authentication data: OIDC subjects, roles, tenant IDs, SIP extension
  metadata.
- Operational data: queue state, CDRs, dispositions, approvals, audit.
- Sensitive data in free text or audio, including payment data if a caller
  volunteers it. PCI mode suppresses AI processing once active, but it does
  not prevent a caller from speaking card data before it is activated.

## 4. Purposes and lawful basis

| Purpose | POPIA basis | GDPR basis |
|---|---|---|
| Deliver contact-centre service | contract, legitimate interest | Art. 6(1)(b), (f) |
| Record and improve quality | legitimate interest, consent where required | Art. 6(1)(f), consent for optional use |
| AI summary and routing | legitimate interest, human review | Art. 6(1)(f), Art. 22 safeguards |
| Security and audit | legal obligation, legitimate interest | Art. 6(1)(c), (f) |
| Billing and account management | contract | Art. 6(1)(b) |

Recording consent rules vary by jurisdiction. Callers must be informed and
recording enabled only where lawful. The `RECORD_CALLS` switch defaults to off.

## 5. Necessity and proportionality

- Tenant isolation is enforced by PostgreSQL RLS, not only by application code.
- Only the fields needed for each function are stored.
- Credentials are not exported. Voicemail PINs are encrypted with AES-256-GCM.
- SIP credentials are stored as FreeSWITCH A1 hashes, not plaintext.
- PCI digits are masked and are not persisted.
- Retention defaults: 30 days audio, 90 days messages and summaries, 365 days
  audit. The retention job is dry-run first.
- Models run locally. No tenant content is sent to a third-party AI API by
  default.

## 6. Risk assessment

| Risk | Likelihood | Impact | Mitigation | Residual |
|---|---|---|---|---|
| Cross-tenant disclosure | Medium | High | RLS, tenant-scoped roles, double filtering, isolation tests | Medium |
| Unauthorized call access | Medium | High | signed contexts, role checks, call ownership verification | Medium |
| Prompt injection leads to tool abuse | Medium | High | untrusted-input wrapping, closed schemas, tool allowlist, approvals | Medium |
| Sensitive data in logs | Medium | High | redaction, no audio logging, PCI masking | Low |
| Recording retained too long | Medium | Medium | retention job, per-tenant policy | Low |
| Model hallucination misleads an agent | High | Medium | summary labeled as AI, human decision required | Medium |
| Credential compromise | Low | High | no secrets in repo, encryption, rotation | Medium |
| Local model data leakage | Low | High | local-only inference, no external API | Low |
| Unavailable speech engine blocks service | Medium | Medium | fallback prompts, transfer to agent | Medium |

Residual risk remains for cross-tenant access and prompt-driven tool use.
These require monitoring, pen testing, and audit review before launch.

## 7. Data subject rights

- Export and erasure are provided by `scripts/privacy.js`.
- Erasure is dry-run by default and requires explicit confirmation.
- Audit and account records are retained under legal obligation and are
  documented in the export.
- Access requests are handled by tenant administrators.

## 8. Consultation and sign-off

Required before production:

- Tenant controller approval of the processing terms.
- DPO review.
- Confirmation of recording consent by jurisdiction.
- Cross-border transfer review if any external provider is enabled.
- Security sign-off after a penetration test.

## 9. Review

Review when a new model, channel, provider, region, or tool capability is
added, and at least annually.
