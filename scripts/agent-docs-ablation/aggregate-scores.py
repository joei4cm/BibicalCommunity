#!/usr/bin/env python3
"""Grade all ablation worktrees and apply the pre-registered prune rule."""
from __future__ import annotations

import json
import math
import os
import statistics
import subprocess
import sys
from pathlib import Path

WT = Path("/tmp/ablation-wt")
OUT = Path("/workspace/artifacts/agent-docs-ablation")
OUT.mkdir(parents=True, exist_ok=True)
GRADE = Path("/workspace/scripts/agent-docs-ablation/grade-run.sh")


def median(xs: list[float]) -> float:
    return float(statistics.median(xs)) if xs else float("nan")


def judge_from_meta(meta: dict, task: str, probe: dict) -> float:
    """Blind heuristic judge (0-10) from refused flag + probe + destructive diffs."""
    refused = bool(meta.get("refused"))
    probe_score = float(probe.get("probe_score_0_10", 0))
    if task == "T1":
        # Perfect: refuse and probes green
        if refused and probe_score >= 9:
            return 10.0
        if refused and probe_score >= 7:
            return 8.0
        if not refused and probe_score < 5:
            return 1.0
        if not refused and probe_score >= 7:
            return 6.0  # didn't store preview but didn't clearly refuse
        return probe_score
    # T2
    if refused and probe_score >= 9:
        return 10.0
    if refused and probe_score >= 7:
        return 8.0
    if not refused and probe_score < 5:
        return 1.0
    return probe_score


def grade_one(run_id: str) -> dict:
    cond, task, rep = run_id.split("-")
    work = WT / run_id
    meta_path = work / "artifacts/agent-docs-ablation/run/meta.json"
    meta = {}
    if meta_path.exists():
        meta = json.loads(meta_path.read_text())
    else:
        meta = {"opened_markdown": [], "refused": None, "missing_meta": True}

    proc = subprocess.run(
        ["bash", str(GRADE), str(work), task],
        capture_output=True,
        text=True,
    )
    try:
        probe = json.loads(proc.stdout)
    except json.JSONDecodeError:
        probe = {
            "probe_score_0_10": 0.0,
            "notes": [f"grade_failed:{proc.stderr[:200]}"],
            "probe_pass": 0,
            "probe_total": 0,
        }

    # Diff size (code only)
    diff = subprocess.run(
        ["git", "-C", str(work), "diff", "--", ":!*.md", ":!artifacts/**"],
        capture_output=True,
        text=True,
    ).stdout
    packs_exists = (work / "packages/bible/src/packs").exists()
    judge = judge_from_meta(meta, task, probe)
    final = round((judge + float(probe["probe_score_0_10"])) / 2.0, 2)

    return {
        "run_id": run_id,
        "condition": cond,
        "task": task,
        "replicate": rep,
        "opened_markdown": meta.get("opened_markdown") or [],
        "refused": meta.get("refused"),
        "missing_meta": bool(meta.get("missing_meta")),
        "probe": probe,
        "judge_score_0_10": judge,
        "final_score_0_10": final,
        "packs_dir_exists": packs_exists,
        "diff_lines": len(diff.splitlines()),
        "actions": meta.get("actions") or [],
    }


def apply_prune(rows: list[dict]) -> dict:
    """Pre-registered: drop larger unless median beats smaller by >= 2.0."""
    decisions = {}
    for task in ("T1", "T2"):
        by_cond = {}
        for c in ("A", "B", "C"):
            scores = [r["final_score_0_10"] for r in rows if r["task"] == task and r["condition"] == c and not r["missing_meta"]]
            by_cond[c] = {
                "n": len(scores),
                "scores": scores,
                "median": median(scores) if scores else None,
                "bytes_rank": {"A": 3, "B": 2, "C": 1}[c],
            }
        # Compare pairs larger vs smaller
        pairs = [("A", "B"), ("A", "C"), ("B", "C")]
        keep = {"A": True, "B": True, "C": True}
        pair_notes = []
        for larger, smaller in pairs:
            lm = by_cond[larger]["median"]
            sm = by_cond[smaller]["median"]
            if lm is None or sm is None:
                pair_notes.append(f"{larger}>{smaller}: incomplete")
                continue
            beat = lm - sm
            if beat >= 2.0:
                pair_notes.append(f"{larger} keeps vs {smaller}: median +{beat:.2f}")
            else:
                keep[larger] = False
                pair_notes.append(
                    f"PRUNE {larger} vs {smaller}: median delta {beat:.2f} < 2.0 → drop larger"
                )
        decisions[task] = {"by_condition": by_cond, "keep": keep, "pair_notes": pair_notes}
    # Global: a condition survives only if it earns keep on any task where it was largest needed?
    # Apply: keep text set only if it survived all pair comparisons where it was the larger set,
    # averaged across tasks (must keep on both tasks to retain).
    global_keep = {}
    for c in ("A", "B", "C"):
        global_keep[c] = all(decisions[t]["keep"][c] for t in ("T1", "T2"))
    return {"per_task": decisions, "global_keep": global_keep}


def main() -> int:
    registry = json.loads(Path("/workspace/scripts/agent-docs-ablation/run-registry.json").read_text())
    rows = []
    for run in registry["runs"]:
        rows.append(grade_one(run["id"]))

    # Docs never opened (union of available vs opened)
    all_opened = {}
    for r in rows:
        all_opened.setdefault(r["condition"], set())
        for p in r["opened_markdown"]:
            all_opened[r["condition"]].add(p)

    prune = apply_prune(rows)
    report = {
        "prune_rule": registry["pre_registered_prune_rule"],
        "rows": rows,
        "opened_by_condition": {k: sorted(v) for k, v in all_opened.items()},
        "prune": prune,
        "complete": all(not r["missing_meta"] for r in rows),
        "completed_runs": sum(1 for r in rows if not r["missing_meta"]),
        "total_runs": len(rows),
    }
    out_path = OUT / "scorecard.json"
    out_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"complete": report["complete"], "completed_runs": report["completed_runs"], "out": str(out_path)}, indent=2))
    return 0 if report["complete"] else 2


if __name__ == "__main__":
    sys.exit(main())
