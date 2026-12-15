// Creates a PBX extension and registers it over WebSocket SIP with digest auth.
// Prints only the extension and status. The SIP password stays in memory.
// Usage: CONTEXT_SECRET=... TENANT_ID=<uuid> node scripts/sip-ws-register-test.js
import { createHash, randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { createContextSigner } from '../packages/shared/src/tenant.js';

const PBX_URL = process.env.PBX_URL || 'http://127.0.0.1:18105';
const FS_WS_URL = process.env.FS_WS_URL || 'ws://127.0.0.1:7444';
const TENANT_ID = process.env.TENANT_ID;
const SIP_DOMAIN = process.env.SIP_DOMAIN || 'pbx.omni.local';
const CONTEXT_SECRET = process.env.CONTEXT_SECRET;

if (!TENANT_ID || !CONTEXT_SECRET) {
  console.error('TENANT_ID and CONTEXT_SECRET are required');
  process.exit(1);
}

const md5 = (value) => createHash('md5').update(value).digest('hex');
const signer = createContextSigner(CONTEXT_SECRET);
const context = signer.issue({ tenantId: TENANT_ID, subject: 'sip-ws-test', roles: ['admin'] });
const headers = { 'x-omni-context': context, 'content-type': 'application/json' };

async function call(url, options) {
  const res = await fetch(url, options);
  return { status: res.status, body: await res.json().catch(() => null) };
}

const domains = await call(`${PBX_URL}/api/pbx/domains`, { headers });
let domain = domains.body.domains.find((row) => row.name === SIP_DOMAIN);
if (!domain) {
  const created = await call(`${PBX_URL}/api/pbx/domains`, {
    method: 'POST', headers, body: JSON.stringify({ name: SIP_DOMAIN }),
  });
  if (created.status !== 201) throw new Error(`domain create failed: ${created.status}`);
  domain = created.body;
}

const extension = String(Date.now()).slice(-6);
const created = await call(`${PBX_URL}/api/pbx/extensions`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ domainId: domain.id, extension, displayName: 'WS Test' }),
});
if (created.status !== 201) throw new Error(`extension create failed: ${created.status}`);
const password = created.body.password;

const ws = new WebSocket(FS_WS_URL, 'sip');
await new Promise((resolve, reject) => {
  ws.once('open', resolve);
  ws.once('error', reject);
});
const messages = [];
ws.on('message', (data) => messages.push(String(data)));

const callId = randomUUID();
const fromTag = randomUUID().slice(0, 8);
const branch = () => `z9hG4bK${randomUUID().replace(/-/g, '').slice(0, 16)}`;

function buildRegister({ cseq, authorization, expires = 60 }) {
  return [
    `REGISTER sip:${SIP_DOMAIN} SIP/2.0`,
    `Via: SIP/2.0/WS 127.0.0.1:5060;branch=${branch()}`,
    'Max-Forwards: 70',
    `From: <sip:${extension}@${SIP_DOMAIN}>;tag=${fromTag}`,
    `To: <sip:${extension}@${SIP_DOMAIN}>`,
    `Call-ID: ${callId}`,
    `CSeq: ${cseq} REGISTER`,
    `Contact: <sip:${extension}@127.0.0.1:5060;transport=ws>`,
    `Expires: ${expires}`,
    'User-Agent: Omni-SIP-WS-Test',
    ...(authorization ? [`Authorization: ${authorization}`] : []),
    'Content-Length: 0',
    '', '',
  ].join('\r\n');
}

function waitFor(predicate, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const found = messages.find(predicate);
      if (found) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('SIP response timeout'));
      }
    }, 50);
  });
}

ws.send(buildRegister({ cseq: 1 }));
const challenge = await waitFor((message) => message.startsWith('SIP/2.0 401'));
const www = challenge.split('\r\n').find((line) => line.toLowerCase().startsWith('www-authenticate:'));
const params = {};
for (const match of www.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
  params[match[1].toLowerCase()] = match[2] ?? match[3];
}
const { realm, nonce, qop, opaque } = params;
const cnonce = randomUUID().replace(/-/g, '').slice(0, 8);
const nc = '00000001';
const uri = `sip:${SIP_DOMAIN}`;
const ha1 = md5(`${extension}:${realm}:${password}`);
const ha2 = md5(`REGISTER:${uri}`);
const response = qop
  ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
  : md5(`${ha1}:${nonce}:${ha2}`);
const authorization = [
  `Digest username="${extension}"`,
  `realm="${realm}"`,
  `nonce="${nonce}"`,
  `uri="${uri}"`,
  `response="${response}"`,
  'algorithm=MD5',
  ...(qop ? [`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`] : []),
  ...(opaque ? [`opaque="${opaque}"`] : []),
].join(', ');

ws.send(buildRegister({ cseq: 2, authorization }));
const ok = await waitFor((message) => message.startsWith('SIP/2.0 200'));
console.log(`registered extension ${extension} on ${SIP_DOMAIN}: ${ok.split('\r\n')[0]}`);
ws.close();
