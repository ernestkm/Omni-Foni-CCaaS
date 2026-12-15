import { createHash } from 'node:crypto';
import { ValidationError, requireUuid } from '@omni/shared';
import { chunkDocument } from './rag.js';

const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const SUPPORTED = new Set([
  'text/plain', 'text/markdown', 'text/html', 'application/json', 'application/xml', 'text/xml',
]);

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeDocument({ text, mimeType = 'text/plain' }) {
  const type = String(mimeType).toLowerCase().split(';')[0].trim();
  if (!SUPPORTED.has(type)) throw new ValidationError(`unsupported document type: ${type}`, 415);
  if (typeof text !== 'string' || text.length === 0) {
    throw new ValidationError('document text is required');
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
    throw new ValidationError('document exceeds 5 MiB', 413);
  }
  let normalized = text.normalize('NFC').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  if (type === 'text/html') normalized = htmlToText(normalized);
  if (type === 'application/json') {
    try {
      normalized = JSON.stringify(JSON.parse(normalized), null, 2);
    } catch {
      throw new ValidationError('invalid JSON document');
    }
  }
  normalized = normalized.trim();
  if (!normalized) throw new ValidationError('document is empty after normalization');
  return {
    text: normalized,
    mimeType: type,
    checksum: createHash('sha256').update(normalized).digest('hex'),
  };
}

function assertEmbedding(vector, dimension) {
  if (!Array.isArray(vector) || vector.length !== dimension) {
    throw new ValidationError(`embedding must be an array of ${dimension} numbers`, 502);
  }
  if (!vector.every((value) => Number.isFinite(value))) {
    throw new ValidationError('embedding contains non-finite values', 502);
  }
  return vector;
}

export async function embedChunks({
  chunks, embed, concurrency = 4, retries = 2, sleep = defaultSleep,
  baseDelayMs = 100, dimension = 768,
}) {
  if (typeof embed !== 'function') throw new Error('embed function is required');
  const results = new Array(chunks.length);
  let cursor = 0;

  async function worker() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= chunks.length) return;
      let attempt = 0;
      for (;;) {
        try {
          results[index] = assertEmbedding(await embed(chunks[index].text), dimension);
          break;
        } catch (err) {
          if (attempt >= retries) throw err;
          attempt += 1;
          await sleep(baseDelayMs * 2 ** (attempt - 1));
        }
      }
    }
  }

  const workers = Math.max(1, Math.min(concurrency, chunks.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

export function createIngestor({
  embed, vectorStore, documentStore, chunkOptions = {}, concurrency = 4,
  retries = 2, dimension = 768, sleep = defaultSleep, generateId,
} = {}) {
  if (typeof embed !== 'function') throw new Error('embed is required');
  if (!vectorStore?.upsert || !vectorStore?.remove) throw new Error('vector store with upsert and remove is required');
  if (!documentStore?.save || !documentStore?.findByChecksum) throw new Error('document store is required');
  const newId = generateId || (() => globalThis.crypto.randomUUID());

  return {
    async ingest({ tenantId, title, text, mimeType = 'text/plain', sourceUri, metadata = {} }) {
      requireUuid(tenantId, 'tenantId');
      if (typeof title !== 'string' || title.trim().length === 0 || title.length > 200) {
        throw new ValidationError('title must be 1-200 characters');
      }
      const document = normalizeDocument({ text, mimeType });
      const existing = await documentStore.findByChecksum({
        tenantId, checksum: document.checksum,
      });
      if (existing && existing.status !== 'deleted') {
        return {
          documentId: existing.id,
          chunks: existing.chunk_count ?? existing.chunkCount ?? 0,
          duplicate: true,
        };
      }

      const documentId = existing?.id || newId();
      if (existing) await vectorStore.remove({ tenantId, documentId });

      const chunks = chunkDocument(document.text, chunkOptions);
      if (chunks.length === 0) throw new ValidationError('document produced no chunks');
      const embeddings = await embedChunks({
        chunks, embed, concurrency, retries, sleep, dimension,
      });
      const enriched = chunks.map((chunk, index) => ({ ...chunk, embedding: embeddings[index] }));

      await vectorStore.upsert({ tenantId, documentId, chunks: enriched });
      try {
        await documentStore.save({
          id: documentId,
          tenantId,
          title: title.trim(),
          sourceUri,
          mimeType: document.mimeType,
          checksum: document.checksum,
          chunkCount: enriched.length,
          metadata,
        });
      } catch (err) {
        await vectorStore.remove({ tenantId, documentId }).catch(() => {});
        throw err;
      }
      return { documentId, chunks: enriched.length, duplicate: false };
    },

    async remove({ tenantId, documentId }) {
      requireUuid(tenantId, 'tenantId');
      requireUuid(documentId, 'documentId');
      const removedChunks = await vectorStore.remove({ tenantId, documentId });
      const document = await documentStore.markDeleted({ tenantId, documentId });
      return { documentId, removedChunks, document };
    },
  };
}
