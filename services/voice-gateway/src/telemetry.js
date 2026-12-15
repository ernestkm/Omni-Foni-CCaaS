function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export function createTelemetry({ maxSamples = 1000 } = {}) {
  const stages = new Map();
  const counters = new Map();

  return {
    mark(stage, ms) {
      if (!Number.isFinite(ms) || ms < 0) return;
      const list = stages.get(stage) || [];
      list.push(ms);
      if (list.length > maxSamples) list.shift();
      stages.set(stage, list);
    },
    inc(name, value = 1) {
      counters.set(name, (counters.get(name) || 0) + value);
    },
    snapshot() {
      const out = {};
      for (const [stage, values] of stages) {
        const sorted = [...values].sort((a, b) => a - b);
        out[stage] = {
          count: sorted.length,
          p50: percentile(sorted, 50),
          p95: percentile(sorted, 95),
          max: sorted[sorted.length - 1] || 0,
        };
      }
      return { stages: out, counters: Object.fromEntries(counters) };
    },
  };
}
