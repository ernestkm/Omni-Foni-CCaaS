import { createHash } from 'node:crypto';

function canonical(value) {
  if (value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hashEntry(entry) {
  return createHash('sha256').update(canonical(entry)).digest('hex');
}

export function createAuditChain({ now = Date.now } = {}) {
  let last = '0'.repeat(64);
  let seq = 0;
  const records = [];

  return {
    append(record = {}) {
      seq += 1;
      const entry = { ...record, seq, at: now(), prev: last };
      const hash = hashEntry(entry);
      const stored = { ...entry, hash };
      last = hash;
      records.push(stored);
      return stored;
    },
    verify(entries = records) {
      let prev = '0'.repeat(64);
      for (const entry of entries) {
        if (entry.prev !== prev) return false;
        const { hash, ...rest } = entry;
        if (hashEntry(rest) !== hash) return false;
        prev = hash;
      }
      return true;
    },
    get records() { return [...records]; },
    get lastHash() { return last; },
  };
}
