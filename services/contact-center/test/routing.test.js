import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoutingEngine } from '../src/routing.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const QUEUE = '33333333-3333-3333-3333-333333333333';
const AGENT_A = '44444444-4444-4444-4444-444444444444';
const AGENT_B = '55555555-5555-5555-5555-555555555555';
const OVERFLOW = '88888888-8888-8888-8888-888888888888';

function setup(options = {}) {
  let clock = 1_000_000;
  const engine = createRoutingEngine({ now: () => clock, ...options });
  const advance = (ms) => { clock += ms; };
  engine.registerQueue({
    id: QUEUE, tenantId: TENANT, name: 'support', channel: 'voice',
    skills: ['billing'], requiredSkills: ['voice'], strategy: 'longest_idle',
  });
  engine.upsertAgent({
    id: AGENT_A, tenantId: TENANT, name: 'A', skills: ['voice', 'billing'],
    channels: ['voice', 'chat'], status: 'available',
  });
  engine.upsertAgent({
    id: AGENT_B, tenantId: TENANT, name: 'B', skills: ['voice'],
    channels: ['voice'], status: 'available',
  });
  return { engine, advance, clock: () => clock };
}

test('dequeue reserves an eligible agent and release restores capacity', () => {
  const { engine } = setup();
  const item = engine.enqueue({ tenantId: TENANT, queueId: QUEUE, priority: 5 });
  const result = engine.dequeue(QUEUE);
  assert.equal(result.item.id, item.id);
  assert.equal(result.agent.id, AGENT_A);
  assert.equal(result.agent.status, 'busy');
  assert.equal(engine.snapshot().reservations.length, 1);
  engine.release(result.reservation.id, 'test');
  assert.equal(engine.snapshot().agents.find((a) => a.id === AGENT_A).status, 'available');
});

test('required skills exclude agents while preferred skills rank them', () => {
  let clock = 0;
  const engine = createRoutingEngine({ now: () => clock });
  const queueId = '66666666-6666-6666-6666-666666666666';
  engine.registerQueue({
    id: queueId, tenantId: TENANT, channel: 'chat',
    skills: ['billing'], requiredSkills: ['chat'], strategy: 'skill',
  });
  engine.upsertAgent({
    id: AGENT_A, tenantId: TENANT, skills: ['chat'], channels: ['chat'], status: 'available',
  });
  engine.upsertAgent({
    id: AGENT_B, tenantId: TENANT, skills: ['chat', 'billing'], channels: ['chat'], status: 'available',
  });
  engine.enqueue({ tenantId: TENANT, queueId, priority: 1 });
  const result = engine.dequeue(queueId);
  assert.equal(result.agent.id, AGENT_B);
});

test('priority order is respected across waiting items', () => {
  const { engine } = setup();
  engine.upsertAgent({
    id: AGENT_B, tenantId: TENANT, skills: ['voice'], channels: ['voice'], status: 'away',
  });
  const low = engine.enqueue({ tenantId: TENANT, queueId: QUEUE, priority: 9 });
  const high = engine.enqueue({ tenantId: TENANT, queueId: QUEUE, priority: 1 });
  const result = engine.dequeue(QUEUE);
  assert.equal(result.item.id, high.id);
  assert.notEqual(result.item.id, low.id);
});

test('an unmatchable item does not block a later routable item', () => {
  const { engine } = setup();
  engine.enqueue({ tenantId: TENANT, queueId: QUEUE, channel: 'email', priority: 1 });
  const routable = engine.enqueue({ tenantId: TENANT, queueId: QUEUE, channel: 'voice', priority: 5 });
  const result = engine.dequeue(QUEUE);
  assert.equal(result.item.id, routable.id);
});

test('agents carry a validated SIP extension', () => {
  const engine = createRoutingEngine();
  const agent = engine.upsertAgent({
    id: AGENT_A, tenantId: TENANT, sipExtension: '211852',
  });
  assert.equal(agent.sipExtension, '211852');
  assert.throws(() => engine.upsertAgent({
    id: AGENT_B, tenantId: TENANT, sipExtension: 'not an extension',
  }), /sipExtension/);
});

