import { ValidationError, requireEnum, requireUuid } from '@omni/shared';

const TARGET_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const HANGUP_CAUSES = [
  'NORMAL_CLEARING', 'USER_BUSY', 'NO_ANSWER', 'CALL_REJECTED',
  'NORMAL_TEMPORARY_FAILURE', 'SUBSCRIBER_ABSENT',
];

export function validateDialTarget(target) {
  if (typeof target !== 'string' || !TARGET_RE.test(target)) {
    throw new ValidationError('dial target must match [A-Za-z0-9_.-]{1,64}');
  }
  return target;
}

export function buildEslCommand(action, callId, args = {}) {
  requireUuid(callId, 'callId');
  switch (action) {
    case 'break':
      return `uuid_break ${callId} all`;
    case 'hangup': {
      const cause = requireEnum(args.cause ?? 'NORMAL_CLEARING', 'cause', HANGUP_CAUSES);
      return `uuid_kill ${callId} ${cause}`;
    }
    case 'hold':
      return `uuid_hold ${callId}${args.on === false ? ' off' : ''}`;
    case 'transfer':
      return `uuid_transfer ${callId} ${validateDialTarget(args.target)} XML default`;
    case 'queue':
      return `uuid_transfer ${callId} queue_${validateDialTarget(args.queue)} XML default`;
    default:
      throw new ValidationError('unsupported call control action');
  }
}

export function createCallControl({ esl, logger = () => {}, now = Date.now } = {}) {
  async function run(action, callId, args) {
    const command = buildEslCommand(action, callId, args);
    if (!esl) {
      logger('warn', 'call_control.no_esl', { action, callId });
      return { ok: false, reason: 'esl_unavailable' };
    }
    const started = now();
    try {
      const reply = await esl.api(command);
      logger('info', 'call_control.executed', {
        action, callId, elapsed_ms: now() - started, ok: reply?.ok !== false,
      });
      return { ok: true, reply };
    } catch (err) {
      logger('error', 'call_control.failed', { action, callId, error: err });
      return { ok: false, reason: 'esl_error' };
    }
  }
  return {
    breakAudio: (callId) => run('break', callId),
    hangup: (callId, cause) => run('hangup', callId, { cause }),
    hold: (callId, on) => run('hold', callId, { on }),
    transfer: (callId, target) => run('transfer', callId, { target }),
    queue: (callId, queue) => run('queue', callId, { queue }),
  };
}
