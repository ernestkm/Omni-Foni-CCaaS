import { readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { ValidationError, isUuid } from '@omni/shared';

const DOMAIN_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;
const EXTENSION_RE = /^[0-9*#]{1,20}$/;
const MESSAGE_RE = /^msg_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_.*\.wav$/i;

export function mailboxDir({ storageDir, domain, extension }) {
  if (typeof storageDir !== 'string' || storageDir.length === 0) {
    throw new Error('voicemail storage dir is required');
  }
  if (!DOMAIN_RE.test(String(domain || ''))) throw new ValidationError('invalid domain');
  if (!EXTENSION_RE.test(String(extension || ''))) throw new ValidationError('invalid extension');
  const base = resolve(storageDir);
  const dir = resolve(base, 'default', domain, extension);
  if (!dir.startsWith(`${base}${sep}`)) throw new ValidationError('invalid mailbox path');
  return dir;
}

export async function listMessages({
  storageDir, domain, extension, fsImpl = { readdir, stat },
} = {}) {
  const dir = mailboxDir({ storageDir, domain, extension });
  let names;
  try {
    names = await fsImpl.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const messages = [];
  for (const name of names) {
    const match = name.match(MESSAGE_RE);
    if (!match) continue;
    const info = await fsImpl.stat(join(dir, name)).catch(() => null);
    if (!info?.isFile()) continue;
    messages.push({
      id: match[1],
      file: name,
      bytes: info.size,
      receivedAt: new Date(info.mtimeMs).toISOString(),
    });
  }
  return messages.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export async function resolveMessagePath({
  storageDir, domain, extension, messageId, fsImpl = { readdir },
} = {}) {
  if (!isUuid(messageId)) throw new ValidationError('invalid message id');
  const dir = mailboxDir({ storageDir, domain, extension });
  let names;
  try {
    names = await fsImpl.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') throw new ValidationError('message not found', 404);
    throw err;
  }
  const prefix = `msg_${messageId}_`;
  const name = names.find((entry) => entry.startsWith(prefix) && entry.endsWith('.wav'));
  if (!name) throw new ValidationError('message not found', 404);
  const file = resolve(dir, name);
  if (!file.startsWith(`${dir}${sep}`)) throw new ValidationError('invalid message path');
  return file;
}
