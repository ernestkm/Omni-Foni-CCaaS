import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContextSigner } from '@omni/shared';
import { a1Hash, renderDialplan, renderDirectory } from '../src/xml.js';
import { createMemoryStore } from '../src/store.js';
import { createPbxServer } from '../src/server.js';
import { parseCdrXml } from '../src/cdr.js';
import { resolveRecordingPath } from '../src/recordings.js';
import { decryptSecret, encryptSecret } from '../src/crypto.js';

const TENANT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const SECRET = 'p'.repeat(40);
const XML_TOKEN = 'x'.repeat(24);
const signer = createContextSigner(SECRET);
const CALL = '77777777-7777-7777-7777-777777777777';
const CDR_XML = `<cdr core-uuid="core" switchname="test">
  <channel_data><direction>inbound</direction></channel_data>
  <variables>
    <uuid>${CALL}</uuid>
    <direction>inbound</direction>
    <caller_id name="Caller" number="+27820000000"/>
    <destination_number>8000</destination_number>
    <start_epoch>1797330000</start_epoch>
    <answer_epoch>1797330002</answer_epoch>
    <end_epoch>1797330010</end_epoch>
    <duration>10</duration>
    <billsec>8</billsec>
    <hangup_cause>NORMAL_CLEARING</hangup_cause>
    <sip_invite_domain>pbx.omni.local</sip_invite_domain>
  </variables>
</cdr>`;

