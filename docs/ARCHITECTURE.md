# Architecture — irreducible notes only

- Deploy: Cloudflare Workers + D1 + R2 + Durable Objects + Cron.
- Clients: Web PWA + Expo; shared TS packages.
- **Non-goals (judgment):** full libsignal parity audit before interfaces; real partner SSO beyond adapters/flags; App Store binaries in CI.
- Bible verses are **data** (R2/fixtures/local DB), never densified into TypeScript under `packages/bible/src`. Enforced by `scripts/enforce-architecture-invariants.sh` and corpus smokes.
