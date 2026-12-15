import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function assertIdentifier(value, field) {
  if (!IDENTIFIER.test(String(value))) throw new Error(`${field} must be a SQL identifier`);
  return value;
}

export function retentionCutoff(nowMs, days) {
  if (!Number.isInteger(days) || days < 0) throw new Error('days must be a non-negative integer');
  return new Date(nowMs - days * 86_400_000);
}

export function buildPolicyQuery(policy, nowMs = Date.now()) {
  const table = assertIdentifier(policy.table, 'table');
  const column = assertIdentifier(policy.column, 'column');
  const cutoff = retentionCutoff(nowMs, policy.days);
  const clause = `${column} < $1${policy.where ? ` AND (${policy.where})` : ''}`;
  return {
    cutoff,
    params: [cutoff],
    countSql: `SELECT count(*)::int AS count FROM ${table} WHERE ${clause}`,
    deleteSql: `DELETE FROM ${table} WHERE ${clause}`,
  };
}

export async function applyPolicies({
  client, policies, dryRun = true, nowMs = Date.now(), onPolicy,
} = {}) {
  if (!client?.query) throw new Error('a database client is required');
  if (!Array.isArray(policies)) throw new Error('policies must be an array');
  const results = [];
  for (const policy of policies) {
    const { countSql, deleteSql, params } = buildPolicyQuery(policy, nowMs);
    const counted = await client.query(countSql, params);
    const eligible = Number(counted.rows?.[0]?.count) || 0;
    let deleted = 0;
    if (!dryRun && eligible > 0) {
      const removed = await client.query(deleteSql, params);
      deleted = Number(removed.rowCount) || 0;
    }
    const result = {
      policy: policy.name || policy.table, table: policy.table, eligible, deleted,
    };
    results.push(result);
    onPolicy?.(result);
  }
  return results;
}

export async function pruneRecordings({
  dir, cutoffMs, apply = false, fsImpl = { readdir, stat, unlink },
} = {}) {
  if (typeof dir !== 'string' || dir.length === 0) throw new Error('recordings dir is required');
  if (!Number.isFinite(cutoffMs)) throw new Error('cutoffMs is required');
  let names;
  try {
    names = await fsImpl.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return { files: 0, bytes: 0 };
    throw err;
  }
  let files = 0;
  let bytes = 0;
  for (const name of names) {
    if (!name.endsWith('.wav')) continue;
    const path = join(dir, name);
    const info = await fsImpl.stat(path).catch(() => null);
    if (!info?.isFile() || info.mtimeMs >= cutoffMs) continue;
    files += 1;
    bytes += info.size;
    if (apply) await fsImpl.unlink(path);
  }
  return { files, bytes };
}
