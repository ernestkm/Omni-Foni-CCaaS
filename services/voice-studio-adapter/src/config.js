import { readInt, readString, readUrl } from '@omni/shared';

export function loadConfig(env = process.env) {
  return {
    port: readInt(env, 'PORT', { fallback: 18103, min: 1, max: 65535 }),
    bindHost: readString(env, 'BIND_HOST', { fallback: '0.0.0.0' }),
    voiceStudioUrl: readUrl(env, 'VOICESTUDIO_BASE_URL', {
      fallback: 'http://127.0.0.1:3900',
    }),
    apiKey: readString(env, 'VOICESTUDIO_API_KEY', { fallback: '' }),
    ttsModel: readString(env, 'VOICESTUDIO_TTS_MODEL', { fallback: 'omnivoice' }),
    ttsVoice: readString(env, 'VOICESTUDIO_TTS_VOICE', { fallback: 'default' }),
    asrMode: readString(env, 'VOICESTUDIO_ASR_MODE', { fallback: 'fast' }),
    timeoutMs: readInt(env, 'VOICESTUDIO_TIMEOUT_MS', { fallback: 30000, min: 500, max: 300000 }),
    cacheDir: readString(env, 'VOICESTUDIO_CACHE_DIR', { fallback: '/tmp/omni-voice-cache' }),
    cacheMaxBytes: readInt(env, 'VOICESTUDIO_CACHE_MAX_BYTES', {
      fallback: 64 * 1024 * 1024, min: 0,
    }),
    soxBin: readString(env, 'SOX_BIN', { fallback: 'sox' }),
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
  };
}
