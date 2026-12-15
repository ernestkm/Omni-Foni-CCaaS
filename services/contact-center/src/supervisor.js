import { ValidationError, requireEnum, requireUuid } from '@omni/shared';

export const SUPERVISOR_ACTIONS = ['listen', 'whisper', 'barge', 'hangup'];

// The eavesdrop application takes a target UUID, an optional eavesdropper
// endpoint UUID, and optional flags. Flags are 'w' for whisper and 'b' for
// barge. Verify them against the deployed FreeSWITCH version before enabling
// barge in production.
export function buildSupervisorCommand({ targetCallId, supervisorEndpointId, action }) {
  requireUuid(targetCallId, 'targetCallId');
  requireUuid(supervisorEndpointId, 'supervisorEndpointId');
  requireEnum(action, 'action', SUPERVISOR_ACTIONS);
  if (action === 'hangup') return `uuid_kill ${targetCallId} NORMAL_CLEARING`;
  const flags = action === 'whisper' ? ' w' : action === 'barge' ? ' b' : '';
  return `eavesdrop ${targetCallId} ${supervisorEndpointId}${flags}`;
}

export function createSupervisor({
  callControl, audit = async () => {}, authorize = () => false, now = Date.now,
} = {}) {
  if (!callControl?.execute) throw new Error('call control with execute() is required');
  return {
    async act({
      actor, tenantId, targetTenantId, callId, supervisorEndpointId, action, reason,
    }) {
      requireUuid(callId, 'callId');
      requireUuid(tenantId, 'tenantId');
      requireEnum(action, 'action', SUPERVISOR_ACTIONS);
      if (targetTenantId !== tenantId) {
        throw new ValidationError('cross-tenant supervisor action denied', 403);
      }
      const permission = action === 'barge' ? 'supervisor.barge' : 'supervisor';
      if (!authorize(actor, tenantId, permission)) {
        throw new ValidationError('supervisor role required', 403);
      }
      if (typeof reason !== 'string' || reason.trim().length < 3) {
        throw new ValidationError('a reason of at least 3 characters is required');
      }
      const command = buildSupervisorCommand({
        targetCallId: callId, supervisorEndpointId, action,
      });
      const record = {
        actor: String(actor).slice(0, 200),
        tenantId,
        callId,
        action,
        reason: reason.trim().slice(0, 200),
        at: now(),
      };
      await audit(record);
      const result = await callControl.execute(command);
      return { ok: true, action, command, result };
    },
  };
}
