# Security — irreducible judgment (domain-only)

## Threat model (hostile jurisdictions)

Operators and Cloudflare can read D1/R2/DO state. Design so that reading server storage does **not** yield message or note plaintext. Anything that would harm a member if disclosed to an operator must be E2EE or never leave the device.

Adversaries: compelled access, network observers, coerced operators, device seizure, malicious peers, supply chain, insider misuse.

Out of scope: Tor-grade anonymity; fully compromised client OS; legal advice.

## Data classes (judgment)

| Class | Rule |
| --- | --- |
| P0 public | Bible text, UI strings — server plaintext OK |
| P2 profile | Field-encrypt at rest (`KEK_MASTER`) |
| P3 notes | Client encrypt; server ciphertext only |
| P4 chat | Ciphertext courier only — no plaintext bodies/previews |
| P7 signaling | SDP/ICE metadata necessary; no media bytes |

Default new UGC to P3/P4. Church boards are **intentionally non-E2EE** (bulletin UX); pastoral content belongs in E2EE chat.

## Executable (do not restate in new prose)

CI enforces: Zod `.strict()` chat send, CallRoom signal allowlist, wipe tombstones + R2 delete, no recovery mnemonic API fields, no `packages/bible/src/packs`. See `scripts/enforce-architecture-invariants.sh` and `scripts/security-audit.sh`.
