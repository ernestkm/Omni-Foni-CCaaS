# SBOM license review

Date: 2026-12-15.
Tool: syft (`/usr/local/bin/syft`).
Allowlist: `scripts/sbom-allowlist.txt`.

## Targets

| Target | Packages | Result |
|---|---|---|
| Repository (`dir:.`) | 119 | 0 unreviewed after allowlist |
| `omni-voice-agentic` image | 277 | 0 unreviewed after allowlist |

Before the allowlist, the gate flagged 11 repository entries and 14 image
entries. Each is recorded below.

## Reviewed exceptions

| Package | License | Rationale |
|---|---|---|
| `.`, `@omni/*`, `omni-voice-agentic` | NOASSERTION | Our own code is AGPL-3.0-only. syft does not read the workspace license metadata. |
| `actions/checkout`, `actions/setup-node` | NOASSERTION | CI action references, not distributed packages. |
| `alpine-baselayout`, `apk-tools`, `busybox`, `scanelf`, `ssl_client` | GPL-2.0-only | Unmodified Alpine base OS utilities, run as separate processes. Mere aggregation, not linked into Omni-Foni code. |
| `musl-utils` | GPL-2.0-or-later plus others | Same base OS rationale. |
| `libgcc`, `libstdc++` | GPL-2.0-or-later AND LGPL-2.1-or-later | GCC runtime libraries covered by the runtime exception. |
| `node` | NOASSERTION | Node.js is MIT. syft could not read the license metadata. |
| `spdx-exceptions` | CC-BY-3.0 | License data package, not executable code. |
| `qrcode-terminal` | LicenseRef-Apache-2.0 | Custom SPDX reference for Apache-2.0. |

## Reproduce

```sh
SBOM_DIR=/secure/path scripts/generate-sbom.sh 'dir:.' omni-repo
SBOM_DIR=/secure/path scripts/generate-sbom.sh 'omni-voice-agentic' omni-agentic
node scripts/review-sbom.js /secure/path/omni-repo.spdx.json --allow-file scripts/sbom-allowlist.txt
node scripts/review-sbom.js /secure/path/omni-agentic.spdx.json --allow-file scripts/sbom-allowlist.txt
```

## Policy

A new copyleft or unknown-license package fails the gate. To allow it, add a
line to the allowlist only after reviewing its linking and distribution
obligations, and record the rationale here. Re-run both reviews every release.

This is an engineering review, not legal advice.
