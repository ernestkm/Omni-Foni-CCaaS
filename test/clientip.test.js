import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientIp } from '../src/clientip.js';

function request(ip, forwarded, realIp) {
  const headers = {};
  if (forwarded !== undefined) headers['x-forwarded-for'] = forwarded;
  if (realIp !== undefined) headers['x-real-ip'] = realIp;
  return { method: 'GET', url: '/', headers, socket: { remoteAddress: ip } };
}

test('client IP ignores proxy headers when proxy trust is off', () => {
  const req = request('10.0.0.5', '203.0.113.7, 10.0.0.5', '203.0.113.7');
  assert.equal(clientIp(req, false), '10.0.0.5');
});

test('client IP prefers X-Real-IP set by our proxy', () => {
  const req = request('10.0.0.5', '1.2.3.4, 203.0.113.7', '203.0.113.7');
  assert.equal(clientIp(req, true), '203.0.113.7');
});

test('client IP uses the rightmost forwarded hop, not the spoofable leftmost', () => {
  const req = request('10.0.0.5', '1.2.3.4, 203.0.113.7');
  assert.equal(clientIp(req, true), '203.0.113.7');
});

test('invalid proxy values fall back to the socket address', () => {
  assert.equal(clientIp(request('10.0.0.5', 'not-an-ip', 'also-bad'), true), '10.0.0.5');
  assert.equal(clientIp(request('10.0.0.5', '   '), true), '10.0.0.5');
  assert.equal(clientIp(request('10.0.0.5'), true), '10.0.0.5');
  assert.equal(clientIp({ headers: {} }, true), null);
});

test('IPv4-mapped, bracketed, and port-qualified addresses are normalized', () => {
  assert.equal(clientIp(request('::ffff:10.0.0.5', '::ffff:203.0.113.7'), true), '203.0.113.7');
  assert.equal(clientIp(request('::1', '[2001:db8::1]:5060'), true), '2001:db8::1');
  assert.equal(clientIp(request('10.0.0.5', undefined, '203.0.113.7:443'), true), '203.0.113.7');
});
