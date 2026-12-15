import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ValidationError, createContextSigner, createLogger, createMetrics, createOidcVerifier,
  createPool, createRouter, createTenantResolver, readJson, requireAnyRole, requireArray,
  requireEnum, requireString, requireUuid, sendError, sendJson,
} from '@omni/shared';
import { loadConfig } from './config.js';
import { createMemoryStore, createPostgresStore } from './store.js';
import {
  a1Hash, emptyDocument, renderDialplan, renderDirectory,
} from './xml.js';
import { describeCdrXml, parseCdrXml } from './cdr.js';
import { openRecording } from './recordings.js';
import { decryptSecret, encryptSecret } from './crypto.js';
import { listMessages, resolveMessagePath } from './voicemail-storage.js';

const DOMAIN_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
const CONTEXT_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const EXTENSION_RE = /^[0-9*#]{1,20}$/;

function readText(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new ValidationError('body too large', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readForm(req, limit = 200_000) {
  return new URLSearchParams(await readText(req, limit));
}

function tokenMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function publicExtension(row, domainName) {
  return {
    id: row.id,
    extension: row.extension,
    displayName: row.displayName,
    domain: domainName,
    enabled: row.enabled,
    dnd: Boolean(row.dnd),
    forwardTo: row.forwardTo || null,
    forwardMode: row.forwardMode || 'always',
  };
}

export function createPbxServer({
  config = loadConfig(),
  logger = createLogger({ service: 'pbx', level: config.logLevel }),
  store,
  metrics = createMetrics(),
  resolver,
} = {}) {
  if (!store) throw new Error('store is required');
  const signer = createContextSigner(config.contextSecret);
  const verifier = config.oidc?.issuer && config.oidc?.jwksUrl
    ? createOidcVerifier(config.oidc) : null;
  const resolve = resolver || createTenantResolver({ signer, verifier });
  const router = createRouter();

  function requireXmlToken(req, url) {
    const header = req.headers['x-omni-xml-token'];
    const given = url.searchParams.get('token') || (Array.isArray(header) ? header[0] : header);
    if (!tokenMatches(given, config.xmlCurlToken)) {
      throw new ValidationError('invalid xml provider token', 403);
    }
  }

  function sendXml(res, xml) {
    res.writeHead(200, {
      'content-type': 'text/xml; charset=utf-8',
      'x-content-type-options': 'nosniff',
    });
    res.end(xml);
  }

  router.get('/healthz', async (req, res) => {
    sendJson(res, 200, { ok: true, service: 'pbx' });
  });
  router.get('/metrics', async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(metrics.render());
  });

  router.post('/api/pbx/domains', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const name = requireString(body.name, 'name', { max: 253 }).toLowerCase();
    if (!DOMAIN_RE.test(name)) throw new ValidationError('name must be a valid SIP domain');
    const context = body.context
      ? requireString(body.context, 'context', { max: 64 }) : 'default';
    if (!CONTEXT_RE.test(context)) throw new ValidationError('context has an invalid format');
    const domain = await store.createDomain({
      tenantId: identity.tenantId, name, context,
    });
    sendJson(res, 201, domain);
  });

  router.get('/api/pbx/domains', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, { domains: await store.listDomains(identity.tenantId) });
  });

  router.post('/api/pbx/extensions', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const domainId = requireUuid(body.domainId, 'domainId');
    const extension = requireString(body.extension, 'extension', { max: 20 });
    if (!EXTENSION_RE.test(extension)) throw new ValidationError('extension must be digits, * or #');
    const displayName = requireString(body.displayName, 'displayName', { max: 100 });
    const domain = await store.getDomain({ tenantId: identity.tenantId, id: domainId });
    if (!domain) throw new ValidationError('domain not found', 404);
    const password = randomBytes(12).toString('base64url');
    const row = await store.createExtension({
      tenantId: identity.tenantId,
      domainId,
      extension,
      displayName,
      a1Hash: a1Hash(extension, domain.name, password),
    });
    metrics.inc('pbx_extensions_total');
    sendJson(res, 201, { ...publicExtension(row, domain.name), password });
  });

  router.get('/api/pbx/extensions', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const [rows, domains] = await Promise.all([
      store.listExtensions(identity.tenantId),
      store.listDomains(identity.tenantId),
    ]);
    const names = new Map(domains.map((domain) => [domain.id, domain.name]));
    sendJson(res, 200, {
      extensions: rows.map((row) => publicExtension(row, names.get(row.domainId) || '')),
    });
  });

  router.add('PATCH', '/api/pbx/extensions/:id/settings', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const id = requireUuid(req.params.id, 'id');
    const dnd = Boolean(body.dnd);
    const forwardMode = requireEnum(
      body.forwardMode ?? 'always', 'forwardMode', ['always', 'busy', 'no_answer'],
    );
    let forwardTo = null;
    if (body.forwardTo !== undefined && body.forwardTo !== null
      && String(body.forwardTo).trim() !== '') {
      forwardTo = requireString(String(body.forwardTo), 'forwardTo', { max: 20 });
      if (!/^[0-9*#]{1,20}$/.test(forwardTo)) {
        throw new ValidationError('forwardTo must be digits, * or #');
      }
    }
    const updated = await store.updateExtensionSettings({
      tenantId: identity.tenantId, id, dnd, forwardTo, forwardMode,
    });
    sendJson(res, 200, publicExtension(updated));
  });

  router.post('/api/pbx/blocked-numbers', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const domainId = requireUuid(body.domainId, 'domainId');
    const number = requireString(body.number, 'number', { max: 20 });
    if (!/^\+?[0-9]{3,20}$/.test(number)) {
      throw new ValidationError('number must be 3-20 digits with an optional leading +');
    }
    const reason = body.reason ? requireString(body.reason, 'reason', { max: 200 }) : null;
    const domain = await store.getDomain({ tenantId: identity.tenantId, id: domainId });
    if (!domain) throw new ValidationError('domain not found', 404);
    sendJson(res, 201, await store.createBlockedNumber({
      tenantId: identity.tenantId, domainId, number, reason,
    }));
  });

  router.get('/api/pbx/blocked-numbers', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, { blockedNumbers: await store.listBlockedNumbers(identity.tenantId) });
  });

  router.add('DELETE', '/api/pbx/blocked-numbers/:id', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    sendJson(res, 200, await store.deleteBlockedNumber({
      tenantId: identity.tenantId, id: req.params.id,
    }));
  });

  router.post('/api/pbx/ring-groups', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const domainId = requireUuid(body.domainId, 'domainId');
    const number = requireString(body.number, 'number', { max: 10 });
    if (!/^[0-9]{2,10}$/.test(number)) throw new ValidationError('number must be 2-10 digits');
    const name = requireString(body.name, 'name', { max: 100 });
    const strategy = requireEnum(
      body.strategy ?? 'simultaneous', 'strategy', ['simultaneous', 'sequential'],
    );
    const members = requireArray(body.members, 'members', { min: 1, max: 50 })
      .map((member) => requireString(member, 'member', { max: 20 }));
    if (members.some((member) => !EXTENSION_RE.test(member))) {
      throw new ValidationError('member must be digits, * or #');
    }
    if (new Set(members).size !== members.length) {
      throw new ValidationError('members must be unique');
    }
    const domain = await store.getDomain({ tenantId: identity.tenantId, id: domainId });
    if (!domain) throw new ValidationError('domain not found', 404);
    const known = new Set(
      (await store.listExtensions(identity.tenantId))
        .filter((row) => row.domainId === domainId)
        .map((row) => row.extension),
    );
    if (members.some((member) => !known.has(member))) {
      throw new ValidationError('member is not an extension of this domain');
    }
    const group = await store.createRingGroup({
      tenantId: identity.tenantId, domainId, number, name, strategy, members,
    });
    sendJson(res, 201, group);
  });

  router.get('/api/pbx/ring-groups', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, { ringGroups: await store.listRingGroups(identity.tenantId) });
  });

  router.post('/api/pbx/voicemail-boxes', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    if (!config.pbxSecretKey) throw new ValidationError('voicemail encryption key not configured', 503);
    const body = await readJson(req);
    const domainId = requireUuid(body.domainId, 'domainId');
    const extension = requireString(body.extension, 'extension', { max: 20 });
    if (!EXTENSION_RE.test(extension)) throw new ValidationError('extension must be digits, * or #');
    const domain = await store.getDomain({ tenantId: identity.tenantId, id: domainId });
    if (!domain) throw new ValidationError('domain not found', 404);
    const pin = String(randomInt(100000, 1000000));
    const box = await store.createVoicemailBox({
      tenantId: identity.tenantId,
      domainId,
      extension,
      pinEncrypted: encryptSecret(config.pbxSecretKey, pin),
    });
    sendJson(res, 201, {
      id: box.id, extension: box.extension, domain: domain.name, pin,
    });
  });

  router.get('/api/pbx/voicemail-boxes/:id/messages', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const box = await store.getVoicemailBox({ tenantId: identity.tenantId, id: req.params.id });
    if (!box) throw new ValidationError('voicemail box not found', 404);
    const messages = await listMessages({
      storageDir: config.voicemailStorageDir,
      domain: box.domain,
      extension: box.extension,
    });
    sendJson(res, 200, { messages });
  });

  router.get('/api/pbx/voicemail-boxes/:id/messages/:messageId/audio', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const box = await store.getVoicemailBox({ tenantId: identity.tenantId, id: req.params.id });
    if (!box) throw new ValidationError('voicemail box not found', 404);
    const file = await resolveMessagePath({
      storageDir: config.voicemailStorageDir,
      domain: box.domain,
      extension: box.extension,
      messageId: req.params.messageId,
    });
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw new ValidationError('message not found', 404);
    res.writeHead(200, {
      'content-type': 'audio/wav',
      'content-length': info.size,
      'content-disposition': `inline; filename="${req.params.messageId}.wav"`,
      'x-content-type-options': 'nosniff',
    });
    createReadStream(file).pipe(res);
  });

  router.get('/api/pbx/voicemail-boxes', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const boxes = await store.listVoicemailBoxes(identity.tenantId);
    sendJson(res, 200, {
      voicemailBoxes: boxes.map((box) => ({
        id: box.id, extension: box.extension, domain: box.domain, enabled: box.enabled,
      })),
    });
  });

  router.post('/api/pbx/ivr-menus', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const domainId = requireUuid(body.domainId, 'domainId');
    const number = requireString(body.number, 'number', { max: 10 });
    if (!/^[0-9]{2,10}$/.test(number)) throw new ValidationError('number must be 2-10 digits');
    const name = requireString(body.name, 'name', { max: 100 });
    const greeting = body.greeting
      ? requireString(body.greeting, 'greeting', { max: 500 })
      : 'tone_stream://%(300,0,440)';
    const timeoutSeconds = body.timeoutSeconds ?? 5;
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 60) {
      throw new ValidationError('timeoutSeconds must be 1-60');
    }
    const maxAttempts = body.maxAttempts ?? 3;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
      throw new ValidationError('maxAttempts must be 1-10');
    }
    const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#'];
    const options = requireArray(body.options, 'options', { min: 1, max: 12 }).map((option) => ({
      digit: requireEnum(option.digit, 'digit', digits),
      target: requireString(option.target, 'target', { max: 20 }),
    }));
    if (new Set(options.map((option) => option.digit)).size !== options.length) {
      throw new ValidationError('option digits must be unique');
    }
    const domain = await store.getDomain({ tenantId: identity.tenantId, id: domainId });
    if (!domain) throw new ValidationError('domain not found', 404);
    const [extensions, ringGroups] = await Promise.all([
      store.listExtensions(identity.tenantId), store.listRingGroups(identity.tenantId),
    ]);
    const targets = new Set([
      ...extensions.filter((row) => row.domainId === domainId).map((row) => row.extension),
      ...ringGroups.filter((row) => row.domainId === domainId).map((row) => row.number),
    ]);
    for (const option of options) {
      if (!targets.has(option.target)) {
        throw new ValidationError('option target is not an extension or ring group of this domain');
      }
    }
    const menu = await store.createIvrMenu({
      tenantId: identity.tenantId, domainId, number, name, greeting,
      timeoutSeconds, maxAttempts, options,
    });
    sendJson(res, 201, menu);
  });

  router.get('/api/pbx/ivr-menus', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, { ivrMenus: await store.listIvrMenus(identity.tenantId) });
  });

  router.post('/api/pbx/conferences', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['admin', 'supervisor']);
    const body = await readJson(req);
    const domainId = requireUuid(body.domainId, 'domainId');
    const number = requireString(body.number, 'number', { max: 10 });
    if (!/^[0-9]{2,10}$/.test(number)) throw new ValidationError('number must be 2-10 digits');
    const name = requireString(body.name, 'name', { max: 100 });
    const maxMembers = body.maxMembers ?? 50;
    if (!Number.isInteger(maxMembers) || maxMembers < 2 || maxMembers > 500) {
      throw new ValidationError('maxMembers must be 2-500');
    }
    const domain = await store.getDomain({ tenantId: identity.tenantId, id: domainId });
    if (!domain) throw new ValidationError('domain not found', 404);
    const conference = await store.createConference({
      tenantId: identity.tenantId, domainId, number, name, maxMembers,
    });
    sendJson(res, 201, conference);
  });

  router.get('/api/pbx/conferences', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    sendJson(res, 200, { conferences: await store.listConferences(identity.tenantId) });
  });

  router.get('/api/pbx/cdrs', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const rows = await store.listCdrs(identity.tenantId);
    sendJson(res, 200, {
      cdrs: rows.map((row) => ({
        id: row.id,
        callId: row.callId ?? row.call_id,
        direction: row.direction,
        callerNumber: row.callerNumber ?? row.caller_number,
        destinationNumber: row.destinationNumber ?? row.destination_number,
        startedAt: row.startedAt ?? row.started_at,
        durationSeconds: row.durationSeconds ?? row.duration_seconds,
        billsecSeconds: row.billsecSeconds ?? row.billsec_seconds,
        hangupCause: row.hangupCause ?? row.hangup_cause,
        hasRecording: Boolean(row.recordingPath ?? row.recording_path),
      })),
    });
  });

  router.get('/api/pbx/cdrs/:callId/recording', async (req, res) => {
    const identity = requireAnyRole(await resolve(req), ['agent', 'admin', 'supervisor']);
    const callId = requireUuid(req.params.callId, 'callId');
    const cdr = await store.getCdr({ tenantId: identity.tenantId, callId });
    if (!cdr) throw new ValidationError('call not found', 404);
    const recording = await openRecording(config.recordingsDir, callId);
    res.writeHead(200, {
      'content-type': 'audio/wav',
      'content-length': recording.size,
      'content-disposition': `inline; filename="${callId}.wav"`,
      'x-content-type-options': 'nosniff',
    });
    recording.stream().pipe(res);
  });

  router.post('/xml/cdr', async (req, res) => {
    requireXmlToken(req, new URL(req.url, 'http://internal'));
    const raw = await readText(req);
    let xml = raw;
    if (String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) {
      const params = new URLSearchParams(raw);
      xml = params.get('cdr') || raw;
    }
    let cdr;
    try {
      cdr = parseCdrXml(xml);
    } catch (err) {
      logger('warn', 'cdr.parse_failed', { error: err.message, ...describeCdrXml(xml) });
      throw err;
    }
    let tenantId = cdr.tenantId;
    if (!tenantId && cdr.domain) tenantId = await store.tenantForDomain(cdr.domain);
    if (!tenantId) {
      logger('warn', 'cdr.unattributed', { callId: cdr.callId });
      return sendJson(res, 202, { ok: true, stored: false });
    }
    await store.saveCdr({ ...cdr, tenantId });
    metrics.inc('cdr_stored_total');
    return sendJson(res, 200, { ok: true });
  });

  async function xmlRequest(req, url) {
    requireXmlToken(req, url);
    if (req.method === 'POST') return readForm(req);
    return url.searchParams;
  }

  async function directoryDocument(params) {
    const domain = params.get('domain');
    const user = params.get('user') || params.get('user_name');
    if (!domain || !user) return emptyDocument('directory');
    const found = await store.directoryLookup({ domain, extension: user });
    if (!found) return emptyDocument('directory');
    let vmPin = null;
    if (config.pbxSecretKey) {
      const box = await store.voicemailLookup({
        domain: found.domain.name, extension: found.user.extension,
      });
      if (box?.enabled) {
        try {
          vmPin = decryptSecret(config.pbxSecretKey, box.pinEncrypted);
        } catch (err) {
          logger('error', 'voicemail.pin_decrypt_failed', { error: err });
        }
      }
    }
    return renderDirectory({
      domain: found.domain.name,
      context: found.domain.context,
      users: [{ ...found.user, vmPin }],
    });
  }

  router.get('/xml/directory', async (req, res) => {
    const params = await xmlRequest(req, new URL(req.url, 'http://internal'));
    return sendXml(res, await directoryDocument(params));
  });

  router.post('/xml/directory', async (req, res) => {
    const params = await xmlRequest(req, new URL(req.url, 'http://internal'));
    return sendXml(res, await directoryDocument(params));
  });

  async function dialplan(req) {
    const params = await xmlRequest(req, new URL(req.url, 'http://internal'));
    const context = params.get('context') || 'default';
    const renderOptions = {
      recordingsDir: config.recordingsDir,
      recordCalls: config.recordCalls,
      promptsDir: config.promptsDir,
      humanFallback: config.humanFallback,
      blocked: await store.blockedLookup({ context }),
    };
    const destination = params.get('Caller-Destination-Number') || params.get('destination_number') || '';
    logger('debug', 'pbx.xml_dialplan', {
      context, destination, keys: [...params.keys()].slice(0, 50),
    });
    const all = await store.dialplanLookup({ context });
    const matches = all.filter((row) => row.extension === destination);
    const ringGroups = (await store.ringGroupLookup({ context }))
      .filter((group) => group.number === destination);
    const ivrs = (await store.ivrLookup({ context }))
      .filter((menu) => menu.number === destination);
    const conferences = (await store.conferenceLookup({ context }))
      .filter((conference) => conference.number === destination);
    if (matches.length === 0 && ringGroups.length === 0 && ivrs.length === 0
      && conferences.length === 0) {
      // An empty context lets static dialplan extensions still match.
      return renderDialplan({ context, ...renderOptions });
    }
    return renderDialplan({
      context, extensions: matches, ringGroups, ivrs, conferences, ...renderOptions,
    });
  }

  router.get('/xml/dialplan', async (req, res) => sendXml(res, await dialplan(req)));
  router.post('/xml/dialplan', async (req, res) => sendXml(res, await dialplan(req)));

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await router.dispatch(req, res);
      if (!handled) sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      if (!(Number.isInteger(err?.status) && err.status < 500)) {
        logger('error', 'request.failed', { method: req.method, path: req.url, error: err });
      }
      sendError(res, err);
    }
  });

  return {
    server, router, store, metrics,
    start(port = config.port) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, config.bindHost || '0.0.0.0', () => resolve({
          server, port: server.address().port,
          close: () => new Promise((done) => server.close(done)),
        }));
      });
    },
  };
}

export async function startPbx(options = {}) {
  const config = options.config || loadConfig();
  const logger = options.logger || createLogger({ service: 'pbx', level: config.logLevel });
  const pool = config.databaseUrl ? createPool({ connectionString: config.databaseUrl }) : null;
  const store = options.store || (pool ? createPostgresStore({ pool }) : createMemoryStore());
  const app = createPbxServer({ config, logger, store });
  const running = await app.start();
  logger('info', 'pbx.started', { port: running.port, postgres: Boolean(pool) });
  return { ...running, app, pool, close: async () => { await running.close(); await pool?.end(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const running = await startPbx();
  const stop = async () => { await running.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
