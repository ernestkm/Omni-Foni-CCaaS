import { spawn } from 'node:child_process';
import { ValidationError } from '@omni/shared';

const ALLOWED_RATES = new Set([8000, 16000, 24000, 48000]);
const ALLOWED_FORMATS = new Set(['wav', 'raw', 'pcm', 's16le', 'mp3', 'ogg']);

export function assertRate(rate) {
  if (!ALLOWED_RATES.has(rate)) {
    throw new ValidationError(`sample rate must be one of ${[...ALLOWED_RATES].join(', ')}`);
  }
  return rate;
}

export function assertFormat(format) {
  if (!ALLOWED_FORMATS.has(format)) {
    throw new ValidationError(`audio format must be one of ${[...ALLOWED_FORMATS].join(', ')}`);
  }
  return format;
}

export function buildSoxArgs({
  inputFormat = 'wav', outputFormat = 'raw', rate = 16000, channels = 1, bits = 16,
}) {
  assertRate(rate);
  assertFormat(inputFormat);
  assertFormat(outputFormat);
  if (!Number.isInteger(channels) || channels < 1 || channels > 2) {
    throw new ValidationError('channels must be 1 or 2');
  }
  if (bits !== 16 && bits !== 24 && bits !== 32) {
    throw new ValidationError('bits must be 16, 24, or 32');
  }
  return [
    '-q', '--no-show-progress',
    '-t', inputFormat === 'pcm' ? 'raw' : inputFormat,
    ...(inputFormat === 'pcm' || inputFormat === 'raw' ? ['-r', '24000', '-c', '1', '-e', 'signed-integer', '-b', '16'] : []),
    '-',
    '-r', String(rate), '-c', String(channels), '-e', 'signed-integer', '-b', String(bits),
    '-t', outputFormat === 'pcm' ? 'raw' : outputFormat,
    '-',
  ];
}

export function runSox(soxBin, args, input, { timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(soxBin, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    const out = [];
    const err = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('sox timed out'));
    }, timeoutMs);

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`sox exited ${code}: ${Buffer.concat(err).toString('utf8').slice(0, 300)}`));
        return;
      }
      resolve(Buffer.concat(out));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export async function convertAudio(input, {
  soxBin = 'sox', inputFormat = 'wav', outputFormat = 'raw', rate = 16000,
  channels = 1, bits = 16, timeoutMs = 10000,
} = {}) {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new ValidationError('audio input must be a non-empty buffer');
  }
  const args = buildSoxArgs({ inputFormat, outputFormat, rate, channels, bits });
  return runSox(soxBin, args, input, { timeoutMs });
}

export function wrapPcmAsWav(pcm, { rate = 16000, channels = 1, bits = 16 } = {}) {
  assertRate(rate);
  if (!Buffer.isBuffer(pcm)) throw new ValidationError('pcm must be a buffer');
  const blockAlign = channels * (bits / 8);
  const byteRate = rate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function pcmDurationMs(bytes, { rate = 16000, channels = 1, bits = 16 } = {}) {
  const bytesPerSecond = rate * channels * (bits / 8);
  return Math.round((bytes / bytesPerSecond) * 1000);
}
