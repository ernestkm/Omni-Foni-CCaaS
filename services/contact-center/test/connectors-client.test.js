import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextSigner } from '@omni/shared';
import { createConnectorsClient } from '../src/connectors-client.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SECRET = 's'.repeat(40);

test('connectors client signs tenant context and returns contact data', async () => {
  const signer = createContextSigner(SECRET);
  let seen;
  const client = createConnectorsClient({
    baseUrl: 'http://connectors.test/',
    signer,
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'c1' } }) };
    },
  });
  const contact = await client.lookup({ tenantId: TENANT, actor: 'agent@example.test', phone: '+27820000000' });
  assert.deepEqual(contact, { id: 'c1' });
  assert.equal(seen.url, 'http://connectors.test/lookup');
  const identity = signer.verify(seen.options.headers['x-omni-context']);
  assert.equal(identity.tenantId, TENANT);
  assert.deepEqual(JSON.parse(seen.options.body), {
    tool: 'crm.lookup', args: { phone: '+27820000000' },
  });
});

test('connectors client writes dispositions with a signed context', async () => {
  const signer = createContextSigner(SECRET);
  let seen;
  const client = createConnectorsClient({
    baseUrl: 'http://connectors.test',
    signer,
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { id: 'd1' } }) };
    },
  });
  const callId = '44444444-4444-4444-4444-444444444444';
  const result = await client.writeDisposition({
    tenantId: TENANT, actor: 'agent@example.test', callId,
    sentiment: 'negative', summary: 'Duplicate charge',
  });
  assert.deepEqual(result, { id: 'd1' });
  assert.equal(seen.url, 'http://connectors.test/dispositions');
  const identity = signer.verify(seen.options.headers['x-omni-context']);
  assert.equal(identity.tenantId, TENANT);
  assert.deepEqual(JSON.parse(seen.options.body), {
    tool: 'disposition.write',
    args: { callId, sentiment: 'negative', summary: 'Duplicate charge' },
  });
});

test('connectors client maps not-found to null and failures to 502', async () => {
  const signer = createContextSigner(SECRET);
  const notFound = createConnectorsClient({
    baseUrl: 'http://connectors.test',
    signer,
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(await notFound.lookup({ tenantId: TENANT, email: 'a@b.test' }), null);

  const failing = createConnectorsClient({
    baseUrl: 'http://connectors.test',
    signer,
    fetchImpl: async () => ({ ok: false, status: 500 }),
  });
  await assert.rejects(() => failing.lookup({ tenantId: TENANT, email: 'a@b.test' }), /500/);
});
