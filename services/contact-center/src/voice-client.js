import { ValidationError } from '@omni/shared';

export function createVoiceGatewayClient({
  baseUrl, signer, fetchImpl = globalThis.fetch, timeoutMs = 5000,
} = {}) {
  if (!baseUrl) throw new Error('baseUrl is required');
  if (!signer) throw new Error('context signer is required');
  const base = String(baseUrl).replace(/\/$/, '');

  return {
    async listActive({ tenantId, actor, limit = 50 }) {
      const context = signer.issue({
        tenantId, subject: actor || 'contact-center', roles: ['supervisor'],
      });
      const res = await fetchImpl(`${base}/api/calls?limit=${encodeURIComponent(limit)}`, {
        headers: { 'x-omni-context': context },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new ValidationError(`voice gateway returned ${res.status}`, 502);
      return res.json();
    },
    async supervise({ tenantId, actor, callId, supervisorCallId, mode }) {
      const context = signer.issue({
        tenantId, subject: actor || 'contact-center', roles: ['supervisor'],
      });
      const res = await fetchImpl(
        `${base}/api/calls/${encodeURIComponent(callId)}/supervise`,
        {
          method: 'POST',
          headers: {
            'x-omni-context': context,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ mode, supervisorCallId }),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (!res.ok) throw new ValidationError(`voice gateway returned ${res.status}`, 502);
      return res.json();
    },
    async control({ tenantId, actor, callId, action, target, cause, on }) {
      const context = signer.issue({
        tenantId, subject: actor || 'contact-center', roles: ['supervisor'],
      });
      const res = await fetchImpl(
        `${base}/api/calls/${encodeURIComponent(callId)}/control`,
        {
          method: 'POST',
          headers: {
            'x-omni-context': context,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ action, target, cause, on }),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (!res.ok) throw new ValidationError(`voice gateway returned ${res.status}`, 502);
      return res.json();
    },
  };
}
