import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ValidationError, createContextSigner, createLogger, createMetrics, createOidcVerifier,
  createPool, createRouter, createTenantResolver, readJson, requireAnyRole, requireArray,
  requireEnum, requireString, requireUuid, sendError, sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { createValidator } from './schemas.js';
import { createToolRegistry } from './tools.js';
import { createApprovalStore } from './approvals.js';
import { createAuditChain } from './audit.js';
import { createOrchestrator } from './orchestrator.js';
import {
  createPgQaStore, createPgSummaryStore, createPgWorkflowEventStore,
  createPostgresApprovalStore, createPostgresAuditChain,
} from './persistence.js';
import { scoreTranscript } from './qa.js';
import { createOllamaCompletion, createOllamaPlanner } from './planner.js';
import { createPostCallPipeline } from './postcall.js';
import { createHttpToolHandlers } from './tool-handlers.js';
import {
  createOllamaEmbed, createPgDocumentStore, createPgVectorStore, createRetriever,
} from './rag.js';
import { createIngestor } from './ingest.js';
import { createWorkflowAdapter } from './workflow.js';
import { fetchWorkflowSummary } from './workflows.js';

function tokenMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createAgenticServer({
  config = loadConfig(),
  logger = createLogger({ service: 'agentic', level: config.logLevel }),
  metrics = createMetrics(),
  orchestrator,
  approvals,
  knowledge,
  postCall,
  workflowEvents,
  audit,
  qaStore,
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
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, { approvals: await approvals.pending(identity.tenantId) });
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
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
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
  router.post('/api/agentic/chat', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req, { limit: 256 * 1024 });
    const messages = requireArray(body.messages, 'messages', { min: 1, max: 20 }).map((message) => ({
      role: requireEnum(message.role, 'role', ['user', 'assistant']),
      content: requireString(message.content, 'content', { min: 1, max: 8000 }),
    }));
    const lastUser = [...messages].reverse().find((message) => message.role === 'user');
    if (!lastUser) throw new ValidationError('a user message is required');
    const started = Date.now();
    const result = await orchestrator.handle({
      tenantId: identity.tenantId,
      actor: String(body.actor || identity.subject || 'agent').slice(0, 200),
      event: 'chat.message',
      text: lastUser.content,
      history: messages.slice(0, -1),
      metadata: { channel: 'web-copilot' },
    });
    metrics.observe('agentic_chat_ms', {}, Date.now() - started);
    metrics.inc('agentic_chat_total', { result: result.status });
    sendJson(res, 200, result);
  });
  router.post('/api/agentic/knowledge', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!knowledge) throw new ValidationError('knowledge base unavailable', 503);
    const body = await readJson(req, { limit: 6 * 1024 * 1024 });
    const result = await knowledge.ingest({
      tenantId: identity.tenantId,
      title: body.title,
      text: body.text,
      mimeType: body.mimeType,
      sourceUri: body.sourceUri,
      metadata: body.metadata,
    });
    metrics.inc('knowledge_ingest_total', { duplicate: String(result.duplicate) });
    sendJson(res, result.duplicate ? 200 : 201, result);
  });
  router.get('/api/agentic/knowledge', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!knowledge) throw new ValidationError('knowledge base unavailable', 503);
    sendJson(res, 200, { documents: await knowledge.list(identity.tenantId) });
  });
  router.delete('/api/agentic/knowledge/:id', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!knowledge) throw new ValidationError('knowledge base unavailable', 503);
    sendJson(res, 200, await knowledge.remove({
      tenantId: identity.tenantId, documentId: req.params.id,
    }));
  });
  router.post('/api/agentic/knowledge/search', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!knowledge) throw new ValidationError('knowledge base unavailable', 503);
    const body = await readJson(req, { limit: 64 * 1024 });
    sendJson(res, 200, {
      results: await knowledge.search({
        tenantId: identity.tenantId, query: body.query, topK: body.topK,
      }),
    });
  });
  router.post('/api/agentic/qa', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const body = await readJson(req, { limit: 512 * 1024 });
    const callId = body.callId ? requireUuid(body.callId, 'callId') : null;
    const result = scoreTranscript({ transcript: body.transcript, metadata: body.metadata });
    const saved = qaStore
      ? await qaStore.save({
        tenantId: identity.tenantId,
        callId,
        score: result.score,
        grade: result.grade,
        rubric: {
          checks: result.checks, summary: result.summary, pciDetected: result.pciDetected,
        },
      })
      : null;
    sendJson(res, 200, { ...result, id: saved?.id || null, callId });
  });
  router.get('/api/agentic/qa', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!qaStore) throw new ValidationError('QA store unavailable', 503);
    sendJson(res, 200, { scores: await qaStore.list(identity.tenantId) });
  });
  router.get('/api/agentic/qa/:callId', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!qaStore) throw new ValidationError('QA store unavailable', 503);
    const callId = requireUuid(req.params.callId, 'callId');
    const score = await qaStore.getByCall(identity.tenantId, callId);
    if (!score) return sendJson(res, 404, { error: 'not found' });
    return sendJson(res, 200, score);
  });
  router.post('/api/agentic/post-call', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!postCall) throw new ValidationError('post-call pipeline unavailable', 503);
    const body = await readJson(req, { limit: 512 * 1024 });
    const result = await postCall.process({
      tenantId: identity.tenantId,
      callId: body.callId,
      transcript: body.transcript,
      metadata: body.metadata,
    });
    metrics.inc('postcall_requests_total', { result: 'ok' });
    sendJson(res, 200, result);
  });
  router.get('/api/agentic/post-call', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!postCall) throw new ValidationError('post-call pipeline unavailable', 503);
    sendJson(res, 200, { summaries: await postCall.list(identity.tenantId) });
  });
  router.get('/api/agentic/post-call/:callId', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    if (!postCall) throw new ValidationError('post-call pipeline unavailable', 503);
    const summary = await postCall.get(identity.tenantId, req.params.callId);
    if (!summary) return sendJson(res, 404, { error: 'not found' });
    return sendJson(res, 200, summary);
  });

  router.post('/api/workflow/events', async (req, res) => {
    if (!config.workflowToken || !workflowEvents) {
      throw new ValidationError('workflow intake unavailable', 503);
    }
    const header = req.headers['x-omni-workflow-token'];
    if (!tokenMatches(Array.isArray(header) ? header[0] : header, config.workflowToken)) {
      throw new ValidationError('invalid workflow token', 403);
    }
    const body = await readJson(req, { limit: 512 * 1024 });
    if (body.v !== 1) throw new ValidationError('unsupported workflow envelope');
    const id = requireUuid(body.id, 'id');
    const tenantId = requireUuid(body.tenantId, 'tenantId');
    const type = requireString(body.type, 'type', { max: 100 });
    const payload = body.data && typeof body.data === 'object' && !Array.isArray(body.data)
      ? body.data : {};
    const saved = await workflowEvents.save({ id, tenantId, type, payload });
    metrics.inc('workflow_events_total', { result: saved ? 'accepted' : 'duplicate' });
    sendJson(res, 202, { accepted: true, id: saved?.id || id });
  });
  router.get('/api/agentic/audit', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!audit?.list) throw new ValidationError('audit store unavailable', 503);
    sendJson(res, 200, { entries: await audit.list(identity.tenantId) });
  });
  router.get('/api/agentic/audit/verify', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!audit?.list) throw new ValidationError('audit store unavailable', 503);
    sendJson(res, 200, { valid: await audit.verify(identity.tenantId) });
  });
  router.get('/api/agentic/workflows', async (req, res) => {
    requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const summary = await fetchWorkflowSummary({ url: config.workflowAdminUrl });
    sendJson(res, 200, { configured: Boolean(config.workflowToken), ...summary });
  });
  router.get('/api/agentic/workflow-events', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!workflowEvents) throw new ValidationError('workflow events unavailable', 503);
    sendJson(res, 200, { events: await workflowEvents.list(identity.tenantId) });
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
  let knowledge;
  if (pool) {
    const embed = createOllamaEmbed({
      baseUrl: config.ollama.url, model: config.ollama.embedModel, timeoutMs: config.ollama.timeoutMs,
    });
    const vectorStore = createPgVectorStore({ pool });
    const documentStore = createPgDocumentStore({ pool });
    retriever = createRetriever({ embed, store: vectorStore, topK: 5, minScore: 0.2 });
    const ingestor = createIngestor({
      embed, vectorStore, documentStore, dimension: config.embeddingDim,
    });
    knowledge = {
      ingest: (input) => ingestor.ingest(input),
      remove: (input) => ingestor.remove(input),
      list: (tenantId) => documentStore.list(tenantId),
      search: ({ tenantId, query, topK }) => retriever.retrieve({ tenantId, query, topK }),
    };
    handlers['kb.search'] = async (args, context) => retriever.retrieve({
      tenantId: context.tenantId, query: args.query, topK: args.topK,
    });
  }
  const tools = createToolRegistry({ validator, handlers });
  const approvals = pool ? createPostgresApprovalStore({ pool }) : createApprovalStore();
  const audit = pool ? createPostgresAuditChain({ pool }) : createAuditChain();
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
  const postCall = pool
    ? createPostCallPipeline({
      llm: createOllamaCompletion({
        baseUrl: config.ollama.url,
        model: config.ollama.model,
        timeoutMs: config.ollama.timeoutMs,
      }),
      validator,
      store: createPgSummaryStore({ pool }),
      logger,
    })
    : undefined;
  const workflowEvents = pool ? createPgWorkflowEventStore({ pool }) : undefined;
  const qaStore = pool ? createPgQaStore({ pool }) : undefined;
  const app = createAgenticServer({
    config, logger, metrics, orchestrator, approvals, knowledge, postCall, workflowEvents,
    audit, qaStore,
  });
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
