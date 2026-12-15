export function createWallboard({ routing, now = Date.now } = {}) {
  const clients = new Set();

  function snapshot() {
    const state = routing.snapshot();
    const waiting = state.queues.reduce((sum, queue) => sum + queue.waiting, 0);
    const available = state.agents.filter((agent) => agent.status === 'available').length;
    const busy = state.agents.filter((agent) => agent.status === 'busy').length;
    return {
      at: now(),
      waiting,
      available_agents: available,
      busy_agents: busy,
      reservations: state.reservations.length,
      callbacks: state.callbacks.length,
      queues: state.queues.map((queue) => ({
        id: queue.id, name: queue.name, waiting: queue.waiting, strategy: queue.strategy,
      })),
      sla_alerts: state.sla_breaches || 0,
    };
  }

  function frame(event) {
    return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
  }

  return {
    snapshot,
    subscribe(res) {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
      clients.add(res);
      res.on('close', () => clients.delete(res));
    },
    publish(event) {
      const payload = frame(event);
      for (const res of clients) {
        try { res.write(payload); } catch { clients.delete(res); }
      }
    },
    metricsText() {
      const state = snapshot();
      return [
        `omni_contact_waiting ${state.waiting}`,
        `omni_contact_available_agents ${state.available_agents}`,
        `omni_contact_busy_agents ${state.busy_agents}`,
        `omni_contact_reservations ${state.reservations}`,
        `omni_contact_callbacks ${state.callbacks}`,
        '',
      ].join('\n');
    },
    get clientCount() { return clients.size; },
  };
}
