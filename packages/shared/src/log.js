const REDACTED = '[redacted]';
const SECRET_KEYS = new Set([
  'authorization', 'cookie', 'set-cookie', 'api_key', 'apikey', 'api-key',
  'password', 'passwd', 'secret', 'token', 'access_token', 'refresh_token',
  'id_token', 'client_secret', 'private_key', 'digits', 'dtmf',
  'transcript_raw', 'audio', 'audio_base64', 'pcm', 'card', 'pan', 'cvv', 'cvc',
]);
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function serializeError(err, depth) {
  return {
    name: err.name || 'Error',
    message: err.message || 'error',
    code: err.code,
    ...(err.stack && depth < 2 ? { stack: err.stack.split('\n').slice(0, 5).join('\n') } : {}),
  };
}

export function redact(value, depth = 0) {
  if (depth > 6) return '[depth-limit]';
  if (value === null || value === undefined) return value;
  if (value instanceof Error) return serializeError(value, depth);
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redact(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SECRET_KEYS.has(key.toLowerCase()) ? REDACTED : redact(item, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 2000) return `${value.slice(0, 2000)}...[truncated]`;
  return value;
}

export function createLogger({
  service, level = 'info', sink = console, now = () => new Date(),
} = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  return function log(lvl, event, fields = {}) {
    const effective = LEVELS[lvl] ? lvl : 'info';
    if (LEVELS[effective] < threshold) return;
    const line = {
      ts: now().toISOString(),
      level: effective,
      service,
      event,
      ...redact(fields),
    };
    const text = JSON.stringify(line);
    if (effective === 'error' && typeof sink.error === 'function') sink.error(text);
    else sink.log(text);
  };
}
