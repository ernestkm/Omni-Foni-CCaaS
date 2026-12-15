function mulawDecode(byte) {
  const u = ~byte & 0xff;
  const sign = u & 0x80 ? -1 : 1;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const sample = ((mantissa << 3) + 0x84) << exponent;
  return sign * (sample - 0x84);
}

function mulawEncode(sample) {
  let value = Math.max(-32768, Math.min(32767, Math.round(sample)));
  const sign = value < 0 ? 0x80 : 0;
  if (value < 0) value = -value;
  value = Math.min(value, 32635) + 0x84;
  let exponent = 7;
  for (let mask = 0x4000; exponent > 0 && !(value & mask); mask >>= 1) exponent -= 1;
  const mantissa = (value >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

function alawDecode(byte) {
  const a = byte ^ 0x55;
  const sign = a & 0x80 ? -1 : 1;
  const exponent = (a >> 4) & 0x07;
  const mantissa = a & 0x0f;
  let sample;
  if (exponent === 0) sample = (mantissa << 4) + 8;
  else sample = ((mantissa << 4) + 0x108) << (exponent - 1);
  return sign * sample;
}

function alawEncode(sample) {
  let value = Math.max(-32768, Math.min(32767, Math.round(sample)));
  const sign = value < 0 ? 0x80 : 0;
  if (value < 0) value = -value;
  value = Math.min(value, 32767);
  let exponent = 7;
  for (let mask = 0x4000; exponent > 0 && !(value & mask); mask >>= 1) exponent -= 1;
  const mantissa = exponent === 0
    ? (value >> 4) & 0x0f
    : (value >> (exponent + 3)) & 0x0f;
  return (sign | (exponent << 4) | mantissa) ^ 0x55;
}

export function decodeMuLaw(buffer) {
  const out = Buffer.alloc(buffer.length * 2);
  for (let i = 0; i < buffer.length; i += 1) out.writeInt16LE(mulawDecode(buffer[i]), i * 2);
  return out;
}

export function encodeMuLaw(pcm16) {
  const out = Buffer.alloc(pcm16.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = mulawEncode(pcm16.readInt16LE(i * 2));
  return out;
}

export function decodeALaw(buffer) {
  const out = Buffer.alloc(buffer.length * 2);
  for (let i = 0; i < buffer.length; i += 1) out.writeInt16LE(alawDecode(buffer[i]), i * 2);
  return out;
}

export function encodeALaw(pcm16) {
  const out = Buffer.alloc(pcm16.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = alawEncode(pcm16.readInt16LE(i * 2));
  return out;
}

export function upsample8kTo16k(pcm16) {
  const samples = pcm16.length / 2;
  const out = Buffer.alloc(samples * 4);
  let previous = samples > 0 ? pcm16.readInt16LE(0) : 0;
  for (let i = 0; i < samples; i += 1) {
    const current = pcm16.readInt16LE(i * 2);
    out.writeInt16LE(Math.round((previous + current) / 2), i * 4);
    out.writeInt16LE(current, i * 4 + 2);
    previous = current;
  }
  return out;
}

export function downsample16kTo8k(pcm16) {
  const samples = Math.floor(pcm16.length / 4);
  const out = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const a = pcm16.readInt16LE(i * 4);
    const b = pcm16.readInt16LE(i * 4 + 2);
    out.writeInt16LE(Math.round((a + b) / 2), i * 2);
  }
  return out;
}

export function rms(pcm16) {
  const samples = Math.floor(pcm16.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i += 1) {
    const sample = pcm16.readInt16LE(i * 2);
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples);
}

export function codecFor(name) {
  switch (String(name || '').toLowerCase()) {
    case 'pcmu':
    case 'ulaw':
    case 'mulaw':
      return { decode: decodeMuLaw, encode: encodeMuLaw, rate: 8000 };
    case 'pcma':
    case 'alaw':
      return { decode: decodeALaw, encode: encodeALaw, rate: 8000 };
    case 'l16':
    case 'pcm':
      return { decode: (b) => b, encode: (b) => b, rate: 16000 };
    default:
      throw new Error(`unsupported codec: ${name}`);
  }
}
