import { ValidationError } from '@omni/shared';

export class VoiceStudioError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'VoiceStudioError';
    this.status = status;
    this.code = code;
  }
}

const TTS_FORMATS = new Set(['wav', 'pcm', 'mp3', 'ogg']);

export class VoiceStudioClient {
  constructor({
    baseUrl, apiKey = '', ttsModel = 'omnivoice', ttsVoice = 'default',
    timeoutMs = 30_000, fetchImpl = globalThis.fetch,
  }) {
    if (!baseUrl) throw new Error('baseUrl is required');
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.apiKey = apiKey;
    this.ttsModel = ttsModel;
    this.ttsVoice = ttsVoice;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  headers(extra = {}) {
    const headers = { accept: 'application/json', ...extra };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  async request(path, { method = 'GET', headers, body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method, headers: this.headers(headers), body, signal: controller.signal,
      });
      return res;
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new VoiceStudioError('voice studio request timed out', { code: 'timeout' });
      }
      throw new VoiceStudioError(`voice studio request failed: ${err.message}`, { code: 'network' });
    } finally {
      clearTimeout(timer);
    }
  }

  async health() {
    const res = await this.request('/health');
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return {
      ok: res.ok,
      status: res.status,
      engine: data?.engine,
      device: data?.device,
      version: data?.version,
    };
  }

  async synthesize({ text, voice, model, format = 'wav', speed = 1 }) {
    if (typeof text !== 'string' || text.trim().length === 0 || text.length > 4096) {
      throw new ValidationError('text must be 1-4096 characters');
    }
    if (!TTS_FORMATS.has(format)) throw new ValidationError('unsupported audio format');
    if (typeof speed !== 'number' || speed < 0.5 || speed > 2) {
      throw new ValidationError('speed must be between 0.5 and 2');
    }
    const body = JSON.stringify({
      model: model || this.ttsModel,
      input: text,
      voice: voice || this.ttsVoice,
      response_format: format,
      speed,
    });
    const res = await this.request('/audio/speech', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    if (res.ok) return { audio: Buffer.from(await res.arrayBuffer()), format };
    const primaryStatus = res.status;
    try {
      const legacy = await this.synthesizeLegacy({ text, voice, model });
      return { audio: legacy, format: 'wav', fallback: true, primaryStatus };
    } catch (err) {
      throw new VoiceStudioError('tts failed on both endpoints', {
        status: primaryStatus, code: err.code || 'tts_failed',
      });
    }
  }

  async synthesizeLegacy({ text, voice, model }) {
    const form = new FormData();
    form.set('text', text);
    if (model || this.ttsModel) form.set('engine', model || this.ttsModel);
    if (voice && voice !== 'default') form.set('profile_id', voice);
    const res = await this.request('/generate', { method: 'POST', body: form });
    if (!res.ok) throw new VoiceStudioError('legacy tts failed', { status: res.status });
    return Buffer.from(await res.arrayBuffer());
  }

  async transcribe({ audio, filename = 'utterance.wav', language, mode }) {
    if (!Buffer.isBuffer(audio) || audio.length === 0) {
      throw new ValidationError('audio must be a non-empty buffer');
    }
    if (audio.length > 16 * 1024 * 1024) throw new ValidationError('audio too large', 413);
    const safeName = String(filename).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'audio.wav';
    const form = new FormData();
    form.set('audio', new Blob([audio]), safeName);
    if (language) form.set('language', String(language).slice(0, 16));
    if (mode) form.set('mode', String(mode).slice(0, 16));
    const res = await this.request('/transcribe', { method: 'POST', body: form });
    if (!res.ok) throw new VoiceStudioError('transcription failed', { status: res.status });
    const data = await res.json();
    return {
      text: typeof data.text === 'string' ? data.text : '',
      refinedText: typeof data.refined_text === 'string' ? data.refined_text : undefined,
      language: data.language,
      durationS: data.duration_s,
      segments: Array.isArray(data.segments) ? data.segments.slice(0, 500) : [],
    };
  }
}
