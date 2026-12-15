export function assertSenderUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('sender URL is invalid');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('sender URL must be http or https');
  }
  return url.toString();
}

export async function processOutbound({
  client, fetchImpl = globalThis.fetch, senderUrl, signer,
  dryRun = true, limit = 50, timeoutMs = 5000,
} = {}) {
  if (!client?.query) throw new Error('database client is required');
  if (!dryRun && !signer) throw new Error('context signer is required');
  const target = senderUrl ? assertSenderUrl(senderUrl) : null;
  if (!dryRun && !target) throw new Error('sender URL is required');

  const queued = await client.query('SELECT * FROM cc_outbound_queue($1)', [limit]);
  const rows = queued.rows || [];
  const summary = {
    queued: rows.length, sent: 0, failed: 0, skipped: dryRun ? rows.length : 0,
  };
  if (dryRun) return summary;

  for (const row of rows) {
    const context = signer.issue({
      tenantId: row.tenant_id, subject: 'outbound-worker', roles: ['agent'],
    });
    let status = 'sent';
    let error = null;
    try {
      const res = await fetchImpl(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-omni-context': context },
        body: JSON.stringify({
          messageId: row.id,
          channel: row.channel,
          contactRef: row.contact_ref,
          text: row.body,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        status = 'failed';
        error = `HTTP ${res.status}`;
      }
    } catch (err) {
      status = 'failed';
      error = String(err.name || 'error').slice(0, 100);
    }
    await client.query(
      `UPDATE cc_messages
          SET delivery_status = $3,
              delivery_attempts = delivery_attempts + 1,
              last_error = $4
        WHERE id = $1 AND tenant_id = $2`,
      [row.id, row.tenant_id, status, error],
    );
    if (status === 'sent') summary.sent += 1;
    else summary.failed += 1;
  }
  return summary;
}
