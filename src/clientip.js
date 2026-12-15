import { isIP } from 'node:net';
import { trustProxy as configuredTrustProxy } from './config.js';

function normalize(ip) {
  if (typeof ip !== 'string') return null;
  let text = ip.trim();
  if (text.startsWith('[') && text.includes(']')) {
    text = text.slice(1, text.indexOf(']'));
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(text)) {
    text = text.slice(0, text.lastIndexOf(':'));
  }
  if (text.startsWith('::ffff:')) text = text.slice(7);
  return isIP(text) ? text : null;
}

export function clientIp(req, trustProxy = configuredTrustProxy) {
  const remote = normalize(req?.socket?.remoteAddress) || req?.socket?.remoteAddress || null;
  if (!trustProxy || !req?.headers) return remote;

  const realIp = req.headers['x-real-ip'];
  const real = normalize(Array.isArray(realIp) ? realIp[0] : realIp);
  if (real) return real;

  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  if (typeof raw !== 'string') return remote;

  // The rightmost entry is the hop appended by our own trusted proxy.
  // The leftmost entry is client-controlled and must never be trusted.
  const entries = raw.split(',').map(normalize).filter(Boolean);
  return entries.at(-1) || remote;
}
