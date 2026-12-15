import { requireUuid } from '@omni/shared';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function assertIdentifier(value, field) {
  if (!IDENTIFIER.test(String(value))) throw new Error(`${field} must be a SQL identifier`);
  return value;
}

// Credentials and encrypted secrets are deliberately excluded from exports.
export const EXPORT_TABLES = [
  { table: 'cc_messages', columns: ['id', 'channel', 'external_id', 'contact_ref', 'body', 'received_at', 'direction', 'delivery_status'] },
  { table: 'pbx_cdr', columns: ['id', 'call_id', 'domain_name', 'direction', 'caller_number', 'destination_number', 'started_at', 'duration_seconds', 'billsec_seconds', 'hangup_cause'] },
  { table: 'ai_call_summaries', columns: ['id', 'call_id', 'summary', 'sentiment', 'disposition', 'next_action', 'confidence', 'created_at'] },
  { table: 'ai_approvals', columns: ['id', 'tool', 'args', 'reason', 'risk', 'status', 'created_at', 'expires_at', 'decided_at', 'decided_by'] },
  { table: 'ai_documents', columns: ['id', 'title', 'source_uri', 'mime_type', 'checksum', 'status', 'chunk_count', 'created_at'] },
  { table: 'pbx_domains', columns: ['id', 'name', 'context', 'created_at'] },
  { table: 'pbx_extensions', columns: ['id', 'domain_id', 'extension', 'display_name', 'enabled', 'created_at'] },
  { table: 'cc_tickets', columns: ['id', 'subject', 'body', 'priority', 'status', 'created_at'] },
  { table: 'cc_callback_requests', columns: ['id', 'contact_ref', 'scheduled_at', 'status', 'created_at'] },
  { table: 'cc_dispositions', columns: ['id', 'call_id', 'sentiment', 'summary', 'created_at'] },
  { table: 'crm_contacts', columns: ['id', 'display_name', 'email', 'phone', 'account_id', 'created_at'] },
  { table: 'cc_queues', columns: ['id', 'name', 'channel', 'strategy', 'created_at'] },
  { table: 'cc_agents', columns: ['id', 'name', 'skills', 'channels', 'capacity', 'status', 'updated_at'] },
];

// Ordered so child rows go before their parents.
export const DELETE_TABLES = [
  'ai_knowledge_chunks', 'ai_documents', 'ai_approvals', 'ai_call_summaries', 'pbx_cdr',
  'pbx_voicemail_boxes', 'pbx_ivr_options', 'pbx_ivr_menus', 'pbx_ring_group_members',
  'pbx_ring_groups', 'pbx_extensions', 'pbx_domains', 'cc_outbound_deliveries',
  'cc_reservations', 'cc_waiting_items', 'cc_messages', 'cc_tickets',
  'cc_callback_requests', 'cc_dispositions', 'crm_contacts', 'cc_queues', 'cc_agents',
];

// Retained for legal, billing, or security obligations. Account closure and
// audit retention are separate, documented processes.
export const RETAINED_TABLES = [
  'tenants', 'api_tokens', 'audit_events', 'cc_audit', 'ai_audit_chain',
];

export function exportQuery(spec) {
  assertIdentifier(spec.table, 'table');
  for (const column of spec.columns) assertIdentifier(column, 'column');
  return `SELECT ${spec.columns.join(', ')} FROM ${spec.table} WHERE tenant_id = $1`;
}

export async function exportTenant({ client, tenantId, tables = EXPORT_TABLES } = {}) {
  if (!client?.query) throw new Error('a database client is required');
  requireUuid(tenantId, 'tenantId');
  const result = {
    tenantId, exportedAt: new Date().toISOString(), retainedCollections: RETAINED_TABLES, tables: {},
  };
  for (const spec of tables) {
    const { rows } = await client.query(exportQuery(spec), [tenantId]);
    result.tables[spec.table] = rows;
  }
  return result;
}

export async function deleteTenant({
  client, tenantId, tables = DELETE_TABLES, dryRun = true,
} = {}) {
  if (!client?.query) throw new Error('a database client is required');
  requireUuid(tenantId, 'tenantId');
  const results = [];
  for (const table of tables) {
    assertIdentifier(table, 'table');
    const counted = await client.query(
      `SELECT count(*)::int AS count FROM ${table} WHERE tenant_id = $1`, [tenantId],
    );
    const eligible = Number(counted.rows?.[0]?.count) || 0;
    let deleted = 0;
    if (!dryRun && eligible > 0) {
      const removed = await client.query(
        `DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId],
      );
      deleted = Number(removed.rowCount) || 0;
    }
    results.push({ table, eligible, deleted });
  }
  return results;
}
