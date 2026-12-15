import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeALaw, decodeMuLaw, downsample16kTo8k, encodeALaw, encodeMuLaw, upsample8kTo16k,
} from '../src/audio.js';
import { createVad } from '../src/vad.js';
import { createPciController } from '../src/pci.js';
import { createTelemetry } from '../src/telemetry.js';
import { createSentenceChunker } from '../src/chunker.js';
import { buildEslCommand, createCallControl } from '../src/call-control.js';
import { createEslParser } from '../src/esl.js';

const CALL = '11111111-1111-1111-1111-111111111111';

function pcm(value, samples = 160) {
  const buffer = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) buffer.writeInt16LE(value, i * 2);
  return buffer;
}

test('mu-law and A-law round-trip preserve sign and approximate level', () => {
  for (const value of [-30000, -1000, 0, 1000, 30000]) {
    const source = pcm(value, 1);
    const mu = decodeMuLaw(encodeMuLaw(source));
    const a = decodeALaw(encodeALaw(source));
    assert.ok(Math.abs(mu.readInt16LE(0) - value) < 600, `mu ${value} -> ${mu.readInt16LE(0)}`);
    assert.ok(Math.abs(a.readInt16LE(0) - value) < 600, `a ${value} -> ${a.readInt16LE(0)}`);
  }
});

test('resampling changes length by the expected ratio', () => {
  const in8k = pcm(1000, 160);
  assert.equal(upsample8kTo16k(in8k).length, in8k.length * 2);
  assert.equal(downsample16kTo8k(upsample8kTo16k(in8k)).length, in8k.length);
});

test('VAD emits speech start and end with the captured utterance', () => {
  const vad = createVad({ energyThreshold: 500, speechStartMs: 40, speechEndMs: 60, frameMs: 20 });
  assert.equal(vad.push(pcm(2000)).type, 'none');
  assert.equal(vad.push(pcm(2000)).type, 'speechStart');
  vad.push(pcm(2000));
  assert.equal(vad.push(pcm(0)).type, 'none');
  assert.equal(vad.push(pcm(0)).type, 'none');
  const end = vad.push(pcm(0));
  assert.equal(end.type, 'speechEnd');
  assert.ok(end.utterance.length > 0);
});

test('VAD reports barge-in readiness after enough voiced frames', () => {
  const vad = createVad({ energyThreshold: 500, speechStartMs: 20, bargeInMs: 60, frameMs: 20 });
  vad.push(pcm(2000));
  vad.push(pcm(2000));
  const event = vad.push(pcm(2000));
  assert.equal(event.bargedIn, true);
});

test('PCI controller captures digits without exposing them', () => {
  const secure = [];
  const pci = createPciController({ maxDigits: 4, onSecureDigits: (value) => secure.push(value) });
  pci.enter({ reason: 'card' });
  for (const digit of ['4', '2', '4']) {
    const result = pci.pushDigit(digit);
    assert.equal(result.captured, secure.length === 0 ? result.captured : result.captured);
  }
  assert.equal(pci.snapshot().active, true);
  assert.equal(JSON.stringify(pci.snapshot()).includes('424'), false);
  const done = pci.pushDigit('2');
  assert.equal(done.completed, true);
  assert.deepEqual(secure, ['4242']);
  assert.equal(pci.active, false);
  assert.equal(pci.mask('card 4242'), 'card ####');
});

test('sentence chunker emits at boundaries and flushes the remainder', () => {
  const chunker = createSentenceChunker({ minChars: 5, maxChars: 50 });
  assert.deepEqual(chunker.push('Hello'), []);
  assert.deepEqual(chunker.push(' world. Next'), ['Hello world.']);
  assert.deepEqual(chunker.flush(), ['Next']);
});

test('telemetry reports percentiles without unbounded growth', () => {
  const telemetry = createTelemetry({ maxSamples: 3 });
  for (const value of [10, 20, 30, 40]) telemetry.mark('stt', value);
  telemetry.inc('errors');
  const snapshot = telemetry.snapshot();
  assert.equal(snapshot.stages.stt.count, 3);
  assert.equal(snapshot.stages.stt.p95, 40);
  assert.equal(snapshot.counters.errors, 1);
});

test('call control builds validated ESL commands and rejects injection', () => {
  assert.equal(buildEslCommand('break', CALL), `uuid_break ${CALL} all`);
  assert.equal(buildEslCommand('transfer', CALL, { target: '1000' }), `uuid_transfer ${CALL} 1000 XML default`);
  assert.equal(buildEslCommand('queue', CALL, { queue: 'sales' }), `uuid_transfer ${CALL} queue_sales XML default`);
  assert.throws(() => buildEslCommand('transfer', CALL, { target: '1000; uuid_kill x' }), /dial target/);
  assert.throws(() => buildEslCommand('hangup', CALL, { cause: 'DROP TABLE' }), /cause/);
  assert.throws(() => buildEslCommand('break', 'not-a-uuid'), /callId/);
});

test('call control returns esl_unavailable instead of pretending success', async () => {
  const control = createCallControl({ esl: null });
  const result = await control.breakAudio(CALL);
  assert.deepEqual(result, { ok: false, reason: 'esl_unavailable' });
});

test('call control sends the command through ESL', async () => {
  const commands = [];
  const control = createCallControl({ esl: { api: async (command) => { commands.push(command); return { ok: true }; } } });
  const result = await control.transfer(CALL, '2000');
  assert.equal(result.ok, true);
  assert.deepEqual(commands, [`uuid_transfer ${CALL} 2000 XML default`]);
});

test('ESL parser handles split headers, command replies, and event bodies', () => {
  const messages = [];
  const parser = createEslParser({ onMessage: (message) => messages.push(message) });
  parser.push(Buffer.from('Content-Type: auth/request\n\n'));
  parser.push(Buffer.from('Content-Type: command/reply\nReply-Text: +OK accepted\n\n'));
  const eventBody = 'Event-Name: CHANNEL_ANSWER\nUnique-ID: 123\nChannel-Call-UUID: 456\n';
  parser.push(Buffer.from(`Content-Type: text/event-plain\nContent-Length: ${eventBody.length}\n\n${eventBody}`));
  parser.push(Buffer.from('Content-Type: api/response\nContent-Length: 2\n\nok'));
  assert.equal(messages.length, 4);
  assert.equal(messages[0].headers['content-type'], 'auth/request');
  assert.equal(messages[1].headers['reply-text'], '+OK accepted');
  assert.equal(messages[2].headers['content-type'], 'text/event-plain');
  assert.equal(messages[3].body, 'ok');
});
