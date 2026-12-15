import { ValidationError } from '@omni/shared';

export function createConnectorsClient({
  baseUrl, signer, fetchImpl = globalThis.fetch, timeoutMs = 5000,
} = {}) {
  if (!baseUrl) throw new Error('baseUrl is required');
  if (!signer) throw new Error('context signer is required');
  const base = String(baseUrl).replace(/\/$/, '');

  async function post({ path, tool, args, tenantId, actor }) {
    const context = signer.issue({
      tenantId, subject: actor || 'contact-center', roles: ['agent'],
    });
    const res = await fetchImpl(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-omni-context': context,
      },
      body: JSON.stringify({ tool, args }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new ValidationError(`connectors returned ${res.status}`, 502);
    const json = await res.json();
    return json?.data || null;
  }

  return {
    async lookup({ tenantId, actor, email, phone, accountId }) {
      return post({
        path: '/lookup', tool: 'crm.lookup', args: { email, phone, accountId }, tenantId, actor,
      });
    },
    async writeDisposition({ tenantId, actor, callId, sentiment, summary }) {
      return post({
        path: '/dispositions',
        tool: 'disposition.write',
        args: { callId, sentiment, summary },
        tenantId,
        actor,
      });
    },
  };
}
