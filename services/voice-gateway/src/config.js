import { readBool, readInt, readString, readUrl } from '@omni/shared';

export function loadConfig(env = process.env) {
  const production = String(env.NODE_ENV || '').toLowerCase() === 'production';
  const mediaToken = readString(env, 'MEDIA_TOKEN', { fallback: production ? undefined : 'dev-media-token' });
  const contextSecret = readString(env, 'CALL_CONTEXT_SECRET', {
    fallback: production ? undefined : 'dev-context-secret-change-me-32chars',
    min: 32,
  });
  if (production && (!mediaToken || !contextSecret)) {
    throw new Error('MEDIA_TOKEN and CALL_CONTEXT_SECRET are required in production');
  }
  return {
    production,
    port: readInt(env, 'PORT', { fallback: 18102, min: 1, max: 65535 }),
    bindHost: readString(env, 'BIND_HOST', { fallback: '0.0.0.0' }),
    maxSessions: readInt(env, 'MAX_MEDIA_SESSIONS', { fallback: 500, min: 1, max: 100000 }),
    mediaToken,
    contextSecret,
    devTenantId: readString(env, 'DEFAULT_TENANT_ID', { fallback: undefined }),
    trustProxy: readBool(env, 'TRUST_PROXY', false),
    esl: {
      host: readString(env, 'FREESWITCH_ESL_HOST', { fallback: '127.0.0.1' }),
      port: readInt(env, 'FREESWITCH_ESL_PORT', { fallback: 8021, min: 1, max: 65535 }),
      password: readString(env, 'FREESWITCH_ESL_PASSWORD', { fallback: '' }),
    },
    ollama: {
      url: readUrl(env, 'OLLAMA_URL', { fallback: 'http://127.0.0.1:11434' }),
      model: readString(env, 'OLLAMA_MODEL', { fallback: 'qwen2.5:7b-instruct' }),
      embedModel: readString(env, 'OLLAMA_EMBED_MODEL', { fallback: 'nomic-embed-text' }),
      timeoutMs: readInt(env, 'OLLAMA_TIMEOUT_MS', { fallback: 30000, min: 500, max: 300000 }),
    },
    voiceStudio: {
      url: readUrl(env, 'VOICE_STUDIO_ADAPTER_URL', { fallback: 'http://127.0.0.1:18103' }),
      voice: readString(env, 'VOICE_STUDIO_VOICE', { fallback: 'default' }),
      timeoutMs: readInt(env, 'VOICE_STUDIO_TIMEOUT_MS', { fallback: 30000, min: 500, max: 300000 }),
    },
    vad: {
      energyThreshold: readInt(env, 'VAD_ENERGY_THRESHOLD', { fallback: 500, min: 1 }),
      speechStartMs: readInt(env, 'VAD_SPEECH_START_MS', { fallback: 60, min: 20 }),
      speechEndMs: readInt(env, 'VAD_SPEECH_END_MS', { fallback: 300, min: 60 }),
      bargeInMs: readInt(env, 'VAD_BARGE_IN_MS', { fallback: 180, min: 60 }),
    },
    llm: {
      systemPrompt: readString(env, 'LLM_SYSTEM_PROMPT', {
        fallback: 'You are a concise contact-centre voice assistant. Answer in one or two short sentences. Never request card numbers; if the caller needs payment, offer a secure payment step. If unsure, offer a human agent.',
      }),
      maxTokens: readInt(env, 'LLM_MAX_TOKENS', { fallback: 160, min: 16, max: 1024 }),
    },
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
  };
}
