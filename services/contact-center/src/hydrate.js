const pick = (row, snake, camel) => row[snake] ?? row[camel];

export function hydrateRouting({ routing, snapshot } = {}) {
  if (!routing) throw new Error('routing engine is required');
  let queues = 0;
  let agents = 0;

  for (const row of snapshot?.queues || []) {
    routing.registerQueue({
      id: row.id,
      tenantId: pick(row, 'tenant_id', 'tenantId'),
      name: row.name,
      channel: row.channel,
      skills: row.skills || [],
      requiredSkills: pick(row, 'required_skills', 'requiredSkills') || [],
      strategy: row.strategy,
      maxWaitMs: pick(row, 'max_wait_ms', 'maxWaitMs'),
      overflowQueue: pick(row, 'overflow_queue', 'overflowQueue'),
    });
    queues += 1;
  }

  for (const row of snapshot?.agents || []) {
    const agent = routing.upsertAgent({
      id: row.id,
      tenantId: pick(row, 'tenant_id', 'tenantId'),
      name: row.name || '',
      skills: row.skills || [],
      channels: row.channels || [],
      capacity: row.capacity || 1,
      status: row.status || 'offline',
    });
    agent.load = Number(row.load) || 0;
    agent.lastAssignedAt = Number(pick(row, 'last_assigned_at', 'lastAssignedAt')) || 0;
    agents += 1;
  }

  return { queues, agents };
}
