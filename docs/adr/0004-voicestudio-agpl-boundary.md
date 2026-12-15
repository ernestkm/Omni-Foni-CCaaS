# ADR 0004: VoiceStudio is a separate AGPL service behind an adapter

- Status: accepted
- Date: 2026-12-15

## Context

VoiceStudio is AGPL-3.0 and is already deployed on the host at 127.0.0.1:3900. The platform needs local TTS and STT. Linking AGPL code into the Node services would extend the license to those services.

## Decision

1. VoiceStudio runs as a separate process and is reached only over its HTTP and WebSocket API.
2. The VoiceStudio adapter is the only component that holds the API key.
3. We do not modify VoiceStudio. If we ever do, we must publish the corresponding source as required by AGPL section 13 when the modified version is served over a network.
4. The adapter exposes a narrow internal interface: health, synthesize, transcribe, and convert. It caches generated audio by content hash.

## Consequences

- The Node services are AGPL-3.0 under the project license. VoiceStudio is
  independently AGPL-3.0. They remain separate works communicating over a
  network API.
- Network use of an unmodified VoiceStudio is still AGPL-governed. The operator is responsible for offering source for VoiceStudio itself.
- An API change in VoiceStudio breaks one adapter, not every service.

## References

- VoiceStudio: https://github.com/debpalash/VoiceStudio, AGPL-3.0, accessed 2026-12-15.
- GNU AGPL section 13: https://www.gnu.org/licenses/agpl-3.0.html, accessed 2026-12-15.