test('round robin alternates agents with spare capacity', () => {
  let clock = 0;
  const engine = createRoutingEngine({ now: () => clock });
  const queueId = '77777777-7777-7777-7777-777777777777';
  engine.registerQueue({
    id: queueId, tenantId: TENANT, channel: 'chat', strategy: 'round_robin',
  });
  for (const id of [AGENT_A, AGENT_B]) {
    engine.upsertAgent({
      id, tenantId: TENANT, channels: ['chat'], capacity: 2, status: 'available',
    });
  }
  engine.enqueue({ tenantId: TENANT, queueId });
  engine.enqueue({ tenantId: TENANT, queueId });
  const first = engine.dequeue(queueId);
  const second = engine.dequeue(queueId);
  assert.notEqual(first.agent.id, second.agent.id);
});

test('SLA sweep reports each breach once', () => {
  const { engine, advance } = setup({ slaByPriority: { 5: 1000 } });
  engine.enqueue({ tenantId: TENANT, queueId: QUEUE, priority: 5 });
  assert.deepEqual(engine.sweep(), []);
  advance(1001);
  const first = engine.sweep();
  assert.equal(first.length, 1);
  assert.equal(first[0].slaBreached, true);
  assert.deepEqual(engine.sweep(), []);
  assert.equal(engine.snapshot().sla_breaches, 1);
});

test('an SLA breach overflows to the configured queue', () => {
  let clock = 1_000_000;
  const engine = createRoutingEngine({ now: () => clock, slaByPriority: { 5: 1000 } });
  const events = [];
  engine.on((event) => events.push(event));
  engine.registerQueue({
    id: QUEUE, tenantId: TENANT, channel: 'voice', overflowQueue: OVERFLOW,
  });
  engine.registerQueue({ id: OVERFLOW, tenantId: TENANT, channel: 'voice' });
  engine.enqueue({ tenantId: TENANT, queueId: QUEUE, priority: 5 });
  clock += 1001;
  const handled = engine.sweep();
  assert.equal(handled.length, 1);
  assert.equal(engine.listWaiting(QUEUE).length, 0);
  assert.equal(engine.listWaiting(OVERFLOW).length, 1);
  assert.equal(events.some((event) => event.type === 'queue.overflowed'), true);
});

test('callbacks are only scheduled when the item allows them', () => {
  const { engine } = setup();
  const blocked = engine.enqueue({ tenantId: TENANT, queueId: QUEUE, callbackAllowed: false });
  assert.throws(() => engine.requestCallback({ itemId: blocked.id, contactRef: '+27000000000' }), /callback not allowed/);
  const allowed = engine.enqueue({ tenantId: TENANT, queueId: QUEUE, callbackAllowed: true });
  const callback = engine.requestCallback({ itemId: allowed.id, contactRef: '+27000000000' });
  assert.equal(callback.itemId, allowed.id);
  assert.equal(engine.snapshot().callbacks.length, 1);
});

test('waiting items are listed only for their tenant', () => {
  const { engine } = setup();
  const item = engine.enqueue({ tenantId: TENANT, queueId: QUEUE });
  assert.equal(engine.listWaiting(QUEUE, { tenantId: TENANT }).length, 1);
  assert.deepEqual(engine.listWaiting(QUEUE, { tenantId: OTHER }), []);
  assert.equal(engine.listWaiting(QUEUE)[0].id, item.id);
});

test('cross-tenant queue access is rejected', () => {
  const { engine } = setup();
  assert.throws(() => engine.enqueue({ tenantId: OTHER, queueId: QUEUE }), /queue not found/);
});

test('dequeue, release, and agent status are tenant-scoped', () => {
  const { engine } = setup();
  engine.enqueue({ tenantId: TENANT, queueId: QUEUE });
  assert.equal(engine.dequeue(QUEUE, { tenantId: OTHER }), null);
  const result = engine.dequeue(QUEUE, { tenantId: TENANT });
  assert.ok(result);
  assert.throws(
    () => engine.release(result.reservation.id, 'test', { tenantId: OTHER }),
    /reservation not found/,
  );
  assert.throws(
    () => engine.setAgentStatus(AGENT_A, 'away', { tenantId: OTHER }),
    /agent not found/,
  );
  engine.release(result.reservation.id, 'test', { tenantId: TENANT });
  assert.equal(engine.snapshot().reservations.length, 0);
});
