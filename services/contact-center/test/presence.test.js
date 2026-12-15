import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoutingEngine } from '../src/routing.js';
import { createMemoryStore } from '../src/store.js';
import { createContactCenterServer } from '../src/server.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const AGENT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

async function boot() {
  const routing = createRoutingEngine();
  routing.upsertAgent({
    id: AGENT,
    tenantId: TENANT,
    name: 'Agent One',
    channels: ['chat'],
    status: 'away',
    sipExtension: '211852',
  });
  const store = createMemoryStore();
  const app = createContactCenterServer({
    config: {
      contextSecret: 's'.repeat(40),
      bindHost: '127.0.0.1',
      port: 0,
      logLevel: 'error',
      oidc: {},
      ingestSecret: 'i'.repeat(16),
      webhook: {},
    },
    routing,
    store,
    resolver: async () => ({ tenantId: TENANT, subject: 'agent@example.test', roles: ['agent'] }),
    logger: () => {},
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { app, routing, store, base: `http://127.0.0.1:${app.server.address().port}` };
}

async function presence(base, body) {
  const res = await fetch(`${base}/api/agents/presence`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test('presence updates the agent mapped to the SIP extension', async () => {
  const { app, routing, store, base } = await boot();
  try {
    const ok = await presence(base, { extension: '211852', status: 'available' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.status, 'available');
    assert.equal(routing.snapshot().agents[0].status, 'available');
    assert.equal(store.agents.get(AGENT).status, 'available');

    assert.equal((await presence(base, { extension: '999999', status: 'available' })).status, 404);
    assert.equal((await presence(base, { extension: '211852', status: 'lunch' })).status, 400);
    assert.equal((await presence(base, { extension: 'bad ext', status: 'available' })).status, 400);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
