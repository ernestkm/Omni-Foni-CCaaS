import { codecFor, upsample8kTo16k } from './audio.js';

export const MEDIA_PROTOCOLS = ['raw', 'mod_audio_stream'];

export function createMediaBridge({
  protocol = 'raw', codec = 'pcmu', rate, sendBinary, sendText,
} = {}) {
  if (!MEDIA_PROTOCOLS.includes(protocol)) throw new Error(`unsupported media protocol: ${protocol}`);
  if (typeof sendBinary !== 'function' || typeof sendText !== 'function') {
    throw new Error('sendBinary and sendText are required');
  }
  const isModule = protocol === 'mod_audio_stream';
  const mediaCodec = isModule ? codecFor('l16') : codecFor(codec);
  const wireRate = Number(rate) || mediaCodec.rate;
  if (![8000, 16000].includes(wireRate)) throw new Error('rate must be 8000 or 16000');

  return {
    protocol,
    wireRate,
    inbound(buffer) {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) return Buffer.alloc(0);
      const pcm = mediaCodec.decode(buffer);
      return wireRate === 8000 ? upsample8kTo16k(pcm) : pcm;
    },
    outbound(pcm8k) {
      if (!Buffer.isBuffer(pcm8k) || pcm8k.length === 0) return;
      const wire = wireRate === 16000 ? upsample8kTo16k(pcm8k) : pcm8k;
      const encoded = mediaCodec.encode(wire);
      if (isModule) {
        sendText(JSON.stringify({
          type: 'streamAudio',
          data: {
            audioDataType: 'raw',
            sampleRate: wireRate,
            audioData: encoded.toString('base64'),
          },
        }));
      } else {
        sendBinary(encoded);
      }
    },
  };
}
