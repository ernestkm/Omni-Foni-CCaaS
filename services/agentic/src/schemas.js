import Ajv from 'ajv';

export const TOOL_NAMES = [
  'kb.search', 'crm.lookup', 'ticket.create', 'callback.schedule', 'disposition.write',
];

const uuid = { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' };
const dateTime = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z$' };

export const PLAN_SCHEMA = {
  $id: 'agentic.plan',
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'confidence', 'steps'],
  properties: {
    intent: { type: 'string', minLength: 1, maxLength: 200 },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reply: { type: 'string', maxLength: 1000 },
    steps: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tool', 'args', 'reason'],
        properties: {
          tool: { type: 'string', enum: TOOL_NAMES },
          args: { type: 'object' },
          reason: { type: 'string', minLength: 1, maxLength: 300 },
        },
      },
    },
  },
};

export const POSTCALL_SCHEMA = {
  $id: 'agentic.postcall',
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'sentiment', 'disposition', 'confidence'],
  properties: {
    summary: { type: 'string', minLength: 3, maxLength: 800 },
    sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative', 'mixed'] },
    disposition: { type: 'string', enum: ['resolved', 'follow_up', 'escalated', 'no_contact', 'spam'] },
    nextAction: { type: 'string', maxLength: 300 },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
};

export const TOOL_SCHEMAS = {
  'kb.search': {
    type: 'object', additionalProperties: false, required: ['query'],
    properties: { query: { type: 'string', minLength: 2, maxLength: 500 }, topK: { type: 'integer', minimum: 1, maximum: 10 } },
  },
  'crm.lookup': {
    type: 'object', additionalProperties: false,
    properties: { email: { type: 'string', maxLength: 200 }, phone: { type: 'string', maxLength: 40 }, accountId: uuid },
    anyOf: [{ required: ['email'] }, { required: ['phone'] }, { required: ['accountId'] }],
  },
  'ticket.create': {
    type: 'object', additionalProperties: false, required: ['subject', 'body', 'priority'],
    properties: {
      subject: { type: 'string', minLength: 3, maxLength: 200 },
      body: { type: 'string', minLength: 1, maxLength: 5000 },
      priority: { type: 'string', enum: ['low', 'normal', 'high', 'urgent'] },
    },
  },
  'callback.schedule': {
    type: 'object', additionalProperties: false, required: ['contactRef', 'scheduledAt'],
    properties: { contactRef: { type: 'string', minLength: 3, maxLength: 200 }, scheduledAt: dateTime },
  },
  'disposition.write': {
    type: 'object', additionalProperties: false, required: ['callId', 'sentiment', 'summary'],
    properties: {
      callId: uuid,
      sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative', 'mixed'] },
      summary: { type: 'string', minLength: 3, maxLength: 1000 },
    },
  },
};

export function createValidator() {
  const ajv = new Ajv({
    allErrors: true, strict: true, strictRequired: false, coerceTypes: false,
  });
  const plan = ajv.compile(PLAN_SCHEMA);
  const postCall = ajv.compile(POSTCALL_SCHEMA);
  const tools = Object.fromEntries(
    Object.entries(TOOL_SCHEMAS).map(([name, schema]) => [name, ajv.compile(schema)]),
  );
  const formatErrors = (errors) => (errors || [])
    .map((error) => `${error.instancePath || '/'} ${error.message}`).join('; ');

  return {
    validatePlan(value) {
      const ok = plan(value);
      return ok ? { ok: true, value } : { ok: false, errors: formatErrors(plan.errors) };
    },
    validatePostCall(value) {
      const ok = postCall(value);
      return ok ? { ok: true, value } : { ok: false, errors: formatErrors(postCall.errors) };
    },
    validateToolArgs(name, value) {
      const validate = tools[name];
      if (!validate) return { ok: false, errors: `unknown tool ${name}` };
      const ok = validate(value);
      return ok ? { ok: true, value } : { ok: false, errors: formatErrors(validate.errors) };
    },
    toolNames: Object.keys(tools),
  };
}
