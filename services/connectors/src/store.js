import { randomUUID } from 'node:crypto';
import { withTenant } from '@omni/shared';

export function createMemoryStore() {
  const contacts = [];
  const tickets = [];
  const callbacks = [];
  const dispositions = [];
  const outboundDeliveries = [];
  const approvedApprovals = new Set();
  return {
    contacts, tickets, callbacks, dispositions, outboundDeliveries, approvedApprovals,
    async verifyApproval({ approvalId }) {
      return approvedApprovals.has(approvalId);
    },
    grantApproval(approvalId) {
      approvedApprovals.add(approvalId);
    },
    async saveOutboundDelivery(delivery) {
      const row = {
        id: randomUUID(), ...delivery, status: 'delivered', createdAt: new Date().toISOString(),
      };
      outboundDeliveries.push(row);
      return row;
    },
    async lookupContact({ tenantId, email, phone, accountId }) {
      return contacts.find((contact) => contact.tenantId === tenantId && (
        (email && contact.email === email)
        || (phone && contact.phone === phone)
        || (accountId && contact.accountId === accountId)
      )) || null;
    },
    async createTicket(ticket) {
      const row = {
        id: randomUUID(), ...ticket, status: 'open', createdAt: new Date().toISOString(),
      };
      tickets.push(row);
      return row;
    },
    async scheduleCallback(callback) {
      const row = {
        id: randomUUID(), ...callback, status: 'scheduled', createdAt: new Date().toISOString(),
      };
      callbacks.push(row);
      return row;
    },
    async writeDisposition(disposition) {
      const existing = dispositions.find((row) => (
        row.tenantId === disposition.tenantId && row.callId === disposition.callId
      ));
      if (existing) {
        Object.assign(existing, disposition);
        return existing;
      }
      const row = { id: randomUUID(), ...disposition, createdAt: new Date().toISOString() };
      dispositions.push(row);
      return row;
    },
  };
}

export function createPostgresStore({ pool } = {}) {
  if (!pool) throw new Error('pool is required');
  return {
    async verifyApproval({ approvalId, tenantId, tool }) {
      const { rows } = await pool.query(
        'SELECT ai_approval_verify($1,$2,$3) AS ok', [approvalId, tenantId, tool],
      );
      return Boolean(rows[0]?.ok);
    },
    async saveOutboundDelivery({ tenantId, messageId, channel, contactRef, body }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_outbound_deliveries (tenant_id, message_id, channel, contact_ref, body)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, tenant_id, message_id, channel, contact_ref, status, created_at`,
          [tenantId, messageId, channel, contactRef, body],
        );
        return rows[0];
      });
    },
    async lookupContact({ tenantId, email, phone, accountId }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, tenant_id, display_name, email, phone, account_id
             FROM crm_contacts
            WHERE tenant_id = $1
              AND (($2::text IS NOT NULL AND lower(email) = lower($2))
                OR ($3::text IS NOT NULL AND phone = $3)
                OR ($4::uuid IS NOT NULL AND account_id = $4))
            LIMIT 1`,
          [tenantId, email || null, phone || null, accountId || null],
        );
        return rows[0] || null;
      });
    },
    async createTicket({ tenantId, subject, body, priority, createdBy }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_tickets (tenant_id, subject, body, priority, created_by)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, tenant_id, subject, priority, status, created_at`,
          [tenantId, subject, body, priority, createdBy],
        );
        return rows[0];
      });
    },
    async scheduleCallback({ tenantId, contactRef, scheduledAt }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_callback_requests (tenant_id, contact_ref, scheduled_at)
           VALUES ($1,$2,$3::timestamptz)
           RETURNING id, tenant_id, contact_ref, scheduled_at, status, created_at`,
          [tenantId, contactRef, scheduledAt],
        );
        return rows[0];
      });
    },
    async writeDisposition({ tenantId, callId, sentiment, summary }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO cc_dispositions (tenant_id, call_id, sentiment, summary)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (tenant_id, call_id) DO UPDATE
             SET sentiment = EXCLUDED.sentiment, summary = EXCLUDED.summary
           RETURNING id, tenant_id, call_id, sentiment, summary, created_at`,
          [tenantId, callId, sentiment, summary],
        );
        return rows[0];
      });
    },
  };
}
