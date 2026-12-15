# ADR 0005: Relicense the project under AGPL-3.0

- Status: accepted
- Date: 2026-12-15

## Context

The repository was proprietary, all rights reserved, while the program
requires a sovereign FOSS platform. The master prompt's FOSS constraint could
be read as covering only third-party components. The copyright holder chose to
relicense the project itself.

## Decision

1. The project is licensed under the GNU Affero General Public License,
   version 3 (`AGPL-3.0-only`).
2. Copyright remains with Hosted Cloud Services (Pty) Ltd.
3. Third-party components keep their own licenses. Examples: VoiceStudio
   AGPL-3.0, FreeSWITCH MPL-1.1, Kamailio GPL-2.0, PostgreSQL License.
4. n8n remains optional and non-OSI. Node-RED is the default workflow engine.
5. Model weights are not covered by the project license. Each model needs its
   own license record before use.

## Consequences

- Running a modified version as a network service triggers the AGPL section 13
  obligation to offer the corresponding source to users.
- Commercial hosting is still allowed, but modifications must be shared.
- The current permissive dependencies are compatible. Copyleft components run
  as separate processes and keep their own obligations.
- Legal review must confirm that the copyright holder has the right to
  relicense every contribution.
- A NOTICE file records attribution alongside the license text.

## References

- AGPL-3.0 text: https://www.gnu.org/licenses/agpl-3.0.txt, accessed 2026-12-15.
- VoiceStudio: https://github.com/debpalash/VoiceStudio, AGPL-3.0, accessed
  2026-12-15.
