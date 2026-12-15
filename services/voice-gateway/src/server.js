import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  createContextSigner, createLogger, createMetrics, isUuid, readJson, requireAnyRole,
  requireEnum, requireUuid, sendError, sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { createMediaBridge } from './media.js';
import { createVad } from './vad.js';
import { VoiceSession } from './session.js';
import { OllamaClient } from './llm.js';
import { VoiceStudioAdapterClient } from './adapter-client.js';
import { EslClient } from './esl.js';
import { buildEslCommand, createCallControl } from './call-control.js';
import { createCallInventory } from './calls.js';

const MEDIA_RE = /^\/media\/([0-9a-fA-F-]{36})$/;
const CONTROL_RE = /^\/api\/calls\/([0-9a-fA-F-]{36})\/control$/;
const SUPERVISE_RE = /^\/api\/calls\/([0-9a-fA-F-]{36})\/supervise$/;
const HIGH_WATER = 1_000_000;

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function rejectUpgrade(socket, status, reason) {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function createVoiceGateway({
  config = loadConfig(),
  logger = createLogger({ service: 'voice-gateway', level: config.logLevel }),
  metrics = createMetrics(),
  sessionFactory,
  stt,
  tts,
  llm,
  esl,
  vad,
} = {}) {
  const contextSigner = createContextSigner(config.contextSecret);
  const sessions = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const sttClient = stt || new VoiceStudioAdapterClient({
    baseUrl: config.voiceStudio.url,
    voice: config.voiceStudio.voice,
    timeoutMs: config.voiceStudio.timeoutMs,
  });
  const ttsClient = tts || new VoiceStudioAdapterClient({
    baseUrl: config.voiceStudio.url,
    voice: config.voiceStudio.voice,
    timeoutMs: config.voiceStudio.timeoutMs,
  });
  const llmClient = llm || new OllamaClient({
    baseUrl: config.ollama.url,
    model: config.ollama.model,
    embedModel: config.ollama.embedModel,
    timeoutMs: config.ollama.timeoutMs,
  });
  const eslClient = esl || (config.esl.password ? new EslClient({
    host: config.esl.host, port: config.esl.port, password: config.esl.password,
  }) : null);
  const callControl = createCallControl({ esl: eslClient, logger });
  const callInventory = createCallInventory({ esl: eslClient });

  function makeSession({ callId, tenantId, output }) {
    if (sessionFactory) return sessionFactory({ callId, tenantId, output, logger });
    const session = new VoiceSession({
      callId,
      tenantId,
      stt: sttClient,
      tts: ttsClient,
      llm: llmClient,
      callControl,
      output,
      logger,
      vad: vad || createVad(config.vad),
      systemPrompt: config.llm.systemPrompt,
      maxTokens: config.llm.maxTokens,
    });
    session.start();
    return session;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://internal');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      return sendJson(res, 200, {
        ok: true,
        service: 'voice-gateway',
        sessions: sessions.size,
        esl_connected: Boolean(eslClient?.connected),
      });
    }
    if (req.method === 'GET' && url.pathname === '/metrics') {
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
      return res.end(metrics.render());
    }
    if (req.method === 'GET' && url.pathname === '/api/calls') {
      try {
        const raw = req.headers['x-omni-context'];
        const identity = contextSigner.verify(Array.isArray(raw) ? raw[0] : raw);
        requireAnyRole(identity, ['agent', 'supervisor', 'admin']);
        const calls = await callInventory.list({
          tenantId: identity.tenantId,
          limit: Number(url.searchParams.get('limit')) || 50,
        });
        return sendJson(res, 200, { calls });
      } catch (err) {
        return sendError(res, err);
      }
    }
    if (req.method === 'POST' && SUPERVISE_RE.test(url.pathname)) {
      try {
        const raw = req.headers['x-omni-context'];
        const identity = contextSigner.verify(Array.isArray(raw) ? raw[0] : raw);
        requireAnyRole(identity, ['supervisor', 'admin']);
        const callId = url.pathname.match(SUPERVISE_RE)[1];
        const body = await readJson(req, { limit: 16 * 1024 });
        const mode = requireEnum(body.mode, 'mode', ['listen', 'whisper', 'barge']);
        const supervisorCallId = requireUuid(body.supervisorCallId, 'supervisorCallId');
        if (!eslClient?.connected) return sendJson(res, 503, { error: 'ESL unavailable' });

        const tenantOf = async (uuid) => {
          const reply = await eslClient.api(`uuid_getvar ${uuid} omni_tenant_id`);
          return String(reply?.body || '').trim();
        };
        if (await tenantOf(callId) !== identity.tenantId
          || await tenantOf(supervisorCallId) !== identity.tenantId) {
          return sendJson(res, 404, { error: 'call not found' });
        }
        const flags = mode === 'whisper' ? ' w' : mode === 'barge' ? ' b' : '';
        const reply = await eslClient.api(`eavesdrop ${callId} ${supervisorCallId}${flags}`);
        if (reply?.ok === false) return sendJson(res, 502, { error: 'supervisor action failed' });
        return sendJson(res, 200, { ok: true, mode });
      } catch (err) {
        return sendError(res, err);
      }
    }
    if (req.method === 'POST' && CONTROL_RE.test(url.pathname)) {
      try {
        const raw = req.headers['x-omni-context'];
        const identity = contextSigner.verify(Array.isArray(raw) ? raw[0] : raw);
        requireAnyRole(identity, ['agent', 'supervisor', 'admin']);
        const callId = url.pathname.match(CONTROL_RE)[1];
        const body = await readJson(req, { limit: 16 * 1024 });
        const command = buildEslCommand(body.action, callId, body);
        if (!eslClient?.connected) {
          return sendJson(res, 503, { error: 'ESL unavailable' });
        }
        const tenantReply = await eslClient.api(`uuid_getvar ${callId} omni_tenant_id`);
        if (String(tenantReply?.body || '').trim() !== identity.tenantId) {
          return sendJson(res, 404, { error: 'call not found' });
        }
        const reply = await eslClient.api(command);
        if (reply?.ok === false) return sendJson(res, 502, { error: 'call control failed' });
        return sendJson(res, 200, { ok: true, action: body.action });
      } catch (err) {
        return sendError(res, err);
      }
    }
    return sendJson(res, 404, { error: 'not found' });
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://internal');
      const matched = url.pathname.match(MEDIA_RE);
      if (!matched || !isUuid(matched[1])) {
        metrics.inc('gateway_upgrade_total', { result: 'bad_path' });
        return rejectUpgrade(socket, 404, 'Not Found');
      }
      const callId = matched[1];
      if (!safeEqual(url.searchParams.get('token') || '', config.mediaToken || '')) {
        metrics.inc('gateway_upgrade_total', { result: 'unauthorized' });
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }
      let identity;
      const context = url.searchParams.get('context');
      try {
        if (context) identity = contextSigner.verify(context);
        else if (!config.production && config.devTenantId) identity = { tenantId: config.devTenantId, roles: [] };
        else throw new Error('call context required');
      } catch {
        metrics.inc('gateway_upgrade_total', { result: 'forbidden' });
        return rejectUpgrade(socket, 403, 'Forbidden');
      }
      if (identity.tenantId && !isUuid(identity.tenantId)) {
        return rejectUpgrade(socket, 403, 'Forbidden');
      }
      if (sessions.size >= (config.maxSessions || 500)) {
        metrics.inc('gateway_upgrade_total', { result: 'over_capacity' });
        return rejectUpgrade(socket, 503, 'Service Unavailable');
      }
      const protocol = url.searchParams.get('protocol') === 'mod_audio_stream'
        ? 'mod_audio_stream' : 'raw';
      const rate = url.searchParams.get('rate') ? Number(url.searchParams.get('rate')) : undefined;

      wss.handleUpgrade(req, socket, head, (ws) => {
        metrics.inc('gateway_upgrade_total', { result: 'accepted' });
        let bridge;
        try {
          bridge = createMediaBridge({
            protocol,
            codec: url.searchParams.get('codec') || 'pcmu',
            rate,
            sendBinary: (buffer) => ws.send(buffer),
            sendText: (text) => ws.send(text),
          });
        } catch (err) {
          logger('warn', 'gateway.bad_media_parameters', { callId, error: err });
          ws.close(1008, 'bad media parameters');
          return;
        }
        const output = async (pcm8k) => {
          if (ws.readyState !== 1) return;
          if (ws.bufferedAmount > HIGH_WATER) {
            metrics.inc('gateway_audio_dropped');
            return;
          }
          bridge.outbound(pcm8k);
        };
        const session = makeSession({ callId, tenantId: identity.tenantId, output });
        sessions.set(callId, session);

        const control = (raw) => {
          let message;
          try { message = JSON.parse(raw.toString('utf8')); } catch { return; }
          if (!message || typeof message !== 'object') return;
          switch (message.type) {
            case 'dtmf': session.onDtmf(String(message.digit ?? '').slice(0, 1)); break;
            case 'pci.enter': session.enterPci({ reason: String(message.reason || 'payment').slice(0, 64) }); break;
            case 'pci.exit': session.exitPci(); break;
            case 'hangup': session.close(); break;
            default:
              logger('debug', 'gateway.media_message', {
                callId, type: String(message.type || 'unknown').slice(0, 40),
              });
          }
        };

        ws.on('message', (data, isBinary) => {
          try {
            if (isBinary) session.pushAudio(bridge.inbound(Buffer.from(data)));
            else control(data);
          } catch (err) {
            logger('warn', 'gateway.message_failed', { callId, error: err });
          }
        });
        ws.on('close', () => {
          sessions.delete(callId);
          session.close().catch(() => {});
          logger('info', 'gateway.session_closed', { callId });
        });
        ws.on('error', (err) => {
          logger('warn', 'gateway.socket_error', { callId, error: err });
        });
      });
    } catch (err) {
      logger('error', 'gateway.upgrade_failed', { error: err });
      rejectUpgrade(socket, 500, 'Internal Server Error');
    }
  });

  return {
    server,
    wss,
    sessions,
    metrics,
    esl: eslClient,
    async start(port = config.port) {
      if (eslClient && !eslClient.connected) {
        try {
          await eslClient.connectSocket();
          logger('info', 'gateway.esl_connected', { host: config.esl.host, port: config.esl.port });
        } catch (err) {
          logger('warn', 'gateway.esl_unavailable', { error: err });
        }
      }
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, config.bindHost || '0.0.0.0', () => {
          resolve({
            ...this,
            port: server.address().port,
            close: () => new Promise((done) => {
              for (const ws of wss.clients) ws.close();
              wss.close();
              server.close(done);
            }),
          });
        });
      });
    },
  };
}

export async function startGateway(options = {}) {
  const config = options.config || loadConfig();
  const gateway = createVoiceGateway({ ...options, config });
  return gateway.start(config.port);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const running = await startGateway();
  const stop = async () => { await running.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
