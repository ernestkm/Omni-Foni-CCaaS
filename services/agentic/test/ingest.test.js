import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIngestor, embedChunks, htmlToText, normalizeDocument } from '../src/ingest.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const DOC = '33333333-3333-3333-3333-333333333333';

function memoryDocumentStore() {
  const docs = new Map();
  return {
    docs,
    async findByChecksum({ tenantId, checksum }) {
      return [...docs.values()].find((doc) => doc.tenantId === tenantId && doc.checksum === checksum) || null;
    },
    async save(document) {
      const row = { ...document, status: 'ready' };
      docs.set(document.id, row);
      return row;
    },
    async markDeleted({ tenantId, documentId }) {
      const doc = docs.get(documentId);
      if (!doc || doc.tenantId !== tenantId) return null;
      doc.status = 'deleted';
      return { id: documentId, status: 'deleted' };
    },
    async list(tenantId) {
      return [...docs.values()].filter((doc) => doc.tenantId === tenantId && doc.status !== 'deleted');
    },
  };
}

function memoryVectorStore() {
  const chunks = new Map();
  return {
    chunks,
    async upsert({ tenantId, documentId, chunks: items }) {
      for (const chunk of items) chunks.set(`${tenantId}:${documentId}:${chunk.index}`, { tenantId, documentId, ...chunk });
      return items.length;
    },
    async remove({ tenantId, documentId }) {
      let removed = 0;
      for (const [key, value] of chunks) {
        if (value.tenantId === tenantId && value.documentId === documentId) {
          chunks.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

test('HTML is reduced to text and scripts and styles are dropped', () => {
  const out = htmlToText('<html><script>alert(1)</script><style>x{}</style><h1>Hello &amp; bye</h1><p>&#65;</p></html>');
  assert.equal(out.includes('alert'), false);
  assert.equal(out.includes('x{}'), false);
  assert.match(out, /Hello & bye/);
  assert.match(out, /A/);
});

test('normalization validates type, size, and content', () => {
  const html = normalizeDocument({ text: '<b>Hello</b>', mimeType: 'text/html' });
  assert.equal(html.text, 'Hello');
  assert.equal(html.mimeType, 'text/html');
  assert.equal(html.checksum.length, 64);

  const json = normalizeDocument({ text: '{"b":2,"a":1}', mimeType: 'application/json' });
  assert.match(json.text, /\n/);
  assert.throws(() => normalizeDocument({ text: 'abc', mimeType: 'application/pdf' }), /unsupported/);
  assert.throws(() => normalizeDocument({ text: '   ' }), /empty/);
  assert.throws(() => normalizeDocument({ text: '{bad', mimeType: 'application/json' }), /invalid JSON/);
});

test('ingestion chunks, embeds, upserts, and is idempotent by checksum', async () => {
  const documentStore = memoryDocumentStore();
  const vectorStore = memoryVectorStore();
  let embedCalls = 0;
  const ingestor = createIngestor({
    embed: async () => { embedCalls += 1; return [1, 2, 3, 4]; },
    vectorStore,
    documentStore,
    dimension: 4,
    chunkOptions: { maxChars: 60, overlap: 10 },
    generateId: () => DOC,
  });
  const text = `${'Alpha beta gamma. '.repeat(20)}`;
  const first = await ingestor.ingest({ tenantId: TENANT, title: 'Policy', text });
  assert.equal(first.duplicate, false);
  assert.equal(first.documentId, DOC);
  assert.ok(first.chunks > 1);
  assert.equal(vectorStore.chunks.size, first.chunks);
  assert.equal(documentStore.docs.get(DOC).chunkCount, first.chunks);

  const second = await ingestor.ingest({ tenantId: TENANT, title: 'Policy', text });
  assert.equal(second.duplicate, true);
  assert.equal(embedCalls, first.chunks);

  const removed = await ingestor.remove({ tenantId: TENANT, documentId: DOC });
  assert.equal(removed.removedChunks, first.chunks);
  assert.equal(vectorStore.chunks.size, 0);
  assert.equal(documentStore.docs.get(DOC).status, 'deleted');
});

test('embedding retries transient failures and rejects wrong dimensions', async () => {
  let attempts = 0;
  const vectors = await embedChunks({
    chunks: [{ text: 'a' }, { text: 'b' }],
    dimension: 2,
    retries: 2,
    sleep: async () => {},
    embed: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('transient');
      return [1, 2];
    },
  });
  assert.equal(attempts, 4);
  assert.deepEqual(vectors, [[1, 2], [1, 2]]);
  await assert.rejects(() => embedChunks({
    chunks: [{ text: 'a' }], dimension: 2, embed: async () => [1],
  }), /embedding must be an array of 2/);
});

test('a document save failure rolls back the vector chunks', async () => {
  const vectorStore = memoryVectorStore();
  const documentStore = memoryDocumentStore();
  documentStore.save = async () => { throw new Error('db down'); };
  const ingestor = createIngestor({
    embed: async () => [1, 2],
    vectorStore,
    documentStore,
    dimension: 2,
    generateId: () => DOC,
  });
  await assert.rejects(() => ingestor.ingest({
    tenantId: TENANT, title: 'Rollback', text: 'some text to chunk',
  }), /db down/);
  assert.equal(vectorStore.chunks.size, 0);
});
