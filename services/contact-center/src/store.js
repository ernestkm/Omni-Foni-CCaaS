import { withTenant } from '@omni/shared';

export function createMemoryStore() {
  const messages = new Map();
  const audit = [];
  const queues = new Map();
  const agents = new Map();
  const waitingItems = new Map();
  const reservations = new Map();
  const callbacks = new Map();
  return {
    queues,
    agents,
    waitingItems,
    reservations,
    callbacks,
    async saveCallback(callback) {
      callbacks.set(callback.id, { ...callback, status: callback.status || 'scheduled' });
      return callback;
    },
    async closeCallback({ tenantId, callbackId, status = 'cancelled' }) {
      const row = callbacks.get(callbackId);
      if (row && row.tenantId === tenantId) row.status = status;
    },
    async saveWaitingItem(item) {
      waitingItems.set(item.id, item);
      return item;
    },
    async removeWaitingItem({ tenantId, itemId }) {
      const row = waitingItems.get(itemId);
      if (row && row.tenantId === tenantId) waitingItems.delete(itemId);
    },
    async saveReservation(reservation) {
      reservations.set(reservation.id, { ...reservation, status: 'active' });
      return reservation;
    },
    async closeReservation({ tenantId, reservationId, status = 'released' }) {
      const row = reservations.get(reservationId);
      if (row && row.tenantId === tenantId) row.status = status;
    },
    async loadRoutingSnapshot() {
      return {
        waiting: [...waitingItems.values()],
        reservations: [...reservations.values()].filter((row) => row.status === 'active'),
        callbacks: [...callbacks.values()].filter((row) => row.status === 'scheduled'),
      };
    },
    async reportCounts(tenantId) {
      const tally = (rows, key) => rows
        .filter((row) => row.tenantId === tenantId)
        .reduce((acc, row) => {
          const value = String(row[key] ?? 'unknown');
          acc[value] = (acc[value] || 0) + 1;
          return acc;
        }, {});
      return {
        messagesByChannel: tally([...messages.values()], 'channel'),
        callbacksByStatus: tally([...callbacks.values()], 'status'),
      };
    },
    async saveQueue(queue) {
      queues.set(queue.id, queue);
      return queue;
    },
    async saveAgent(agent) {
      agents.set(agent.id, agent);
      return agent;
    },
    async loadConfigSnapshot() {
      return { queues: [...queues.values()], agents: [...agents.values()] };
    },
    async findMessage({ tenantId, channel, externalId }) {
      return messages.get(`${tenantId}:${channel}:${externalId}`) || null;
    },
    async getMessage({ tenantId, id }) {
      return [...messages.values()].find((message) => (
        message.tenantId === tenantId && message.id === id
      )) || null;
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
    async saveWaitingItem(item) {
      return withTenant(pool, item.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_waiting_items
             (id, tenant_id, queue_id, channel, priority, skills, required_skills,
              enqueued_at, sla_due_at, attempts, contact_ref, callback_allowed, sla_breached)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT (id) DO UPDATE
             SET queue_id = EXCLUDED.queue_id,
                 priority = EXCLUDED.priority,
                 attempts = EXCLUDED.attempts,
                 sla_due_at = EXCLUDED.sla_due_at,
                 sla_breached = EXCLUDED.sla_breached
           RETURNING *`,
          [
            item.id, item.tenantId, item.queueId, item.channel, item.priority,
            item.skills || [], item.requiredSkills || [], item.enqueuedAt,
            item.slaDueAt, item.attempts || 0, item.contactRef || null,
            Boolean(item.callbackAllowed), Boolean(item.slaBreached),
          ],
        );
        return rows[0];
      });
    },
    async removeWaitingItem({ tenantId, itemId }) {
      return withTenant(pool, tenantId, async (client) => {
        await client.query(
          'DELETE FROM cc_waiting_items WHERE tenant_id = $1 AND id = $2',
          [tenantId, itemId],
        );
      });
    },
    async saveReservation(reservation) {
      return withTenant(pool, reservation.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_reservations (id, tenant_id, item_id, agent_id, queue_id, created_at, status)
           VALUES ($1,$2,$3,$4,$5,$6,'active')
           ON CONFLICT (id) DO UPDATE SET status = 'active'
           RETURNING *`,
          [
            reservation.id, reservation.tenantId, reservation.itemId,
            reservation.agentId, reservation.queueId, reservation.createdAt,
          ],
        );
        return rows[0];
      });
    },
    async closeReservation({ tenantId, reservationId, status = 'released' }) {
      return withTenant(pool, tenantId, async (client) => {
        await client.query(
          'UPDATE cc_reservations SET status = $3 WHERE tenant_id = $1 AND id = $2',
          [tenantId, reservationId, status],
        );
      });
    },
    async saveCallback(callback) {
      return withTenant(pool, callback.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_callbacks
             (id, tenant_id, item_id, queue_id, contact_ref, scheduled_at, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status
           RETURNING *`,
          [
            callback.id, callback.tenantId, callback.itemId, callback.queueId,
            callback.contactRef, callback.scheduledAt, callback.status || 'scheduled',
          ],
        );
        return rows[0];
      });
    },
    async closeCallback({ tenantId, callbackId, status = 'cancelled' }) {
      return withTenant(pool, tenantId, async (client) => {
        await client.query(
          'UPDATE cc_callbacks SET status = $3 WHERE tenant_id = $1 AND id = $2',
          [tenantId, callbackId, status],
        );
      });
    },
    async loadRoutingSnapshot() {
      const { rows } = await pool.query('SELECT cc_routing_snapshot() AS snapshot');
      return rows[0]?.snapshot || { waiting: [], reservations: [], callbacks: [] };
    },
    async reportCounts(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const messages = await client.query(
          'SELECT channel, count(*)::int AS count FROM cc_messages WHERE tenant_id = $1 GROUP BY channel',
          [tenantId],
        );
        const callbacks = await client.query(
          'SELECT status, count(*)::int AS count FROM cc_callbacks WHERE tenant_id = $1 GROUP BY status',
          [tenantId],
        );
        return {
          messagesByChannel: Object.fromEntries(messages.rows.map((row) => [row.channel, row.count])),
          callbacksByStatus: Object.fromEntries(callbacks.rows.map((row) => [row.status, row.count])),
        };
      });
    },
    async saveQueue(queue) {
      return withTenant(pool, queue.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_queues
             (id, tenant_id, name, channel, skills, required_skills, strategy, max_wait_ms, overflow_queue)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (id) DO UPDATE
             SET name = EXCLUDED.name,
                 channel = EXCLUDED.channel,
                 skills = EXCLUDED.skills,
                 required_skills = EXCLUDED.required_skills,
                 strategy = EXCLUDED.strategy,
                 max_wait_ms = EXCLUDED.max_wait_ms,
                 overflow_queue = EXCLUDED.overflow_queue,
                 updated_at = now()
           RETURNING *`,
          [
            queue.id, queue.tenantId, queue.name, queue.channel, queue.skills || [],
            queue.requiredSkills || [], queue.strategy, queue.maxWaitMs ?? 300000,
            queue.overflowQueue || null,
          ],
        );
        return rows[0];
      });
    },
    async saveAgent(agent) {
      return withTenant(pool, agent.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_agents
             (id, tenant_id, name, skills, channels, capacity, status, load,
              last_assigned_at, sip_extension)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (id) DO UPDATE
             SET name = EXCLUDED.name,
                 skills = EXCLUDED.skills,
                 channels = EXCLUDED.channels,
                 capacity = EXCLUDED.capacity,
                 status = EXCLUDED.status,
                 load = EXCLUDED.load,
                 last_assigned_at = EXCLUDED.last_assigned_at,
                 sip_extension = EXCLUDED.sip_extension,
                 updated_at = now()
           RETURNING *`,
          [
            agent.id, agent.tenantId, agent.name || '', agent.skills || [],
            agent.channels || [], agent.capacity || 1, agent.status || 'offline',
            agent.load || 0, agent.lastAssignedAt || 0, agent.sipExtension || null,
          ],
        );
        return rows[0];
      });
    },
    async loadConfigSnapshot() {
      const { rows } = await pool.query('SELECT cc_config_snapshot() AS snapshot');
      return rows[0]?.snapshot || { queues: [], agents: [] };
    },
    async findMessage({ tenantId, channel, externalId }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT id, tenant_id, channel, external_id, contact_ref, body, received_at, direction, delivery_status FROM cc_messages WHERE tenant_id = $1 AND channel = $2 AND external_id = $3',
          [tenantId, channel, externalId],
        );
        return rows[0] || null;
      });
    },
    async saveMessage(message) {
      return withTenant(pool, message.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_messages
             (id, tenant_id, channel, external_id, contact_ref, body, received_at, metadata,
              direction, delivery_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (tenant_id, channel, external_id) DO NOTHING
           RETURNING id`,
          [
            message.id, message.tenantId, message.channel, message.externalId,
            message.from, message.text, message.receivedAt, message.metadata,
            message.direction || 'inbound', message.deliveryStatus || 'received',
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
    async getMessage({ tenantId, id }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, tenant_id, channel, external_id, contact_ref, body, received_at,
                  direction, delivery_status
             FROM cc_messages WHERE tenant_id = $1 AND id = $2`,
          [tenantId, id],
        );
        return rows[0] || null;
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
