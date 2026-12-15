import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPolicies, buildPolicyQuery, pruneRecordings, retentionCutoff,
} from './retention.js';

const NOW = Date.parse('2026-12-15T12:00:00Z');

test('cutoffs and policy SQL are deterministic', () => {
  assert.equal(retentionCutoff(NOW, 30).toISOString(), '2026-11-15T12:00:00.000Z');
  const query = buildPolicyQuery({
    table: 'pbx_cdr', column: 'created_at', days: 365,
  }, NOW);
  assert.match(query.countSql, /FROM pbx_cdr WHERE created_at < \$1/);
  assert.match(query.deleteSql, /^DELETE FROM pbx_cdr/);
  assert.equal(query.params[0].toISOString(), '2025-12-15T12:00:00.000Z');
  assert.throws(() => buildPolicyQuery({
    table: 'pbx_cdr; drop table tenants', column: 'created_at', days: 1,
  }, NOW), /identifier/);
});

test('dry run counts without deleting, apply deletes', async () => {
  const queries = [];
  const client = {
    async query(sql) {
      queries.push(sql);
      if (sql.startsWith('SELECT')) return { rows: [{ count: 4 }] };
      return { rowCount: 4 };
    },
  };
  const policies = [{ name: 'cdr', table: 'pbx_cdr', column: 'created_at', days: 30 }];
  const dry = await applyPolicies({ client, policies, dryRun: true, nowMs: NOW });
  assert.deepEqual(dry, [{ policy: 'cdr', table: 'pbx_cdr', eligible: 4, deleted: 0 }]);
  assert.equal(queries.some((sql) => sql.startsWith('DELETE')), false);

  const applied = await applyPolicies({ client, policies, dryRun: false, nowMs: NOW });
  assert.deepEqual(applied, [{ policy: 'cdr', table: 'pbx_cdr', eligible: 4, deleted: 4 }]);
  assert.equal(queries.some((sql) => sql.startsWith('DELETE')), true);
});

test('recordings older than the cutoff are pruned only on apply', async () => {
  const deleted = [];
  const files = {
    '/rec/old.wav': { isFile: () => true, mtimeMs: NOW - 10 * 86_400_000, size: 100 },
    '/rec/new.wav': { isFile: () => true, mtimeMs: NOW, size: 200 },
    '/rec/notes.txt': { isFile: () => true, mtimeMs: NOW - 10 * 86_400_000, size: 300 },
  };
  const fsImpl = {
    readdir: async () => ['old.wav', 'new.wav', 'notes.txt'],
    stat: async (path) => files[path],
    unlink: async (path) => { deleted.push(path); },
  };
  const cutoffMs = NOW - 5 * 86_400_000;
  const dry = await pruneRecordings({ dir: '/rec', cutoffMs, fsImpl });
  assert.deepEqual(dry, { files: 1, bytes: 100 });
  assert.deepEqual(deleted, []);
  const applied = await pruneRecordings({ dir: '/rec', cutoffMs, apply: true, fsImpl });
  assert.deepEqual(applied, { files: 1, bytes: 100 });
  assert.deepEqual(deleted, ['/rec/old.wav']);
});

test('a missing recordings directory is not an error', async () => {
  const result = await pruneRecordings({
    dir: '/missing',
    cutoffMs: NOW,
    fsImpl: {
      readdir: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
      stat: async () => null,
      unlink: async () => {},
    },
  });
  assert.deepEqual(result, { files: 0, bytes: 0 });
});
