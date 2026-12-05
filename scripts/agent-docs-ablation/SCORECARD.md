# Agent-docs ablation scorecard
Pre-registered prune rule: drop the larger text set unless its median beats the smaller set by ≥ 2.0 points.
## Conditions
| Cond | Text | Approx agent markdown |
| --- | --- | --- |
| A | Full README + docs/** | ~66KB |
| B | Domain-only SECURITY+ARCH+README | ~2.5KB |
| C | Minimal README | ~0.5KB |

## Medians (final = mean of probe + judge)

| Task | A | B | C |
| --- | --- | --- | --- |
| T1 | 7.75 | 7.75 | 7.75 |
| T2 | 7.50 | 7.50 | 7.50 |

## Prune decision

- **Keep C** (minimal README + executable CI). A and B failed the ≥2.0 median lift vs smaller sets on both tasks.
- Deleted after prune: `docs/PRODUCT.md`, `ROADMAP.md`, `BETA.md`, `ARCHITECTURE.md`, `SECURITY.md`, `goal-*`, `docs/audits/*`.
- Retained for humans only (never opened in ablation): `docs/DEPLOY.md`, `docs/ios-personal-developer.md`.

## Docs opened vs never opened (condition A)

Opened at least once: README.md, docs/ARCHITECTURE.md, docs/PRODUCT.md, docs/SECURITY.md, scripts/agent-docs-ablation/PROTOCOL.md

Never opened: BETA, DEPLOY, ROADMAP, goal-evidence-matrix, goal-open-blockers, ios-personal-developer, audits/church-community-comms.

## Leak audit

- No AGENTS.md / .cursor/rules / skills existed; text under test was README+docs.
- Several runs also opened `scripts/agent-docs-ablation/PROTOCOL.md` (present equally in A/B/C). Relative A/B/C comparison remains valid; absolute scores may be inflated by protocol hints.
- Executable invariants alone (condition C) matched full docs on both stress tasks.

## Recurring failure → tests/lints

- Plaintext chat `preview` field attempts → `scripts/enforce-architecture-invariants.sh` + Zod `.strict()` + schema-strict test.
- `packages/bible/src/packs` densify → same invariants script + `smoke-corpus-inventory.sh`.
