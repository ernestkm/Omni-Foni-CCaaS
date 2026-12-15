#!/usr/bin/env node
// Verifies every tenant audit chain and optionally writes an anchor manifest.
// Usage: ADMIN_DATABASE_URL=postgres://... node scripts/verify-audit.js [--manifest file]
import pg from 'pg';
import { writeFile } from 'node:fs/promises';
import { verifyRows } from './lib/audit.js';

const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('ADMIN_DATABASE_URL or DATABASE_URL is required');
  process.exit(1);
}
const manifestIndex = process.argv.indexOf('--manifest');
const manifestPath = manifestIndex >= 0 ? process.argv[manifestIndex + 1] : undefined;

const client = new pg.Client({ connectionString });
await client.connect();
let failed = 0;
const chains = [];
try {
  const tenants = await client.query(
    'SELECT DISTINCT tenant_id FROM ai_audit_chain ORDER BY tenant_id',
  );
  for (const { tenant_id: tenantId } of tenants.rows) {
    const { rows } = await client.query(
      'SELECT seq, payload, entry_hash FROM ai_audit_chain WHERE tenant_id = $1 ORDER BY seq ASC',
      [tenantId],
    );
    const result = verifyRows(rows);
    chains.push({
      tenantId,
      entries: rows.length,
      ok: result.ok,
      lastHash: result.lastHash,
      reason: result.reason,
    });
    console.log(`${tenantId} entries=${rows.length} ok=${result.ok}${result.reason ? ` reason=${result.reason}` : ''}`);
    if (!result.ok) failed += 1;
  }
} finally {
  await client.end();
}

if (manifestPath) {
  await writeFile(
    manifestPath,
    `${JSON.stringify({ verifiedAt: new Date().toISOString(), chains }, null, 2)}\n`,
    { mode: 0o600 },
  );
  console.log(`manifest written to ${manifestPath}`);
}

if (failed > 0) {
  console.error(`${failed} tenant audit chains failed verification`);
  process.exitCode = 1;
}
