# Model cards

Status: 2026-12-15. Only models deployed on this host are listed.
Upstream training data and evaluation are `[unverified]` because the model cards
were not fetched in this session.

## nomic-embed-text

| Field | Value |
|---|---|
| Runtime | Ollama |
| Purpose | Embedding knowledge chunks and search queries for RAG |
| Parameters | 137M |
| Context | 2048 |
| Embedding size | 768 |
| Quantization | F16 |
| License | Apache-2.0, per `ollama show` |
| Data location | Local Ollama volume |

Intended use: semantic retrieval over tenant documents.

Limitations:

- English-centric behaviour is expected to degrade for other languages.
- 768 dimensions are pinned by the database schema. A model change requires a
  re-embedding migration.
- Retrieval quality has not been benchmarked against a labelled set.

Risks and controls:

- Cross-tenant retrieval: tenant filter in SQL plus a second filter in the
  retriever.
- Sensitive content in documents: document ACLs are tenant-level only.

## qwen2.5:1.5b-instruct

| Field | Value |
|---|---|
| Runtime | Ollama |
| Purpose | Agentic planning, tool selection, post-call summaries |
| Parameters | 1.5B |
| Context | 32768 |
| Quantization | Q4_K_M |
| Capabilities | completion, tools |
| License | Apache-2.0, per `ollama show` |
| Data location | Local Ollama volume |

Intended use: low-risk planning and summarization inside a closed tool schema.

Limitations:

- Small-model reasoning errors are expected. Every plan is schema-validated.
- It is not used for autonomous privileged action. Writes require approval.
- It is not a real-time voice model. CPU latency for the voice loop is under
  evaluation.
- Summaries can omit detail or misstate sentiment. Agents must review them.

Risks and controls:

- Prompt injection: untrusted text is delimited and stripped of template
  tokens; tools are allowlisted; arguments are validated.
- Hallucinated tool arguments: closed schemas and approval gates.
- Data leakage: local inference only, no external API.

## Change control

A new model requires:

1. License and model card review.
2. A recorded digest and purpose in `docs/architecture/model-inventory.md`.
3. An evaluation against the prompt regression corpus.
4. A privacy review if the training data or provider changes.
5. A re-embedding migration if dimensions change.
