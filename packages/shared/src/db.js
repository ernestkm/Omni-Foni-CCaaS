import pg from 'pg';
import { requireUuid } from './validation.js';

export function createPool({ connectionString, max = 10, idleTimeoutMillis = 30_000 } = {}) {
  if (!connectionString) throw new Error('connectionString is required');
  return new pg.Pool({ connectionString, max, idleTimeoutMillis });
}

export async function withTenant(pool, tenantId, fn) {
  requireUuid(tenantId, 'tenantId');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function query(pool, text, params = []) {
  const result = await pool.query(text, params);
  return result.rows;
}

export async function closePool(pool) {
  if (pool) await pool.end();
}
