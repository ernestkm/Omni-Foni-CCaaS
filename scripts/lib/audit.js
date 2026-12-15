import { hashEntry } from '../../services/agentic/src/audit.js';

export function verifyRows(rows = []) {
  let prev = '0'.repeat(64);
  let index = 0;
  for (const row of rows) {
    index += 1;
    const body = row.payload;
    if (!body || body.prev !== prev) {
      return { ok: false, reason: 'previous hash mismatch', seq: row.seq ?? index };
    }
    if (hashEntry(body) !== row.entry_hash) {
      return { ok: false, reason: 'entry hash mismatch', seq: row.seq ?? index };
    }
    prev = row.entry_hash;
  }
  return { ok: true, count: index, lastHash: prev };
}
