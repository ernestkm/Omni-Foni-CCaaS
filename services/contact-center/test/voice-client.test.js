import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextSigner } from '@omni/shared';
import { createVoiceGatewayClient } from '../src/voice-client.js';

const TENANT = '11111111-1111-1111-1111-111111111111';

test('voice client sends a verifiable tenant-scoped context', async () => {
  const signer = createContextSigner('s'.repeat(40));
  let seen;
  const client = createVoiceGatewayClient({
    baseUrl: 'http://voice.test/',
    signer,
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, json: async () => ({ calls: [{ uuid: 'x' }] }) };
    },
  });
  const result = await client.listActive({ tenantId: TENANT, actor: 'agent@example.test', limit: 10 });
  assert.equal(seen.url, 'http://voice.test/api/calls?limit=10');
  const identity = signer.verify(seen.options.headers['x-omni-context']);
  assert.equal(identity.tenantId, TENANT);
  assert.equal(identity.subject, 'agent@example.test');
  assert.deepEqual(result, { calls: [{ uuid: 'x' }] });
});

test('voice client sends call control with a signed context', async () => {
  const signer = createContextSigner('s'.repeat(40));
  let seen;
  const client = createVoiceGatewayClient({
    baseUrl: 'http://voice.test',
    signer,
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });
  const result = await client.control({
    tenantId: TENANT, actor: 'agent@example.test', callId: '11111111-1111-1111-1111-111111111111',
    action: 'hold', on: false,
  });
  assert.equal(seen.url, 'http://voice.test/api/calls/11111111-1111-1111-1111-111111111111/control');
  const identity = signer.verify(seen.options.headers['x-omni-context']);
  assert.equal(identity.tenantId, TENANT);
  assert.deepEqual(JSON.parse(seen.options.body), { action: 'hold', on: false });
  assert.deepEqual(result, { ok: true });
});

test('voice client sends supervisor actions with a signed context', async () => {
  const signer = createContextSigner('s'.repeat(40));
  let seen;
  const client = createVoiceGatewayClient({
    baseUrl: 'http://voice.test',
    signer,
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });
  const result = await client.supervise({
    tenantId: TENANT,
    actor: 'supervisor@example.test',
    callId: '11111111-1111-1111-1111-111111111111',
    supervisorCallId: '22222222-2222-2222-2222-222222222222',
    mode: 'whisper',
  });
  assert.equal(seen.url, 'http://voice.test/api/calls/11111111-1111-1111-1111-111111111111/supervise');
  const identity = signer.verify(seen.options.headers['x-omni-context']);
  assert.equal(identity.tenantId, TENANT);
  assert.deepEqual(JSON.parse(seen.options.body), {
    mode: 'whisper', supervisorCallId: '22222222-2222-2222-2222-222222222222',
  });
  assert.deepEqual(result, { ok: true });
});

test('voice client maps upstream failures to a 502', async () => {
  const signer = createContextSigner('s'.repeat(40));
  const client = createVoiceGatewayClient({
    baseUrl: 'http://voice.test',
    signer,
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  await assert.rejects(() => client.listActive({ tenantId: TENANT }), /503/);
});
