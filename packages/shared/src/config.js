export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

function present(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function readString(env, name, {
  fallback, required = false, min = 0, max = Number.MAX_SAFE_INTEGER, pattern,
} = {}) {
  const raw = env[name];
  if (!present(raw)) {
    if (required) throw new ConfigError(`${name} is required`);
    return fallback;
  }
  const value = raw.trim();
  if (value.length < min || value.length > max) {
    throw new ConfigError(`${name} must be ${min}-${max} characters`);
  }
  if (pattern && !pattern.test(value)) {
    throw new ConfigError(`${name} has an invalid format`);
  }
  return value;
}

export function readInt(env, name, {
  fallback, required = false, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER,
} = {}) {
  const raw = env[name];
  if (!present(raw)) {
    if (required) throw new ConfigError(`${name} is required`);
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

export function readBool(env, name, fallback = false) {
  const raw = env[name];
  if (!present(raw)) return fallback;
  const value = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new ConfigError(`${name} must be a boolean`);
}

export function readUrl(env, name, {
  fallback, required = false, protocols = ['http:', 'https:'],
} = {}) {
  const value = readString(env, name, { fallback, required });
  if (value === undefined) return undefined;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${name} must be an absolute URL`);
  }
  if (!protocols.includes(url.protocol)) {
    throw new ConfigError(`${name} must use ${protocols.join(' or ')}`);
  }
  return url.toString().replace(/\/$/, '');
}

export function readList(env, name, fallback = []) {
  const raw = env[name];
  if (!present(raw)) return fallback;
  return raw.split(',').map((item) => item.trim()).filter(Boolean);
}

export function loadServiceConfig(env = process.env, {
  service, defaultPort, required = [], defaults = {},
} = {}) {
  if (!service) throw new ConfigError('service name is required');
  for (const name of required) {
    if (!present(env[name])) throw new ConfigError(`${name} is required for ${service}`);
  }
  return {
    service,
    port: readInt(env, 'PORT', { fallback: defaultPort, min: 1, max: 65535 }),
    logLevel: readString(env, 'LOG_LEVEL', { fallback: 'info' }),
    tenantId: readString(env, 'DEFAULT_TENANT_ID', { fallback: undefined }),
    ...defaults,
  };
}
