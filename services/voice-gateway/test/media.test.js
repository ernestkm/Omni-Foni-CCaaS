import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMediaBridge } from '../src/media.js';

function sink() {
  const binary = [];
  const text = [];
  return {
    binary,
    text,
    sendBinary: (buffer) => binary.push(buffer),
    sendText: (value) => text.push(value),
  };
}

test('raw PCMU bridge decodes to 16 kHz and encodes back to 8 kHz', () => {
  const out = sink();
  const bridge = createMediaBridge({ protocol: 'raw', codec: 'pcmu', ...out });
  const pcm16k = bridge.inbound(Buffer.alloc(160, 0xff));
  assert.equal(pcm16k.length, 640);
  bridge.outbound(Buffer.alloc(320));
  assert.equal(out.binary.length, 1);
  assert.equal(out.binary[0].length, 160);
  assert.equal(out.text.length, 0);
});

test('mod_audio_stream bridge wraps outbound audio as base64 JSON', () => {
  const out = sink();
  const bridge = createMediaBridge({
    protocol: 'mod_audio_stream', rate: 8000, ...out,
  });
  const inbound = bridge.inbound(Buffer.alloc(320));
  assert.equal(inbound.length, 640);

  bridge.outbound(Buffer.alloc(160));
  assert.equal(out.binary.length, 0);
  assert.equal(out.text.length, 1);
  const message = JSON.parse(out.text[0]);
  assert.equal(message.type, 'streamAudio');
  assert.equal(message.data.audioDataType, 'raw');
  assert.equal(message.data.sampleRate, 8000);
  assert.equal(Buffer.from(message.data.audioData, 'base64').length, 160);
});

test('mod_audio_stream at 16 kHz passes inbound audio through and upsamples outbound', () => {
  const out = sink();
  const bridge = createMediaBridge({
    protocol: 'mod_audio_stream', rate: 16000, ...out,
  });
  assert.equal(bridge.inbound(Buffer.alloc(320)).length, 320);
  bridge.outbound(Buffer.alloc(160));
  const message = JSON.parse(out.text[0]);
  assert.equal(message.data.sampleRate, 16000);
  assert.equal(Buffer.from(message.data.audioData, 'base64').length, 320);
});

test('unsupported protocol and rate are rejected', () => {
  const out = sink();
  assert.throws(() => createMediaBridge({ protocol: 'carrier-pigeon', ...out }), /unsupported/);
  assert.throws(() => createMediaBridge({ protocol: 'raw', rate: 44100, ...out }), /rate/);
});
