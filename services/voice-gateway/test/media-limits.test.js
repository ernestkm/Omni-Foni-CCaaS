import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createContextSigner } from '@omni/shared';
import { createVoiceGateway } from '../src/server.js';

const CALL = '33333333-3333-3333-3333-333333333333';
const TENANT = '11111111-1111-1111-1111-111111111111';
const SECRET = 's'.repeat(40);
const signer = createContextSigner(SECRET);

function fakeSession() {
  return {
    start() {},
    pushAudio() {},
    onDtmf() {},
    enterPci() {},
    exitPci() {},
    async close() {},
    snapshot() { return {}; },
  };
}

test('media WebSocket enforces a session cap', async () => {
  const gateway = createVoiceGateway({
    config: {
      port: 0, bindHost: '127.0.0.1', mediaToken: 'media', contextSecret: SECRET,
      production: false, logLevel: 'error', maxSessions: 1,
    },
    esl: { connected: false },
    stt: {}, tts: {}, llm: {}, logger: () => {},
    sessionFactory: () => fakeSession(),
  });
  const running = await gateway.start(0);
  const context = signer.issue({ tenantId: TENANT, subject: 'caller', roles: ['caller'] });
  const url = `ws://127.0.0.1:${running.port}/media/${CALL}?token=media&context=${context}&codec=l16&rate=16000&protocol=mod_audio_stream`;
  try {
    const first = new WebSocket(url);
    await new Promise((resolve, reject) => {
      first.once('open', resolve);
      first.once('error', reject);
    });
    const second = new WebSocket(url);
    const outcome = await new Promise((resolve) => {
      second.once('open', () => resolve('open'));
      second.once('unexpected-response', (req, res) => resolve(res.statusCode));
      second.once('error', () => resolve('error'));
    });
    assert.equal(outcome, 503);

    first.close();
    await new Promise((resolve) => first.once('close', resolve));
  } finally {
    await running.close();
  }
});
