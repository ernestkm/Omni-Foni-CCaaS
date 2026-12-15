import { ValidationError } from './validation.js';

const DEFAULT_LIMIT = 1_000_000;

export function sendJson(res, status, payload, headers = {}) {
  if (res.headersSent) return res.end();
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  return res.end(body);
}

export function sendError(res, err, context = {}) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
    ? err.status : 500;
  const expose = status < 500 || err?.expose === true;
  const payload = {
    error: expose ? (err?.message || 'request failed') : 'internal error',
    ...(context.requestId ? { request_id: context.requestId } : {}),
  };
  return sendJson(res, status, payload);
}

export async function readJson(req, { limit = DEFAULT_LIMIT } = {}) {
  const type = String(req.headers['content-type'] || '').toLowerCase();
  if (type && !type.includes('application/json') && !type.includes('+json')) {
    throw new ValidationError('content-type must be application/json', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ValidationError('body too large', 413);
    chunks.push(chunk);
  }
  if (size === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ValidationError('invalid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('body must be a JSON object');
  }
  return parsed;
}

function compile(pattern) {
  const keys = [];
  const source = pattern.split('/').map((segment) => {
    if (segment.startsWith(':')) {
      keys.push(segment.slice(1));
      return '([^/]+)';
    }
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { regex: new RegExp(`^${source}/?$`), keys };
}

export function createRouter() {
  const routes = [];
  return {
    add(method, pattern, handler) {
      const { regex, keys } = compile(pattern);
      routes.push({ method: method.toUpperCase(), pattern, regex, keys, handler });
      return this;
    },
    get(pattern, handler) { return this.add('GET', pattern, handler); },
    post(pattern, handler) { return this.add('POST', pattern, handler); },
    put(pattern, handler) { return this.add('PUT', pattern, handler); },
    delete(pattern, handler) { return this.add('DELETE', pattern, handler); },
    match(method, path) {
      for (const route of routes) {
        if (route.method !== method.toUpperCase()) continue;
        const found = path.match(route.regex);
        if (!found) continue;
        const params = {};
        route.keys.forEach((key, index) => { params[key] = decodeURIComponent(found[index + 1]); });
        return { route, params };
      }
      return null;
    },
    async dispatch(req, res) {
      const url = new URL(req.url, 'http://internal');
      const matched = this.match(req.method, url.pathname);
      if (!matched) return false;
      req.params = matched.params;
      req.query = url.searchParams;
      await matched.route.handler(req, res, {
        params: matched.params,
        query: url.searchParams,
      });
      return true;
    },
  };
}

export function readBearer(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function clientAddress(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function jsonHandler(fn) {
  return async (req, res, context) => {
    try {
      const result = await fn(req, res, context);
      if (result !== undefined && !res.headersSent) sendJson(res, 200, result);
    } catch (err) {
      sendError(res, err, { requestId: req.headers['x-request-id'] });
    }
  };
}
