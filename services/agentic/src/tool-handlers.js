import { ValidationError } from '@omni/shared';

export function createHttpToolHandlers({
  endpoints = {}, signer, fetchImpl = globalThis.fetch, timeoutMs = 5000,
} = {}) {
  if (!signer) throw new Error('context signer is required');
  const make = (name) => async (args, context = {}) => {
    const url = endpoints[name];
    if (!url) throw new ValidationError(`tool endpoint not configured: ${name}`, 503);
    const contextToken = signer.issue({
      tenantId: context.tenantId,
      subject: context.actor || 'agentic',
      roles: ['agentic'],
    });
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-omni-context': contextToken,
      },
      body: JSON.stringify({
        tool: name,
        args,
        approved: Boolean(context.approved),
        approvalId: context.approvalId || null,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new ValidationError(`tool ${name} failed`, 502);
    return res.json();
  };
  return Object.fromEntries(
    ['crm.lookup', 'ticket.create', 'callback.schedule', 'disposition.write'].map((name) => [name, make(name)]),
  );
}
