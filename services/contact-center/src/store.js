import { withTenant } from '@omni/shared';

export function createMemoryStore() {
  const messages = new Map();
  const audit = [];
  return {
    async findMessage({ tenantId, channel, externalId }) {
      return messages.get(`${tenantId}:${channel}:${externalId}`) || null;
    },
    async saveMessage(message) {
      const key = `${message.tenantId}:${message.channel}:${message.externalId}`;
      if (messages.has(key)) return { duplicate: true, id: messages.get(key).id };
      messages.set(key, message);
      return { duplicate: false, id: message.id };
    },
    async appendAudit(record) {
      audit.push({ ...record, seq: audit.length + 1 });
      return audit.length;
    },
    async listAudit(tenantId) {
      return audit.filter((record) => record.tenantId === tenantId);
    },
    async listMessages(tenantId) {
      return [...messages.values()].filter((message) => message.tenantId === tenantId);
    },
  };
}

export function createPostgresStore({ pool }) {
  if (!pool) throw new Error('pool is required');
  return {
    async findMessage({ tenantId, channel, externalId }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT id, tenant_id, channel, external_id, contact_ref, body, received_at FROM cc_messages WHERE tenant_id = $1 AND channel = $2 AND external_id = $3',
          [tenantId, channel, externalId],
        );
        return rows[0] || null;
      });
    },
    async saveMessage(message) {
      return withTenant(pool, message.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_messages (id, tenant_id, channel, external_id, contact_ref, body, received_at, metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (tenant_id, channel, external_id) DO NOTHING
           RETURNING id`,
          [
            message.id, message.tenantId, message.channel, message.externalId,
            message.from, message.text, message.receivedAt, message.metadata,
          ],
        );
        if (rows[0]) return { duplicate: false, id: rows[0].id };
        const existing = await client.query(
          'SELECT id FROM cc_messages WHERE tenant_id = $1 AND channel = $2 AND external_id = $3',
          [message.tenantId, message.channel, message.externalId],
        );
        return { duplicate: true, id: existing.rows[0]?.id };
      });
    },
    async appendAudit(record) {
      return withTenant(pool, record.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_audit (tenant_id, actor, action, target, reason, decision, payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING seq`,
          [
            record.tenantId, record.actor, record.action, record.target,
            record.reason, record.decision || 'allowed', record.payload || {},
          ],
        );
        return rows[0].seq;
      });
    },
    async listAudit(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM cc_audit WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 500', [tenantId],
        );
        return rows;
      });
    },
    async listMessages(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM cc_messages WHERE tenant_id = $1 ORDER BY received_at DESC LIMIT 500', [tenantId],
        );
        return rows;
      });
    },
  };
}
