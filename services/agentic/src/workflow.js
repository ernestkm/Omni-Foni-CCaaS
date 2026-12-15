import { createHmac } from 'node:crypto';
import { ValidationError } from '@omni/shared';

function assertAllowed(url, allowlist) {
  let target;
  try { target = new URL(url); } catch { throw new ValidationError('workflow URL is invalid'); }
  if (!['http:', 'https:'].includes(target.protocol)) {
    throw new ValidationError('workflow URL must be http or https');
  }
  const host = target.hostname.toLowerCase();
  if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(host) || host.endsWith('.local')) {
    throw new ValidationError('workflow destination is blocked');
  }
  if (!Array.isArray(allowlist) || !allowlist.includes(target.host)) {
    throw new ValidationError(`workflow host not allowlisted: ${target.host}`);
  }
  return target;
}

export function signWorkflowPayload(secret, timestamp, body) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export function createWorkflowAdapter({
  webhookUrl, secret, allowlist = [], fetchImpl = globalThis.fetch,
  now = Date.now, timeoutMs = 5000,
} = {}) {
  if (!webhookUrl) throw new Error('webhookUrl is required');
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('workflow secret is required');
  return {
    async trigger(payload) {
      const target = assertAllowed(webhookUrl, allowlist);
      const body = JSON.stringify(payload);
      const timestamp = Math.floor(now() / 1000);
      const signature = signWorkflowPayload(secret, timestamp, body);
      const res = await fetchImpl(target.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-omni-timestamp': String(timestamp),
          'x-omni-signature': `sha256=${signature}`,
          'x-omni-idempotency': String(payload.id || `wf-${timestamp}-${body.length}`),
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { ok: res.ok, status: res.status };
    },
  };
}
