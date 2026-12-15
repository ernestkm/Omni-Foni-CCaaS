import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  ValidationError, createContextSigner, createLogger, createMetrics, createOidcVerifier,
  createPool, createRouter, createTenantResolver, readJson, requireAnyRole, requireEnum,
  requireString, requireUuid, sendError, sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { createRoutingEngine } from './routing.js';
import { createWallboard } from './wallboard.js';
import { createMemoryStore, createPostgresStore } from './store.js';
import { createIngest, assertWebhookSignature, buildOutboundReply } from './omnichannel.js';
import { createSupervisor } from './supervisor.js';
import { createWebhookDispatcher } from './webhooks.js';
import { createVoiceGatewayClient } from './voice-client.js';
import { createConnectorsClient } from './connectors-client.js';
import { hydrateRouting } from './hydrate.js';
import { runSweep } from './sweep.js';

function readRaw(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new ValidationError('body too large', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let json;
      try {
        json = raw ? JSON.parse(raw) : {};
      } catch {
        reject(new ValidationError('invalid JSON'));
        return;
      }
      resolve({ raw, json });
    });
    req.on('error', reject);
  });
}

export function createContactCenterServer({
  config = loadConfig(),
  logger = createLogger({ service: 'contact-center', level: config.logLevel }),
  metrics = createMetrics(),
  routing = createRoutingEngine(),
  wallboard = createWallboard({ routing }),
  store = createMemoryStore(),
  ingest = createIngest({ routing, store }),
  resolver,
  dispatchWebhook,
  supervisorFactory,
  voiceGateway,
  connectors,
} = {}) {
  const signer = createContextSigner(config.contextSecret);
  const verifier = config.oidc?.issuer && config.oidc?.jwksUrl
    ? createOidcVerifier(config.oidc) : null;
  const resolve = resolver || createTenantResolver({ signer, verifier });
  const router = createRouter();
  const unsubscribe = routing.on((event) => wallboard.publish(event));
  const voiceSigner = createContextSigner(config.voiceContextSecret || config.contextSecret);
  const voiceClient = voiceGateway || (config.voiceGatewayUrl
    ? createVoiceGatewayClient({ baseUrl: config.voiceGatewayUrl, signer: voiceSigner })
    : null);
  const connectorsClient = connectors || (config.connectorsUrl
    ? createConnectorsClient({ baseUrl: config.connectorsUrl, signer })
    : null);

  async function sendSupervisorCommand({ command, tenantId, actor }) {
    if (!config.supervisorCommandUrl) {
      throw new ValidationError('supervisor call control is not configured', 503);
    }
    const contextToken = signer.issue({ tenantId, subject: actor, roles: ['supervisor'] });
    const res = await fetch(config.supervisorCommandUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-omni-context': contextToken },
      body: JSON.stringify({ command }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new ValidationError('supervisor command failed', 502);
    return res.json();
  }

  const makeSupervisor = supervisorFactory || ((identity) => createSupervisor({
    callControl: {
      execute: (command) => sendSupervisorCommand({
        command, tenantId: identity.tenantId, actor: identity.subject,
      }),
    },
    audit: (record) => store.appendAudit(record),
    authorize: (actor, tenantId, permission) => (
      identity.tenantId === tenantId
      && (identity.roles.includes('admin')
        || (permission === 'supervisor' && identity.roles.includes('supervisor'))
        || (permission === 'supervisor.barge' && identity.roles.includes('supervisor'))))
    ,
  }));

  router.get('/healthz', async (req, res) => {
    sendJson(res, 200, { ok: true, service: 'contact-center' });
  });
  router.get('/metrics', async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(`${wallboard.metricsText()}${metrics.render()}`);
  });
  router.get('/wallboard/stream', async (req, res) => {
    await resolve(req);
    return wallboard.subscribe(res);
  });
  router.get('/wallboard/snapshot', async (req, res) => {
    await resolve(req);
    sendJson(res, 200, wallboard.snapshot());
  });
  router.get('/api/callbacks', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const callbacks = routing.snapshot().callbacks
      .filter((callback) => callback.tenantId === identity.tenantId);
    sendJson(res, 200, { callbacks });
  });
  router.post('/api/agents/presence', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req);
    const extension = requireString(body.extension, 'extension', { max: 20 });
    if (!/^[0-9*#]{1,20}$/.test(extension)) {
      throw new ValidationError('extension must be digits, * or #');
    }
    const status = requireEnum(body.status, 'status', ['available', 'busy', 'away', 'offline']);
    const agent = routing.snapshot().agents.find((row) => (
      row.tenantId === identity.tenantId && row.sipExtension === extension
    ));
    if (!agent) throw new ValidationError('agent not found for extension', 404);
    const updated = routing.setAgentStatus(agent.id, status, { tenantId: identity.tenantId });
    await store.saveAgent?.(updated);
    sendJson(res, 200, {
      id: updated.id, status: updated.status, sipExtension: updated.sipExtension,
    });
  });
  router.get('/api/audit', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    sendJson(res, 200, { entries: await store.listAudit(identity.tenantId) });
  });
  router.get('/api/messages', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const rows = await store.listMessages(identity.tenantId);
    sendJson(res, 200, {
      messages: rows.map((row) => ({
        id: row.id,
        channel: row.channel,
        externalId: row.externalId ?? row.external_id,
        contactRef: row.from ?? row.contact_ref,
        body: row.text ?? row.body,
        receivedAt: row.receivedAt ?? row.received_at,
        direction: row.direction ?? 'inbound',
        deliveryStatus: row.deliveryStatus ?? row.delivery_status ?? 'received',
      })),
    });
  });
  router.post('/api/messages/:id/reply', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req);
    const original = await store.getMessage({ tenantId: identity.tenantId, id: req.params.id });
    if (!original) throw new ValidationError('message not found', 404);
    const reply = buildOutboundReply(original, body.text);
    await store.saveMessage(reply);
    sendJson(res, 201, {
      message: {
        id: reply.id,
        channel: reply.channel,
        externalId: reply.externalId,
        body: reply.text,
        direction: reply.direction,
        deliveryStatus: reply.deliveryStatus,
        receivedAt: reply.receivedAt,
      },
    });
  });
  router.post('/api/calls/:callId/disposition', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!connectorsClient) throw new ValidationError('connectors unavailable', 503);
    const callId = requireUuid(req.params.callId, 'callId');
    const body = await readJson(req);
    const sentiment = requireEnum(body.sentiment, 'sentiment', [
      'positive', 'neutral', 'negative', 'mixed',
    ]);
    const summary = requireString(body.summary, 'summary', { min: 3, max: 1000 });
    const disposition = await connectorsClient.writeDisposition({
      tenantId: identity.tenantId,
      actor: identity.subject,
      callId,
      sentiment,
      summary,
    });
    sendJson(res, 200, { disposition });
  });
  router.get('/api/contacts/lookup', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!connectorsClient) throw new ValidationError('connectors unavailable', 503);
    const email = req.query.get('email') || undefined;
    const phone = req.query.get('phone') || undefined;
    const accountId = req.query.get('accountId') || undefined;
    if (!email && !phone && !accountId) {
      throw new ValidationError('one contact identifier is required');
    }
    const contact = await connectorsClient.lookup({
      tenantId: identity.tenantId,
      actor: identity.subject,
      email,
      phone,
      accountId,
    });
    if (!contact) throw new ValidationError('contact not found', 404);
    sendJson(res, 200, { contact });
  });
  router.post('/api/callbacks', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req);
    const scheduledAt = body.scheduledAt === undefined ? undefined : Number(body.scheduledAt);
    if (scheduledAt !== undefined && !Number.isFinite(scheduledAt)) {
      throw new ValidationError('scheduledAt must be epoch milliseconds');
    }
    const callback = routing.requestCallback({
      itemId: requireUuid(body.itemId, 'itemId'),
      contactRef: requireString(body.contactRef, 'contactRef', { max: 200 }),
      scheduledAt,
    });
    await store.saveCallback?.(callback);
    sendJson(res, 201, callback);
  });
  router.post('/api/callbacks/:id/cancel', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const callback = routing.cancelCallback(req.params.id, { tenantId: identity.tenantId });
    await store.closeCallback?.({
      tenantId: identity.tenantId, callbackId: req.params.id, status: 'cancelled',
    });
    sendJson(res, 200, callback);
  });
  router.get('/api/reports/summary', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const counts = await store.reportCounts(identity.tenantId);
    const state = routing.snapshot();
    const agentsByStatus = {};
    for (const agent of state.agents) {
      agentsByStatus[agent.status] = (agentsByStatus[agent.status] || 0) + 1;
    }
    sendJson(res, 200, {
      ...counts,
      queues: state.queues.length,
      waitingByQueue: state.queues.map((queue) => ({
        id: queue.id, name: queue.name, waiting: queue.waiting,
      })),
      reservations: state.reservations.length,
      callbacks: state.callbacks.length,
      agentsByStatus,
    });
  });
  router.get('/api/queues', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const queues = routing.snapshot().queues
      .filter((queue) => queue.tenantId === identity.tenantId);
    sendJson(res, 200, { queues });
  });
  router.get('/api/agents', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const agents = routing.snapshot().agents
      .filter((agent) => agent.tenantId === identity.tenantId);
    sendJson(res, 200, { agents });
  });
  router.get('/api/reservations', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const reservations = routing.snapshot().reservations
      .filter((reservation) => reservation.tenantId === identity.tenantId);
    sendJson(res, 200, { reservations });
  });
  router.get('/api/calls/active', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!voiceClient) throw new ValidationError('voice gateway unavailable', 503);
    sendJson(res, 200, await voiceClient.listActive({
      tenantId: identity.tenantId, actor: identity.subject,
    }));
  });
  router.post('/api/calls/:id/control', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!voiceClient) throw new ValidationError('voice gateway unavailable', 503);
    const body = await readJson(req);
    sendJson(res, 200, await voiceClient.control({
      tenantId: identity.tenantId,
      actor: identity.subject,
      callId: req.params.id,
      action: body.action,
      target: body.target,
      cause: body.cause,
      on: body.on,
    }));
  });
  router.get('/api/supervisor/calls', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!voiceClient) throw new ValidationError('voice gateway unavailable', 503);
    sendJson(res, 200, await voiceClient.listActive({
      tenantId: identity.tenantId, actor: identity.subject,
    }));
  });
  router.post('/api/supervisor/calls/:callId/supervise', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!voiceClient) throw new ValidationError('voice gateway unavailable', 503);
    const body = await readJson(req);
    if (typeof body.reason !== 'string' || body.reason.trim().length < 3) {
      throw new ValidationError('a reason of at least 3 characters is required');
    }
    const result = await voiceClient.supervise({
      tenantId: identity.tenantId,
      actor: identity.subject,
      callId: req.params.callId,
      supervisorCallId: body.supervisorCallId,
      mode: body.mode,
    });
    await store.appendAudit({
      tenantId: identity.tenantId,
      actor: identity.subject,
      action: `supervisor.${String(body.mode).slice(0, 20)}`,
      target: req.params.callId,
      reason: body.reason.trim().slice(0, 200),
      decision: 'allowed',
      payload: { supervisorCallId: body.supervisorCallId },
    });
    sendJson(res, 200, result);
  });
  router.post('/api/queues', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const queue = routing.registerQueue({ ...body, tenantId: identity.tenantId });
    await store.saveQueue?.(queue);
    sendJson(res, 201, queue);
  });
  router.get('/api/queues/:id/items', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, {
      items: routing.listWaiting(req.params.id, { tenantId: identity.tenantId }),
    });
  });
  router.post('/api/queues/:id/items', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req);
    const item = routing.enqueue({
      ...body, tenantId: identity.tenantId, queueId: req.params.id,
    });
    await store.saveWaitingItem?.(item);
    sendJson(res, 201, item);
  });
  router.post('/api/queues/:id/dequeue', async (req, res) => {
    const identity = await resolve(req);
    const result = routing.dequeue(req.params.id, { tenantId: identity.tenantId });
    if (!result) return sendJson(res, 204, {});
    await store.removeWaitingItem?.({ tenantId: identity.tenantId, itemId: result.item.id });
    await store.saveReservation?.(result.reservation);
    return sendJson(res, 200, result);
  });
  router.post('/api/reservations/:id/release', async (req, res) => {
    const identity = await resolve(req);
    const body = await readJson(req);
    const released = routing.release(req.params.id, body.reason, {
      tenantId: identity.tenantId,
    });
    await store.closeReservation?.({
      tenantId: identity.tenantId, reservationId: req.params.id, status: 'released',
    });
    sendJson(res, 200, released);
  });
  router.post('/api/agents', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const agent = routing.upsertAgent({ ...body, tenantId: identity.tenantId });
    await store.saveAgent?.(agent);
    sendJson(res, 201, agent);
  });
  router.post('/api/agents/:id/status', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req);
    const agent = routing.setAgentStatus(req.params.id, body.status, {
      tenantId: identity.tenantId,
    });
    await store.saveAgent?.(agent);
    sendJson(res, 200, agent);
  });
  router.post('/api/omnichannel/ingest', async (req, res) => {
    const { raw, json } = await readRaw(req);
    assertWebhookSignature({
      secret: config.ingestSecret,
      timestamp: req.headers['x-omni-timestamp'],
      signature: req.headers['x-omni-signature'],
      body: raw,
    });
    const result = await ingest.ingest(json, {
      queueId: json.queueId, priority: json.priority, skills: json.skills,
    });
    if (!result.duplicate && dispatchWebhook && config.webhook.crmUrl) {
      dispatchWebhook.send(config.webhook.crmUrl, {
        id: result.id, type: 'message.received', tenantId: json.tenantId,
      }).catch((err) => logger('warn', 'crm_webhook.failed', { error: err }));
    }
    sendJson(res, result.duplicate ? 200 : 201, result);
  });
  router.post('/api/supervisor/calls/:callId/action', async (req, res) => {
    const identity = await resolve(req);
    const body = await readJson(req);
    const supervisor = makeSupervisor(identity);
    const result = await supervisor.act({
      actor: identity.subject,
      tenantId: identity.tenantId,
      targetTenantId: body.targetTenantId || identity.tenantId,
      callId: req.params.callId,
      supervisorEndpointId: body.supervisorEndpointId,
      action: body.action,
      reason: body.reason,
    });
    sendJson(res, 200, result);
  });

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await router.dispatch(req, res);
      if (!handled) sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      logger('error', 'request.failed', { method: req.method, path: req.url, error: err });
      sendError(res, err);
    }
  });

  return {
    server, router, routing, wallboard, store, metrics,
    start(port = config.port) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, config.bindHost || '0.0.0.0', () => resolve({
          server, port: server.address().port,
          close: () => new Promise((done) => { unsubscribe(); server.close(done); }),
        }));
      });
    },
  };
}

