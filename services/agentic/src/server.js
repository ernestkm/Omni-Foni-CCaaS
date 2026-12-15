import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  createContextSigner, createLogger, createMetrics, createOidcVerifier, createPool,
  createRouter, createTenantResolver, readJson, requireAnyRole, sendError, sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { createValidator } from './schemas.js';
import { createToolRegistry } from './tools.js';
import { createApprovalStore } from './approvals.js';
import { createAuditChain } from './audit.js';
import { createOrchestrator } from './orchestrator.js';
import { createOllamaPlanner } from './planner.js';
import { createHttpToolHandlers } from './tool-handlers.js';
import {
  createOllamaEmbed, createPgVectorStore, createRetriever,
} from './rag.js';
import { createWorkflowAdapter } from './workflow.js';

export function createAgenticServer({
  config = loadConfig(),
  logger = createLogger({ service: 'agentic', level: config.logLevel }),
  metrics = createMetrics(),
  orchestrator,
  approvals,
  resolver,
} = {}) {
  if (!orchestrator) throw new Error('orchestrator is required');
  if (!approvals) throw new Error('approvals are required');
  const signer = createContextSigner(config.contextSecret);
  const verifier = config.oidc?.issuer && config.oidc?.jwksUrl
    ? createOidcVerifier(config.oidc) : null;
  const resolve = resolver || createTenantResolver({ signer, verifier });
  const router = createRouter();

  router.get('/healthz', async (req, res) => {
    sendJson(res, 200, { ok: true, service: 'agentic' });
  });
  router.get('/metrics', async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(metrics.render());
  });
  router.get('/api/agentic/approvals', async (req, res) => {
    const identity = await resolve(req);
    sendJson(res, 200, { approvals: approvals.pending(identity.tenantId) });
  });
  router.post('/api/agentic/approvals/:id/decide', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req, { limit: 64 * 1024 });
    const started = Date.now();
    const result = await orchestrator.decideApproval({
      tenantId: identity.tenantId,
      approvalId: req.params.id,
      decision: body.decision,
      decidedBy: identity.subject,
      reason: body.reason,
    });
    metrics.observe('agentic_decision_ms', {}, Date.now() - started);
    sendJson(res, 200, result);
  });
  router.post('/api/agentic/handle', async (req, res) => {
    const identity = await resolve(req);
    const body = await readJson(req, { limit: 256 * 1024 });
    const started = Date.now();
    const result = await orchestrator.handle({
      tenantId: identity.tenantId,
      actor: String(body.actor || identity.subject || 'service').slice(0, 200),
      event: body.event,
      text: body.text,
      metadata: body.metadata,
    });
    metrics.observe('agentic_handle_ms', {}, Date.now() - started);
    metrics.inc('agentic_requests_total', { result: result.status });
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
    server,
    router,
    metrics,
    approvals,
    start(port = config.port) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '0.0.0.0', () => resolve({
          server, port: server.address().port,
          close: () => new Promise((done) => server.close(done)),
        }));
      });
    },
  };
}

export async function startAgentic(options = {}) {
  const config = options.config || loadConfig();
  const logger = options.logger || createLogger({ service: 'agentic', level: config.logLevel });
  const metrics = createMetrics();
  const signer = createContextSigner(config.contextSecret);
  const pool = config.databaseUrl ? createPool({ connectionString: config.databaseUrl }) : null;

  const planner = createOllamaPlanner({
    baseUrl: config.ollama.url, model: config.ollama.model, timeoutMs: config.ollama.timeoutMs,
  });
  const validator = createValidator();
  const handlers = createHttpToolHandlers({ endpoints: config.toolEndpoints, signer });
  let retriever;
  if (pool) {
    retriever = createRetriever({
      embed: createOllamaEmbed({
        baseUrl: config.ollama.url, model: config.ollama.embedModel, timeoutMs: config.ollama.timeoutMs,
      }),
      store: createPgVectorStore({ pool }),
      topK: 5,
      minScore: 0.2,
    });
    handlers['kb.search'] = async (args, context) => retriever.retrieve({
      tenantId: context.tenantId, query: args.query,
    });
  }
  const tools = createToolRegistry({ validator, handlers });
  const approvals = createApprovalStore();
  const audit = createAuditChain();
  const workflow = config.workflow.url && config.workflow.secret
    ? createWorkflowAdapter({
      webhookUrl: config.workflow.url,
      secret: config.workflow.secret,
      allowlist: config.workflow.allowlist,
    })
    : undefined;
  const orchestrator = createOrchestrator({
    planner, validator, tools, approvals, audit, retriever, workflow, logger,
  });
  const app = createAgenticServer({ config, logger, metrics, orchestrator, approvals });
  const running = await app.start();
  logger('info', 'agentic.started', { port: running.port, rag: Boolean(retriever) });
  return { ...running, app, pool, close: async () => { await running.close(); await pool?.end(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const running = await startAgentic();
  const stop = async (signal) => {
    await running.close();
    process.exit(signal === 'SIGTERM' ? 0 : 0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
