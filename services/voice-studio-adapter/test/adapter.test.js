import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AudioCache, buildSoxArgs, cacheKey, convertAudio, createAdapterServer,
  createCircuitBreaker, pcmDurationMs, VoiceStudioClient, wrapPcmAsWav,
} from '../src/index.js';

const hasSox = spawnSync('sox', ['--version'], { stdio: 'ignore' }).status === 0;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json' },
  });
}

function audioResponse(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'audio/wav' } });
}

test('WAV wrapper produces a valid PCM header', () => {
  const pcm = Buffer.alloc(3200);
  const wav = wrapPcmAsWav(pcm, { rate: 16000 });
  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.equal(pcmDurationMs(wav.length - 44, { rate: 16000 }), 100);
});

test('SoX arguments reject unsafe rates and formats', () => {
  const args = buildSoxArgs({ rate: 8000 });
  assert.ok(args.includes('8000'));
  assert.ok(args.includes('raw'));
  assert.throws(() => buildSoxArgs({ rate: 12345 }), /sample rate/);
  assert.throws(() => buildSoxArgs({ outputFormat: 'exe' }), /audio format/);
});

test('SoX converts 100 ms of 16 kHz PCM to 8 kHz PCM', { skip: !hasSox }, async () => {
  const wav = wrapPcmAsWav(Buffer.alloc(3200), { rate: 16000 });
  const out = await convertAudio(wav, { rate: 8000 });
  assert.ok(Math.abs(out.length - 1600) <= 16, `expected ~1600 bytes, got ${out.length}`);
});

test('cache stores, returns, and evicts least recently written entries', async () => {
  const files = new Map();
  let clock = 0;
  const fakeFs = {
    mkdir: async () => {},
    readFile: async (path) => {
      if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return files.get(path).data;
    },
    writeFile: async (path, data) => {
      files.set(path, { data, size: data.length, mtimeMs: clock++ });
    },
    readdir: async () => [...files.keys()].map((path) => path.split('/').pop()),
    stat: async (path) => ({ size: files.get(path).size, mtimeMs: files.get(path).mtimeMs }),
    rm: async (path) => { files.delete(path); },
  };
  const cache = new AudioCache({ dir: '/cache', maxBytes: 10, fs: fakeFs });
  const keyA = 'a'.repeat(64);
  const keyB = 'b'.repeat(64);
  assert.equal(await cache.get(keyA), null);
  await cache.set(keyA, Buffer.alloc(6, 1));
  await cache.set(keyB, Buffer.alloc(6, 2));
  assert.equal(await cache.get(keyA), null);
  assert.deepEqual(await cache.get(keyB), Buffer.alloc(6, 2));
  assert.equal(cacheKey({ b: 1, a: 2 }), cacheKey({ a: 2, b: 1 }));
});

test('circuit opens after repeated failures and recovers after cooldown', () => {
  let now = 0;
  const circuit = createCircuitBreaker({ failureThreshold: 2, cooldownMs: 100, now: () => now });
  assert.equal(circuit.allow(), true);
  circuit.failure();
  circuit.failure();
  assert.equal(circuit.snapshot().state, 'open');
  assert.equal(circuit.allow(), false);
  now = 150;
  assert.equal(circuit.allow(), true);
  assert.equal(circuit.snapshot().state, 'half-open');
  circuit.success();
  assert.equal(circuit.snapshot().state, 'closed');
});

test('client sends bearer auth and synthesizes through the OpenAI-compatible route', async () => {
  const calls = [];
  const client = new VoiceStudioClient({
    baseUrl: 'http://voice.test', apiKey: 'secret', ttsModel: 'omnivoice', ttsVoice: 'v1',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return audioResponse(Buffer.from('audio'));
    },
  });
  const result = await client.synthesize({ text: 'hello', format: 'wav' });
  assert.equal(result.audio.toString(), 'audio');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://voice.test/audio/speech');
  assert.equal(calls[0].options.headers.authorization, 'Bearer secret');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.input, 'hello');
  assert.equal(body.voice, 'v1');
  assert.equal(body.response_format, 'wav');
});

test('client falls back to /generate when the compatible route fails', async () => {
  const calls = [];
  const client = new VoiceStudioClient({
    baseUrl: 'http://voice.test',
    fetchImpl: async (url, options) => {
      calls.push(url);
      if (url.endsWith('/audio/speech')) return jsonResponse({ error: 'nope' }, 500);
      return audioResponse(Buffer.from('legacy'));
    },
  });
  const result = await client.synthesize({ text: 'hello' });
  assert.equal(result.fallback, true);
  assert.equal(result.primaryStatus, 500);
  assert.equal(result.audio.toString(), 'legacy');
  assert.deepEqual(calls, ['http://voice.test/audio/speech', 'http://voice.test/generate']);
});

test('client transcribes multipart audio and normalizes the response', async () => {
  let captured;
  const client = new VoiceStudioClient({
    baseUrl: 'http://voice.test',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return jsonResponse({ text: ' hello ', refined_text: 'Hello.', language: 'en', segments: [{ start: 0, end: 1, text: 'hello' }] });
    },
  });
  const result = await client.transcribe({ audio: Buffer.from('wav'), language: 'en', mode: 'fast' });
  assert.equal(captured.url, 'http://voice.test/transcribe');
  assert.ok(captured.options.body instanceof FormData);
  assert.equal(captured.options.body.get('language'), 'en');
  assert.equal(result.text, ' hello ');
  assert.equal(result.refinedText, 'Hello.');
  assert.equal(result.segments.length, 1);
});

test('adapter caches TTS and serves STT over HTTP', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'voice-adapter-'));
  let ttsCalls = 0;
  const fakeClient = {
    health: async () => ({ ok: true, engine: 'fake' }),
    synthesize: async () => { ttsCalls += 1; return { audio: Buffer.from('wav-bytes'), format: 'wav' }; },
    transcribe: async () => ({ text: 'hello world', segments: [] }),
  };
  const built = createAdapterServer({
    config: {
      ttsVoice: 'default', ttsModel: 'fake', soxBin: 'sox', asrMode: 'fast', logLevel: 'error',
    },
    client: fakeClient,
    cache: new AudioCache({ dir, maxBytes: 1_000_000 }),
    logger: () => {},
  });
  await new Promise((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${built.server.address().port}`;
  try {
    const first = await fetch(`${base}/v1/tts`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', format: 'wav' }),
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-cache'), 'miss');
    assert.equal(await first.text(), 'wav-bytes');
    const second = await fetch(`${base}/v1/tts`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', format: 'wav' }),
    });
    assert.equal(second.headers.get('x-cache'), 'hit');
    assert.equal(ttsCalls, 1);

    const stt = await fetch(`${base}/v1/stt`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-audio-format': 'wav' },
      body: wrapPcmAsWav(Buffer.alloc(320)),
    });
    assert.equal(stt.status, 200);
    assert.deepEqual(await stt.json(), { text: 'hello world', segments: [] });

    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).tts.state, 'closed');

    const bad = await fetch(`${base}/v1/tts`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    await new Promise((resolve) => built.server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
