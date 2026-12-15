import { ValidationError, requireEnum, requireUuid, withTenant } from '@omni/shared';
import { approvalView } from './approvals.js';
import { createHashChain, hashEntry } from './audit.js';

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export function rowToApproval(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tool: row.tool,
    args: row.args,
    reason: row.reason,
    requestedBy: row.requested_by,
    risk: row.risk,
    status: row.status,
    createdAt: toMs(row.created_at),
    expiresAt: toMs(row.expires_at),
    decidedAt: row.decided_at ? toMs(row.decided_at) : undefined,
    decidedBy: row.decided_by || undefined,
  };
}

export function createPostgresApprovalStore({
  pool, now = Date.now, ttlMs = 15 * 60_000, generateId,
} = {}) {
  if (!pool) throw new Error('pool is required');
  const id = generateId || (() => globalThis.crypto.randomUUID());

  return {
    async request({ tenantId, tool, args, reason, requestedBy, risk }) {
      requireUuid(tenantId, 'tenantId');
      if (typeof tool !== 'string' || tool.length === 0) throw new ValidationError('tool is required');
      requireEnum(risk, 'risk', ['read', 'write', 'privileged']);
      const approvalId = id();
      const createdAt = now();
      const expiresAt = createdAt + ttlMs;
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO ai_approvals
             (id, tenant_id, tool, args, reason, requested_by, risk, status, created_at, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',to_timestamp($8/1000.0),to_timestamp($9/1000.0))
           RETURNING *`,
          [
            approvalId, tenantId, tool, args || {}, String(reason || '').slice(0, 300),
            String(requestedBy || '').slice(0, 200), risk, createdAt, expiresAt,
          ],
        );
        return approvalView(rowToApproval(rows[0]));
      });
    },

    async decide({ id: approvalId, tenantId, decision, decidedBy, reason }) {
      requireUuid(approvalId, 'approval id');
      requireUuid(tenantId, 'tenantId');
      requireEnum(decision, 'decision', ['approve', 'reject']);
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM ai_approvals WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
          [approvalId, tenantId],
        );
        const row = rows[0];
        if (!row) throw new ValidationError('approval not found', 404);
        if (row.status !== 'pending') throw new ValidationError('approval already decided', 409);
        if (now() > toMs(row.expires_at)) {
          await client.query("UPDATE ai_approvals SET status = 'expired' WHERE id = $1", [approvalId]);
          throw new ValidationError('approval expired', 409);
        }
        const status = decision === 'approve' ? 'approved' : 'rejected';
        const updated = await client.query(
          `UPDATE ai_approvals
              SET status = $3, decided_at = to_timestamp($4/1000.0), decided_by = $5, decision_reason = $6
            WHERE id = $1 AND tenant_id = $2
            RETURNING *`,
          [approvalId, tenantId, status, now(), String(decidedBy || '').slice(0, 200), String(reason || '').slice(0, 300)],
        );
        return approvalView(rowToApproval(updated.rows[0]));
      });
    },

    async get(approvalId, tenantId) {
      requireUuid(approvalId, 'approval id');
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM ai_approvals WHERE id = $1 AND tenant_id = $2', [approvalId, tenantId],
        );
        if (!rows[0]) throw new ValidationError('approval not found', 404);
        return approvalView(rowToApproval(rows[0]));
      });
    },

    async take(approvalId, tenantId) {
      requireUuid(approvalId, 'approval id');
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM ai_approvals WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
          [approvalId, tenantId],
        );
        const row = rows[0];
        if (!row) throw new ValidationError('approval not found', 404);
        if (row.status !== 'approved') throw new ValidationError('approval is not approved', 409);
        const updated = await client.query(
          "UPDATE ai_approvals SET status = 'executed' WHERE id = $1 AND tenant_id = $2 RETURNING *",
          [approvalId, tenantId],
        );
        return rowToApproval(updated.rows[0]);
      });
    },

    async pending(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          "SELECT * FROM ai_approvals WHERE tenant_id = $1 AND status = 'pending' ORDER BY created_at ASC",
          [tenantId],
        );
        return rows.map((row) => approvalView(rowToApproval(row)));
      });
    },
  };
}

export function createPgQaStore({ pool } = {}) {
  if (!pool) throw new Error('pool is required');
  return {
    async save({ tenantId, callId, score, grade, rubric }) {
      requireUuid(tenantId, 'tenantId');
      if (callId) requireUuid(callId, 'callId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO ai_qa_scores (tenant_id, call_id, score, grade, rubric)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, tenant_id, call_id, score, grade, created_at`,
          [tenantId, callId || null, score, grade, rubric],
        );
        return rows[0];
      });
    },
    async list(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, call_id, score, grade, rubric, created_at
             FROM ai_qa_scores
            WHERE tenant_id = $1
            ORDER BY created_at DESC
            LIMIT 200`,
          [tenantId],
        );
        return rows;
      });
    },
    async getByCall(tenantId, callId) {
      requireUuid(tenantId, 'tenantId');
      requireUuid(callId, 'callId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, call_id, score, grade, rubric, created_at
             FROM ai_qa_scores
            WHERE tenant_id = $1 AND call_id = $2
            ORDER BY created_at DESC
            LIMIT 1`,
          [tenantId, callId],
        );
        return rows[0] || null;
      });
    },
  };
}

