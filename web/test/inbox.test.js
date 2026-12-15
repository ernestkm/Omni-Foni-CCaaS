import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInboxItems } from '../src/inbox.js';

test('merges chat conversations and messages newest first', () => {
  const items = normalizeInboxItems({
    conversations: [{
      id: 'c1', channel: 'webchat', status: 'open', created_at: '2026-12-15T10:00:00Z',
    }],
    messages: [{
      id: 'm1', channel: 'whatsapp', contactRef: '+27820000000', body: 'hello',
      receivedAt: '2026-12-15T11:00:00Z', deliveryStatus: 'received',
    }],
  });
  assert.deepEqual(items.map((item) => item.kind), ['message', 'chat']);
  assert.equal(items[0].title, '+27820000000');
  assert.equal(items[0].preview, 'hello');
  assert.equal(items[1].key, 'chat:c1');
});

test('handles empty input and missing timestamps', () => {
  assert.deepEqual(normalizeInboxItems(), []);
  const items = normalizeInboxItems({ conversations: [{ id: 'c1' }] });
  assert.equal(items.length, 1);
  assert.equal(items[0].timestamp, null);
  assert.equal(items[0].channel, 'chat');
});
