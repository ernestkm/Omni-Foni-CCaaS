import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContextSigner } from '@omni/shared';
import { createVoiceGateway } from '../src/server.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const CALL = '33333333-3333-3333-3333-333333333333';
const SUPERVISOR_CALL = '44444444-4444-4444-4444-444444444444';
const OTHER_CALL = '55555555-5555-5555-5555-555555555555';
const SECRET = 's'.repeat(40);
const signer = createContextSigner(SECRET);

function fakeEsl(tenantId) {
  const commands = [];
  return {
    connected: true,
    commands,
    async api(command) {
      commands.push(command);
      if (command.startsWith('uuid_getvar')) return { ok: true, body: tenantId };
      return { ok: true, body: '+OK' };
    },
  };
}

test('call control requires auth, matches tenant, and validates the action', async () => {
  const esl = fakeEsl(TENANT);
  const gateway = createVoiceGateway({
    config: {
      port: 0, bindHost: '127.0.0.1', mediaToken: 'media', contextSecret: SECRET,
      production: false, logLevel: 'error',
    },
    esl,
    stt: {},
    tts: {},
    llm: {},
    logger: () => {},
  });
  const running = await gateway.start(0);
  const base = `http://127.0.0.1:${running.port}`;
  const context = (tenantId, roles) => signer.issue({ tenantId, subject: 'agent', roles });
  const post = (token, body) => fetch(`${base}/api/calls/${CALL}/control`, {
    method: 'POST',
    headers: {
      ...(token ? { 'x-omni-context': token } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  try {
    assert.equal((await post(null, { action: 'hold' })).status, 401);
    assert.equal((await post(context(OTHER, ['agent']), { action: 'hold' })).status, 404);
    assert.equal((await post(context(TENANT, ['agent']), { action: 'drop' })).status, 400);

    const hold = await post(context(TENANT, ['agent']), { action: 'hold' });
    assert.equal(hold.status, 200);
    assert.deepEqual(await hold.json(), { ok: true, action: 'hold' });
    assert.ok(esl.commands.includes(`uuid_hold ${CALL}`));

    const hangup = await post(context(TENANT, ['agent']), { action: 'hangup' });
    assert.equal(hangup.status, 200);
    assert.ok(esl.commands.includes(`uuid_kill ${CALL} NORMAL_CLEARING`));
  } finally {
    await running.close();
  }
});

test('supervisor actions require a supervisor role and matching tenants', async () => {
  const tenants = { [CALL]: TENANT, [SUPERVISOR_CALL]: TENANT, [OTHER_CALL]: OTHER };
  const commands = [];
  const esl = {
    connected: true,
    async api(command) {
      commands.push(command);
      const match = command.match(/^uuid_getvar ([0-9a-f-]{36}) omni_tenant_id$/i);
      if (match) return { ok: true, body: tenants[match[1]] || '' };
      return { ok: true, body: '+OK' };
    },
  };
  const gateway = createVoiceGateway({
    config: {
      port: 0, bindHost: '127.0.0.1', mediaToken: 'media', contextSecret: SECRET,
      production: false, logLevel: 'error',
    },
    esl, stt: {}, tts: {}, llm: {}, logger: () => {},
  });
  const running = await gateway.start(0);
  const base = `http://127.0.0.1:${running.port}`;
  const context = (roles) => signer.issue({ tenantId: TENANT, subject: 'supervisor', roles });
  const post = (token, body) => fetch(`${base}/api/calls/${CALL}/supervise`, {
    method: 'POST',
    headers: { 'x-omni-context': token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  try {
    assert.equal((await post(context(['agent']), {
      mode: 'listen', supervisorCallId: SUPERVISOR_CALL,
    })).status, 403);
    assert.equal((await post(context(['supervisor']), {
      mode: 'drop', supervisorCallId: SUPERVISOR_CALL,
    })).status, 400);
    assert.equal((await post(context(['supervisor']), {
      mode: 'listen', supervisorCallId: OTHER_CALL,
    })).status, 404);
    const ok = await post(context(['supervisor']), {
      mode: 'whisper', supervisorCallId: SUPERVISOR_CALL,
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, mode: 'whisper' });
    assert.ok(commands.includes(`eavesdrop ${CALL} ${SUPERVISOR_CALL} w`));
  } finally {
    await running.close();
  }
});
