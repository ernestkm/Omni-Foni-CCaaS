import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgenticServer } from '../src/server.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SECRET = 'c'.repeat(40);

async function boot() {
  const calls = [];
  const app = createAgenticServer({
    config: { contextSecret: SECRET, port: 0, logLevel: 'error', oidc: {} },
    orchestrator: {
      handle: async (input) => {
        calls.push(input);
        return { status: 'ok', reply: 'hello back', results: [] };
      },
      decideApproval: async () => ({}),
    },
    approvals: { pending: async () => [] },
    resolver: async () => ({ tenantId: TENANT, subject: 'agent@example.test', roles: ['agent'] }),
    logger: () => {},
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { app, calls, base: `http://127.0.0.1:${app.server.address().port}` };
}

async function chat(base, body) {
  const res = await fetch(`${base}/api/agentic/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test('chat forwards the last user turn with prior history', async () => {
  const { app, calls, base } = await boot();
  try {
    const result = await chat(base, {
      messages: [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'answer' },
        { role: 'user', content: 'second' },
      ],
    });
    assert.equal(result.status, 200);
    assert.equal(result.json.reply, 'hello back');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].text, 'second');
    assert.deepEqual(calls[0].history, [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'answer' },
    ]);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('chat rejects bad roles and missing user messages', async () => {
  const { app, base } = await boot();
  try {
    assert.equal((await chat(base, {
      messages: [{ role: 'system', content: 'x' }],
    })).status, 400);
    assert.equal((await chat(base, {
      messages: [{ role: 'assistant', content: 'no user turn' }],
    })).status, 400);
    assert.equal((await chat(base, { messages: [] })).status, 400);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
