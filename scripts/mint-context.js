// Mint a short-lived signed service context for local smoke tests.
// Usage: CONTEXT_SECRET=... node scripts/mint-context.js <tenant-uuid> [subject]
import { createContextSigner } from '../packages/shared/src/tenant.js';

const secret = process.env.CONTEXT_SECRET;
if (!secret || secret.length < 32) {
  console.error('CONTEXT_SECRET (32+ chars) is required');
  process.exit(1);
}
const tenantId = process.argv[2];
const subject = process.argv[3] || 'smoke-test';
if (!tenantId) {
  console.error('usage: node scripts/mint-context.js <tenant-uuid> [subject]');
  process.exit(1);
}
const signer = createContextSigner(secret, { ttlMs: 120_000 });
console.log(signer.issue({ tenantId, subject, roles: ['agent'] }));
