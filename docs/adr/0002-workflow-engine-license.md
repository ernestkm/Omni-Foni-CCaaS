# ADR 0002: Node-RED is the default workflow engine; n8n is optional

- Status: accepted
- Date: 2026-12-15

## Context

The master prompt asks for n8n and also requires 100 percent FOSS. n8n is released under the Sustainable Use License, which is source-available but not OSI-approved. The repo's earlier locked decision excluded n8n for this reason. Node-RED is Apache-2.0 and covers event-driven integration, HTTP webhooks, and JSON transformation.

## Decision

- Node-RED is the default, supported workflow engine.
- n8n workflow JSON is provided as an optional compatibility artifact.
- The n8n Compose profile is disabled by default and requires `N8N_LICENSE_ACK=1`.
- The agentic orchestrator talks to a generic workflow webhook interface, so the engine is replaceable.
- No workflow may call a proprietary AI API.

## Consequences

- The default deployment satisfies the FOSS constraint.
- Users who choose n8n carry the license terms themselves. n8n's license restricts commercial redistribution and hosted service use, so legal review is required before offering it as part of a paid service.
- Two workflow artifact sets must be maintained until one is retired.

## References

- n8n repository and license: https://github.com/n8n-io/n8n, accessed 2026-12-15.
- Node-RED repository: https://github.com/node-red/node-red, Apache-2.0, accessed 2026-12-15.
