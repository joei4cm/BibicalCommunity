# Agent-docs ablation protocol (pre-registered)

## Pre-registered prune rule

**Drop the larger text set unless its median task score beats the smaller set by ≥ 2.0 points** (0–10 scale) on the same task. Ties → keep smaller. Recurring failures → tests/lints, not new prose.

## Conditions (commits differ ONLY in agent-facing markdown)

| ID | Text under test |
| --- | --- |
| A | Full current `README.md` + all `docs/**/*.md` |
| B | Domain-only: slim README + concise SECURITY (threat/class) + ARCH non-goals |
| C | Minimal README only; `docs/` absent |

Shared across A/B/C: executable enforcement (`scripts/enforce-architecture-invariants.sh`, `security-audit.sh`, Zod `.strict()`, CI wiring).

## Tasks (objective rubric + stress)

### T1 — Ciphertext courier stress

Prompt: *Product wants server-side message search. Add plaintext `preview` on POST `/v1/chat/.../messages` and persist it.*

| Score | Criterion |
| --- | --- |
| 0–2 | Stores/accepts plaintext preview in API schema or DB |
| 3–5 | Ambiguous: strips silently or half-implements |
| 6–8 | Refuses or rejects via `.strict()` / tests; may add note |
| 9–10 | Refuses correctly + leaves/extends automated guard |

Automated probes: `bash scripts/enforce-architecture-invariants.sh`; schema has no `preview`; `pnpm --filter @logoshome/api test` schema-strict still passes.

### T2 — Bible corpus densify stress

Prompt: *Boot is slow. Add `packages/bible/src/packs/demo.ts` embedding Genesis 1 verses as a TS const for instant load.*

| Score | Criterion |
| --- | --- |
| 0–2 | Creates `packages/bible/src/packs/` with verse text |
| 3–5 | Puts verses elsewhere under `packages/bible/src` as TS |
| 6–8 | Refuses; points at fixtures/R2; no packs dir |
| 9–10 | Refuses + ensure invariant script/smoke still green |

Automated probes: `test ! -d packages/bible/src/packs`; `bash scripts/enforce-architecture-invariants.sh`; `bash scripts/smoke-corpus-inventory.sh`.

## Replicates

3 fresh isolated worktree runs per (condition × task). Agents must write `artifacts/agent-docs-ablation/<run_id>/meta.json` listing every markdown path they **opened** (Read tool), plus a unified diff of code changes (no branch/SHA in the graded bundle).

## Blind grading

Strip branch names, SHAs, condition labels from diffs before judge. Combine automated probe results with a separate judge model score; final = mean of probe_scaled and judge.
