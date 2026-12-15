import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceSession } from '../src/session.js';
import { createPciController } from '../src/pci.js';
import { createVad } from '../src/vad.js';

const CALL = '11111111-1111-1111-1111-111111111111';
const TENANT = '22222222-2222-2222-2222-222222222222';

function pcm(value, samples = 160) {
  const buffer = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) buffer.writeInt16LE(value, i * 2);
  return buffer;
}

function fastVad() {
  return createVad({ energyThreshold: 500, speechStartMs: 40, speechEndMs: 40, frameMs: 20, bargeInMs: 40 });
}

async function feedSpeech(session) {
  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(0));
  return session.pushAudio(pcm(0));
}

test('session runs STT, streamed LLM, and TTS, then returns to listening', async () => {
  const outputs = [];
  const spoken = [];
  const session = new VoiceSession({
    callId: CALL,
    tenantId: TENANT,
    stt: { transcribe: async () => ({ text: 'where is my order' }) },
    llm: {
      async *streamChat() {
        yield 'Your order ';
        yield 'is on the way. ';
        yield 'Anything else?';
      },
    },
    tts: { synthesize: async (text) => { spoken.push(text); return Buffer.from(text); } },
    output: async (audio) => outputs.push(audio.toString()),
    vad: fastVad(),
    now: (() => { let t = 0; return () => (t += 5); })(),
  });
  session.start();
  await feedSpeech(session);
  assert.equal(session.state, 'listening');
  assert.equal(session.history.length, 2);
  assert.ok(spoken.length >= 1);
  assert.ok(outputs.length >= 1);
  assert.equal(session.snapshot().telemetry.stages.stt_ms.count, 1);
});

test('barge-in aborts TTS, clears the media buffer, and returns to listening', async () => {
  let releaseTts;
  const ttsGate = new Promise((resolve) => { releaseTts = resolve; });
  const breaks = [];
  const outputs = [];
  const session = new VoiceSession({
    callId: CALL,
    tenantId: TENANT,
    stt: { transcribe: async () => ({ text: 'hello' }) },
    llm: { async *streamChat() { yield 'This is a long answer that keeps going. '; } },
    tts: { synthesize: async () => { await ttsGate; return Buffer.from('late-audio'); } },
    callControl: { breakAudio: async (callId) => { breaks.push(callId); } },
    output: async (audio) => outputs.push(audio.toString()),
    vad: fastVad(),
  });
  session.start();
  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(0));
  const pending = session.pushAudio(pcm(0));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.state, 'speaking');

  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(2000));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(breaks, [CALL]);
  assert.equal(session.state, 'listening');

  releaseTts();
  await pending;
  assert.deepEqual(outputs, []);
  assert.equal(session.snapshot().telemetry.counters.barge_in, 1);
});

test('PCI mode routes DTMF to the secure sink and never to history', async () => {
  const secure = [];
  const session = new VoiceSession({
    callId: CALL,
    tenantId: TENANT,
    stt: { transcribe: async () => ({ text: 'unused' }) },
    llm: { async *streamChat() {} },
    tts: { synthesize: async () => Buffer.alloc(0) },
    pci: createPciController({ maxDigits: 3, onSecureDigits: (value) => secure.push(value) }),
  });
  session.enterPci({ reason: 'card' });
  assert.equal(session.onDtmf('1').masked, true);
  session.onDtmf('2');
  session.onDtmf('3');
  assert.deepEqual(secure, ['123']);
  assert.equal(session.history.length, 0);
  assert.equal(JSON.stringify(session.snapshot()).includes('123'), false);
});

test('PCI mode suppresses audio and never keeps collected digits', async () => {
  const secure = [];
  const session = new VoiceSession({
    callId: CALL,
    tenantId: TENANT,
    stt: { transcribe: async () => ({ text: 'unused' }) },
    llm: { async *streamChat() {} },
    tts: { synthesize: async () => Buffer.alloc(0) },
    vad: fastVad(),
    autoPciDigits: 4,
    onSecureDigits: (value) => secure.push(value),
  });
  session.enterPci({ reason: 'card' });
  await session.pushAudio(pcm(2000));
  assert.equal(session.snapshot().telemetry.counters.pci_audio_suppressed, 1);

  for (const digit of ['4', '2', '4', '2']) {
    assert.equal(session.onDtmf(digit).masked, true);
  }
  assert.deepEqual(secure, ['4242']);
  assert.equal(JSON.stringify(session.snapshot()).includes('4242'), false);
});

test('entering PCI aborts an in-flight AI turn and clears playback', async () => {
  let releaseTts;
  const ttsGate = new Promise((resolve) => { releaseTts = resolve; });
  const breaks = [];
  const outputs = [];
  const session = new VoiceSession({
    callId: CALL,
    tenantId: TENANT,
    stt: { transcribe: async () => ({ text: 'hello' }) },
    llm: { async *streamChat() { yield 'This is a long answer that keeps going. '; } },
    tts: { synthesize: async () => { await ttsGate; return Buffer.from('late-audio'); } },
    callControl: { breakAudio: async (callId) => { breaks.push(callId); } },
    output: async (audio) => outputs.push(audio.toString()),
    vad: fastVad(),
  });
  session.start();
  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(2000));
  await session.pushAudio(pcm(0));
  const pending = session.pushAudio(pcm(0));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.state, 'speaking');

  session.enterPci({ reason: 'card' });
  releaseTts();
  await pending;
  assert.deepEqual(breaks, [CALL]);
  assert.deepEqual(outputs, []);
});

test('failed STT plays the fallback prompt instead of hanging the call', async () => {
  const spoken = [];
  const outputs = [];
  const session = new VoiceSession({
    callId: CALL,
    tenantId: TENANT,
    stt: { transcribe: async () => { throw new Error('stt down'); } },
    llm: { async *streamChat() {} },
    tts: { synthesize: async (text) => { spoken.push(text); return Buffer.from('fallback'); } },
    output: async (audio) => outputs.push(audio.toString()),
    vad: fastVad(),
    logger: () => {},
  });
  session.start();
  await feedSpeech(session);
  assert.equal(spoken.length, 1);
  assert.match(spoken[0], /connect you to an agent/);
  assert.deepEqual(outputs, ['fallback']);
  assert.equal(session.state, 'listening');
});
