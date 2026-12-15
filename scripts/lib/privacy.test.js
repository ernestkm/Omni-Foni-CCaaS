import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DELETE_TABLES, EXPORT_TABLES, deleteTenant, exportQuery, exportTenant,
} from './privacy.js';

const TENANT = '11111111-1111-1111-1111-111111111111';

test('exports exclude credentials and encrypted secrets', () => {
  const queries = EXPORT_TABLES.map(exportQuery).join('\n');
  assert.equal(queries.includes('a1_hash'), false);
  assert.equal(queries.includes('pin_encrypted'), false);
  assert.equal(queries.includes('api_tokens'), false);
  assert.match(exportQuery({ table: 'pbx_extensions', columns: ['id', 'extension'] }), /FROM pbx_extensions/);
  assert.throws(() => exportQuery({ table: 'pbx_extensions; drop table tenants', columns: ['id'] }), /identifier/);
  assert.throws(() => exportQuery({ table: 'pbx_extensions', columns: ['id from x;'] }), /identifier/);
});

test('export is tenant-scoped and returns every section', async () => {
  const seen = [];
  const client = {
    async query(sql, params) {
      seen.push({ sql, params });
      return { rows: [{ id: 'row' }] };
    },
  };
  const result = await exportTenant({ client, tenantId: TENANT });
  assert.equal(Object.keys(result.tables).length, EXPORT_TABLES.length);
  assert.equal(result.retainedCollections.includes('ai_audit_chain'), true);
  assert.ok(seen.every((entry) => entry.params[0] === TENANT));
  await assert.rejects(() => exportTenant({ client, tenantId: 'bad' }), /tenantId/);
});

test('delete is dry-run by default and applies in child-first order', async () => {
  const queries = [];
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.startsWith('SELECT')) return { rows: [{ count: 2 }] };
      return { rowCount: 2 };
    },
  };
  const dry = await deleteTenant({ client, tenantId: TENANT });
  assert.equal(dry.length, DELETE_TABLES.length);
  assert.ok(dry.every((row) => row.eligible === 2 && row.deleted === 0));
  assert.equal(queries.some((entry) => entry.sql.startsWith('DELETE')), false);

  const applied = await deleteTenant({ client, tenantId: TENANT, dryRun: false });
  assert.ok(applied.every((row) => row.deleted === 2));
  const deletes = queries.filter((entry) => entry.sql.startsWith('DELETE'));
  assert.equal(deletes.length, DELETE_TABLES.length);
  assert.ok(deletes[0].sql.includes(DELETE_TABLES[0]));
  assert.ok(deletes.every((entry) => entry.params[0] === TENANT));
});
