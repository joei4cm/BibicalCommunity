# LogosHome API — Cloudflare deploy readiness

Worker + D1 (`DB`) + R2 (`MEDIA`) + Durable Objects for calls and chat updates.

Full product runbook: [`docs/DEPLOY.md`](../../docs/DEPLOY.md).

## Preflight (no Cloudflare credentials)

```bash
# from repo root
bash scripts/deploy-check.sh
# Expect: DEPLOY_CHECK_OK
```

Validates `wrangler.production.toml` structure, bindings, secret documentation, and SQL migrations. Non-destructive.

## Config

| Item | Value |
|------|--------|
| Config | `wrangler.production.toml` |
| Worker name | `logoshome-api` |
| Bindings | `DB` (D1), `MEDIA` (R2), `CALL_ROOM` (DO → `CallRoomDO`), `CHAT_UPDATES` (DO → `ChatUpdatesDO`) |
| Secrets | `HANDLE_PEPPER`, `KEK_MASTER`, `TURN_SECRET`, optional `TURN_CF_KEY_ID` / `TURN_CF_API_TOKEN` via `wrangler secret put` |
| Session auth | Opaque Bearer tokens hashed in D1 — **no JWT secret** |
| Partner SSO | `ENDAO_SSO_ENABLED` / `WEREAD_SSO_ENABLED` vars; keep `PARTNER_SSO_MOCK=false` |

Placeholders `YOUR_CLOUDFLARE_ACCOUNT_ID` and `YOUR_D1_DATABASE_ID` must be replaced before a live deploy.

Wrangler migration `v2` adds `ChatUpdatesDO`. Deploy the API before the web client to enable live updates. Proxy WebSocket upgrades on `/v1/chat-stream/*`. The stream carries only a change signal for the open conversation. Clients fetch messages through authenticated HTTP and fall back to polling if the connection fails.

## Wrangler dry-run (this environment)

```bash
cd apps/api
pnpm exec wrangler deploy --dry-run -c wrangler.production.toml
```

**Status (Cloud Agent):**

| Check | Result |
|-------|--------|
| `wrangler whoami` | Not authenticated (no login / `CLOUDFLARE_API_TOKEN`) |
| `wrangler deploy --dry-run -c wrangler.production.toml` | **Succeeded** — bundled ~473 KiB (gzip ~93 KiB); bindings listed: `CALL_ROOM`, `DB`, `MEDIA` + production vars |
| Live `wrangler deploy` / remote D1 / secret put | **Blocked** until Cloudflare credentials + real resource IDs |

Dry-run only validates the Worker bundle and config shape; it does not create resources or upload.

## Live deploy blockers

1. Cloudflare auth (`wrangler login` or API token with Workers, D1, R2, DO edit)
2. Real `account_id` + D1 `database_id` (and R2 bucket) — still `YOUR_*` in committed toml; CI uses `scripts/cf-prepare-prod-config.sh` → `wrangler.production.ci.toml`
3. Secrets set remotely: `HANDLE_PEPPER`, `KEK_MASTER`, `TURN_SECRET`, and for real call relay `TURN_CF_KEY_ID` + `TURN_CF_API_TOKEN` (optional GitHub secrets synced by Deploy Cloudflare workflow)
4. Remote D1 migrations applied
5. Optional: custom route / zone; R2 chapter seed via `scripts/seed-r2-chapters.sh`

## GitHub secrets (minimum)

| Secret | Required |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | yes |
| `CLOUDFLARE_ACCOUNT_ID` | yes |
| `HANDLE_PEPPER` / `KEK_MASTER` / `TURN_SECRET` | recommended for a working auth/crypto path |
| `TURN_CF_KEY_ID` / `TURN_CF_API_TOKEN` | recommended for cross-NAT WebRTC calls (Cloudflare Calls TURN) |

See [`docs/DEPLOY.md`](../../docs/DEPLOY.md) → **GitHub Actions**.
