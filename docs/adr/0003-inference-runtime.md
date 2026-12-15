# ADR 0003: Ollama for the real-time voice loop, vLLM remains supported

- Status: accepted
- Date: 2026-12-15
- Relation: adjusts the vLLM default recorded in `docs/blueprint.md`.

## Context

The blueprint selected vLLM as the default self-hosted inference server. The voice use case needs short prompts, low first-token latency, easy local model management, and embeddings on the same host. Ollama provides these with a simple local API and is MIT-licensed. vLLM remains better for high-throughput batched inference.

## Decision

1. The voice and agentic services use an OpenAI-compatible adapter.
2. Ollama is the default runtime for the conversational loop and embeddings.
3. vLLM is supported by setting `LLM_BASE_URL` and `LLM_PROVIDER=vllm`. No code change is required.
4. Model weights are not bundled. Every model must be listed with its license before deployment.

## Consequences

- The platform can switch runtimes without changing business logic.
- Ollama's default model may change between releases. Pin the model tag in configuration.
- Embedding dimensions must match the pgvector column. A model change requires a re-embedding migration.

## References

- Ollama: https://github.com/ollama/ollama, MIT, accessed 2026-12-15.
- vLLM: https://github.com/vllm-project/vllm, Apache-2.0, accessed 2026-12-15.
