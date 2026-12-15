#!/usr/bin/env node
// Data retention job. Dry-run by default. Applies deletions only with
// --apply and RETENTION_CONFIRM=1. Never prints row content.
import pg from 'pg';
import { applyPolicies, pruneRecordings } from './lib/retention.js';

const apply = process.argv.includes('--apply');
const connectionString = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('ADMIN_DATABASE_URL or DATABASE_URL is required');
  process.exit(1);
}
if (apply && process.env.RETENTION_CONFIRM !== '1') {
  console.error('set RETENTION_CONFIRM=1 to apply deletions');
  process.exit(1);
}

const intEnv = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
};

const nowMs = Date.now();
const auditDays = intEnv('RETENTION_AUDIT_DAYS', 365);
const policies = [
  { name: 'cdr', table: 'pbx_cdr', column: 'created_at', days: intEnv('RETENTION_CDR_DAYS', 365) },
  { name: 'summaries', table: 'ai_call_summaries', column: 'created_at', days: intEnv('RETENTION_SUMMARY_DAYS', 90) },
  {
    name: 'approvals',
    table: 'ai_approvals',
    column: 'created_at',
    days: intEnv('RETENTION_APPROVAL_DAYS', 30),
    where: "status IN ('approved','rejected','expired','executed')",
  },
  { name: 'ai_audit', table: 'ai_audit_chain', column: 'created_at', days: auditDays },
  { name: 'messages', table: 'cc_messages', column: 'created_at', days: intEnv('RETENTION_MESSAGE_DAYS', 90) },
  { name: 'cc_audit', table: 'cc_audit', column: 'created_at', days: auditDays },
];

let target;
try {
  target = new URL(connectionString);
} catch {
  console.error('database URL could not be parsed');
  process.exit(1);
}
console.error(`retention target ${target.hostname}/${target.pathname.replace(/^\//, '')} dry_run=${!apply}`);

const client = new pg.Client({ connectionString });
await client.connect();
let results;
let recordings;
try {
  results = await applyPolicies({ client, policies, dryRun: !apply, nowMs });
  recordings = await pruneRecordings({
    dir: process.env.RECORDINGS_DIR || '/opt/omni/freeswitch/recordings',
    cutoffMs: nowMs - intEnv('RETENTION_RECORDING_DAYS', 30) * 86_400_000,
    apply,
  });
} finally {
  await client.end();
}

console.log(JSON.stringify({
  dryRun: !apply,
  policies: results,
  recordings: { ...recordings, applied: apply },
}, null, 2));
