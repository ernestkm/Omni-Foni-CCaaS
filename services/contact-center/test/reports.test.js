import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

test('report counts are tenant-scoped and grouped', async () => {
  const store = createMemoryStore();
  await store.saveMessage({ id: '1', tenantId: TENANT, channel: 'whatsapp', externalId: 'a' });
  await store.saveMessage({ id: '2', tenantId: TENANT, channel: 'whatsapp', externalId: 'b' });
  await store.saveMessage({ id: '3', tenantId: TENANT, channel: 'chat', externalId: 'c' });
  await store.saveMessage({ id: '4', tenantId: OTHER, channel: 'email', externalId: 'd' });
  await store.saveCallback({ id: '5', tenantId: TENANT, status: 'scheduled' });
  await store.saveCallback({ id: '6', tenantId: TENANT, status: 'cancelled' });
  await store.saveCallback({ id: '7', tenantId: OTHER, status: 'scheduled' });

  const counts = await store.reportCounts(TENANT);
  assert.deepEqual(counts.messagesByChannel, { whatsapp: 2, chat: 1 });
  assert.deepEqual(counts.callbacksByStatus, { scheduled: 1, cancelled: 1 });

  const other = await store.reportCounts(OTHER);
  assert.deepEqual(other.messagesByChannel, { email: 1 });
  assert.deepEqual(other.callbacksByStatus, { scheduled: 1 });
});
