import { createHmac, randomUUID } from 'node:crypto';
import {
  requireEnum, requireString, requireUuid, ValidationError,
} from '@omni/shared';

export const CHANNELS = ['whatsapp', 'sms', 'chat', 'email', 'voice'];
const SECRET_KEY = /token|secret|password|authorization|api[-_]?key/i;

export function sanitizeMetadata(value, depth = 0) {
  if (depth > 2) return null;
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return typeof value === 'string' ? value.slice(0, 500) : value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeMetadata(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value).slice(0, 50)) {
      if (SECRET_KEY.test(key)) continue;
      out[key.slice(0, 64)] = sanitizeMetadata(item, depth + 1);
    }
    return out;
  }
  return null;
}

export function normalizeMessage(payload = {}) {
  const tenantId = requireUuid(payload.tenantId, 'tenantId');
  const channel = requireEnum(payload.channel, 'channel', CHANNELS);
  const externalId = requireString(String(payload.externalId ?? ''), 'externalId', { max: 200 });
  const text = requireString(String(payload.text ?? ''), 'text', { min: 0, max: 8000 });
  return {
    id: randomUUID(),
    tenantId,
    channel,
    externalId,
    from: String(payload.from ?? '').slice(0, 200),
    text,
    receivedAt: payload.receivedAt ? new Date(payload.receivedAt).toISOString() : new Date().toISOString(),
    metadata: sanitizeMetadata(payload.metadata || {}),
  };
}

export function buildOutboundReply(original, text, {
  now = Date.now, generateId = randomUUID,
} = {}) {
  if (!original) throw new ValidationError('message not found', 404);
  const body = requireString(String(text ?? ''), 'text', { min: 1, max: 8000 });
  const id = generateId();
  return {
    id,
    tenantId: original.tenantId ?? original.tenant_id,
    channel: original.channel,
    externalId: `out-${id}`,
    from: 'agent',
    text: body,
    receivedAt: new Date(now()).toISOString(),
    direction: 'outbound',
    deliveryStatus: 'queued',
    metadata: { replyTo: original.externalId ?? original.external_id },
  };
}

export function createIngest({
  routing, store, now = Date.now, maxDedupe = 10_000,
} = {}) {
  if (!routing) throw new Error('routing engine is required');
  const seen = new Map();

  return {
    async ingest(payload, { queueId, priority = 5, skills } = {}) {
      const message = normalizeMessage(payload);
      requireUuid(queueId, 'queueId');
      const key = `${message.tenantId}:${message.channel}:${message.externalId}`;

      if (seen.has(key)) return { duplicate: true, id: seen.get(key) };
      if (store?.findMessage) {
        const existing = await store.findMessage({
          tenantId: message.tenantId, channel: message.channel, externalId: message.externalId,
        });
        if (existing) {
          seen.set(key, existing.id);
          return { duplicate: true, id: existing.id };
        }
      }

      seen.set(key, message.id);
      if (seen.size > maxDedupe) seen.delete(seen.keys().next().value);

      const saved = await store?.saveMessage?.(message);
      if (saved?.duplicate) return { duplicate: true, id: saved.id };

      const queueItem = routing.enqueue({
        tenantId: message.tenantId,
        queueId,
        channel: message.channel,
        priority,
        skills,
        contactRef: message.from,
        callbackAllowed: message.channel === 'voice' || message.channel === 'sms',
      });
      await store?.saveWaitingItem?.(queueItem);
      return { duplicate: false, id: message.id, queueItem };
    },
  };
}

export function assertWebhookSignature({
  secret, timestamp, signature, body, toleranceSeconds = 300, now = Date.now,
} = {}) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new ValidationError('webhook secret is not configured', 500);
  }
  const age = Math.abs(Math.floor(now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > toleranceSeconds) {
    throw new ValidationError('webhook timestamp outside tolerance', 401);
  }
  const expected = createSignature(secret, timestamp, body);
  const given = String(signature || '').replace(/^sha256=/, '');
  if (given.length !== expected.length) throw new ValidationError('invalid signature', 401);
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  if (diff !== 0) throw new ValidationError('invalid signature', 401);
  return true;
}

export function createSignature(secret, timestamp, body) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}
