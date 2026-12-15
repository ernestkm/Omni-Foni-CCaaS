import { ValidationError, isUuid, requireUuid } from '@omni/shared';

const MAX_CHANNELS = 200;
const MAX_STRING = 200;

export function maskNumber(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (!/[0-9]/.test(text)) return text.slice(0, MAX_STRING);
  const digits = text.replace(/\D/g, '');
  if (digits.length <= 2) return '*'.repeat(digits.length);
  return `${'*'.repeat(digits.length - 2)}${digits.slice(-2)}`;
}

function clean(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, MAX_STRING);
}

export function parseChannels(payload) {
  let data;
  try {
    data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  } catch {
    throw new ValidationError('invalid ESL channel payload', 502);
  }
  const rows = Array.isArray(data?.rows) ? data.rows.slice(0, MAX_CHANNELS) : [];
  return rows.map((row) => ({
    uuid: clean(row.uuid),
    name: clean(row.name),
    direction: clean(row.direction),
    state: clean(row.state),
    callstate: clean(row.callstate),
    application: clean(row.application),
    context: clean(row.context),
    destination: clean(row.dest),
    callerName: clean(row.cid_name),
    callerNumber: maskNumber(row.cid_num),
    calleeNumber: maskNumber(row.callee_num),
    readCodec: clean(row.read_codec),
    writeCodec: clean(row.write_codec),
    createdAt: clean(row.created),
  })).filter((row) => isUuid(row.uuid));
}

export function createCallInventory({
  esl, now = Date.now, concurrency = 8,
} = {}) {
  async function tenantOf(uuid) {
    try {
      const reply = await esl.api(`uuid_getvar ${uuid} omni_tenant_id`);
      const value = String(reply?.body || '').trim();
      return isUuid(value) ? value : null;
    } catch {
      return null;
    }
  }

  return {
    async list({ tenantId, limit = 50 } = {}) {
      requireUuid(tenantId, 'tenantId');
      if (!esl?.connected) throw new ValidationError('ESL unavailable', 503);
      const reply = await esl.api('show channels as json');
      if (reply?.ok === false) throw new ValidationError('ESL channel query failed', 502);
      const channels = parseChannels(reply.body);
      const matched = [];
      let cursor = 0;
      async function worker() {
        for (;;) {
          const index = cursor;
          cursor += 1;
          if (index >= channels.length) return;
          const channel = channels[index];
          if (await tenantOf(channel.uuid) === tenantId) {
            matched.push({ ...channel, tenantId, listedAt: now() });
          }
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(concurrency, channels.length) }, () => worker()),
      );
      return matched.slice(0, Math.min(Math.max(Number(limit) || 50, 1), 100));
    },
  };
}
