import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHashChain } from '../../services/agentic/src/audit.js';
import { verifyRows } from './audit.js';

const TENANT = '11111111-1111-1111-1111-111111111111';

function rowsFor(count = 3) {
  const chain = createHashChain();
  return Array.from({ length: count }, (_, index) => {
    const entry = chain.append({ tenantId: TENANT, action: `action-${index}` });
    const { hash, ...body } = entry;
    return { seq: index + 1, payload: body, entry_hash: hash };
  });
}

test('a complete chain verifies and returns its last hash', () => {
  const rows = rowsFor();
  const result = verifyRows(rows);
  assert.equal(result.ok, true);
  assert.equal(result.count, 3);
  assert.equal(result.lastHash, rows.at(-1).entry_hash);
});

test('tampering is detected', () => {
  const rows = rowsFor();
  rows[1].payload.action = 'tampered';
  const result = verifyRows(rows);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'entry hash mismatch');
});

test('reordering or truncation breaks the previous-hash link', () => {
  const rows = rowsFor();
  const reordered = [rows[1], rows[0], rows[2]];
  assert.equal(verifyRows(reordered).ok, false);
  assert.equal(verifyRows([rows[0], rows[2]]).ok, false);
});

test('an empty chain is valid', () => {
  assert.deepEqual(verifyRows([]), { ok: true, count: 0, lastHash: '0'.repeat(64) });
});
