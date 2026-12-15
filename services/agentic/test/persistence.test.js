import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresApprovalStore, createPostgresAuditChain } from '../src/persistence.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

function fakePool(handler) {
  const queries = [];
  return {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          const trimmed = sql.trim();
          if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(trimmed)) return { rows: [] };
          if (/set_config/.test(sql)) return { rows: [] };
          if (/pg_advisory_xact_lock/.test(sql)) return { rows: [] };
          return handler(sql, params, queries);
        },
        release() {},
      };
    },
  };
}

test('Postgres audit chain appends a verifiable per-tenant hash chain', async () => {
  let lastHash = null;
  const inserted = [];
  const pool = fakePool(async (sql, params) => {
    if (/SELECT entry_hash FROM ai_audit_chain/.test(sql)) {
      return { rows: lastHash ? [{ entry_hash: lastHash }] : [] };
    }
    if (/INSERT INTO ai_audit_chain/.test(sql)) {
      inserted.push({ payload: params[6], prev: params[4], hash: params[5] });
      lastHash = params[5];
      return { rows: [] };
    }
    if (/SELECT payload, entry_hash FROM ai_audit_chain/.test(sql)) {
      return { rows: inserted.map((row) => ({ payload: row.payload, entry_hash: row.hash })) };
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });
  const chain = createPostgresAuditChain({ pool, now: () => 1000 });
  const first = await chain.append({ tenantId: TENANT, actor: 'agent', action: 'plan', decision: 'allowed' });
  const second = await chain.append({ tenantId: TENANT, actor: 'agent', action: 'approval', decision: 'approved' });
  assert.equal(first.prev, '0'.repeat(64));
  assert.equal(second.prev, first.hash);
  assert.equal(await chain.verify(TENANT), true);
  assert.ok(pool.queries.some((query) => /set_config/.test(query.sql)));

  inserted[0].payload.action = 'tampered';
  assert.equal(await chain.verify(TENANT), false);
});

test('Postgres approval store is tenant-scoped and redacts arguments', async () => {
  let stored = null;
  const pool = fakePool(async (sql, params) => {
    if (/INSERT INTO ai_approvals/.test(sql)) {
      const [id, tenantId, tool, args, reason, requestedBy, risk, createdAt, expiresAt] = params;
      stored = {
        id, tenant_id: tenantId, tool, args, reason, requested_by: requestedBy, risk,
        status: 'pending', created_at: new Date(createdAt), expires_at: new Date(expiresAt),
        decided_at: null, decided_by: null,
      };
      return { rows: [stored] };
    }
    if (/SELECT \* FROM ai_approvals WHERE id = \$1 AND tenant_id = \$2 FOR UPDATE/.test(sql)) {
      const match = stored && stored.id === params[0] && stored.tenant_id === params[1];
      return { rows: match ? [stored] : [] };
    }
    if (/UPDATE ai_approvals/.test(sql)) {
      if (/SET status = 'executed'/.test(sql)) stored.status = 'executed';
      else {
        stored.status = params[2];
        stored.decided_at = new Date(params[3]);
        stored.decided_by = params[4];
      }
      return { rows: [stored] };
    }
    if (/SELECT \* FROM ai_approvals WHERE tenant_id = \$1 AND status = 'pending'/.test(sql)) {
      const match = stored && stored.tenant_id === params[0] && stored.status === 'pending';
      return { rows: match ? [stored] : [] };
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });

  const store = createPostgresApprovalStore({
    pool,
    now: () => 1000,
    generateId: () => '33333333-3333-3333-3333-333333333333',
  });
  const approval = await store.request({
    tenantId: TENANT,
    tool: 'ticket.create',
    args: { body: 'card 4111 1111 1111 1111' },
    reason: 'refund',
    requestedBy: 'agent',
    risk: 'write',
  });
  assert.equal(approval.argsPreview.includes('4111'), false);
  assert.equal((await store.pending(TENANT)).length, 1);
  assert.deepEqual(await store.pending(OTHER), []);

  const decided = await store.decide({
    id: approval.id, tenantId: TENANT, decision: 'approve', decidedBy: 'supervisor', reason: 'checked',
  });
  assert.equal(decided.status, 'approved');
  assert.equal((await store.pending(TENANT)).length, 0);

  const taken = await store.take(approval.id, TENANT);
  assert.equal(taken.status, 'executed');
  assert.equal(taken.args.body, 'card 4111 1111 1111 1111');
  await assert.rejects(
    () => store.take(approval.id, OTHER),
    /not found/,
  );
});
