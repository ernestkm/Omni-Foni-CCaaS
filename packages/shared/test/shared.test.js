import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ConfigError, readBool, readInt, readString, readUrl,
} from '../src/config.js';
import { createLogger, redact } from '../src/log.js';
import {
  ValidationError, clamp, isUuid, requireEnum, requireString, requireUuid,
} from '../src/validation.js';
import {
  createContextSigner, createTenantResolver, requireAnyRole, requireRole,
} from '../src/tenant.js';
import { createRouter } from '../src/http.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

test('config readers validate types and ranges', () => {
  assert.equal(readString({ A: ' x ' }, 'A'), 'x');
  assert.equal(readString({}, 'A', { fallback: 'fallback' }), 'fallback');
  assert.throws(() => readString({}, 'A', { required: true }), ConfigError);
  assert.equal(readInt({ N: '10' }, 'N', { min: 1, max: 20 }), 10);
  assert.throws(() => readInt({ N: '0' }, 'N', { min: 1 }), ConfigError);
  assert.equal(readBool({ B: 'yes' }, 'B'), true);
  assert.throws(() => readBool({ B: 'maybe' }, 'B'), ConfigError);
  assert.equal(readUrl({ U: 'https://example.test/' }, 'U'), 'https://example.test');
  assert.throws(() => readUrl({ U: 'ftp://example.test' }, 'U'), ConfigError);
});

test('validation rejects malformed tenant identifiers and enums', () => {
  assert.equal(isUuid(TENANT), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(requireUuid(TENANT, 'tenant'), TENANT);
  assert.throws(() => requireUuid('nope', 'tenant'), ValidationError);
  assert.equal(requireEnum('barge', 'mode', ['listen', 'whisper', 'barge']), 'barge');
  assert.throws(() => requireEnum('drop', 'mode', ['listen']), ValidationError);
  assert.equal(requireString('hello', 'text'), 'hello');
  assert.throws(() => requireString('', 'text'), ValidationError);
  assert.equal(clamp(11, 0, 10), 10);
});

test('redaction removes secrets recursively and keeps safe fields', () => {
  const out = redact({
    authorization: 'Bearer secret',
    nested: { api_key: 'k', password: 'p', ok: 'visible' },
    list: [{ token: 't' }, { value: 1 }],
    error: Object.assign(new Error('boom'), { code: 'E_BOOM' }),
  });
  assert.equal(out.authorization, '[redacted]');
  assert.equal(out.nested.api_key, '[redacted]');
  assert.equal(out.nested.password, '[redacted]');
  assert.equal(out.nested.ok, 'visible');
  assert.equal(out.list[0].token, '[redacted]');
  assert.equal(out.list[1].value, 1);
  assert.equal(out.error.message, 'boom');
  assert.equal(out.error.code, 'E_BOOM');
});

test('logger emits JSON lines and respects the level threshold', () => {
  const lines = [];
  const log = createLogger({
    service: 'test',
    level: 'warn',
    sink: { log: (line) => lines.push(line), error: (line) => lines.push(line) },
    now: () => new Date('2026-12-15T00:00:00.000Z'),
  });
  log('info', 'ignored', {});
  log('warn', 'kept', { token: 'secret', ok: true });
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.service, 'test');
  assert.equal(parsed.event, 'kept');
  assert.equal(parsed.token, '[redacted]');
  assert.equal(parsed.ok, true);
});

test('router matches parameters and reports misses', () => {
  const router = createRouter();
  router.get('/calls/:id', () => {});
  const hit = router.match('GET', `/calls/${TENANT}`);
  assert.equal(hit.params.id, TENANT);
  assert.equal(router.match('POST', `/calls/${TENANT}`), null);
  assert.equal(router.match('GET', '/calls'), null);
});

test('router dispatch exposes params on the request and the context', async () => {
  const router = createRouter();
  let seen;
  router.get('/calls/:id', async (req, res, context) => {
    seen = { fromRequest: req.params.id, fromContext: context.params.id };
    res.end('ok');
  });
  const handled = await router.dispatch(
    { method: 'GET', url: `/calls/${TENANT}`, headers: {} },
    { end() {} },
  );
  assert.equal(handled, true);
  assert.deepEqual(seen, { fromRequest: TENANT, fromContext: TENANT });
});

test('signed service context is tamper-evident and tenant-scoped', () => {
  let now = 1_000_000;
  const signer = createContextSigner('x'.repeat(40), { ttlMs: 1000, now: () => now });
  const token = signer.issue({ tenantId: TENANT, subject: 'svc', roles: ['agent'] });
  const identity = signer.verify(token);
  assert.equal(identity.tenantId, TENANT);
  assert.deepEqual(identity.roles, ['agent']);
  assert.throws(() => signer.verify(`${token}x`), ValidationError);
  now += 2000;
  assert.throws(() => signer.verify(token), ValidationError);
  assert.throws(() => signer.issue({ tenantId: 'bad' }), ValidationError);
});

test('tenant resolver prefers signed context and falls back to a verifier', async () => {
  const signer = createContextSigner('y'.repeat(40));
  const resolver = createTenantResolver({
    signer,
    verifier: async () => ({ tenantId: OTHER, roles: ['admin'] }),
  });
  const fromContext = await resolver({
    headers: { 'x-omni-context': signer.issue({ tenantId: TENANT, roles: [] }) },
  });
  assert.equal(fromContext.tenantId, TENANT);
  const fromBearer = await resolver({ headers: { authorization: 'Bearer abc' } });
  assert.equal(fromBearer.tenantId, OTHER);
  await assert.rejects(() => resolver({ headers: {} }), ValidationError);
});

test('role checks are explicit', () => {
  assert.doesNotThrow(() => requireRole({ roles: ['supervisor'] }, 'supervisor'));
  assert.throws(() => requireRole({ roles: ['agent'] }, 'supervisor'), ValidationError);
  assert.doesNotThrow(() => requireAnyRole({ roles: ['admin'] }, ['admin', 'supervisor']));
  assert.throws(() => requireAnyRole({ roles: ['agent'] }, ['admin', 'supervisor']), ValidationError);
  assert.throws(() => requireAnyRole({}, ['admin']), ValidationError);
});
