export function createCircuitBreaker({
  failureThreshold = 3, cooldownMs = 15_000, now = Date.now,
} = {}) {
  let failures = 0;
  let openedAt = 0;
  let state = 'closed';

  return {
    allow() {
      if (state === 'closed') return true;
      if (state === 'open' && now() - openedAt >= cooldownMs) {
        state = 'half-open';
        return true;
      }
      return false;
    },
    success() {
      failures = 0;
      state = 'closed';
    },
    failure() {
      failures += 1;
      if (state === 'half-open' || failures >= failureThreshold) {
        state = 'open';
        openedAt = now();
      }
    },
    snapshot() {
      return { state, failures, opened_for_ms: state === 'open' ? now() - openedAt : 0 };
    },
  };
}
