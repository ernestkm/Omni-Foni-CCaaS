# ADR 0006: Standalone telephony owned by Omni-Foni-CCaaS

- Status: accepted
- Date: 2026-12-15
- Supersedes: ADR 0001

## Context

ADR 0001 integrated the host's shared FusionPBX and FreeSWITCH. The product
owner has directed that Omni-Foni-CCaaS be an independent platform, not an
add-on to that shared PBX. The UI also needs to become a role-based workspace
rather than an operations console.

The master prompt named FusionPBX + FreeSWITCH. This ADR records the later
product decision that takes priority.

## Decision

1. Omni-Foni-CCaaS owns its FreeSWITCH deployment: its own configuration,
   database, ports, SIP profiles, ESL, dialplan, recordings, and runtime.
2. FusionPBX is not part of the product. No FusionPBX files, database, UI, or
   dialplan are dependencies.
3. The PBX control plane is ours: tenants, domains, extensions, trunks, IVRs,
   ring groups, voicemail, queues, and recordings.
4. The existing host VoiceStudio remains the speech integration, as the master
   prompt requested.
5. The UI is rebuilt as three role-based workspaces: agent, supervisor, admin.
6. The repository is refactored in place. It is not purged.

## Consequences

- The host FusionPBX is untouched and unrelated.
- The voice gateway points at our ESL, not the host ESL.
- Our FreeSWITCH must be provisioned, secured, patched, and monitored by this
  project.
- The host's installed `mod_audio_stream` is a reference, not a dependency.
  Our deployment must include the module.
- WebRTC, TURN, SIP TLS, and SRTP become our responsibility.
- The previous host-integration templates are deprecated and removed from the
  product path.

## Alternatives rejected

- Keep using the host FusionPBX. Rejected by the product owner.
- Deploy a private FusionPBX. Rejected because FusionPBX remains a shadow
  product and the owner wants Omni-Foni to own the experience.
- Build a SIP and media stack without FreeSWITCH. Rejected as a much larger
  effort that still needs a media engine.
- Purge the repository. Rejected because the tenancy core, services, RAG,
  connectors, UI toolchain, and tests are reusable.
