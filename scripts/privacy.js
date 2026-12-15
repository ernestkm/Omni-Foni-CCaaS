#!/usr/bin/env node
// Data-subject export and tenant erasure. Deletion is dry-run by default.
// Usage:
//   node scripts/privacy.js export --tenant <uuid> [--out file]
//   node scripts/privacy.js delete --tenant <uuid> [--apply]
import pg from 'pg';
import { writeFile } from 'node:fs/promises';
import { deleteTenant, exportTenant } from './lib/privacy.js';

const action = process.argv[2];
const valueAfter = (flag) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const tenantId = valueAfter('--tenant');
const out = valueAfter('--out');
const apply = process.argv.includes('--apply');

if (!['export', 'delete'].includes(action) || !tenantId) {
  console.error('usage: privacy.js export|delete --tenant <uuid> [--out file] [--apply]');
  process.exit(1);
}
if (action === 'delete' && apply && process.env.PRIVACY_CONFIRM !== '1') {
  console.error('set PRIVACY_CONFIRM=1 to apply tenant erasure');
  process.exit(1);
}

const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('ADMIN_DATABASE_URL or DATABASE_URL is required');
  process.exit(1);
}
const target = new URL(connectionString);
console.error(`privacy target ${target.hostname}/${target.pathname.replace(/^\//, '')} action=${action}`);

const client = new pg.Client({ connectionString });
await client.connect();
try {
  if (action === 'export') {
    const data = await exportTenant({ client, tenantId });
    const json = `${JSON.stringify(data, null, 2)}\n`;
    if (out) {
      await writeFile(out, json, { mode: 0o600 });
      console.error(`wrote ${out}`);
    } else {
      process.stdout.write(json);
    }
    for (const [table, rows] of Object.entries(data.tables)) {
      console.error(`${table}: ${rows.length}`);
    }
  } else {
    const results = await deleteTenant({ client, tenantId, dryRun: !apply });
    for (const row of results) {
      console.error(`${row.table}: eligible=${row.eligible} deleted=${row.deleted}`);
    }
    console.log(JSON.stringify({ dryRun: !apply, tables: results.length }, null, 2));
  }
} finally {
  await client.end();
}
