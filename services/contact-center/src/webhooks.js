import { createHmac } from 'node:crypto';
import { ValidationError } from '@omni/shared';

export function signPayload(secret, timestamp, body) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host === '::1' || host === '0.0.0.0') return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

export function assertAllowedWebhook(url, allowlist) {
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new ValidationError('webhook URL is invalid');
  }
  if (!['http:', 'https:'].includes(target.protocol)) {
    throw new ValidationError('webhook URL must be http or https');
  }
  if (isBlockedHost(target.hostname)) throw new ValidationError('webhook destination is blocked');
  if (!Array.isArray(allowlist) || !allowlist.includes(target.host)) {
    throw new ValidationError(`webhook host not allowlisted: ${target.host}`);
  }
  return target;
}

export function createWebhookDispatcher({
  secret, allowlist = [], fetchImpl = globalThis.fetch, now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxAttempts = 3, baseDelayMs = 100, logger = () => {},
} = {}) {
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('webhook secret is required');

  return {
    async send(url, payload) {
      const target = assertAllowedWebhook(url, allowlist);
      const body = JSON.stringify(payload);
      const timestamp = Math.floor(now() / 1000);
      const signature = signPayload(secret, timestamp, body);
      const idempotency = payload.id || `hook-${timestamp}-${body.length}`;
      let last = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const res = await fetchImpl(target.toString(), {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-omni-timestamp': String(timestamp),
              'x-omni-signature': `sha256=${signature}`,
              'x-omni-idempotency': String(idempotency),
            },
            body,
          });
          last = { status: res.status, attempt };
          if (res.ok) return { ok: true, attempt, status: res.status };
          if (res.status < 500 && res.status !== 429) {
            return { ok: false, retryable: false, attempt, status: res.status };
          }
        } catch (err) {
          last = { error: err.message, attempt };
        }
        if (attempt < maxAttempts) {
          await sleep(baseDelayMs * 2 ** (attempt - 1));
        }
      }
      logger('warn', 'webhook.exhausted', { url: target.toString(), last });
      return { ok: false, retryable: true, attempts: maxAttempts, last };
    },
  };
}
