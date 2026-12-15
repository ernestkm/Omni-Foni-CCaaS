import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextSigner } from '@omni/shared';
import { assertSenderUrl, processOutbound } from './outbound.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const MESSAGE = '22222222-2222-2222-2222-222222222222';
const SECRET = 'o'.repeat(40);

function fakeClient() {
  const updates = [];
  return {
    updates,
    async query(sql, params) {
      if (sql.startsWith('SELECT')) {
        return {
          rows: [{
            id: MESSAGE, tenant_id: TENANT, channel: 'whatsapp', contact_ref: '+27000000000',
            body: 'hello', external_id: 'out-1', metadata: {},
          }],
        };
      }
      updates.push({ sql, params });
      return { rowCount: 1 };
    },
  };
}

test('sender URLs must be absolute http(s)', () => {
  assert.equal(assertSenderUrl('https://sender.example.test/hook'), 'https://sender.example.test/hook');
  assert.throws(() => assertSenderUrl('ftp://sender.example.test'), /http or https/);
  assert.throws(() => assertSenderUrl('not a url'), /invalid/);
});

test('dry run does not send or update', async () => {
  const client = fakeClient();
  let calls = 0;
  const summary = await processOutbound({
    client, senderUrl: 'https://sender.example.test', dryRun: true,
    fetchImpl: async () => { calls += 1; return { ok: true }; },
  });
  assert.deepEqual(summary, { queued: 1, sent: 0, failed: 0, skipped: 1 });
  assert.equal(calls, 0);
  assert.equal(client.updates.length, 0);
});

test('successful sends are marked sent with tenant scoping', async () => {
  const client = fakeClient();
  const signer = createContextSigner(SECRET);
  let seen;
  const summary = await processOutbound({
    client,
    senderUrl: 'https://sender.example.test/hook',
    signer,
    dryRun: false,
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, status: 201 };
    },
  });
  assert.deepEqual(summary, { queued: 1, sent: 1, failed: 0, skipped: 0 });
  assert.equal(seen.url, 'https://sender.example.test/hook');
  const identity = signer.verify(seen.options.headers['x-omni-context']);
  assert.equal(identity.tenantId, TENANT);
  const payload = JSON.parse(seen.options.body);
  assert.equal(payload.messageId, MESSAGE);
  assert.equal(client.updates[0].params[1], TENANT);
  assert.equal(client.updates[0].params[2], 'sent');
});

test('failed sends are recorded without response content', async () => {
  const client = fakeClient();
  const summary = await processOutbound({
    client,
    senderUrl: 'https://sender.example.test/hook',
    signer: createContextSigner(SECRET),
    dryRun: false,
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.equal(summary.failed, 1);
  assert.equal(client.updates[0].params[2], 'failed');
  assert.equal(client.updates[0].params[3], 'HTTP 503');
});

test('network errors are recorded as failed', async () => {
  const client = fakeClient();
  const summary = await processOutbound({
    client,
    senderUrl: 'https://sender.example.test/hook',
    signer: createContextSigner(SECRET),
    dryRun: false,
    fetchImpl: async () => { throw Object.assign(new Error('boom'), { name: 'TimeoutError' }); },
  });
  assert.equal(summary.failed, 1);
  assert.equal(client.updates[0].params[3], 'TimeoutError');
});
