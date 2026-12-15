import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import { createRoutingEngine } from '../src/routing.js';
import { hydrateRouting } from '../src/hydrate.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const QUEUE = '33333333-3333-3333-3333-333333333333';
const AGENT = '44444444-4444-4444-4444-444444444444';

test('queue and agent configuration survives a routing engine restart', async () => {
  const store = createMemoryStore();
  const first = createRoutingEngine();
  const queue = first.registerQueue({
    id: QUEUE, tenantId: TENANT, name: 'support', channel: 'voice',
    skills: ['billing'], requiredSkills: ['voice'], strategy: 'skill', maxWaitMs: 1000,
  });
  const agent = first.upsertAgent({
    id: AGENT, tenantId: TENANT, name: 'Agent A', skills: ['voice', 'billing'],
    channels: ['voice'], capacity: 2, status: 'available',
  });
  await store.saveQueue(queue);
  await store.saveAgent(agent);

  const snapshot = await store.loadConfigSnapshot();
  const second = createRoutingEngine();
  const restored = hydrateRouting({ routing: second, snapshot });
  assert.deepEqual(restored, { queues: 1, agents: 1 });

  const state = second.snapshot();
  assert.equal(state.queues[0].strategy, 'skill');
  assert.deepEqual(state.queues[0].requiredSkills, ['voice']);
  assert.equal(state.agents[0].capacity, 2);
  assert.equal(state.agents[0].status, 'available');
});

test('saving the same queue id updates instead of duplicating', async () => {
  const store = createMemoryStore();
  await store.saveQueue({ id: QUEUE, tenantId: TENANT, name: 'first' });
  await store.saveQueue({ id: QUEUE, tenantId: TENANT, name: 'second' });
  const snapshot = await store.loadConfigSnapshot();
  assert.equal(snapshot.queues.length, 1);
  assert.equal(snapshot.queues[0].name, 'second');
});

test('an empty snapshot leaves the engine unchanged', () => {
  const routing = createRoutingEngine();
  const restored = hydrateRouting({ routing, snapshot: { queues: [], agents: [] } });
  assert.deepEqual(restored, { queues: 0, agents: 0 });
  assert.deepEqual(routing.snapshot().queues, []);
});
