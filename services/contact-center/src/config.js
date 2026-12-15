import { readInt, readList, readString } from '@omni/shared';

export function loadConfig(env = process.env) {
  const production = String(env.NODE_ENV || '').toLowerCase() === 'production';
  const contextSecret = readString(env, 'CONTEXT_SECRET', {
    fallback: production ? undefined : 'dev-context-secret-change-me-32chars',
    min: 32,
  });
  if (production && !contextSecret) throw new Error('CONTEXT_SECRET is required in production');
  return {
    production,
    port: readInt(env, 'PORT', { fallback: 18100, min: 1, max: 65535 }),
    contextSecret,
    oidc: {
      issuer: readString(env, 'KEYCLOAK_ISSUER', { fallback: undefined }),
      jwksUrl: readString(env, 'KEYCLOAK_JWKS_URL', { fallback: undefined }),
      audience: readString(env, 'KEYCLOAK_AUDIENCE', { fallback: 'ccaas-spa' }),
    },
    databaseUrl: readString(env, 'DATABASE_URL', { fallback: undefined }),
    ingestSecret: readString(env, 'INGEST_SECRET', {
      fallback: production ? undefined : 'dev-ingest-secret-change-me',
      min: 16,
    }),
    webhook: {
      secret: readString(env, 'WEBHOOK_SECRET', {
        fallback: production ? undefined : 'dev-webhook-secret-change-me',
        min: 16,
      }),
      allowlist: readList(env, 'WEBHOOK_ALLOWLIST', []),
      crmUrl: readString(env, 'CRM_WEBHOOK_URL', { fallback: undefined }),
    },
    supervisorCommandUrl: readString(env, 'VOICE_GATEWAY_CONTROL_URL', { fallback: undefined }),
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
  };
}
