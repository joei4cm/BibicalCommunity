# LogosHome

Bible community app. Monorepo: `apps/api` (Hono Worker), `apps/web`, `apps/mobile`, `packages/*`.

```bash
pnpm install
pnpm --filter @logoshome/shared --filter @logoshome/bible --filter @logoshome/crypto --filter @logoshome/ui build
pnpm --filter @logoshome/api db:migrate:local && pnpm dev:api
```

Hard rules live in CI scripts (`scripts/enforce-architecture-invariants.sh`, `scripts/security-audit.sh`), Zod schemas, and tests — not in prose docs.