async function boot(overrides = {}) {
  const store = createMemoryStore();
  const app = createPbxServer({
    config: {
      contextSecret: SECRET, xmlCurlToken: XML_TOKEN, bindHost: '127.0.0.1',
      port: 0, logLevel: 'error', oidc: {}, recordingsDir: '/tmp/omni-no-recordings',
      voicemailStorageDir: '/tmp/omni-no-voicemail', pbxSecretKey: '0'.repeat(64),
      recordCalls: false, ...overrides,
    },
    store,
    logger: () => {},
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { app, store, base: `http://127.0.0.1:${app.server.address().port}` };
}

const context = (tenantId, roles) => signer.issue({ tenantId, subject: 'admin@example.test', roles });

async function jsonCall(base, method, path, token, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { 'x-omni-context': token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

test('A1 hashes are stable and XML output escapes untrusted values', () => {
  const hash = a1Hash('1000', 'pbx.omni.local', 'secret');
  assert.match(hash, /^[0-9a-f]{32}$/);
  assert.equal(hash, createHash('md5').update('1000:pbx.omni.local:secret').digest('hex'));

  const directory = renderDirectory({
    domain: 'pbx.omni.local',
    users: [{ extension: '1000', displayName: '<Agent & Co>', a1Hash: hash }],
  });
  assert.match(directory, /a1-hash/);
  assert.match(directory, /&lt;Agent &amp; Co&gt;/);
  assert.equal(directory.includes('<Agent & Co>'), false);
  assert.equal(directory.includes('secret'), false);

  const dialplan = renderDialplan({
    context: 'default',
    extensions: [{ extension: '1000', domainName: 'pbx.omni.local' }],
  });
  assert.match(dialplan, /bridge/);
  assert.match(dialplan, /user\/1000@pbx\.omni\.local/);
  assert.match(dialplan, /application="voicemail"/);
  assert.match(dialplan, /ai-disclosure\.wav/);
  assert.match(dialplan, /system-disclosure-human/);

  const ring = renderDialplan({
    context: 'default',
    ringGroups: [{
      number: '3000', domainName: 'pbx.omni.local',
      strategy: 'simultaneous', members: '1000,1001',
    }],
  });
  assert.match(ring, /pbx-ring-3000/);
  assert.match(ring, /user\/1000@pbx\.omni\.local,user\/1001@pbx\.omni\.local/);

  const ivr = renderDialplan({
    context: 'default',
    ivrs: [{
      number: '5000', greeting: 'tone_stream://%(300,0,440)', timeoutSeconds: 5,
      maxAttempts: 3, options: [{ digit: '1', target: '3000' }],
    }],
  });
  assert.match(ivr, /play_and_get_digits/);
  assert.match(ivr, /pbx-ivr-5000-1/);
  assert.match(ivr, /transfer" data="3000 XML default/);

  const conference = renderDialplan({
    context: 'default',
    conferences: [{ id: '88888888-8888-8888-8888-888888888888', number: '6000' }],
  });
  assert.match(conference, /application="conference"/);
  assert.match(conference, /conf-88888888-8888-8888-8888-888888888888@default/);

  const dnd = renderDialplan({
    context: 'default',
    extensions: [{ extension: '2000', domainName: 'pbx.omni.local', dnd: true }],
  });
  assert.match(dnd, /application="voicemail"/);
  assert.doesNotMatch(dnd, /bridge" data="user\/2000/);

  const forwarded = renderDialplan({
    context: 'default',
    extensions: [{
      extension: '2000', domainName: 'pbx.omni.local', forwardTo: '9196', forwardMode: 'always',
    }],
  });
  assert.match(forwarded, /transfer" data="9196 XML default/);

  const recorded = renderDialplan({
    context: 'default',
    extensions: [{ extension: '2000', domainName: 'pbx.omni.local' }],
    recordingsDir: '/rec',
    promptsDir: '/prompts',
    recordCalls: true,
  });
  assert.match(recorded, /recording-disclosure\.wav/);
  assert.match(recorded, /record_session/);

  const parked = renderDialplan({ context: 'default' });
  assert.match(parked, /valet_park" data="main auto in 7010 7019/);
  assert.match(parked, /valet_park" data="main auto out 7010 7019/);

  const blocked = renderDialplan({
    context: 'default', blocked: [{ number: '+27829990000', reason: 'spam' }],
  });
  assert.match(blocked, /CALL_REJECTED/);
  assert.ok(blocked.includes('\\+27829990000'));
});

test('management APIs enforce roles and tenant isolation', async () => {
  const { app, base } = await boot();
  try {
    assert.equal((await jsonCall(base, 'GET', '/api/pbx/domains', null)).status, 401);
    const agent = context(TENANT, ['agent']);
    const admin = context(TENANT, ['admin']);
    assert.equal((await jsonCall(base, 'POST', '/api/pbx/domains', agent, {
      name: 'pbx.omni.local',
    })).status, 403);

    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, {
      name: 'pbx.omni.local',
    });
    assert.equal(domain.status, 201);

    const extension = await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
      domainId: domain.json.id, extension: '1000', displayName: 'Agent One',
    });
    assert.equal(extension.status, 201);
    assert.equal(typeof extension.json.password, 'string');
    assert.equal(Object.hasOwn(extension.json, 'a1Hash'), false);

    const listed = await jsonCall(base, 'GET', '/api/pbx/extensions', agent);
    assert.equal(listed.status, 200);
    assert.equal(listed.json.extensions.length, 1);
    assert.equal(Object.hasOwn(listed.json.extensions[0], 'a1Hash'), false);
    assert.equal(Object.hasOwn(listed.json.extensions[0], 'password'), false);

    const foreign = await jsonCall(base, 'GET', '/api/pbx/domains', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.domains, []);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('extension settings update DND and forwarding within a tenant', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    const extension = await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
      domainId: domain.json.id, extension: '2000', displayName: 'Agent Two',
    });
    const updated = await jsonCall(
      base, 'PATCH', `/api/pbx/extensions/${extension.json.id}/settings`, admin,
      { dnd: true, forwardTo: '9196', forwardMode: 'always' },
    );
    assert.equal(updated.status, 200);
    assert.equal(updated.json.dnd, true);
    assert.equal(updated.json.forwardTo, '9196');

    assert.equal((await jsonCall(
      base, 'PATCH', `/api/pbx/extensions/${extension.json.id}/settings`,
      context(OTHER, ['admin']), { dnd: false },
    )).status, 404);

    assert.equal((await jsonCall(
      base, 'PATCH', `/api/pbx/extensions/${extension.json.id}/settings`, admin,
      { forwardTo: '9196; drop' },
    )).status, 400);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('ring groups validate members, stay tenant-scoped, and render in the dialplan', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    const agent = context(TENANT, ['agent']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    for (const extension of ['1000', '1001']) {
      await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
        domainId: domain.json.id, extension, displayName: `Agent ${extension}`,
      });
    }
    const invalid = await jsonCall(base, 'POST', '/api/pbx/ring-groups', admin, {
      domainId: domain.json.id, number: '3000', name: 'Support',
      members: ['1000', '9999'],
    });
    assert.equal(invalid.status, 400);

    const created = await jsonCall(base, 'POST', '/api/pbx/ring-groups', admin, {
      domainId: domain.json.id, number: '3000', name: 'Support',
      strategy: 'simultaneous', members: ['1000', '1001'],
    });
    assert.equal(created.status, 201);
    assert.deepEqual(created.json.members, ['1000', '1001']);

    const listed = await jsonCall(base, 'GET', '/api/pbx/ring-groups', agent);
    assert.equal(listed.json.ringGroups.length, 1);
    const foreign = await jsonCall(base, 'GET', '/api/pbx/ring-groups', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.ringGroups, []);

    const dialplan = await fetch(`${base}/xml/dialplan?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'context=default&Caller-Destination-Number=3000',
    });
    const xml = await dialplan.text();
    assert.match(xml, /pbx-ring-3000/);
    assert.match(xml, /user\/1000@pbx\.omni\.local,user\/1001@pbx\.omni\.local/);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('IVR menus validate targets and render menu and option extensions', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    const agent = context(TENANT, ['agent']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
      domainId: domain.json.id, extension: '1000', displayName: 'Agent One',
    });
    await jsonCall(base, 'POST', '/api/pbx/ring-groups', admin, {
      domainId: domain.json.id, number: '3000', name: 'Support', members: ['1000'],
    });

    const invalid = await jsonCall(base, 'POST', '/api/pbx/ivr-menus', admin, {
      domainId: domain.json.id, number: '5000', name: 'Main',
      options: [{ digit: '1', target: '9999' }],
    });
    assert.equal(invalid.status, 400);

    const created = await jsonCall(base, 'POST', '/api/pbx/ivr-menus', admin, {
      domainId: domain.json.id, number: '5000', name: 'Main',
      options: [{ digit: '1', target: '3000' }, { digit: '0', target: '1000' }],
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.options.length, 2);

    const duplicate = await jsonCall(base, 'POST', '/api/pbx/ivr-menus', admin, {
      domainId: domain.json.id, number: '5001', name: 'Other',
      options: [{ digit: '1', target: '3000' }, { digit: '1', target: '1000' }],
    });
    assert.equal(duplicate.status, 400);

    const listed = await jsonCall(base, 'GET', '/api/pbx/ivr-menus', agent);
    assert.equal(listed.json.ivrMenus.length, 1);
    const foreign = await jsonCall(base, 'GET', '/api/pbx/ivr-menus', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.ivrMenus, []);

    const dialplan = await fetch(`${base}/xml/dialplan?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'context=default&Caller-Destination-Number=5000',
    });
    const xml = await dialplan.text();
    assert.match(xml, /play_and_get_digits/);
    assert.match(xml, /pbx-ivr-5000-1/);
    assert.match(xml, /transfer" data="3000 XML default/);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('CDR XML is parsed from channel variables', () => {
  const parsed = parseCdrXml(CDR_XML);
  assert.equal(parsed.callId, CALL);
  assert.equal(parsed.direction, 'inbound');
  assert.equal(parsed.durationSeconds, 10);
  assert.equal(parsed.billsecSeconds, 8);
  assert.equal(parsed.domain, 'pbx.omni.local');
  assert.equal(parsed.tenantId, null);
  assert.match(parsed.startedAt, /^2026-/);
  assert.throws(() => parseCdrXml('<cdr></cdr>'), /call id|invalid CDR XML/);
  assert.throws(() => parseCdrXml('not xml'), /CDR XML|invalid/);
});

test('CDR webhook stores tenant-attributed calls and lists them by tenant', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });

    const form = new URLSearchParams({ cdr: CDR_XML });
    const rejected = await fetch(`${base}/xml/cdr?token=wrong`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    assert.equal(rejected.status, 403);

    const accepted = await fetch(`${base}/xml/cdr?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    assert.equal(accepted.status, 200);

    const listed = await jsonCall(base, 'GET', '/api/pbx/cdrs', context(TENANT, ['agent']));
    assert.equal(listed.status, 200);
    assert.equal(listed.json.cdrs.length, 1);
    assert.equal(listed.json.cdrs[0].callId, CALL);
    assert.equal(listed.json.cdrs[0].destinationNumber, '8000');
    assert.equal(listed.json.cdrs[0].hangupCause, 'NORMAL_CLEARING');

    const foreign = await jsonCall(base, 'GET', '/api/pbx/cdrs', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.cdrs, []);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('recording playback is tenant-scoped and path-safe', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omni-recordings-'));
  await writeFile(join(dir, `${CALL}.wav`), Buffer.from('RIFFdata'));
  const { app, base } = await boot({ recordingsDir: dir });
  try {
    await jsonCall(base, 'POST', '/api/pbx/domains', context(TENANT, ['admin']), {
      name: 'pbx.omni.local',
    });
    await fetch(`${base}/xml/cdr?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ cdr: CDR_XML }),
    });
    const agent = context(TENANT, ['agent']);
    const unauth = await fetch(`${base}/api/pbx/cdrs/${CALL}/recording`);
    assert.equal(unauth.status, 401);

    const own = await fetch(`${base}/api/pbx/cdrs/${CALL}/recording`, {
      headers: { 'x-omni-context': agent },
    });
    assert.equal(own.status, 200);
    assert.equal(own.headers.get('content-type'), 'audio/wav');
    assert.equal(await own.text(), 'RIFFdata');

    const foreign = await fetch(`${base}/api/pbx/cdrs/${CALL}/recording`, {
      headers: { 'x-omni-context': context(OTHER, ['agent']) },
    });
    assert.equal(foreign.status, 404);

    assert.throws(() => resolveRecordingPath(dir, '..'), /callId/);
    assert.equal(resolveRecordingPath(dir, CALL), join(dir, `${CALL}.wav`));
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('voicemail PINs are encrypted, directory-only, and tenant-scoped', async () => {
  const key = 'a'.repeat(64);
  const sealed = encryptSecret(key, '123456');
  assert.equal(decryptSecret(key, sealed), '123456');
  assert.throws(() => decryptSecret('b'.repeat(64), sealed));
  assert.throws(() => decryptSecret(key, `${sealed.slice(0, -2)}xx`));

  const { app, base } = await boot({ pbxSecretKey: key });
  try {
    const admin = context(TENANT, ['admin']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
      domainId: domain.json.id, extension: '2000', displayName: 'Agent Two',
    });
    const box = await jsonCall(base, 'POST', '/api/pbx/voicemail-boxes', admin, {
      domainId: domain.json.id, extension: '2000',
    });
    assert.equal(box.status, 201);
    assert.match(box.json.pin, /^[0-9]{6}$/);

    const listed = await jsonCall(base, 'GET', '/api/pbx/voicemail-boxes', context(TENANT, ['agent']));
    assert.equal(listed.json.voicemailBoxes.length, 1);
    assert.equal(Object.hasOwn(listed.json.voicemailBoxes[0], 'pin'), false);
    const foreign = await jsonCall(base, 'GET', '/api/pbx/voicemail-boxes', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.voicemailBoxes, []);

    const directory = await fetch(`${base}/xml/directory?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'domain=pbx.omni.local&user=2000',
    });
    const xml = await directory.text();
    assert.match(xml, /vm-password/);
    assert.ok(xml.includes(box.json.pin));
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('voicemail messages are listed and streamed only to their tenant', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-api-'));
  const mailbox = join(dir, 'default', 'pbx.omni.local', '2000');
  await mkdir(mailbox, { recursive: true });
  const messageId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  await writeFile(join(mailbox, `msg_${messageId}_hello.wav`), Buffer.from('RIFFdata'));
  const { app, base } = await boot({ voicemailStorageDir: dir });
  try {
    const admin = context(TENANT, ['admin']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
      domainId: domain.json.id, extension: '2000', displayName: 'Agent Two',
    });
    const box = await jsonCall(base, 'POST', '/api/pbx/voicemail-boxes', admin, {
      domainId: domain.json.id, extension: '2000',
    });
    assert.equal(box.status, 201);

    const agent = context(TENANT, ['agent']);
    const listed = await jsonCall(base, 'GET', `/api/pbx/voicemail-boxes/${box.json.id}/messages`, agent);
    assert.equal(listed.status, 200);
    assert.equal(listed.json.messages.length, 1);
    assert.equal(listed.json.messages[0].id, messageId);

    const audio = await fetch(`${base}/api/pbx/voicemail-boxes/${box.json.id}/messages/${messageId}/audio`, {
      headers: { 'x-omni-context': agent },
    });
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get('content-type'), 'audio/wav');
    assert.equal(await audio.text(), 'RIFFdata');

    const foreign = await fetch(`${base}/api/pbx/voicemail-boxes/${box.json.id}/messages/${messageId}/audio`, {
      headers: { 'x-omni-context': context(OTHER, ['agent']) },
    });
    assert.equal(foreign.status, 404);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('blocked numbers are tenant-scoped and removable', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    const agent = context(TENANT, ['agent']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    const created = await jsonCall(base, 'POST', '/api/pbx/blocked-numbers', admin, {
      domainId: domain.json.id, number: '+27829990000', reason: 'spam',
    });
    assert.equal(created.status, 201);

    const listed = await jsonCall(base, 'GET', '/api/pbx/blocked-numbers', agent);
    assert.equal(listed.json.blockedNumbers.length, 1);
    const foreign = await jsonCall(base, 'GET', '/api/pbx/blocked-numbers', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.blockedNumbers, []);

    assert.equal((await jsonCall(
      base, 'DELETE', `/api/pbx/blocked-numbers/${created.json.id}`, admin,
    )).status, 200);
    assert.equal((await jsonCall(base, 'GET', '/api/pbx/blocked-numbers', agent))
      .json.blockedNumbers.length, 0);
    assert.equal((await jsonCall(base, 'POST', '/api/pbx/blocked-numbers', admin, {
      domainId: domain.json.id, number: 'not-a-number',
    })).status, 400);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('conference rooms are tenant-scoped and render in the dialplan', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    const agent = context(TENANT, ['agent']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    const created = await jsonCall(base, 'POST', '/api/pbx/conferences', admin, {
      domainId: domain.json.id, number: '6000', name: 'Team room', maxMembers: 20,
    });
    assert.equal(created.status, 201);

    const listed = await jsonCall(base, 'GET', '/api/pbx/conferences', agent);
    assert.equal(listed.json.conferences.length, 1);
    const foreign = await jsonCall(base, 'GET', '/api/pbx/conferences', context(OTHER, ['agent']));
    assert.deepEqual(foreign.json.conferences, []);

    const dialplan = await fetch(`${base}/xml/dialplan?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'context=default&Caller-Destination-Number=6000',
    });
    const xml = await dialplan.text();
    assert.match(xml, /application="conference"/);
    assert.match(xml, new RegExp(`conf-${created.json.id}@default`));

    assert.equal((await jsonCall(base, 'POST', '/api/pbx/conferences', admin, {
      domainId: domain.json.id, number: '6000', name: 'duplicate', maxMembers: 10,
    })).status, 409);
    assert.equal((await jsonCall(base, 'POST', '/api/pbx/conferences', admin, {
      domainId: domain.json.id, number: '6001', name: 'bad', maxMembers: 1,
    })).status, 400);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});

