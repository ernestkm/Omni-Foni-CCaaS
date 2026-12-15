import { createHmac, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { isUuid, requireUuid, ValidationError } from './validation.js';

export const TENANT_HEADER = 'x-omni-tenant';
export const CONTEXT_HEADER = 'x-omni-context';

export function createOidcVerifier({
  issuer, audience, jwksUrl, tenantClaim = 'tenant_id', clockTolerance = 5,
}) {
  if (!issuer || !audience || !jwksUrl) throw new Error('issuer, audience, and jwksUrl are required');
  const jwks = createRemoteJWKSet(new URL(jwksUrl));
  return async function verify(token) {
    if (typeof token !== 'string' || token.length === 0) {
      throw new ValidationError('bearer token required', 401);
    }
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        issuer, audience, algorithms: ['RS256'], clockTolerance,
      }));
    } catch (err) {
      throw new ValidationError(`invalid token: ${err.code || 'verification failed'}`, 401);
    }
    if (!isUuid(payload[tenantClaim])) throw new ValidationError('token has no valid tenant', 403);
    const roles = payload.realm_access?.roles || payload.roles || [];
    return {
      tenantId: payload[tenantClaim],
      subject: payload.sub,
      roles: Array.isArray(roles) ? roles : [],
      claims: payload,
    };
  };
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

export function createContextSigner(secret, { ttlMs = 60_000, now = Date.now } = {}) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('context signing secret must be at least 32 characters');
  }
  const sign = (payload) => createHmac('sha256', secret).update(payload).digest('base64url');
  return {
    issue({ tenantId, subject, roles = [] }) {
      requireUuid(tenantId, 'tenantId');
      const body = base64url(JSON.stringify({
        v: 1, tenant_id: tenantId, sub: subject, roles, exp: now() + ttlMs,
      }));
      return `${body}.${sign(body)}`;
    },
    verify(token) {
      if (typeof token !== 'string') throw new ValidationError('context token required', 401);
      const [body, signature] = token.split('.');
      if (!body || !signature) throw new ValidationError('malformed context token', 401);
      const expected = sign(body);
      const a = Buffer.from(signature);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new ValidationError('invalid context signature', 401);
      }
      let claims;
      try {
        claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      } catch {
        throw new ValidationError('malformed context payload', 401);
      }
      if (!Number.isInteger(claims.exp) || claims.exp < now()) {
        throw new ValidationError('context token expired', 401);
      }
      if (!isUuid(claims.tenant_id)) throw new ValidationError('context has no tenant', 403);
      return { tenantId: claims.tenant_id, subject: claims.sub, roles: claims.roles || [] };
    },
  };
}

export function createTenantResolver({ verifier, signer, allowSignedContext = true } = {}) {
  return async function resolve(req) {
    const context = req.headers[CONTEXT_HEADER];
    if (allowSignedContext && signer && typeof context === 'string') {
      return signer.verify(context);
    }
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? header.match(/^Bearer\s+(.+)$/i) : null;
    if (!verifier || !match) throw new ValidationError('authentication required', 401);
    return verifier(match[1].trim());
  };
}

export function requireRole(identity, role) {
  if (!identity?.roles?.includes(role)) throw new ValidationError(`role ${role} required`, 403);
  return identity;
}

export function requireAnyRole(identity, roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  if (!identity?.roles?.some((role) => allowed.includes(role))) {
    throw new ValidationError(`one of roles required: ${allowed.join(', ')}`, 403);
  }
  return identity;
}
