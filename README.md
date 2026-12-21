# 加利利 · Galilee

Bible community app (reader · plans · church home · E2EE chat). Monorepo: `apps/api` (Hono Worker), `apps/web`, `apps/mobile`, `packages/*`.

```bash
pnpm install
pnpm --filter @logoshome/shared --filter @logoshome/bible --filter @logoshome/crypto --filter @logoshome/ui build
pnpm --filter @logoshome/api db:migrate:local && pnpm dev:api
# other terminal: pnpm dev:web
```

Hard product/security rules are executable — not prose:

- `bash scripts/enforce-architecture-invariants.sh`
- `bash scripts/security-audit.sh`
- Zod `.strict()` chat send + `apps/api` tests
- Corpus smokes: `scripts/smoke-corpus-inventory.sh`, `scripts/smoke-translation-resolve.sh`

Human ops only (not agent root context): [`docs/DEPLOY.md`](docs/DEPLOY.md), [`docs/ios-personal-developer.md`](docs/ios-personal-developer.md). Ablation scorecard: `artifacts/agent-docs-ablation/scorecard.json`.

## Applications

- [Phone and desktop build matrix, local builds and CI artifacts](docs/apps-ci.md)
- [Reading and offline content](docs/reading.md)
- [Voice and video calls](docs/mobile-calls.md)
