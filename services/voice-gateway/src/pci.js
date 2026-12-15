export function createPciController({
  maxDigits = 19, onSecureDigits = () => {}, now = Date.now,
} = {}) {
  let active = false;
  let digits = '';
  let reason = null;
  let startedAt = 0;

  return {
    get active() { return active; },
    enter({ reason: why = 'payment' } = {}) {
      active = true;
      digits = '';
      reason = String(why).slice(0, 64);
      startedAt = now();
    },
    pushDigit(digit) {
      if (!active) return { accepted: false };
      if (!/^[0-9*#]$/.test(digit)) return { accepted: false };
      if (/[0-9]/.test(digit)) digits += digit;
      if (digits.length >= maxDigits) return this.complete();
      return { accepted: true, captured: digits.length };
    },
    complete() {
      if (!active) return { accepted: false };
      const value = digits;
      const length = value.length;
      digits = '';
      active = false;
      onSecureDigits(value);
      return { accepted: true, completed: true, length };
    },
    cancel() {
      digits = '';
      active = false;
      reason = null;
    },
    mask(text) {
      return String(text).replace(/[0-9]/g, '#');
    },
    snapshot() {
      return {
        active,
        captured: digits.length,
        reason,
        elapsed_ms: active ? now() - startedAt : 0,
      };
    },
  };
}
