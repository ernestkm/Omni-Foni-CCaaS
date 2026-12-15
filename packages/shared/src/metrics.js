function labelString(labels) {
  const entries = Object.entries(labels || {}).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return '';
  return `{${entries.map(([key, value]) => `${key}="${String(value).replace(/["\\\n]/g, '_')}"`).join(',')}}`;
}

export function createMetrics({ prefix = 'omni' } = {}) {
  const counters = new Map();
  const summaries = new Map();

  return {
    inc(name, labels = {}, value = 1) {
      const key = `${name}${labelString(labels)}`;
      counters.set(key, (counters.get(key) || 0) + value);
    },
    observe(name, labels = {}, value) {
      const key = `${name}${labelString(labels)}`;
      const current = summaries.get(key) || { count: 0, sum: 0, max: 0 };
      current.count += 1;
      current.sum += value;
      current.max = Math.max(current.max, value);
      summaries.set(key, current);
    },
    render() {
      const lines = [];
      for (const [key, value] of counters) lines.push(`${prefix}_${key} ${value}`);
      for (const [key, value] of summaries) {
        lines.push(`${prefix}_${key}_count ${value.count}`);
        lines.push(`${prefix}_${key}_sum ${value.sum}`);
        lines.push(`${prefix}_${key}_max ${value.max}`);
      }
      return `${lines.join('\n')}\n`;
    },
    snapshot() {
      return {
        counters: Object.fromEntries(counters),
        summaries: Object.fromEntries(summaries),
      };
    },
  };
}
