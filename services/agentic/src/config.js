import { readInt, readList, readString, readUrl } from '@omni/shared';

export function loadConfig(env = process.env) {
  const production = String(env.NODE_ENV || '').toLowerCase() === 'production';
  const contextSecret = readString(env, 'CONTEXT_SECRET', {
    fallback: production ? undefined : 'dev-context-secret-change-me-32chars',
    min: 32,
  });
  if (production && !contextSecret) throw new Error('CONTEXT_SECRET is required in production');
  return {
    production,
    port: readInt(env, 'PORT', { fallback: 18101, min: 1, max: 65535 }),
    contextSecret,
    oidc: {
      issuer: readString(env, 'KEYCLOAK_ISSUER', { fallback: undefined }),
      jwksUrl: readString(env, 'KEYCLOAK_JWKS_URL', { fallback: undefined }),
      audience: readString(env, 'KEYCLOAK_AUDIENCE', { fallback: 'ccaas-spa' }),
    },
    databaseUrl: readString(env, 'DATABASE_URL', { fallback: undefined }),
    embeddingDim: readInt(env, 'EMBEDDING_DIM', { fallback: 768, min: 1, max: 4096 }),
    ollama: {
      url: readUrl(env, 'OLLAMA_URL', { fallback: 'http://127.0.0.1:11434' }),
      model: readString(env, 'OLLAMA_MODEL', { fallback: 'qwen2.5:7b-instruct' }),
      embedModel: readString(env, 'OLLAMA_EMBED_MODEL', { fallback: 'nomic-embed-text' }),
      timeoutMs: readInt(env, 'OLLAMA_TIMEOUT_MS', { fallback: 30000, min: 500, max: 300000 }),
    },
    workflowToken: readString(env, 'WORKFLOW_TOKEN', { fallback: undefined, min: 16 }),
    workflowAdminUrl: readString(env, 'WORKFLOW_ADMIN_URL', { fallback: 'http://workflow:1880' }),
    workflow: {
      url: readString(env, 'WORKFLOW_WEBHOOK_URL', { fallback: undefined }),
      secret: readString(env, 'WORKFLOW_SECRET', { fallback: undefined }),
      allowlist: readList(env, 'WORKFLOW_ALLOWLIST', []),
    },
    toolEndpoints: {
      'crm.lookup': readString(env, 'TOOL_CRM_URL', { fallback: undefined }),
      'ticket.create': readString(env, 'TOOL_TICKET_URL', { fallback: undefined }),
      'callback.schedule': readString(env, 'TOOL_CALLBACK_URL', { fallback: undefined }),
      'disposition.write': readString(env, 'TOOL_DISPOSITION_URL', { fallback: undefined }),
    },
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
  };
}
