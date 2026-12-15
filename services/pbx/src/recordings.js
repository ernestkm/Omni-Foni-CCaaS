import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { ValidationError, requireUuid } from '@omni/shared';

export function resolveRecordingPath(root, callId) {
  requireUuid(callId, 'callId');
  if (typeof root !== 'string' || root.length === 0) throw new Error('recordings root is required');
  const base = resolve(root);
  const file = resolve(base, `${callId}.wav`);
  if (!file.startsWith(`${base}${sep}`)) throw new ValidationError('invalid recording path');
  return file;
}

export async function openRecording(root, callId) {
  const file = resolveRecordingPath(root, callId);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new ValidationError('recording not found', 404);
  return {
    file,
    size: info.size,
    stream: () => createReadStream(file),
  };
}
