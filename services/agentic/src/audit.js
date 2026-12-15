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

export function createHashChain({ initial = '0'.repeat(64) } = {}) {
  let last = initial;
  return {
    append(record = {}) {
      const entry = { ...record, prev: last };
      const hash = hashEntry(entry);
      last = hash;
      return { ...entry, hash };
    },
    verify(entries) {
      let prev = initial;
      for (const entry of entries) {
        if (entry.prev !== prev) return false;
        const { hash, ...rest } = entry;
        if (hashEntry(rest) !== hash) return false;
        prev = hash;
      }
      return true;
    },
    get lastHash() { return last; },
  };
}

export function createAuditChain({ now = Date.now } = {}) {
  let seq = 0;
  const records = [];
  const chain = createHashChain();

  return {
    append(record = {}) {
      seq += 1;
      const entry = chain.append({ ...record, seq, at: now() });
      records.push(entry);
      return entry;
    },
    verify(entries = records) {
      return createHashChain().verify(entries);
    },
    get records() { return [...records]; },
    get lastHash() { return chain.lastHash; },
  };
}
