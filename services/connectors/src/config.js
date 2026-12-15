import { readInt, readString } from '@omni/shared';

export function loadConfig(env = process.env) {
  const production = String(env.NODE_ENV || '').toLowerCase() === 'production';
  const contextSecret = readString(env, 'CONTEXT_SECRET', {
    fallback: production ? undefined : 'dev-context-secret-change-me-32chars',
    min: 32,
  });
  if (production && !contextSecret) throw new Error('CONTEXT_SECRET is required in production');
  return {
    production,
    port: readInt(env, 'PORT', { fallback: 18104, min: 1, max: 65535 }),
    bindHost: readString(env, 'BIND_HOST', { fallback: '0.0.0.0' }),
    contextSecret,
    databaseUrl: readString(env, 'DATABASE_URL', { fallback: undefined }),
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
  };
}
