import { ValidationError } from '@omni/shared';

export function createConnectorsClient({
  baseUrl, signer, fetchImpl = globalThis.fetch, timeoutMs = 5000,
} = {}) {
  if (!baseUrl) throw new Error('baseUrl is required');
  if (!signer) throw new Error('context signer is required');
  const base = String(baseUrl).replace(/\/$/, '');

  return {
    async lookup({ tenantId, actor, email, phone, accountId }) {
      const context = signer.issue({
        tenantId, subject: actor || 'contact-center', roles: ['agent'],
      });
      const res = await fetchImpl(`${base}/lookup`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-omni-context': context,
        },
        body: JSON.stringify({
          tool: 'crm.lookup',
          args: { email, phone, accountId },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new ValidationError(`connectors returned ${res.status}`, 502);
      const json = await res.json();
      return json?.data || null;
    },
  };
}
