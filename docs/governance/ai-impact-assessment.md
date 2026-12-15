# AI impact assessment

Status: working draft, 2026-12-15.
Frameworks: NIST AI RMF 1.0, ISO/IEC 42001, and POPIA/GDPR where relevant.
References accessed 2026-12-15:
- https://www.nist.gov/itl/ai-risk-management-framework
- https://www.iso.org/standard/42001
- https://www.gov.za/documents/protection-personal-information-act
- https://eur-lex.europa.eu/eli/reg/2016/679/oj

## 1. System summary

Omni-Foni-CCaaS uses AI for routing assistance, agentic planning, retrieval,
post-call summaries, sentiment, and dispositions. Speech synthesis and
transcription come from VoiceStudio. Language and embedding models run locally
through Ollama.

AI affects: callers (routing and AI receptionist), agents (summaries and context),
supervisors (queue metrics and approvals), and administrators (knowledge and
configuration).

## 2. Risk classification

The system is assistive by default. High-impact decisions such as refusing
service, disciplinary action, or credit decisions are not automated. Any future
use for a high-impact decision requires a new assessment and legal review.

## 3. NIST AI RMF mapping

| Function | Current evidence | Gap |
|---|---|---|
| GOVERN | ADR 0005 and 0006, model inventory, security model, this document | Named accountable owner and review board |
| MAP | Architecture, data flows, model cards, DPIA | Documented use-case inventory per tenant |
| MEASURE | 124 platform tests, schema validation, tenant isolation tests, latency telemetry | Labelled accuracy and bias evaluation, red-team results |
| MANAGE | Circuit breakers, fallbacks, approval gates, retention, privacy tooling | Incident response exercise, model rollback procedure |

## 4. ISO/IEC 42001 alignment

| Area | Implementation |
|---|---|
| AI policy | ADRs, governance documents, model change control |
| Roles | Pending accountable owner |
| Risk assessment | DPIA and this assessment |
| Data governance | RLS, retention, export and erasure |
| Human oversight | Approvals for write tools, agent review of summaries |
| Monitoring | Prometheus alerts, audit hash chain |
| Supplier management | Model license inventory, FOSS component review |
| Continual improvement | Roadmap, post-launch review |

## 5. Human oversight

- Read-only tools may execute automatically.
- Every write tool creates an approval that a supervisor must decide.
- Agentic plans are validated against a closed schema before execution.
- Summaries are advisory. Agents make the service decision.
- Supervisors can listen, whisper, or barge, and every action is audited.

Contestability: a caller or agent can request human review. The approval and
audit records preserve the decision and reason.

## 6. Fairness and transparency

- No protected attributes are inputs to routing in the current code.
- The small chat model has not been evaluated for demographic bias. This is a
  documented gap.
- AI-generated summaries are labelled in the UI and stored with the model
  source.
- Callers should be told when they are speaking to an AI, and offered a human.
  The AI dialplan should play an disclosure prompt before the first AI turn.
  This is a remaining implementation item.

## 7. Privacy and security

Covered by the DPIA and `docs/architecture/security-model.md`. Key controls:
tenant RLS, signed contexts, local inference, PCI masking, encrypted voicemail
PINs, no secrets in exports, and hash-chained audit.

## 8. Monitoring and incident response

Metrics and alerts:
- service availability,
- queue backlog,
- agentic, TTS, and STT error rates.

Audit sources:
- `ai_audit_chain`, `cc_audit`, and `audit_events`.

An incident should: stop automation, preserve logs, rotate credentials, assess
tenant impact, notify under POPIA/GDPR if required, and record a post-mortem.

## 9. Residual risks

| Risk | Residual | Owner action |
|---|---|---|
| Hallucinated summary | Medium | Agent review, quality sampling |
| Prompt-driven tool misuse | Medium | Closed schemas, approvals, red-team |
| Speech engine latency | High | GPU or lighter engine |
| Unverified bias | Medium | Evaluate before high-impact use |
| Missing AI disclosure | Medium | Add prompt to the AI dialplan |
| Model supply chain | Medium | Digests, SBOM, license review |

## 10. Decision

The system may continue development as an assistive contact-centre platform.
Production use for high-impact decisions is not approved. Required before
production: named AI owner, red-team results, bias evaluation where relevant,
AI disclosure prompt, and a tested incident response.