export async function startContactCenter(options = {}) {
  const config = options.config || loadConfig();
  const logger = options.logger || createLogger({ service: 'contact-center', level: config.logLevel });
  const pool = config.databaseUrl ? createPool({ connectionString: config.databaseUrl }) : null;
  const store = pool ? createPostgresStore({ pool }) : createMemoryStore();
  const routing = createRoutingEngine();
  const wallboard = createWallboard({ routing });
  const ingest = createIngest({ routing, store });
  const dispatchWebhook = config.webhook.secret
    ? createWebhookDispatcher({
      secret: config.webhook.secret,
      allowlist: config.webhook.allowlist,
      logger,
    })
    : undefined;
  if (store.loadConfigSnapshot || store.loadRoutingSnapshot) {
    const [configSnapshot, runtimeSnapshot] = await Promise.all([
      store.loadConfigSnapshot?.() || {},
      store.loadRoutingSnapshot?.() || {},
    ]);
    const restored = hydrateRouting({
      routing, snapshot: { ...configSnapshot, ...runtimeSnapshot },
    });
    logger('info', 'contact_center.state_loaded', restored);
  }
  const app = createContactCenterServer({
    config, logger, routing, wallboard, store, ingest, dispatchWebhook,
  });
  const running = await app.start();
  const sweepTimer = setInterval(() => {
    runSweep({ routing, store, logger }).catch((err) => {
      logger('warn', 'sweep.failed', { error: err });
    });
  }, config.sweepIntervalMs || 15000);
  sweepTimer.unref?.();
  logger('info', 'contact_center.started', { port: running.port, postgres: Boolean(pool) });
  return {
    ...running,
    app,
    pool,
    close: async () => {
      clearInterval(sweepTimer);
      await running.close();
      await pool?.end();
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const running = await startContactCenter();
  const stop = async () => { await running.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
