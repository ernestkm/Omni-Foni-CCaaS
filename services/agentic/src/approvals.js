import { randomUUID } from 'node:crypto';
import { ValidationError, requireEnum, requireUuid } from '@omni/shared';
import { redactPii } from './guardrails.js';

export function approvalView(approval) {
  return {
    id: approval.id,
    tenantId: approval.tenantId,
    tool: approval.tool,
    risk: approval.risk,
    reason: approval.reason,
    status: approval.status,
    createdAt: approval.createdAt,
    expiresAt: approval.expiresAt,
    decidedAt: approval.decidedAt,
    decidedBy: approval.decidedBy,
    argsPreview: redactPii(JSON.stringify(approval.args)).slice(0, 500),
  };
}

export function createApprovalStore({
  now = Date.now, ttlMs = 15 * 60_000, generateId = randomUUID,
} = {}) {
  const items = new Map();

  return {
    request({ tenantId, tool, args, reason, requestedBy, risk }) {
      requireUuid(tenantId, 'tenantId');
      if (typeof tool !== 'string' || tool.length === 0) throw new ValidationError('tool is required');
      const approval = {
        id: generateId(),
        tenantId,
        tool,
        args,
        reason: String(reason || '').slice(0, 300),
        requestedBy: String(requestedBy || '').slice(0, 200),
        risk: requireEnum(risk, 'risk', ['read', 'write', 'privileged']),
        status: 'pending',
        createdAt: now(),
        expiresAt: now() + ttlMs,
      };
      items.set(approval.id, approval);
      return approvalView(approval);
    },
    decide({ id, tenantId, decision, decidedBy, reason }) {
      requireUuid(id, 'approval id');
      requireUuid(tenantId, 'tenantId');
      requireEnum(decision, 'decision', ['approve', 'reject']);
      const approval = items.get(id);
      if (!approval) throw new ValidationError('approval not found', 404);
      if (approval.tenantId !== tenantId) throw new ValidationError('approval not found', 404);
      if (approval.status !== 'pending') throw new ValidationError('approval already decided', 409);
      if (now() > approval.expiresAt) {
        approval.status = 'expired';
        throw new ValidationError('approval expired', 409);
      }
      approval.status = decision === 'approve' ? 'approved' : 'rejected';
      approval.decidedAt = now();
      approval.decidedBy = String(decidedBy || '').slice(0, 200);
      approval.decisionReason = String(reason || '').slice(0, 300);
      return approvalView(approval);
    },
    get(id, tenantId) {
      requireUuid(id, 'approval id');
      const approval = items.get(id);
      if (!approval || approval.tenantId !== tenantId) throw new ValidationError('approval not found', 404);
      return approvalView(approval);
    },
    take(id, tenantId) {
      requireUuid(id, 'approval id');
      const approval = items.get(id);
      if (!approval || approval.tenantId !== tenantId) throw new ValidationError('approval not found', 404);
      if (approval.status !== 'approved') throw new ValidationError('approval is not approved', 409);
      approval.status = 'executed';
      return approval;
    },
    pending(tenantId) {
      requireUuid(tenantId, 'tenantId');
      return [...items.values()]
        .filter((approval) => approval.tenantId === tenantId && approval.status === 'pending')
        .map(approvalView);
    },
  };
}
