import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  createLogger, createRouter, readJson, requireEnum, requireString, sendError, sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { VoiceStudioClient } from './client.js';
import { AudioCache, cacheKey } from './cache.js';
import { createCircuitBreaker } from './circuit.js';
import { createMetrics } from './metrics.js';
import { assertRate, convertAudio, wrapPcmAsWav } from './audio.js';

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

function readAudio(req, limit = MAX_AUDIO_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('audio too large'), { status: 413, expose: true }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createAdapterServer({
  config = loadConfig(),
  logger = createLogger({ service: 'voice-studio-adapter', level: config.logLevel }),
  client = new VoiceStudioClient({
    baseUrl: config.voiceStudioUrl,
    apiKey: config.apiKey,
    ttsModel: config.ttsModel,
    ttsVoice: config.ttsVoice,
    timeoutMs: config.timeoutMs,
  }),
  cache = new AudioCache({ dir: config.cacheDir, maxBytes: config.cacheMaxBytes }),
  ttsCircuit = createCircuitBreaker(),
  sttCircuit = createCircuitBreaker(),
  metrics = createMetrics(),
} = {}) {
  const router = createRouter();

  router.get('/healthz', async (req, res) => {
    sendJson(res, 200, {
      ok: true,
      service: 'voice-studio-adapter',
      tts: ttsCircuit.snapshot(),
      stt: sttCircuit.snapshot(),
    });
  });

  router.get('/readyz', async (req, res) => {
    try {
      const health = await client.health();
      sendJson(res, health.ok ? 200 : 503, { ok: health.ok, voice_studio: health });
    } catch (err) {
      sendJson(res, 503, { ok: false, error: 'voice studio unreachable' });
    }
  });

  router.get('/metrics', async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(metrics.render());
  });

  router.post('/v1/tts', async (req, res) => {
    const body = await readJson(req, { limit: 64 * 1024 });
    const text = requireString(body.text, 'text', { max: 4096 });
    const format = requireEnum(body.format ?? 'wav', 'format', ['wav', 'pcm', 'raw', 'mp3', 'ogg']);
    const voice = body.voice ? requireString(body.voice, 'voice', { max: 200 }) : config.ttsVoice;
    const model = body.model ? requireString(body.model, 'model', { max: 200 }) : config.ttsModel;
    const speed = body.speed ?? 1;
    const rate = format === 'raw' ? assertRate(body.rate ?? 16000) : undefined;
    const key = cacheKey({ kind: 'tts', text, voice, model, format, speed, rate });

    let audio = await cache.get(key);
    let cached = true;
    if (!audio) {
      cached = false;
      if (!ttsCircuit.allow()) {
        metrics.inc('tts_requests_total', { result: 'circuit_open' });
        return sendJson(res, 503, { error: 'tts temporarily unavailable' }, { 'retry-after': '15' });
      }
      const started = Date.now();
      try {
        const result = await client.synthesize({ text, voice, model, format, speed });
        audio = result.audio;
        if (format === 'raw' || format === 'pcm') {
          audio = await convertAudio(audio, {
            soxBin: config.soxBin,
            inputFormat: result.format === 'wav' ? 'wav' : 'raw',
            outputFormat: 'raw',
            rate,
          });
        }
        ttsCircuit.success();
        metrics.observe('tts_latency_ms', {}, Date.now() - started);
        await cache.set(key, audio);
      } catch (err) {
        ttsCircuit.failure();
        metrics.inc('tts_requests_total', { result: 'error' });
        logger('error', 'tts.failed', { error: err });
        return sendJson(res, 503, { error: 'tts unavailable' }, { 'retry-after': '15' });
      }
    }
    metrics.inc('tts_requests_total', { result: cached ? 'cache_hit' : 'ok' });
    res.writeHead(200, {
      'content-type': format === 'wav' ? 'audio/wav' : 'application/octet-stream',
      'content-length': audio.length,
      'x-cache': cached ? 'hit' : 'miss',
      'x-content-type-options': 'nosniff',
    });
    res.end(audio);
  });

  router.post('/v1/stt', async (req, res) => {
    if (!sttCircuit.allow()) {
      metrics.inc('stt_requests_total', { result: 'circuit_open' });
      return sendJson(res, 503, { error: 'stt temporarily unavailable' }, { 'retry-after': '15' });
    }
    const started = Date.now();
    try {
      const raw = await readAudio(req);
      if (raw.length === 0) {
        return sendJson(res, 400, { error: 'audio body required' });
      }
      const declared = String(req.headers['x-audio-format'] || 'wav').toLowerCase();
      const format = requireEnum(declared, 'x-audio-format', ['wav', 'raw', 'pcm', 'mp3', 'ogg']);
      const rate = assertRate(Number(req.headers['x-sample-rate'] || 16000));
      let wav = raw;
      if (format === 'raw' || format === 'pcm') {
        wav = wrapPcmAsWav(raw, { rate });
      } else if (format !== 'wav') {
        wav = await convertAudio(raw, {
          soxBin: config.soxBin, inputFormat: format, outputFormat: 'wav', rate,
        });
      }
      const result = await client.transcribe({
        audio: wav,
        filename: 'utterance.wav',
        language: req.headers['x-language'],
        mode: config.asrMode,
      });
      sttCircuit.success();
      metrics.observe('stt_latency_ms', {}, Date.now() - started);
      metrics.inc('stt_requests_total', { result: 'ok' });
      return sendJson(res, 200, result);
    } catch (err) {
      const clientError = Number.isInteger(err?.status) && err.status >= 400 && err.status < 500;
      if (!clientError) {
        sttCircuit.failure();
        metrics.inc('stt_requests_total', { result: 'error' });
        logger('error', 'stt.failed', { error: err });
      }
      return sendError(res, err);
    }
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

  return { server, router, metrics, client, cache, ttsCircuit, sttCircuit };
}

export function startAdapter(options = {}) {
  const built = createAdapterServer(options);
  const port = options.config?.port ?? loadConfig().port;
  return new Promise((resolve, reject) => {
    built.server.once('error', reject);
    built.server.listen(port, (options.config?.bindHost || loadConfig().bindHost), () => {
      resolve({
        ...built,
        port: built.server.address().port,
        close: () => new Promise((done) => built.server.close(done)),
      });
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const config = loadConfig();
  const logger = createLogger({ service: 'voice-studio-adapter', level: config.logLevel });
  const running = await startAdapter({ config, logger });
  logger('info', 'adapter.started', { port: running.port, voice_studio: config.voiceStudioUrl });
  const stop = async (signal) => {
    logger('info', 'adapter.stopping', { signal });
    await running.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
