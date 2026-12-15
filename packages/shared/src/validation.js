export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.status = status;
    this.expose = true;
  }
}

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function requireUuid(value, field) {
  if (!isUuid(value)) throw new ValidationError(`${field} must be a UUID`);
  return value;
}

export function requireString(value, field, { min = 1, max = 8000, pattern } = {}) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) {
    throw new ValidationError(`${field} must be a string of ${min}-${max} characters`);
  }
  if (pattern && !pattern.test(value)) throw new ValidationError(`${field} has an invalid format`);
  return value;
}

export function requireEnum(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export function requireInt(value, field, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`${field} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

export function requireArray(value, field, { min = 0, max = 100 } = {}) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new ValidationError(`${field} must be an array of ${min}-${max} items`);
  }
  return value;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function assertPlainObject(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${field} must be an object`);
  }
  return value;
}
