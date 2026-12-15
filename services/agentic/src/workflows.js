export function summarizeFlows(nodes = []) {
  const tabs = new Map();
  for (const node of nodes) {
    if (node?.type === 'tab') {
      tabs.set(node.id, { id: node.id, label: node.label || 'Flow', nodes: 0, types: {} });
    }
  }
  for (const node of nodes) {
    if (!node || node.type === 'tab') continue;
    const tab = tabs.get(node.z);
    if (!tab) continue;
    tab.nodes += 1;
    const type = String(node.type || 'unknown').slice(0, 40);
    tab.types[type] = (tab.types[type] || 0) + 1;
  }
  return [...tabs.values()].map((tab) => ({
    ...tab,
    types: Object.entries(tab.types)
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count),
  }));
}

export async function fetchWorkflowSummary({
  url, fetchImpl = globalThis.fetch, timeoutMs = 3000,
} = {}) {
  if (!url) return { available: false, flows: [] };
  const base = String(url).replace(/\/$/, '');
  try {
    const res = await fetchImpl(`${base}/flows`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { available: false, status: res.status, flows: [] };
    const nodes = await res.json();
    return { available: true, flows: summarizeFlows(Array.isArray(nodes) ? nodes : []) };
  } catch (err) {
    return { available: false, error: String(err.name || 'error'), flows: [] };
  }
}