test('XML directory and dialplan require the provider token', async () => {
  const { app, base } = await boot();
  try {
    const admin = context(TENANT, ['admin']);
    const domain = await jsonCall(base, 'POST', '/api/pbx/domains', admin, { name: 'pbx.omni.local' });
    await jsonCall(base, 'POST', '/api/pbx/extensions', admin, {
      domainId: domain.json.id, extension: '1000', displayName: 'Agent One',
    });

    const unauth = await fetch(`${base}/xml/directory`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'domain=pbx.omni.local&user=1000',
    });
    assert.equal(unauth.status, 403);

    const directory = await fetch(`${base}/xml/directory?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'domain=pbx.omni.local&user=1000',
    });
    assert.equal(directory.status, 200);
    const directoryXml = await directory.text();
    assert.match(directoryXml, /a1-hash/);
    assert.match(directoryXml, /Agent One/);

    const dialplan = await fetch(`${base}/xml/dialplan?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'context=default&Caller-Destination-Number=1000',
    });
    assert.equal(dialplan.status, 200);
    const dialplanXml = await dialplan.text();
    assert.match(dialplanXml, /user\/1000@pbx\.omni\.local/);

    const missing = await fetch(`${base}/xml/dialplan?token=${XML_TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'context=default&Caller-Destination-Number=9999',
    });
    assert.equal(missing.status, 200);
    const missingXml = await missing.text();
    assert.match(missingXml, /<context name="default">/);
    assert.match(missingXml, /system-echo/);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
