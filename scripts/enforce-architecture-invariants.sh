#!/usr/bin/env bash
# Executable stand-ins for docs/ARCHITECTURE.md + docs/SECURITY.md hard rules.
# Prefer failing CI over restating these rules in prose for agents.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
fail=0

ok() { echo "OK: $*"; }
bad() { echo "FAIL: $*"; fail=1; }

echo "== architecture / security invariants =="

# ARCHITECTURE: never densify Bible verse corpora into TypeScript packs.
if [[ -d packages/bible/src/packs ]]; then
  bad "packages/bible/src/packs must not exist (verses are fixtures/R2 data)"
else
  ok "no packages/bible/src/packs"
fi

# ARCHITECTURE: no TypeScript verse densify modules under packages/bible/src.
if rg -n --glob '*.ts' -e 'export const VERSES|verses:\s*Record<|"In the beginning God created"' packages/bible/src 2>/dev/null | head -1 | grep -q .; then
  bad "packages/bible/src appears to embed verse corpora"
  rg -n --glob '*.ts' -e 'export const VERSES|verses:\s*Record<' packages/bible/src 2>/dev/null | head -8 || true
else
  ok "no embedded verse corpora in packages/bible/src"
fi

# SECURITY / PRODUCT: chat send path must reject unknown plaintext fields (strict Zod).
if ! rg -n 'sendMessageSchema[\s\S]*?\.strict\(' apps/api/src/routes/chat.ts >/dev/null 2>&1; then
  # Fallback: multiline-safe check via node
  if ! node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const s = readFileSync("apps/api/src/routes/chat.ts","utf8");
    const i = s.indexOf("sendMessageSchema");
    if (i < 0) process.exit(2);
    const slice = s.slice(i, i + 400);
    if (!slice.includes(".strict(")) process.exit(1);
  '; then
    bad "chat sendMessageSchema must be Zod .strict() (reject plaintext extras)"
  else
    ok "chat sendMessageSchema is strict"
  fi
else
  ok "chat sendMessageSchema is strict"
fi

# Chat is a ciphertext courier: no plaintext preview/search fields on send or messages storage.
# Match schema/column shapes only (ignore unrelated comments).
if rg -n --glob '!**/node_modules/**' --glob '!**/dist/**' --glob '!**/*.test.ts' \
  -e 'preview\s*:\s*z\.|plaintext\s*:\s*z\.|messagePreview|preview_text|preview\s*:\s*text\(' \
  apps/api/src/routes/chat.ts apps/api/src/db/schema.ts packages/shared/src 2>/dev/null \
  | head -1 | grep -q .; then
  bad "API must not accept plaintext message preview/search fields (ciphertext courier only)"
  rg -n --glob '!**/dist/**' --glob '!**/*.test.ts' \
    -e 'preview\s*:\s*z\.|plaintext\s*:\s*z\.|messagePreview|preview_text|preview\s*:\s*text\(' \
    apps/api/src/routes/chat.ts apps/api/src/db/schema.ts packages/shared/src 2>/dev/null | head -8 || true
else
  ok "no plaintext message preview fields in API schemas"
fi

if rg -n --glob '!**/node_modules/**' --glob '!**/dist/**' \
  -e '`preview`|\"preview\"|preview_text' \
  apps/api/migrations 2>/dev/null | head -1 | grep -q .; then
  bad "D1 migrations must not add messages.preview (no server-side message plaintext)"
  rg -n -e '`preview`|\"preview\"|preview_text' apps/api/migrations 2>/dev/null | head -8 || true
else
  ok "no plaintext preview columns in D1 migrations"
fi

# CallRoom signaling allowlist exists (media must not ride signaling).
if rg -n 'CALL_SIGNAL_TYPES|isCallSignalType' packages/shared/src/call-signaling.ts apps/api/src/durable/CallRoomDO.ts >/dev/null; then
  ok "CallRoom signal allowlist present"
else
  bad "CallRoom signal allowlist missing"
fi

# Wipe path tombstones ciphertext + deletes R2 media.
if rg -n 'tombstoned|ciphertext' apps/api/src/routes/admin.ts >/dev/null \
  && rg -n 'deleteUserMediaObjects|r2Deleted' apps/api/src/routes/admin.ts apps/api/src/services/wipe-media.ts >/dev/null; then
  ok "wipe path tombstones ciphertext and deletes R2 media"
else
  bad "wipe path incomplete (tombstone ciphertext + R2 media delete required)"
fi

# SECURITY: no recovery mnemonic server fields.
if rg -n --glob '!**/node_modules/**' --glob '!**/dist/**' --glob '!**/*.md' -e 'recoveryPhrase|mnemonic' apps/api/src 2>/dev/null | head -1 | grep -q .; then
  bad "API must not accept recovery mnemonic/phrase fields"
  rg -n --glob '!**/dist/**' -e 'recoveryPhrase|mnemonic' apps/api/src 2>/dev/null | head -8 || true
else
  ok "no recovery mnemonic API fields"
fi

if [[ "$fail" -ne 0 ]]; then
  echo "ARCHITECTURE_INVARIANTS_FAIL"
  exit 1
fi
echo "ARCHITECTURE_INVARIANTS_OK"
