import { ValidationError } from '@omni/shared';

export const TOOL_RISK = {
  'kb.search': 'read',
  'crm.lookup': 'read',
  'ticket.create': 'write',
  'callback.schedule': 'write',
  'disposition.write': 'write',
};

export function createToolRegistry({
  validator, handlers = {}, allowed = Object.keys(TOOL_RISK), now = Date.now,
} = {}) {
  if (!validator) throw new Error('validator is required');
  const allow = new Set(allowed);

  function classify(name) {
    const risk = TOOL_RISK[name];
    if (!risk) throw new ValidationError(`unknown tool: ${name}`, 400);
    if (!allow.has(name)) throw new ValidationError(`tool not allowed: ${name}`, 403);
    return risk;
  }

  return {
    list() {
      return Object.entries(TOOL_RISK)
        .filter(([name]) => allow.has(name))
        .map(([name, risk]) => ({ name, risk }));
    },
    classify,
    async execute({ name, args, context = {} }) {
      classify(name);
      const validated = validator.validateToolArgs(name, args);
      if (!validated.ok) throw new ValidationError(`invalid arguments for ${name}: ${validated.errors}`);
      const handler = handlers[name];
      if (!handler) throw new ValidationError(`tool unavailable: ${name}`, 503);
      const started = now();
      const result = await handler(validated.value, context);
      return {
        tool: name,
        ok: true,
        elapsed_ms: now() - started,
        result: result === undefined ? null : result,
      };
    },
  };
}
