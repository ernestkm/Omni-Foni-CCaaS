import { requireUuid } from '@omni/shared';
import { detectInjection, hashText, sanitizeUntrusted } from './guardrails.js';

export function createOrchestrator({
  planner, validator, tools, approvals, audit, retriever, workflow,
  now = Date.now, logger = () => {}, maxSteps = 5,
} = {}) {
  if (!planner) throw new Error('planner is required');
  if (!validator) throw new Error('validator is required');
  if (!tools) throw new Error('tools are required');
  if (!approvals) throw new Error('approvals are required');
  if (!audit) throw new Error('audit is required');

  return {
    async handle({
      tenantId, actor, event, text, metadata = {}, history = [],
    }) {
      requireUuid(tenantId, 'tenantId');
      const injection = detectInjection(text);
      const clean = sanitizeUntrusted(text);
      const inputHash = hashText(String(text ?? ''));

      let chunks = [];
      if (retriever) {
        try {
          chunks = await retriever.retrieve({ tenantId, query: clean });
        } catch (err) {
          logger('warn', 'agentic.retrieval_failed', { error: err });
        }
      }
      const knowledge = chunks
        .map((chunk, index) => `[${index + 1}] ${chunk.content}`)
        .join('\n\n');

      let plan;
      try {
        const historyMessages = (Array.isArray(history) ? history : [])
          .slice(-6)
          .map((message) => ({
            role: message.role === 'assistant' ? 'assistant' : 'user',
            content: message.role === 'assistant'
              ? String(message.content || '').slice(0, 4000)
              : sanitizeUntrusted(message.content, { maxLength: 2000 }),
          }))
          .filter((message) => message.content);
        plan = await planner.plan({
          messages: [
            ...historyMessages,
            {
              role: 'user',
              content: [
                `Event: ${String(event ?? 'unknown').slice(0, 100)}`,
                clean,
                knowledge ? `Knowledge:\n${knowledge}` : '',
              ].filter(Boolean).join('\n\n'),
            },
          ],
        });
      } catch (err) {
        await audit.append({
          tenantId, actor, action: 'agentic.plan', decision: 'error',
          inputHash, error: String(err.message || err).slice(0, 300),
        });
        throw err;
      }

      const validated = validator.validatePlan(plan);
      if (!validated.ok) {
        await audit.append({
          tenantId, actor, action: 'agentic.plan', decision: 'rejected',
          inputHash, reason: String(validated.errors).slice(0, 500),
          injection: injection.matches,
        });
        return {
          status: 'rejected',
          reason: 'invalid_plan',
          reply: 'I could not complete that request. Please rephrase it or ask a human agent.',
          injection: injection.matches,
        };
      }

      const safePlan = validated.value;
      const results = [];
      for (const step of safePlan.steps.slice(0, maxSteps)) {
        let risk;
        try {
          risk = tools.classify(step.tool);
        } catch (err) {
          results.push({ tool: step.tool, status: 'denied', reason: 'policy' });
          continue;
        }
        if (risk === 'read') {
          try {
            const result = await tools.execute({
              name: step.tool,
              args: step.args,
              context: { tenantId, actor, metadata },
            });
            results.push({ tool: step.tool, status: 'ok', result });
          } catch (err) {
            results.push({ tool: step.tool, status: 'error', reason: String(err.message || err).slice(0, 200) });
          }
        } else {
          const approval = await approvals.request({
            tenantId,
            tool: step.tool,
            args: step.args,
            reason: step.reason,
            requestedBy: actor,
            risk,
          });
          results.push({ tool: step.tool, status: 'pending_approval', approval });
        }
      }

      const record = await audit.append({
        tenantId,
        actor,
        action: 'agentic.plan',
        decision: 'allowed',
        inputHash,
        injection: injection.matches,
        planIntent: safePlan.intent,
        tools: safePlan.steps.map((step) => step.tool),
        readExecuted: results.filter((result) => result.status === 'ok').length,
        approvalsRequested: results.filter((result) => result.status === 'pending_approval').length,
      });

      if (workflow) {
        try {
          await workflow.trigger({
            v: 1,
            id: record.hash,
            type: 'agentic.completed',
            tenantId,
            planIntent: safePlan.intent,
            approvalCount: results.filter((result) => result.status === 'pending_approval').length,
            at: new Date(now()).toISOString(),
          });
        } catch (err) {
          logger('warn', 'agentic.workflow_failed', { error: err });
        }
      }

      return {
        status: 'ok',
        reply: safePlan.reply || '',
        results,
        injection: injection.matches,
        auditHash: record.hash,
      };
    },

    async decideApproval({ tenantId, approvalId, decision, decidedBy, reason, actor }) {
      requireUuid(tenantId, 'tenantId');
      const decided = await approvals.decide({
        id: approvalId, tenantId, decision, decidedBy, reason,
      });
      if (decision === 'reject') {
        await audit.append({
          tenantId, actor: decidedBy || actor, action: 'agentic.approval',
          decision: 'rejected', approvalId, tool: decided.tool,
          reason: String(reason || '').slice(0, 300),
        });
        return { status: 'rejected' };
      }
      const approval = await approvals.take(approvalId, tenantId);
      try {
        const result = await tools.execute({
          name: approval.tool,
          args: approval.args,
          context: {
            tenantId,
            actor: decidedBy || actor,
            approved: true,
            approvalId: approval.id,
          },
        });
        await audit.append({
          tenantId, actor: decidedBy || actor, action: 'agentic.approval',
          decision: 'approved', approvalId, tool: approval.tool, result: 'executed',
        });
        return { status: 'executed', result };
      } catch (err) {
        await audit.append({
          tenantId, actor: decidedBy || actor, action: 'agentic.approval',
          decision: 'approved', approvalId, tool: approval.tool, result: 'error',
          error: String(err.message || err).slice(0, 300),
        });
        throw err;
      }
    },
  };
}

