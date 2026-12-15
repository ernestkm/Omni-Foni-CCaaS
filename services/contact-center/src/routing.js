import { randomUUID } from 'node:crypto';
import { ValidationError, requireEnum, requireUuid } from '@omni/shared';

const STRATEGIES = ['round_robin', 'longest_idle', 'skill'];
const AGENT_STATUS = ['available', 'busy', 'away', 'offline'];

export function createRoutingEngine({
  now = Date.now,
  slaByPriority = { 1: 60_000, 5: 300_000, 10: 900_000 },
  maxQueueDepth = 1000,
} = {}) {
  const agents = new Map();
  const queues = new Map();
  const waiting = new Map();
  const reservations = new Map();
  const callbacks = new Map();
  const listeners = new Set();
  let roundRobinCursor = 0;
  let slaBreaches = 0;

  function emit(type, data) {
    const event = { type, at: now(), data };
    for (const listener of listeners) listener(event);
    return event;
  }

  function slaFor(priority) {
    return slaByPriority[priority] ?? slaByPriority.default ?? 300_000;
  }

  function eligibleAgents(item) {
    return [...agents.values()].filter((agent) => (
      agent.tenantId === item.tenantId
      && agent.status === 'available'
      && agent.load < agent.capacity
      && agent.channels.includes(item.channel)
      && item.requiredSkills.every((skill) => agent.skills.includes(skill))
    ));
  }

  function pickAgent(item) {
    const candidates = eligibleAgents(item);
    if (candidates.length === 0) return null;
    const strategy = queues.get(item.queueId)?.strategy || 'longest_idle';
    if (strategy === 'round_robin') {
      const ordered = candidates.sort((a, b) => a.id.localeCompare(b.id));
      const picked = ordered[roundRobinCursor % ordered.length];
      roundRobinCursor += 1;
      return picked;
    }
    if (strategy === 'skill') {
      return candidates.sort((a, b) => (
        b.skills.filter((skill) => item.skills.includes(skill)).length
        - a.skills.filter((skill) => item.skills.includes(skill)).length
        || a.load - b.load
        || a.lastAssignedAt - b.lastAssignedAt
      ))[0];
    }
    return candidates.sort((a, b) => a.lastAssignedAt - b.lastAssignedAt || a.load - b.load)[0];
  }

  function release(reservationId, reason = 'released', { tenantId } = {}) {
    requireUuid(reservationId, 'reservationId');
    const reservation = reservations.get(reservationId);
    if (!reservation) throw new ValidationError('reservation not found', 404);
    if (tenantId && reservation.tenantId !== tenantId) {
      throw new ValidationError('reservation not found', 404);
    }
    reservations.delete(reservationId);
    const agent = agents.get(reservation.agentId);
    if (agent) {
      agent.load = Math.max(0, agent.load - 1);
      if (agent.status === 'busy' && agent.load < agent.capacity) agent.status = 'available';
    }
    emit('queue.reservation_released', { reservationId, reason });
    return { released: reservationId };
  }

  const engine = {
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    registerQueue({
      id, tenantId, name, channel = 'chat', skills = [], requiredSkills = [],
      strategy = 'longest_idle', maxWaitMs = 300_000, overflowQueue = null,
    }) {
      requireUuid(id, 'queue id');
      requireUuid(tenantId, 'tenantId');
      requireEnum(strategy, 'strategy', STRATEGIES);
      const queue = {
        id, tenantId, name: name || id, channel,
        skills: [...new Set(skills)],
        requiredSkills: [...new Set(requiredSkills)],
        strategy, maxWaitMs, overflowQueue,
      };
      queues.set(id, queue);
      if (!waiting.has(id)) waiting.set(id, []);
      return queue;
    },
    upsertAgent({
      id, tenantId, name = '', skills = [], channels = ['chat', 'voice'],
      capacity = 1, status = 'offline', sipExtension,
    }) {
      requireUuid(id, 'agent id');
      requireUuid(tenantId, 'tenantId');
      requireEnum(status, 'status', AGENT_STATUS);
      if (sipExtension !== undefined && sipExtension !== null && sipExtension !== ''
        && !/^[0-9*#]{1,20}$/.test(String(sipExtension))) {
        throw new ValidationError('sipExtension must be digits, * or #');
      }
      const existing = agents.get(id);
      const agent = {
        id,
        tenantId,
        name,
        skills: [...new Set(skills)],
        channels: [...new Set(channels)],
        capacity,
        status,
        load: existing?.load || 0,
        lastAssignedAt: existing?.lastAssignedAt || 0,
        sipExtension: sipExtension
          ? String(sipExtension) : (existing?.sipExtension || null),
      };
      agents.set(id, agent);
      return agent;
    },
    setAgentStatus(agentId, status, { tenantId } = {}) {
      requireUuid(agentId, 'agentId');
      requireEnum(status, 'status', AGENT_STATUS);
      const agent = agents.get(agentId);
      if (!agent || (tenantId && agent.tenantId !== tenantId)) {
        throw new ValidationError('agent not found', 404);
      }
      agent.status = status;
      emit('agent.status', { agentId, status });
      return agent;
    },
    enqueue({
      tenantId, queueId, channel, priority = 5, skills, requiredSkills,
      contactRef, callbackAllowed = false,
    }) {
      requireUuid(tenantId, 'tenantId');
      requireUuid(queueId, 'queueId');
      const queue = queues.get(queueId);
      if (!queue || queue.tenantId !== tenantId) throw new ValidationError('queue not found', 404);
      const list = waiting.get(queueId) || [];
      if (list.length >= maxQueueDepth) throw new ValidationError('queue is full', 429);
      const item = {
        id: randomUUID(),
        tenantId,
        queueId,
        channel: channel || queue.channel,
        priority,
        skills: [...new Set(skills ?? queue.skills)],
        requiredSkills: [...new Set(requiredSkills ?? queue.requiredSkills)],
        enqueuedAt: now(),
        slaDueAt: now() + slaFor(priority),
        attempts: 0,
        contactRef: contactRef ? String(contactRef).slice(0, 200) : null,
        callbackAllowed,
        slaBreached: false,
      };
      list.push(item);
      list.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
      waiting.set(queueId, list);
      emit('queue.joined', { itemId: item.id, queueId, priority });
      return item;
    },
    listWaiting(queueId, { tenantId } = {}) {
      requireUuid(queueId, 'queueId');
      const queue = queues.get(queueId);
      if (!queue || (tenantId && queue.tenantId !== tenantId)) return [];
      return (waiting.get(queueId) || []).map((item) => ({ ...item }));
    },
    dequeue(queueId, { tenantId } = {}) {
      requireUuid(queueId, 'queueId');
      const queue = queues.get(queueId);
      if (!queue || (tenantId && queue.tenantId !== tenantId)) return null;
      const list = waiting.get(queueId) || [];
      for (let index = 0; index < list.length; index += 1) {
        const item = list[index];
        const agent = pickAgent(item);
        if (!agent) continue;
        list.splice(index, 1);
        agent.load += 1;
        agent.lastAssignedAt = now();
        item.attempts += 1;
        if (agent.load >= agent.capacity) agent.status = 'busy';
        const reservation = {
          id: randomUUID(),
          itemId: item.id,
          agentId: agent.id,
          tenantId: item.tenantId,
          queueId,
          createdAt: now(),
        };
        reservations.set(reservation.id, reservation);
        emit('queue.agent_reserved', {
          reservationId: reservation.id, agentId: agent.id, itemId: item.id,
        });
        return { reservation, item, agent };
      }
      return null;
    },
    release,
    complete: (reservationId, options) => release(reservationId, 'completed', options),
    sweep() {
      const handled = [];
      for (const [queueId, list] of waiting) {
        const queue = queues.get(queueId);
        for (const item of [...list]) {
          if (item.slaBreached || now() < item.slaDueAt) continue;
          const overflowId = queue?.overflowQueue;
          const overflow = overflowId && overflowId !== queueId ? queues.get(overflowId) : null;
          if (overflow && overflow.tenantId === item.tenantId) {
            const index = list.indexOf(item);
            if (index >= 0) list.splice(index, 1);
            item.queueId = overflow.id;
            item.slaDueAt = now() + slaFor(item.priority);
            item.slaBreached = false;
            item.overflowedAt = now();
            const target = waiting.get(overflow.id) || [];
            target.push(item);
            target.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
            waiting.set(overflow.id, target);
            emit('queue.overflowed', { itemId: item.id, from: queueId, to: overflow.id });
          } else {
            item.slaBreached = true;
            slaBreaches += 1;
            emit('queue.sla_breach', {
              itemId: item.id, queueId, waitMs: now() - item.enqueuedAt,
            });
          }
          handled.push(item);
        }
      }
      return handled;
    },
    requestCallback({ itemId, contactRef, scheduledAt }) {
      requireUuid(itemId, 'itemId');
      const item = [...waiting.values()].flat().find((candidate) => candidate.id === itemId);
      if (!item) throw new ValidationError('queue item not found', 404);
      if (!item.callbackAllowed) throw new ValidationError('callback not allowed for this item', 409);
      const id = randomUUID();
      callbacks.set(id, {
        id, itemId, tenantId: item.tenantId, queueId: item.queueId,
        contactRef: String(contactRef).slice(0, 200),
        scheduledAt: scheduledAt || now() + 60_000,
        createdAt: now(),
      });
      emit('queue.callback_scheduled', { callbackId: id, itemId });
      return callbacks.get(id);
    },
    restore({
      waiting: items = [], reservations: rows = [], callbacks: callbackRows = [],
    } = {}) {
      for (const item of items) {
        const list = waiting.get(item.queueId) || [];
        if (!list.some((row) => row.id === item.id)) list.push(item);
        list.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
        waiting.set(item.queueId, list);
      }
      for (const reservation of rows) reservations.set(reservation.id, reservation);
      for (const callback of callbackRows) callbacks.set(callback.id, callback);
      for (const agent of agents.values()) agent.load = 0;
      for (const reservation of rows) {
        const agent = agents.get(reservation.agentId);
        if (agent) agent.load += 1;
      }
      return {
        waiting: items.length, reservations: rows.length, callbacks: callbackRows.length,
      };
    },
    cancelCallback(callbackId, { tenantId } = {}) {
      requireUuid(callbackId, 'callbackId');
      const callback = callbacks.get(callbackId);
      if (!callback || (tenantId && callback.tenantId !== tenantId)) {
        throw new ValidationError('callback not found', 404);
      }
      callbacks.delete(callbackId);
      emit('queue.callback_cancelled', { callbackId });
      return callback;
    },
    snapshot() {
      return {
        queues: [...queues.values()].map((queue) => ({
          ...queue, waiting: (waiting.get(queue.id) || []).length,
        })),
        agents: [...agents.values()],
        reservations: [...reservations.values()],
        callbacks: [...callbacks.values()],
        sla_breaches: slaBreaches,
      };
    },
  };
  return engine;
}
