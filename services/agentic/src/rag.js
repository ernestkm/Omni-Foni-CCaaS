import { ValidationError, requireUuid, withTenant } from '@omni/shared';

export function chunkDocument(text, { maxChars = 800, overlap = 100 } = {}) {
  const clean = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  const chunks = [];
  let start = 0;
  let index = 0;
  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const cut = Math.max(slice.lastIndexOf('\n\n'), slice.lastIndexOf('. '));
      if (cut > maxChars * 0.4) end = start + cut + 1;
    }
    const content = clean.slice(start, end).trim();
    if (content) chunks.push({ index, start, end, text: content });
    index += 1;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    throw new ValidationError('vectors must be non-empty arrays of equal length');
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function createRetriever({ embed, store, topK = 5, minScore = 0.2 } = {}) {
  if (typeof embed !== 'function') throw new Error('embed function is required');
  if (!store?.search) throw new Error('vector store is required');
  return {
    async retrieve({ tenantId, query }) {
      requireUuid(tenantId, 'tenantId');
      const vector = await embed(String(query ?? '').slice(0, 2000));
      const rows = await store.search({ tenantId, vector, topK });
      return rows
        .filter((row) => row.tenant_id === tenantId && Number(row.score) >= minScore)
        .slice(0, topK)
        .map((row) => ({
          id: row.id,
          documentId: row.document_id,
          content: row.content,
          score: Number(row.score),
        }));
    },
  };
}

export function createOllamaEmbed({
  baseUrl = 'http://127.0.0.1:11434', model = 'nomic-embed-text',
  timeoutMs = 30_000, fetchImpl = globalThis.fetch,
} = {}) {
  const base = String(baseUrl).replace(/\/$/, '');
  return async function embed(text) {
    const res = await fetchImpl(`${base}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, input: text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`embedding request failed: ${res.status}`);
    const data = await res.json();
    const vector = data.embeddings?.[0];
    if (!Array.isArray(vector) || vector.length === 0) throw new Error('embedding response was empty');
    return vector;
  };
}

export function createPgVectorStore({ pool }) {
  if (!pool) throw new Error('pool is required');
  return {
    async upsert({ tenantId, documentId, chunks, embed }) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        for (const chunk of chunks) {
          const embedding = chunk.embedding || (embed ? await embed(chunk.text) : null);
          if (!Array.isArray(embedding)) throw new ValidationError('chunk has no embedding');
          await client.query(
            `INSERT INTO ai_knowledge_chunks (tenant_id, document_id, chunk_index, content, embedding)
             VALUES ($1,$2,$3,$4,$5::vector)
             ON CONFLICT (tenant_id, document_id, chunk_index)
             DO UPDATE SET content = EXCLUDED.content, embedding = EXCLUDED.embedding`,
            [tenantId, documentId, chunk.index, chunk.text, JSON.stringify(embedding)],
          );
        }
        return chunks.length;
      });
    },
    async search({ tenantId, vector, topK = 5 }) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, tenant_id, document_id, content, 1 - (embedding <=> $1::vector) AS score
           FROM ai_knowledge_chunks
           WHERE tenant_id = $2
           ORDER BY embedding <=> $1::vector
           LIMIT $3`,
          [JSON.stringify(vector), tenantId, Math.min(Math.max(topK, 1), 20)],
        );
        return rows;
      });
    },
  };
}
