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
      sipExtension: pick(row, 'sip_extension', 'sipExtension'),
    });
    agent.load = Number(row.load) || 0;
    agent.lastAssignedAt = Number(pick(row, 'last_assigned_at', 'lastAssignedAt')) || 0;
    agents += 1;
  }

  const waiting = (snapshot?.waiting || []).map((row) => ({
    id: row.id,
    tenantId: pick(row, 'tenant_id', 'tenantId'),
    queueId: pick(row, 'queue_id', 'queueId'),
    channel: row.channel,
    priority: row.priority,
    skills: row.skills || [],
    requiredSkills: pick(row, 'required_skills', 'requiredSkills') || [],
    enqueuedAt: Number(pick(row, 'enqueued_at', 'enqueuedAt')),
    slaDueAt: Number(pick(row, 'sla_due_at', 'slaDueAt')),
    attempts: Number(row.attempts) || 0,
    contactRef: pick(row, 'contact_ref', 'contactRef'),
    callbackAllowed: Boolean(pick(row, 'callback_allowed', 'callbackAllowed')),
    slaBreached: Boolean(pick(row, 'sla_breached', 'slaBreached')),
  }));
  const reservations = (snapshot?.reservations || []).map((row) => ({
    id: row.id,
    tenantId: pick(row, 'tenant_id', 'tenantId'),
    itemId: pick(row, 'item_id', 'itemId'),
    agentId: pick(row, 'agent_id', 'agentId'),
    queueId: pick(row, 'queue_id', 'queueId'),
    createdAt: Number(pick(row, 'created_at', 'createdAt')),
    status: row.status || 'active',
  }));
  const callbackRows = (snapshot?.callbacks || []).map((row) => ({
    id: row.id,
    tenantId: pick(row, 'tenant_id', 'tenantId'),
    itemId: pick(row, 'item_id', 'itemId'),
    queueId: pick(row, 'queue_id', 'queueId'),
    contactRef: pick(row, 'contact_ref', 'contactRef'),
    scheduledAt: Number(pick(row, 'scheduled_at', 'scheduledAt')),
    createdAt: Number(pick(row, 'created_at', 'createdAt')),
    status: row.status || 'scheduled',
  }));
  const runtime = routing.restore
    ? routing.restore({ waiting, reservations, callbacks: callbackRows })
    : { waiting: 0, reservations: 0, callbacks: 0 };

  return {
    queues,
    agents,
    waiting: runtime.waiting,
    reservations: runtime.reservations,
    callbacks: runtime.callbacks,
  };
}
