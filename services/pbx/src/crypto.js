import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

function key(hex) {
  if (!/^[0-9a-f]{64}$/i.test(String(hex || ''))) {
    throw new Error('PBX_SECRET_KEY must be 64 hex characters');
  }
  return Buffer.from(hex, 'hex');
}

export function encryptSecret(keyHex, plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(keyHex), iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return [
    'v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptSecret(keyHex, payload) {
  const [version, iv, tag, data] = String(payload || '').split('.');
  if (version !== 'v1' || !iv || !tag || !data) {
    throw new Error('invalid secret payload');
  }
  const decipher = createDecipheriv(ALGORITHM, key(keyHex), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')), decipher.final(),
  ]).toString('utf8');
}
