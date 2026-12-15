// Bounded read-only load test for the contact-center API.
// Usage:
//   CONTEXT_SECRET=... TENANT_ID=<uuid> REQUESTS=300 CONCURRENCY=20 \
//     node scripts/load-contact-center.js
import { createContextSigner } from '../packages/shared/src/tenant.js';

const secret = process.env.CONTEXT_SECRET;
if (!secret || secret.length < 32) {
  console.error('CONTEXT_SECRET (32+ chars) is required');
  process.exit(1);
}
const tenantId = process.env.TENANT_ID;
if (!tenantId) {
  console.error('TENANT_ID is required');
  process.exit(1);
}
const base = (process.env.CONTACT_CENTER_URL || 'http://127.0.0.1:18100').replace(/\/$/, '');
const path = process.env.LOAD_PATH || '/wallboard/snapshot';
const total = Number(process.env.REQUESTS || 200);
const concurrency = Math.max(1, Math.min(Number(process.env.CONCURRENCY || 10), 50));
const token = createContextSigner(secret, { ttlMs: 300_000 }).issue({
  tenantId, subject: 'load-test', roles: ['agent'],
});

const latencies = [];
const statuses = new Map();
let next = 0;

async function one() {
  const started = performance.now();
  try {
    const res = await fetch(`${base}${path}`, {
      headers: { 'x-omni-context': token },
      signal: AbortSignal.timeout(10_000),
    });
    statuses.set(res.status, (statuses.get(res.status) || 0) + 1);
    await res.arrayBuffer();
  } catch (err) {
    const key = err.name || 'error';
    statuses.set(key, (statuses.get(key) || 0) + 1);
  } finally {
    latencies.push(performance.now() - started);
  }
}

async function worker() {
  for (;;) {
    const index = next;
    next += 1;
    if (index >= total) return;
    await one();
  }
}

const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, () => worker()));
const elapsed = performance.now() - started;
const sorted = latencies.sort((a, b) => a - b);
const at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] || 0;
console.log(JSON.stringify({
  target: `${base}${path}`,
  requests: total,
  concurrency,
  elapsed_ms: Math.round(elapsed),
  rps: Number((total / (elapsed / 1000)).toFixed(1)),
  p50_ms: Math.round(at(50)),
  p95_ms: Math.round(at(95)),
  p99_ms: Math.round(at(99)),
  statuses: Object.fromEntries(statuses),
}, null, 2));

if ([...statuses.keys()].some((status) => status !== 200)) process.exitCode = 1;
