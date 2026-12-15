import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgenticServer } from '../src/server.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const EVENT = '33333333-3333-3333-3333-333333333333';
const SECRET = 'a'.repeat(40);
const TOKEN = 't'.repeat(24);

async function boot() {
  const saved = [];
  const app = createAgenticServer({
    config: {
      contextSecret: SECRET, workflowToken: TOKEN, port: 0, logLevel: 'error', oidc: {},
    },
    orchestrator: {
      handle: async () => ({ status: 'ok' }),
      decideApproval: async () => ({ status: 'rejected' }),
    },
    approvals: { pending: async () => [] },
    workflowEvents: {
      save: async (event) => { saved.push(event); return event; },
      list: async () => saved,
    },
    resolver: async () => ({ tenantId: TENANT, subject: 'admin', roles: ['admin'] }),
    logger: () => {},
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { app, saved, base: `http://127.0.0.1:${app.server.address().port}` };
}

function envelope(overrides = {}) {
  return {
    v: 1,
    id: EVENT,
    tenantId: TENANT,
    type: 'postcall.requested',
    data: { callId: '44444444-4444-4444-4444-444444444444' },
    ...overrides,
  };
}

async function post(base, token, body) {
  const res = await fetch(`${base}/api/workflow/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { 'x-omni-workflow-token': token } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test('workflow intake requires its token and stores a valid envelope', async () => {
  const { app, saved, base } = await boot();
  try {
    assert.equal((await post(base, null, envelope())).status, 403);
    assert.equal((await post(base, 'wrong-token', envelope())).status, 403);
    assert.equal((await post(base, TOKEN, envelope({ id: 'bad' }))).status, 400);
    assert.equal((await post(base, TOKEN, envelope({ v: 2 }))).status, 400);

    const accepted = await post(base, TOKEN, envelope());
    assert.equal(accepted.status, 202);
    assert.deepEqual(accepted.json, { accepted: true, id: EVENT });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].type, 'postcall.requested');
    assert.equal(saved[0].tenantId, TENANT);

    const listed = await fetch(`${base}/api/agentic/workflow-events`, {
      headers: { 'x-omni-context': 'resolved-by-injected-resolver' },
    });
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).events.length, 1);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
