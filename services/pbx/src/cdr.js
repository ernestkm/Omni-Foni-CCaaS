import { XMLParser } from 'fast-xml-parser';
import { ValidationError, isUuid } from '@omni/shared';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: true,
});

const asArray = (value) => {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
};

function text(value, max = 200) {
  if (value === undefined || value === null) return null;
  const clean = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  return clean || null;
}

function epochMs(epoch, stamp) {
  const seconds = Number(epoch);
  if (Number.isFinite(seconds) && seconds > 0) return new Date(seconds * 1000).toISOString();
  const parsed = stamp ? Date.parse(stamp) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function describeCdrXml(xml) {
  try {
    const document = parser.parse(String(xml));
    const cdr = document?.cdr;
    const node = cdr?.variables?.variable;
    const variableNames = asArray(node)
      .map((variable) => variable?.['@_name'])
      .filter(Boolean)
      .slice(0, 40);
    return {
      root: Object.keys(document || {}),
      cdrKeys: cdr && typeof cdr === 'object' ? Object.keys(cdr) : [],
      channelDataKeys: Object.keys(cdr?.channel_data || {}).slice(0, 60),
      callStatsKeys: Object.keys(cdr?.['call-stats'] || {}).slice(0, 20),
      variableKeys: Object.keys(cdr?.variables || {}).slice(0, 60),
      variableNames,
    };
  } catch {
    return { parseError: true };
  }
}

export function parseCdrXml(xml) {
  if (typeof xml !== 'string' || xml.length === 0 || xml.length > 2_000_000) {
    throw new ValidationError('CDR XML is required');
  }
  let document;
  try {
    document = parser.parse(xml);
  } catch {
    throw new ValidationError('invalid CDR XML');
  }
  const cdr = document?.cdr;
  if (!cdr) throw new ValidationError('invalid CDR XML');
  const rawVariables = cdr.variables && typeof cdr.variables === 'object' ? cdr.variables : {};
  const rawValue = (name) => {
    const value = rawVariables[name];
    if (value && typeof value === 'object') return value['#text'] ?? value['@_value'] ?? null;
    return value ?? null;
  };
  const callId = text(rawValue('uuid') || rawValue('call_uuid'), 36);
  if (!isUuid(callId)) throw new ValidationError('CDR has no valid call id');

  const variables = cdr.variables && typeof cdr.variables === 'object' ? cdr.variables : {};
  const variable = (name) => {
    const value = variables[name];
    if (value && typeof value === 'object') return value['#text'] ?? value['@_value'] ?? null;
    return value ?? null;
  };
  const callerId = variables.caller_id && typeof variables.caller_id === 'object'
    ? variables.caller_id['@_number'] : null;
  const tenantId = text(variable('omni_tenant_id'), 36);

  return {
    callId,
    direction: text(variable('direction') || cdr.channel_data?.direction, 20),
    callerNumber: text(variable('caller_id_number') || callerId, 60),
    destinationNumber: text(variable('destination_number') || variable('dialed_user'), 60),
    startedAt: epochMs(variable('start_epoch'), variable('start_stamp')),
    answeredAt: epochMs(variable('answer_epoch'), variable('answer_stamp')),
    endedAt: epochMs(variable('end_epoch'), variable('end_stamp')),
    durationSeconds: Math.max(0, Number.parseInt(variable('duration'), 10) || 0),
    billsecSeconds: Math.max(0, Number.parseInt(variable('billsec'), 10) || 0),
    hangupCause: text(variable('hangup_cause'), 60),
    recordingPath: text(variable('recording_path'), 500),
    tenantId: isUuid(tenantId) ? tenantId : null,
    domain: text(
      variable('sip_invite_domain') || variable('domain_name') || variable('context'),
      253,
    ),
  };
}
