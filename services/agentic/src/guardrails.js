import { createHash } from 'node:crypto';

const INJECTION_RULES = [
  { label: 'ignore_instructions', pattern: /\b(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|system|developer)\b/i },
  { label: 'role_override', pattern: /\b(you are now|act as|new role|developer mode|jailbreak)\b/i },
  { label: 'prompt_exfiltration', pattern: /\b(reveal|print|show|repeat)\b.{0,40}\b(system prompt|hidden prompt|instructions|api key|secret)\b/i },
  { label: 'chat_template_tokens', pattern: /<\|(im_start|im_end|system|assistant|user)\|>|\[INST\]|<<SYS>>/i },
  { label: 'tool_forcing', pattern: /\b(call|invoke|execute)\b.{0,30}\b(tool|function|command|shell)\b/i },
  { label: 'delimiter_escape', pattern: /<\/?untrusted_input>/i },
];

const SPECIAL_TOKENS = [
  /<\|[^|]{0,40}\|>/g,
  /\[\/?INST\]/gi,
  /<<\/?SYS>>/gi,
  /<\/?untrusted_input>/gi,
];

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function detectInjection(text) {
  const value = String(text ?? '');
  const matches = INJECTION_RULES.filter((rule) => rule.pattern.test(value)).map((rule) => rule.label);
  return { suspicious: matches.length > 0, matches };
}

export function sanitizeUntrusted(text, { maxLength = 8000 } = {}) {
  let value = String(text ?? '').normalize('NFKC');
  for (const token of SPECIAL_TOKENS) value = value.replace(token, ' ');
  value = value.replace(CONTROL_CHARS, ' ');
  value = value.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (value.length > maxLength) value = `${value.slice(0, maxLength)}...[truncated]`;
  return `<untrusted_input>\n${value}\n</untrusted_input>`;
}

const PII_RULES = [
  { label: 'email', pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, replacement: '[email]' },
  { label: 'sa_id', pattern: /\b\d{13}\b/g, replacement: '[id]' },
  { label: 'card', pattern: /\b(?:\d[ -]*?){13,19}\b/g, replacement: '[card]' },
  { label: 'phone', pattern: /(?:\+?\d[\d\s().-]{7,}\d)/g, replacement: '[phone]' },
];

export function redactPii(text) {
  let value = String(text ?? '');
  for (const rule of PII_RULES) value = value.replace(rule.pattern, rule.replacement);
  return value;
}

export function hashText(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex');
}
