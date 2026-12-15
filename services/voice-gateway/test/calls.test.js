import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCallInventory, maskNumber, parseChannels } from '../src/calls.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const CALL_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CALL_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

const payload = JSON.stringify({
  row_count: 2,
  rows: [
    {
      uuid: CALL_A, name: 'sofia/internal/1000', direction: 'inbound', state: 'CS_EXECUTE',
      callstate: 'ACTIVE', application: 'park', context: 'acme', dest: '8000',
      cid_name: 'Caller', cid_num: '+27821234567', callee_num: '1000',
      read_codec: 'PCMU', write_codec: 'PCMU', created: '2026-12-15 11:00:00',
    },
    {
      uuid: CALL_B, name: 'sofia/internal/2000', direction: 'outbound', state: 'CS_EXECUTE',
      callstate: 'ACTIVE', application: 'bridge', context: 'globex', dest: '9000',
      cid_name: 'Agent', cid_num: '2000', callee_num: '+27835551234',
      read_codec: 'L16', write_codec: 'L16', created: '2026-12-15 11:01:00',
    },
  ],
});

function fakeEsl(tenants) {
  const commands = [];
  return {
    commands,
    connected: true,
    async api(command) {
      commands.push(command);
      if (command === 'show channels as json') return { ok: true, body: payload };
      const match = command.match(/^uuid_getvar ([0-9a-f-]{36}) omni_tenant_id$/i);
      if (match) return { ok: true, body: tenants[match[1]] || '' };
      return { ok: false, body: '' };
    },
  };
}

test('channel parsing masks numbers and drops invalid UUIDs', () => {
  const channels = parseChannels(payload);
  assert.equal(channels.length, 2);
  assert.equal(channels[0].callerNumber.endsWith('67'), true);
  assert.equal(channels[0].callerNumber.includes('8212'), false);
  assert.equal(channels[1].calleeNumber.includes('555'), false);
  assert.deepEqual(parseChannels('{"rows":[{"uuid":"not-a-uuid"}]}'), []);
  assert.throws(() => parseChannels('not json'), /invalid ESL/);
});

test('number masking keeps at most the last two digits', () => {
  assert.equal(maskNumber('+27821234567'), '*********67');
  assert.equal(maskNumber(''), '');
  assert.equal(maskNumber('service'), 'service');
});

test('inventory filters channels by the tenant channel variable', async () => {
  const esl = fakeEsl({ [CALL_A]: TENANT, [CALL_B]: OTHER });
  const inventory = createCallInventory({ esl, now: () => 123 });
  const calls = await inventory.list({ tenantId: TENANT });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].uuid, CALL_A);
  assert.equal(calls[0].tenantId, TENANT);
  assert.equal(calls[0].listedAt, 123);
  assert.ok(esl.commands.includes('show channels as json'));
});

test('inventory fails closed without ESL or with a bad tenant', async () => {
  await assert.rejects(
    () => createCallInventory({ esl: null }).list({ tenantId: TENANT }),
    /ESL unavailable/,
  );
  const esl = fakeEsl({});
  await assert.rejects(() => createCallInventory({ esl }).list({ tenantId: 'bad' }), /tenantId/);
});
