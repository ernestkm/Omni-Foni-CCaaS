export async function runSweep({ routing, store, logger = () => {} } = {}) {
  if (!routing?.sweep) throw new Error('routing engine is required');
  const items = routing.sweep();
  for (const item of items) {
    try {
      await store?.saveWaitingItem?.(item);
    } catch (err) {
      logger('warn', 'sweep.persist_failed', { error: err });
    }
  }
  return items;
}
