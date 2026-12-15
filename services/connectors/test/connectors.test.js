import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextSigner } from '@omni/shared';
import { createConnectorServer, parseScheduledAt } from '../src/server.js';
import { createMemoryStore } from '../src/store.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const SECRET = 'c'.repeat(40);
const APPROVAL = '99999999-9999-9999-9999-999999999999';
const signer = createContextSigner(SECRET);

async function boot() {
  const store = createMemoryStore();
  store.contacts.push({
    tenantId: TENANT, displayName: 'Acme Contact', email: 'a@example.test', phone: '+27820000000',
  });
  store.contacts.push({
    tenantId: OTHER, displayName: 'Globex Contact', email: 'b@example.test',
  });
  const app = createConnectorServer({
    config: { contextSecret: SECRET, bindHost: '127.0.0.1', port: 0, logLevel: 'error' },
    store,
    logger: () => {},
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { app, store, base: `http://127.0.0.1:${app.server.address().port}` };
}

function context(tenantId, roles = ['agent']) {
  return signer.issue({ tenantId, subject: 'agent@example.test', roles });
}

async function call(base, path, token, body) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      ...(token ? { 'x-omni-context': token } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test('unauthenticated and wrong-tool calls are rejected', async () => {
  const { app, base } = await boot();
  try {
    assert.equal((await call(base, '/tickets', null, {})).status, 401);
    assert.equal((await call(base, '/tickets', context(TENANT), {
      tool: 'callback.schedule', args: {},
    })).status, 400);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('tickets are tenant-scoped and validated', async () => {
  const { app, store, base } = await boot();
  try {
    const bad = await call(base, '/tickets', context(TENANT), {
      tool: 'ticket.create', args: { subject: 'x', body: 'y', priority: 'immediate' },
    });
    assert.equal(bad.status, 400);

    const unapproved = await call(base, '/tickets', context(TENANT), {
      tool: 'ticket.create',
      args: { subject: 'Refund request', body: 'Customer was charged twice', priority: 'high' },
    });
    assert.equal(unapproved.status, 403);

    store.grantApproval(APPROVAL);
    const good = await call(base, '/tickets', context(TENANT), {
      tool: 'ticket.create',
      approvalId: APPROVAL,
      args: { subject: 'Refund request', body: 'Customer was charged twice', priority: 'high' },
    });
    assert.equal(good.status, 201);
    assert.equal(store.tickets.length, 1);
    assert.equal(store.tickets[0].tenantId, TENANT);
    assert.equal(store.tickets[0].createdBy, 'agent@example.test');
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('CRM lookup never crosses tenants', async () => {
  const { app, base } = await boot();
  try {
    const foreign = await call(base, '/lookup', context(TENANT), {
      tool: 'crm.lookup', args: { email: 'b@example.test' },
    });
    assert.equal(foreign.status, 404);
    const own = await call(base, '/lookup', context(TENANT), {
      tool: 'crm.lookup', args: { email: 'a@example.test' },
    });
    assert.equal(own.status, 200);
    assert.equal(own.json.data.displayName, 'Acme Contact');
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('callbacks require a bounded future timestamp', async () => {
  const { app, store, base } = await boot();
  try {
    assert.throws(() => parseScheduledAt('not a date'), /ISO timestamp/);
    assert.throws(() => parseScheduledAt('2020-01-01T00:00:00Z'), /90 days/);
    const bad = await call(base, '/callbacks', context(TENANT), {
      tool: 'callback.schedule', args: { contactRef: '+27820000000', scheduledAt: '2020-01-01T00:00:00Z' },
    });
    assert.equal(bad.status, 400);
    const future = new Date(Date.now() + 3600_000).toISOString();
    const unapproved = await call(base, '/callbacks', context(TENANT), {
      tool: 'callback.schedule', args: { contactRef: '+27820000000', scheduledAt: future },
    });
    assert.equal(unapproved.status, 403);
    store.grantApproval(APPROVAL);
    const good = await call(base, '/callbacks', context(TENANT), {
      tool: 'callback.schedule',
      approvalId: APPROVAL,
      args: { contactRef: '+27820000000', scheduledAt: future },
    });
    assert.equal(good.status, 201);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('outbound deliveries are tenant-scoped and validated', async () => {
  const { app, store, base } = await boot();
  try {
    assert.equal((await call(base, '/outbound', null, {})).status, 401);
    const bad = await call(base, '/outbound', context(TENANT), {
      messageId: 'not-a-uuid', channel: 'whatsapp', text: 'hello',
    });
    assert.equal(bad.status, 400);
    const good = await call(base, '/outbound', context(TENANT), {
      messageId: '77777777-7777-7777-7777-777777777777',
      channel: 'whatsapp',
      contactRef: '+27820000000',
      text: 'hello',
    });
    assert.equal(good.status, 201);
    assert.equal(store.outboundDeliveries.length, 1);
    assert.equal(store.outboundDeliveries[0].tenantId, TENANT);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('dispositions upsert by tenant and call', async () => {
  const { app, store, base } = await boot();
  try {
    const callId = '44444444-4444-4444-4444-444444444444';
    store.grantApproval(APPROVAL);
    const first = await call(base, '/dispositions', context(TENANT), {
      tool: 'disposition.write',
      approvalId: APPROVAL,
      args: { callId, sentiment: 'negative', summary: 'Duplicate charge' },
    });
    assert.equal(first.status, 200);
    const second = await call(base, '/dispositions', context(TENANT), {
      tool: 'disposition.write',
      approvalId: APPROVAL,
      args: { callId, sentiment: 'neutral', summary: 'Refund issued' },
    });
    assert.equal(second.status, 200);
    assert.equal(store.dispositions.length, 1);
    assert.equal(store.dispositions[0].summary, 'Refund issued');
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
