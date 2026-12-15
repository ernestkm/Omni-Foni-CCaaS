# Model inventory

Only models that have been pulled and inspected on this deployment are listed.
No model weights are stored in the repository. The Ollama model volume holds
them.

| Model | Runtime | Purpose | Parameters | License | Verified |
|---|---|---|---|---|---|
| `nomic-embed-text` | Ollama | RAG embeddings, 768 dimensions | 137M | Apache-2.0 | 2026-12-15 |
| `qwen2.5:1.5b-instruct` | Ollama | Planning, chat, tool selection | 1.5B | Apache-2.0 | 2026-12-15 |

Verification method: `ollama show <model>` on the running Ollama instance,
2026-12-15. The reported licenses are Apache License 2.0.

Rules:

- Recheck the upstream model card and license before every release.
  `[unverified: upstream model cards not fetched in this session]`
- Record the model tag, digest, purpose, and license. Never rely on `:latest`.
- A model change that changes embedding dimensions requires a re-embedding
  migration. The `ai_knowledge_chunks.embedding` column is `vector(768)`.
- Do not send tenant data to a model that has not been approved for that
  tenant's data-processing terms.