export function createPgWorkflowEventStore({ pool } = {}) {
  if (!pool) throw new Error('pool is required');
  return {
    async save({ id, tenantId, type, payload }) {
      requireUuid(id, 'id');
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO ai_workflow_events (id, tenant_id, type, payload)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (id) DO NOTHING
           RETURNING *`,
          [id, tenantId, type, payload],
        );
        return rows[0] || null;
      });
    },
    async list(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, type, status, payload, created_at
             FROM ai_workflow_events
            WHERE tenant_id = $1
            ORDER BY created_at DESC
            LIMIT 200`,
          [tenantId],
        );
        return rows;
      });
    },
  };
}

export function createPgSummaryStore({ pool } = {}) {
  if (!pool) throw new Error('pool is required');
  const columns = `id, tenant_id, call_id, summary, sentiment, disposition, next_action,
    confidence, injection_flags, redacted_transcript, created_at`;

  return {
    async save(summary) {
      requireUuid(summary.tenantId, 'tenantId');
      requireUuid(summary.callId, 'callId');
      return withTenant(pool, summary.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO ai_call_summaries
             (id, tenant_id, call_id, summary, sentiment, disposition, next_action,
              confidence, injection_flags, redacted_transcript, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,to_timestamp($11/1000.0))
           ON CONFLICT (tenant_id, call_id) DO UPDATE
             SET summary = EXCLUDED.summary,
                 sentiment = EXCLUDED.sentiment,
                 disposition = EXCLUDED.disposition,
                 next_action = EXCLUDED.next_action,
                 confidence = EXCLUDED.confidence,
                 injection_flags = EXCLUDED.injection_flags,
                 redacted_transcript = EXCLUDED.redacted_transcript
           RETURNING ${columns}`,
          [
            summary.id, summary.tenantId, summary.callId, summary.summary,
            summary.sentiment, summary.disposition, summary.nextAction || null,
            summary.confidence, summary.injectionFlags || [], summary.redactedTranscript,
            summary.createdAt,
          ],
        );
        return rows[0];
      });
    },
    async list(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT ${columns} FROM ai_call_summaries
            WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 200`,
          [tenantId],
        );
        return rows;
      });
    },
    async get({ tenantId, callId }) {
      requireUuid(tenantId, 'tenantId');
      requireUuid(callId, 'callId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT ${columns} FROM ai_call_summaries WHERE tenant_id = $1 AND call_id = $2`,
          [tenantId, callId],
        );
        return rows[0] || null;
      });
    },
  };
}

export function createPostgresAuditChain({ pool, now = Date.now } = {}) {
  if (!pool) throw new Error('pool is required');

  return {
    async append(record = {}) {
      const tenantId = record.tenantId;
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenantId]);
        const { rows } = await client.query(
          'SELECT entry_hash FROM ai_audit_chain WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1',
          [tenantId],
        );
        const chain = createHashChain({ initial: rows[0]?.entry_hash || '0'.repeat(64) });
        const entry = chain.append({ ...record, at: now() });
        const { hash, ...body } = entry;
        await client.query(
          `INSERT INTO ai_audit_chain
             (tenant_id, actor, action, decision, prev_hash, entry_hash, payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            tenantId, body.actor || null, body.action || 'unknown', body.decision || 'unknown',
            body.prev, hash, body,
          ],
        );
        return entry;
      });
    },

    async list(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT payload, entry_hash, created_at
             FROM ai_audit_chain
            WHERE tenant_id = $1
            ORDER BY seq DESC
            LIMIT 200`,
          [tenantId],
        );
        return rows.map((row) => ({
          ...row.payload,
          hash: row.entry_hash,
          createdAt: row.created_at,
        }));
      });
    },
    async verify(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT payload, entry_hash FROM ai_audit_chain WHERE tenant_id = $1 ORDER BY seq ASC',
          [tenantId],
        );
        let prev = '0'.repeat(64);
        for (const row of rows) {
          const body = row.payload;
          if (body?.prev !== prev) return false;
          if (hashEntry(body) !== row.entry_hash) return false;
          prev = row.entry_hash;
        }
        return true;
      });
    },
  };
}
