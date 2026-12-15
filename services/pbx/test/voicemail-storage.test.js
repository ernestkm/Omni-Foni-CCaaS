import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listMessages, mailboxDir, resolveMessagePath,
} from '../src/voicemail-storage.js';

const MSG_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const MSG_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const MSG_C = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

test('lists voicemail WAV messages and resolves a message path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-storage-'));
  const mailbox = join(dir, 'default', 'pbx.omni.local', '2000');
  await mkdir(mailbox, { recursive: true });
  await writeFile(join(mailbox, `msg_${MSG_A}_hello.wav`), Buffer.from('RIFF1'));
  await writeFile(join(mailbox, `msg_${MSG_B}_bye.wav`), Buffer.from('RIFF22'));
  await writeFile(join(mailbox, 'notes.txt'), 'ignore me');
  try {
    const messages = await listMessages({
      storageDir: dir, domain: 'pbx.omni.local', extension: '2000',
    });
    assert.equal(messages.length, 2);
    assert.ok(messages.every((message) => message.bytes > 0));
    const path = await resolveMessagePath({
      storageDir: dir, domain: 'pbx.omni.local', extension: '2000', messageId: MSG_A,
    });
    assert.match(path, new RegExp(`msg_${MSG_A}_.*\\.wav$`));
    await assert.rejects(() => resolveMessagePath({
      storageDir: dir, domain: 'pbx.omni.local', extension: '2000', messageId: MSG_C,
    }), /not found/);
    assert.deepEqual(await listMessages({
      storageDir: dir, domain: 'pbx.omni.local', extension: '2999',
    }), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rejects invalid domains, extensions, and message ids', async () => {
  assert.throws(() => mailboxDir({
    storageDir: '/tmp', domain: '../escape', extension: '2000',
  }), /invalid domain/);
  assert.throws(() => mailboxDir({
    storageDir: '/tmp', domain: 'pbx.omni.local', extension: '../../escape',
  }), /invalid extension/);
  await assert.rejects(() => resolveMessagePath({
    storageDir: '/tmp', domain: 'pbx.omni.local', extension: '2000', messageId: '..',
  }), /invalid message id/);
});
