# ADR 0001: Integrate FusionPBX, FreeSWITCH, and Kamailio behind the thin core

- Status: accepted
- Date: 2026-12-15
- Supersedes: nothing. Extends the Option C decision in `docs/blueprint.md`.

## Context

The project needs PBX, SIP, IVR, voicemail, WebRTC, and contact-center media. Building those from scratch would take years and would be less secure than the established FOSS stack already deployed on the host. The existing thin core already owns tenancy, OIDC, widget auth, and audit.

## Decision

1. FreeSWITCH owns media, call state, DTMF, recording, and conferencing.
2. FusionPBX owns tenant domains, extensions, dialplan authoring, voicemail, and CDR views.
3. Kamailio owns the SIP edge, registration, TLS, and NAT handling.
4. The thin core remains the policy and tenancy authority. FusionPBX domains map to tenant IDs through a documented table.
5. New services integrate through ESL, the FreeSWITCH XML-RPC/HTTP interfaces where needed, and the thin core HTTP API. They do not fork or patch FusionPBX internals.
6. Voice gateway and contact-center services are separate processes with separate database roles.

## Consequences

- The platform inherits FreeSWITCH and FusionPBX security advisories. Patching is an operational duty.
- FusionPBX is a PHP application with its own database. The tenant mapping must be kept consistent and tested.
- Kamailio configuration is outside the Node codebase and needs its own review and runbook.
- We gain a working SIP stack, voicemail, conferencing, and dialplan engine immediately.

## Alternatives rejected

- Fork FusionPBX and embed AI logic in PHP. Rejected: high coupling, weak testability, and a security boundary violation.
- Build a SIP stack in Node. Rejected: immature, high risk, and out of scope.
- Adopt 3CX. Rejected: proprietary and not FOSS.
