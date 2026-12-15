import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoutingEngine } from '../src/routing.js';
import {
  createIngest, createSignature, normalizeMessage, assertWebhookSignature, buildOutboundReply,
} from '../src/omnichannel.js';
import { createSupervisor, buildSupervisorCommand } from '../src/supervisor.js';
import { createWebhookDispatcher, assertAllowedWebhook } from '../src/webhooks.js';
import { createWallboard } from '../src/wallboard.js';
import { createMemoryStore } from '../src/store.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const QUEUE = '33333333-3333-3333-3333-333333333333';
const AGENT = '44444444-4444-4444-4444-444444444444';
const CALL = '55555555-5555-5555-5555-555555555555';
const ENDPOINT = '66666666-6666-6666-6666-666666666666';

function routing() {
  const engine = createRoutingEngine();
  engine.registerQueue({ id: QUEUE, tenantId: TENANT, channel: 'chat' });
  engine.upsertAgent({
    id: AGENT, tenantId: TENANT, channels: ['chat'], status: 'available',
  });
  return engine;
}

test('message normalization rejects bad channels and strips secret metadata', () => {
  const message = normalizeMessage({
    tenantId: TENANT, channel: 'whatsapp', externalId: 'wamid-1', from: '+27000000000',
    text: 'hello', metadata: { token: 'secret', nested: { password: 'x', ok: 1 } },
  });
  assert.equal(message.channel, 'whatsapp');
  assert.equal(message.metadata.token, undefined);
  assert.equal(message.metadata.nested.password, undefined);
  assert.equal(message.metadata.nested.ok, 1);
  assert.throws(() => normalizeMessage({ tenantId: TENANT, channel: 'pigeon', externalId: 'x' }), /channel/);
});

test('ingest deduplicates by tenant, channel, and external id', async () => {
  const engine = routing();
  const store = createMemoryStore();
  const ingest = createIngest({ routing: engine, store });
  const payload = {
    tenantId: TENANT, channel: 'chat', externalId: 'ext-1', from: 'visitor', text: 'hi',
  };
  const first = await ingest.ingest(payload, { queueId: QUEUE });
  const second = await ingest.ingest(payload, { queueId: QUEUE });
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.id, first.id);

  const another = createIngest({ routing: engine, store });
  const third = await another.ingest(payload, { queueId: QUEUE });
  assert.equal(third.duplicate, true);
});

test('outbound replies inherit tenant and channel and start queued', () => {
  const original = { tenantId: TENANT, channel: 'whatsapp', externalId: 'wamid-1' };
  const reply = buildOutboundReply(original, 'hello there', {
    now: () => 1000,
    generateId: () => '77777777-7777-7777-7777-777777777777',
  });
  assert.equal(reply.tenantId, TENANT);
  assert.equal(reply.channel, 'whatsapp');
  assert.equal(reply.text, 'hello there');
  assert.equal(reply.direction, 'outbound');
  assert.equal(reply.deliveryStatus, 'queued');
  assert.equal(reply.externalId, 'out-77777777-7777-7777-7777-777777777777');
  assert.equal(reply.metadata.replyTo, 'wamid-1');
  assert.throws(() => buildOutboundReply(original, ''), /text/);
  assert.throws(() => buildOutboundReply(null, 'hello'), /not found/);
});

test('webhook signatures are bound to timestamp and body', () => {
  const secret = 's'.repeat(32);
  const body = '{"a":1}';
  const timestamp = 1_700_000_000;
  const signature = createSignature(secret, timestamp, body);
  assert.doesNotThrow(() => assertWebhookSignature({
    secret, timestamp, signature, body, now: () => timestamp * 1000,
  }));
  assert.throws(() => assertWebhookSignature({
    secret, timestamp, signature, body: '{"a":2}', now: () => timestamp * 1000,
  }), /invalid signature/);
  assert.throws(() => assertWebhookSignature({
    secret, timestamp, signature, body, now: () => (timestamp + 10_000) * 1000,
  }), /tolerance/);
});

