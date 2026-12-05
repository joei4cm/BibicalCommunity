#!/usr/bin/env bash
# Executable stand-ins for architecture/security hard rules.
# Prefer failing CI over restating these rules in prose for agents.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
fail=0

ok() { echo "OK: $*"; }
bad() { echo "FAIL: $*"; fail=1; }

# Portable content search: prefer ripgrep, fall back to grep -R (GitHub runners may lack rg).
search() {
  local pattern="$1"
  shift
  if command -v rg >/dev/null 2>&1; then
    rg -n -e "$pattern" "$@" 2>/dev/null || true
  else
    grep -REn -e "$pattern" "$@" 2>/dev/null || true
  fi
}

search_quiet() {
  local pattern="$1"
  shift
  if command -v rg >/dev/null 2>&1; then
    rg -n -e "$pattern" "$@" >/dev/null 2>&1
  else
    grep -REn -e "$pattern" "$@" >/dev/null 2>&1
  fi
}

echo "== architecture / security invariants =="

# ARCHITECTURE: never densify Bible verse corpora into TypeScript packs.
if [[ -d packages/bible/src/packs ]]; then
  bad "packages/bible/src/packs must not exist (verses are fixtures/R2 data)"
else
  ok "no packages/bible/src/packs"
fi

# No TypeScript verse densify modules under packages/bible/src.
if search 'export const VERSES|verses:[[:space:]]*Record<|"In the beginning God created"' packages/bible/src \
  | grep -E '\.ts:' | head -1 | grep -q .; then
  bad "packages/bible/src appears to embed verse corpora"
  search 'export const VERSES|verses:[[:space:]]*Record<' packages/bible/src | grep -E '\.ts:' | head -8 || true
else
  ok "no embedded verse corpora in packages/bible/src"
fi

# Chat send path must reject unknown plaintext fields (Zod .strict()).
strict_ok=0
if command -v node >/dev/null 2>&1; then
  if node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const s = readFileSync("apps/api/src/routes/chat.ts","utf8");
    const i = s.indexOf("sendMessageSchema");
    if (i < 0) process.exit(2);
    const slice = s.slice(i, i + 400);
    if (!slice.includes(".strict(")) process.exit(1);
  '; then
    strict_ok=1
  fi
elif search_quiet 'sendMessageSchema' apps/api/src/routes/chat.ts \
  && awk '/sendMessageSchema/,/chatRoutes\.post/' apps/api/src/routes/chat.ts | grep -q '\.strict('; then
  strict_ok=1
fi
if [[ "$strict_ok" -eq 1 ]]; then
  ok "chat sendMessageSchema is strict"
else
  bad "chat sendMessageSchema must be Zod .strict() (reject plaintext extras)"
fi

# Ciphertext courier: no plaintext preview/search fields on send or messages storage.
if search 'preview[[:space:]]*:[[:space:]]*z\.|plaintext[[:space:]]*:[[:space:]]*z\.|messagePreview|preview_text|preview[[:space:]]*:[[:space:]]*text\(' \
  apps/api/src/routes/chat.ts apps/api/src/db/schema.ts packages/shared/src \
  | grep -Ev '\.test\.ts:|node_modules|/\.dist/' | head -1 | grep -q .; then
  bad "API must not accept plaintext message preview/search fields (ciphertext courier only)"
  search 'preview[[:space:]]*:[[:space:]]*z\.|plaintext[[:space:]]*:[[:space:]]*z\.|messagePreview|preview_text' \
    apps/api/src/routes/chat.ts apps/api/src/db/schema.ts packages/shared/src \
    | grep -Ev '\.test\.ts:' | head -8 || true
else
  ok "no plaintext message preview fields in API schemas"
fi

if search '`preview`|"preview"|preview_text' apps/api/migrations \
  | head -1 | grep -q .; then
  bad "D1 migrations must not add messages.preview (no server-side message plaintext)"
  search '`preview`|"preview"|preview_text' apps/api/migrations | head -8 || true
else
  ok "no plaintext preview columns in D1 migrations"
fi

# CallRoom signaling allowlist exists (media must not ride signaling).
if search_quiet 'CALL_SIGNAL_TYPES|isCallSignalType' \
  packages/shared/src/call-signaling.ts apps/api/src/durable/CallRoomDO.ts; then
  ok "CallRoom signal allowlist present"
else
  bad "CallRoom signal allowlist missing"
fi

# Wipe path tombstones ciphertext + deletes R2 media.
if search_quiet 'tombstoned|ciphertext' apps/api/src/routes/admin.ts \
  && search_quiet 'deleteUserMediaObjects|r2Deleted' apps/api/src/routes/admin.ts apps/api/src/services/wipe-media.ts; then
  ok "wipe path tombstones ciphertext and deletes R2 media"
else
  bad "wipe path incomplete (tombstone ciphertext + R2 media delete required)"
fi

# No recovery mnemonic server fields.
if search 'recoveryPhrase|mnemonic' apps/api/src \
  | grep -Ev '\.md:|node_modules|/dist/' | head -1 | grep -q .; then
  bad "API must not accept recovery mnemonic/phrase fields"
  search 'recoveryPhrase|mnemonic' apps/api/src | grep -Ev '/dist/' | head -8 || true
else
  ok "no recovery mnemonic API fields"
fi

if [[ "$fail" -ne 0 ]]; then
  echo "ARCHITECTURE_INVARIANTS_FAIL"
  exit 1
fi
echo "ARCHITECTURE_INVARIANTS_OK"
