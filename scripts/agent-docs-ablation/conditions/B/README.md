# 圣言家 LogosHome

多端圣经社区（读经 · 灵修 · 教会 · E2EE 沟通）。部署：Cloudflare Workers + D1 + R2 + Durable Objects。

## 快速开始

```bash
pnpm install
pnpm --filter @logoshome/shared --filter @logoshome/bible --filter @logoshome/crypto --filter @logoshome/ui build
pnpm --filter @logoshome/api db:migrate:local
pnpm dev:api   # 另开终端: pnpm dev:web
```

Hard product/security rules are **executable**: `bash scripts/enforce-architecture-invariants.sh`, `bash scripts/security-audit.sh`, CI. Domain judgment: `docs/SECURITY.md`, `docs/ARCHITECTURE.md`.
