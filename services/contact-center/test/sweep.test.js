import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoutingEngine } from '../src/routing.js';
import { createMemoryStore } from '../src/store.js';
import { runSweep } from '../src/sweep.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const QUEUE = '33333333-3333-3333-3333-333333333333';
const OVERFLOW = '88888888-8888-8888-8888-888888888888';

test('runSweep persists overflowed waiting items', async () => {
  let clock = 1_000_000;
  const routing = createRoutingEngine({ now: () => clock, slaByPriority: { 5: 1000 } });
  const store = createMemoryStore();
  routing.registerQueue({
    id: QUEUE, tenantId: TENANT, channel: 'voice', overflowQueue: OVERFLOW,
  });
  routing.registerQueue({ id: OVERFLOW, tenantId: TENANT, channel: 'voice' });
  const item = routing.enqueue({ tenantId: TENANT, queueId: QUEUE, priority: 5 });
  await store.saveWaitingItem(item);

  clock += 1001;
  const handled = await runSweep({ routing, store });
  assert.equal(handled.length, 1);

  const snapshot = await store.loadRoutingSnapshot();
  assert.equal(snapshot.waiting.length, 1);
  assert.equal(snapshot.waiting[0].queueId, OVERFLOW);
});
