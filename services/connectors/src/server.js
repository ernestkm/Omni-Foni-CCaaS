import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  ValidationError, createContextSigner, createLogger, createMetrics, createPool,
  createRouter, isUuid, readJson, requireEnum, requireString, requireUuid, sendError,
  sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { createMemoryStore, createPostgresStore } from './store.js';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_RE = /^\+?[0-9 ().-]{7,20}$/;

function envelope(body, expected) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('body must be an object');
  }
  if (body.tool !== expected) throw new ValidationError(`tool must be ${expected}`);
  const { args } = body;
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ValidationError('args must be an object');
  }
  return args;
}

export function parseScheduledAt(value, now = Date.now()) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) throw new ValidationError('scheduledAt must be an ISO timestamp');
  const delta = time - now;
  if (delta < -60_000 || delta > 90 * 24 * 3600 * 1000) {
    throw new ValidationError('scheduledAt must be within the next 90 days');
  }
  return new Date(time).toISOString();
}

export function createConnectorServer({
  config = loadConfig(),
  logger = createLogger({ service: 'connectors', level: config.logLevel }),
  store,
  metrics = createMetrics(),
} = {}) {
  if (!store) throw new Error('store is required');
  const signer = createContextSigner(config.contextSecret);
  const router = createRouter();

  async function identity(req) {
    const raw = req.headers['x-omni-context'];
    return signer.verify(Array.isArray(raw) ? raw[0] : raw);
  }

  async function requireApproval({ body, tool, tenantId }) {
    const approvalId = body?.approvalId;
    if (!isUuid(approvalId)) throw new ValidationError('approval required', 403);
    if (!(await store.verifyApproval({ approvalId, tenantId, tool }))) {
      throw new ValidationError('approval required', 403);
    }
    return approvalId;
  }

  router.get('/healthz', async (req, res) => {
    sendJson(res, 200, { ok: true, service: 'connectors' });
  });
  router.get('/metrics', async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(metrics.render());
  });

  router.post('/lookup', async (req, res) => {
    const caller = await identity(req);
    const args = envelope(await readJson(req), 'crm.lookup');
    const email = args.email ? requireString(args.email, 'email', { max: 200 }) : undefined;
    const phone = args.phone ? requireString(args.phone, 'phone', { max: 40 }) : undefined;
    const accountId = args.accountId ? requireUuid(args.accountId, 'accountId') : undefined;
    if (!email && !phone && !accountId) throw new ValidationError('one contact identifier is required');
    if (email && !EMAIL_RE.test(email)) throw new ValidationError('email has an invalid format');
    if (phone && !PHONE_RE.test(phone)) throw new ValidationError('phone has an invalid format');
    const contact = await store.lookupContact({
      tenantId: caller.tenantId, email, phone, accountId,
    });
    if (!contact) throw new ValidationError('contact not found', 404);
    metrics.inc('connector_requests_total', { tool: 'crm.lookup', result: 'ok' });
    sendJson(res, 200, { ok: true, data: contact });
  });

  router.post('/tickets', async (req, res) => {
    const caller = await identity(req);
    const requestBody = await readJson(req);
    const args = envelope(requestBody, 'ticket.create');
    const subject = requireString(args.subject, 'subject', { min: 3, max: 200 });
    const body = requireString(args.body, 'body', { max: 5000 });
    const priority = requireEnum(args.priority, 'priority', ['low', 'normal', 'high', 'urgent']);
    await requireApproval({
      body: requestBody, tool: 'ticket.create', tenantId: caller.tenantId,
    });
    const ticket = await store.createTicket({
      tenantId: caller.tenantId, subject, body, priority, createdBy: caller.subject,
    });
    metrics.inc('connector_requests_total', { tool: 'ticket.create', result: 'ok' });
    sendJson(res, 201, { ok: true, data: ticket });
  });

  router.post('/callbacks', async (req, res) => {
    const caller = await identity(req);
    const requestBody = await readJson(req);
    const args = envelope(requestBody, 'callback.schedule');
    const contactRef = requireString(args.contactRef, 'contactRef', { min: 3, max: 200 });
    const scheduledAt = parseScheduledAt(args.scheduledAt);
    await requireApproval({
      body: requestBody, tool: 'callback.schedule', tenantId: caller.tenantId,
    });
    const callback = await store.scheduleCallback({
      tenantId: caller.tenantId, contactRef, scheduledAt,
    });
    metrics.inc('connector_requests_total', { tool: 'callback.schedule', result: 'ok' });
    sendJson(res, 201, { ok: true, data: callback });
  });

  router.post('/outbound', async (req, res) => {
    const caller = await identity(req);
    const body = await readJson(req);
    const messageId = requireUuid(body.messageId, 'messageId');
    const channel = requireString(body.channel, 'channel', { max: 32 });
    const contactRef = body.contactRef
      ? requireString(body.contactRef, 'contactRef', { max: 200 }) : null;
    const text = requireString(body.text, 'text', { max: 8000 });
    const delivery = await store.saveOutboundDelivery({
      tenantId: caller.tenantId, messageId, channel, contactRef, body: text,
    });
    metrics.inc('connector_requests_total', { tool: 'outbound', result: 'ok' });
    sendJson(res, 201, { ok: true, data: delivery });
  });

  router.post('/dispositions', async (req, res) => {
    const caller = await identity(req);
    const requestBody = await readJson(req);
    const args = envelope(requestBody, 'disposition.write');
    const callId = requireUuid(args.callId, 'callId');
    const sentiment = requireEnum(args.sentiment, 'sentiment', ['positive', 'neutral', 'negative', 'mixed']);
    const summary = requireString(args.summary, 'summary', { min: 3, max: 1000 });
    await requireApproval({
      body: requestBody, tool: 'disposition.write', tenantId: caller.tenantId,
    });
    const disposition = await store.writeDisposition({
      tenantId: caller.tenantId, callId, sentiment, summary,
    });
    metrics.inc('connector_requests_total', { tool: 'disposition.write', result: 'ok' });
    sendJson(res, 200, { ok: true, data: disposition });
  });

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await router.dispatch(req, res);
      if (!handled) sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      if (!(Number.isInteger(err?.status) && err.status < 500)) {
        logger('error', 'request.failed', { method: req.method, path: req.url, error: err });
      }
      sendError(res, err);
    }
  });

  return {
    server, router, store, metrics,
    start(port = config.port) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, config.bindHost || '0.0.0.0', () => resolve({
          server, port: server.address().port,
          close: () => new Promise((done) => server.close(done)),
        }));
      });
    },
  };
}

export async function startConnectors(options = {}) {
  const config = options.config || loadConfig();
  const logger = options.logger || createLogger({ service: 'connectors', level: config.logLevel });
  const pool = config.databaseUrl ? createPool({ connectionString: config.databaseUrl }) : null;
  const store = options.store || (pool ? createPostgresStore({ pool }) : createMemoryStore());
  const app = createConnectorServer({ config, logger, store });
  const running = await app.start();
  logger('info', 'connectors.started', { port: running.port, postgres: Boolean(pool) });
  return { ...running, app, pool, close: async () => { await running.close(); await pool?.end(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const running = await startConnectors();
  const stop = async () => { await running.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
