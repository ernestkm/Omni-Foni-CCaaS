#!/usr/bin/env node
// Sends queued outbound inbox messages to the configured sender.
// Dry-run by default. Use --apply to send. Requires a privileged DB role
// because it updates rows across tenants; tenant_id is always in the WHERE.
import pg from 'pg';
import { createContextSigner } from '@omni/shared';
import { processOutbound } from './lib/outbound.js';

const dryRun = !process.argv.includes('--apply');
const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('ADMIN_DATABASE_URL or DATABASE_URL is required');
  process.exit(1);
}
const senderUrl = process.env.OUTBOUND_SENDER_URL;
if (!dryRun && !senderUrl) {
  console.error('OUTBOUND_SENDER_URL is required with --apply');
  process.exit(1);
}
const signer = createContextSigner(process.env.CONTEXT_SECRET);
const limit = Number(process.env.OUTBOUND_LIMIT) || 50;

const client = new pg.Client({ connectionString });
await client.connect();
let summary;
try {
  summary = await processOutbound({ client, senderUrl, signer, dryRun, limit });
} finally {
  await client.end();
}
console.log(JSON.stringify({ dryRun, ...summary }));
