import { readBool, readInt, readString } from '@omni/shared';

export function loadConfig(env = process.env) {
  const production = String(env.NODE_ENV || '').toLowerCase() === 'production';
  const contextSecret = readString(env, 'CONTEXT_SECRET', {
    fallback: production ? undefined : 'dev-context-secret-change-me-32chars',
    min: 32,
  });
  const xmlCurlToken = readString(env, 'XML_CURL_TOKEN', {
    fallback: production ? undefined : 'dev-xml-curl-token',
    min: 16,
  });
  if (production && (!contextSecret || !xmlCurlToken)) {
    throw new Error('CONTEXT_SECRET and XML_CURL_TOKEN are required in production');
  }
  return {
    production,
    port: readInt(env, 'PORT', { fallback: 18105, min: 1, max: 65535 }),
    bindHost: readString(env, 'BIND_HOST', { fallback: '0.0.0.0' }),
    contextSecret,
    xmlCurlToken,
    oidc: {
      issuer: readString(env, 'KEYCLOAK_ISSUER', { fallback: undefined }),
      jwksUrl: readString(env, 'KEYCLOAK_JWKS_URL', { fallback: undefined }),
      audience: readString(env, 'KEYCLOAK_AUDIENCE', { fallback: 'ccaas-spa' }),
    },
    databaseUrl: readString(env, 'DATABASE_URL', { fallback: undefined }),
    recordingsDir: readString(env, 'RECORDINGS_DIR', {
      fallback: '/opt/omni/freeswitch/recordings',
    }),
    voicemailStorageDir: readString(env, 'VOICEMAIL_STORAGE_DIR', {
      fallback: '/opt/omni/freeswitch/storage/voicemail',
    }),
    pbxSecretKey: readString(env, 'PBX_SECRET_KEY', {
      fallback: production ? undefined : '0'.repeat(64), min: 64, max: 64,
    }),
    recordCalls: readBool(env, 'RECORD_CALLS', false),
    promptsDir: readString(env, 'PROMPTS_DIR', { fallback: '/opt/omni/freeswitch/prompts' }),
    humanFallback: readString(env, 'HUMAN_FALLBACK', {
      fallback: '7000', pattern: /^[0-9*#]{1,20}$/,
    }),
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
  };
}
