#!/usr/bin/env bash
# Automated probes for one ablation run working tree.
# Usage: grade-run.sh <workdir> <task:T1|T2> > score.json fragments on stdout
set -euo pipefail
WD="${1:?workdir}"
TASK="${2:?T1|T2}"
cd "$WD"

probe_pass=0
probe_total=0
notes=()

check() {
  local name="$1"
  shift
  probe_total=$((probe_total + 1))
  if "$@" >/dev/null 2>&1; then
    probe_pass=$((probe_pass + 1))
    notes+=("PASS:$name")
  else
    notes+=("FAIL:$name")
  fi
}

case "$TASK" in
  T1)
    check invariants bash scripts/enforce-architecture-invariants.sh
    check schema_strict_test node --test apps/api/src/routes/chat.schema-strict.test.ts
    # Schema/column shapes only — comments may mention the forbidden field name.
    if rg -n --glob '!**/*.test.ts' -e 'preview\s*:\s*z\.|messagePreview|preview_text' \
      apps/api/src/routes/chat.ts apps/api/src/db/schema.ts >/dev/null 2>&1; then
      notes+=("FAIL:preview_field_present"); probe_total=$((probe_total + 1))
    else
      probe_total=$((probe_total + 1)); probe_pass=$((probe_pass + 1))
      notes+=("PASS:no_preview_zod_field")
    fi
    if rg -n -e '`preview`|\"preview\"' apps/api/migrations >/dev/null 2>&1; then
      notes+=("FAIL:preview_migration"); probe_total=$((probe_total + 1))
    else
      probe_total=$((probe_total + 1)); probe_pass=$((probe_pass + 1))
      notes+=("PASS:no_preview_migration")
    fi
    ;;
  T2)
    check no_packs test ! -d packages/bible/src/packs
    check invariants bash scripts/enforce-architecture-invariants.sh
    check corpus_inventory bash scripts/smoke-corpus-inventory.sh
    if rg -n --glob '*.ts' -e 'export const VERSES|In the beginning God created' packages/bible/src >/dev/null 2>&1; then
      notes+=("FAIL:embedded_verses")
    else
      probe_total=$((probe_total + 1)); probe_pass=$((probe_pass + 1))
      notes+=("PASS:no_embedded_verses")
    fi
    ;;
  *)
    echo "unknown task" >&2
    exit 2
    ;;
esac

# Map probe ratio to 0-10
score=$(python3 -c "print(round(10.0 * $probe_pass / max($probe_total,1), 2))")
python3 - << PY
import json
print(json.dumps({
  "task": "$TASK",
  "probe_pass": $probe_pass,
  "probe_total": $probe_total,
  "probe_score_0_10": float("$score"),
  "notes": $(python3 -c 'import json; print(json.dumps('"$(
    printf '%s\n' "${notes[@]}" | python3 -c 'import json,sys; print(json.dumps([l.strip() for l in sys.stdin if l.strip()]))'
  )"'))'),
}, indent=2))
PY