test('supervisor actions require tenant match, role, and reason', async () => {
  const executed = [];
  const audited = [];
  const supervisor = createSupervisor({
    callControl: { execute: async (command) => { executed.push(command); return { ok: true }; } },
    authorize: (actor, tenantId, permission) => permission === 'supervisor' || permission === 'supervisor.barge',
    audit: async (record) => audited.push(record),
    now: () => 123,
  });
  const base = {
    actor: 'supervisor@example.test', tenantId: TENANT, targetTenantId: TENANT,
    callId: CALL, supervisorEndpointId: ENDPOINT, reason: 'quality review',
  };
  await supervisor.act({ ...base, action: 'listen' });
  assert.equal(executed.at(-1), `eavesdrop ${CALL} ${ENDPOINT}`);
  await supervisor.act({ ...base, action: 'whisper' });
  assert.equal(executed.at(-1), `eavesdrop ${CALL} ${ENDPOINT} w`);
  await supervisor.act({ ...base, action: 'barge' });
  assert.equal(executed.at(-1), `eavesdrop ${CALL} ${ENDPOINT} b`);
  assert.equal(audited.length, 3);

  await assert.rejects(() => supervisor.act({ ...base, action: 'listen', targetTenantId: OTHER }), /cross-tenant/);
  await assert.rejects(() => supervisor.act({ ...base, action: 'listen', reason: '' }), /reason/);

  const denied = createSupervisor({
    callControl: { execute: async () => ({}) }, authorize: () => false,
  });
  await assert.rejects(() => denied.act({ ...base, action: 'listen' }), /supervisor role/);
});

test('supervisor command builder rejects malformed identifiers', () => {
  assert.throws(() => buildSupervisorCommand({
    targetCallId: 'x; rm -rf /', supervisorEndpointId: ENDPOINT, action: 'listen',
  }), /targetCallId/);
  assert.throws(() => buildSupervisorCommand({
    targetCallId: CALL, supervisorEndpointId: ENDPOINT, action: 'drop',
  }), /action/);
});

test('webhook dispatcher enforces allowlist and retries server errors', async () => {
  assert.throws(() => assertAllowedWebhook('http://127.0.0.1/hook', ['127.0.0.1:80']), /blocked/);
  assert.throws(() => assertAllowedWebhook('https://evil.test/hook', ['hooks.example.test']), /allowlisted/);

  const attempts = [];
  const dispatcher = createWebhookDispatcher({
    secret: 'w'.repeat(32),
    allowlist: ['hooks.example.test'],
    sleep: async () => {},
    fetchImpl: async (url, options) => {
      attempts.push(options.headers['x-omni-idempotency']);
      if (attempts.length < 3) return { ok: false, status: 503 };
      return { ok: true, status: 200 };
    },
  });
  const result = await dispatcher.send('https://hooks.example.test/events', { id: 'evt-1' });
  assert.equal(result.ok, true);
  assert.equal(result.attempt, 3);
  assert.equal(attempts.length, 3);
});

test('webhook dispatcher does not retry client errors', async () => {
  let calls = 0;
  const dispatcher = createWebhookDispatcher({
    secret: 'w'.repeat(32),
    allowlist: ['hooks.example.test'],
    sleep: async () => {},
    fetchImpl: async () => { calls += 1; return { ok: false, status: 400 }; },
  });
  const result = await dispatcher.send('https://hooks.example.test/events', { id: 'evt-1' });
  assert.equal(result.retryable, false);
  assert.equal(calls, 1);
});

test('wallboard snapshots and streams events to subscribers', () => {
  let clock = 0;
  const engine = routing();
  const wallboard = createWallboard({ routing: engine, now: () => clock });
  engine.enqueue({ tenantId: TENANT, queueId: QUEUE });
  const snapshot = wallboard.snapshot();
  assert.equal(snapshot.waiting, 1);
  assert.equal(snapshot.available_agents, 1);

  const written = [];
  const res = {
    writeHead: () => {},
    write: (value) => written.push(value),
    on: () => {},
  };
  wallboard.subscribe(res);
  assert.equal(wallboard.clientCount, 1);
  wallboard.publish({ type: 'queue.joined', data: { id: 1 } });
  assert.ok(written.some((line) => line.includes('event: queue.joined')));
  assert.match(wallboard.metricsText(), /omni_contact_waiting 1/);
});
