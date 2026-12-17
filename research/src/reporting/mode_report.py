from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt


def export_human_listening_template(base_dir: Path) -> Path:
    """
    Create blank Phase 9 human listening evaluation annotation schema (ZERO fabricated scores).
    """
    out_path = Path(base_dir) / "data" / "manifests" / "human_listening_eval_template.csv"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    headers = [
        "session_eval_id",
        "evaluator_id",
        "blinded_condition_label",
        "presentation_order",
        "seed_recording_id",
        "sequence_recording_ids",
        "mode_or_baseline_hidden",
        "atmosphere_consistency_1to5",
        "emotional_progression_naturalness_1to5",
        "acoustic_compatibility_1to5",
        "transition_smoothness_1to5",
        "perceived_repetition_1to5",
        "preferred_over_comparator",
        "optional_notes",
    ]
    with out_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)
    return out_path


def generate_phase7_charts(base_dir: Path) -> list[str]:
    """Generate diagnostic matplotlib charts under gitignored research/reports/charts/."""
    eval_dir = Path(base_dir) / "data" / "evaluation"
    charts_dir = Path(base_dir) / "reports" / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)
    created: list[str] = []

    test_path = eval_dir / "phase7_test_evaluation.json"
    if test_path.exists():
        test_data = json.loads(test_path.read_text(encoding="utf-8"))
        stay_cmp = test_data.get("stay_in_vibe_comparisons") or {}
        labels = []
        anchor_means = []
        for k in ("random_eligible", "acoustic_only_baseline", "phase6_hybrid_baseline", "stay_in_vibe_greedy"):
            if k in stay_cmp:
                m = (stay_cmp[k].get("aggregates") or {}).get("mean_anchor_dist") or {}
                if m.get("mean") is not None:
                    labels.append(k.replace("_baseline", "").replace("_in_vibe", ""))
                    anchor_means.append(float(m["mean"]))
        if labels:
            fig, ax = plt.subplots(figsize=(7.5, 4.2), dpi=150)
            ax.bar(labels, anchor_means, color=["#64748B", "#6366F1", "#8B5CF6", "#C084FC"])
            ax.set_ylabel("Mean Anchor V/A Distance (lower = less drift)")
            ax.set_title("Phase 7 Stay in the Vibe vs Baselines (Held-Out Test)")
            ax.grid(axis="y", alpha=0.25)
            fig.tight_layout()
            p1 = charts_dir / "phase7_stay_anchor_drift.png"
            fig.savefig(p1)
            plt.close(fig)
            created.append(str(p1))

        deeper_dirs = test_data.get("go_deeper_directions") or {}
        d_labels = []
        d_projs = []
        for d_name in ("calmer", "energetic", "uplifting", "reflective"):
            if d_name in deeper_dirs:
                m = (deeper_dirs[d_name].get("aggregates") or {}).get("final_direction_projection") or {}
                if m.get("mean") is not None:
                    d_labels.append(d_name)
                    d_projs.append(float(m["mean"]))
        if d_labels:
            fig, ax = plt.subplots(figsize=(7.0, 4.0), dpi=150)
            ax.bar(d_labels, d_projs, color="#A855F7")
            ax.axhline(0.0, color="#94A3B8", linestyle="--", linewidth=1)
            ax.set_ylabel("Final Projection Along Selected Unit Direction")
            ax.set_title("Phase 7 Go Deeper Directional Progression (Held-Out Test)")
            ax.grid(axis="y", alpha=0.25)
            fig.tight_layout()
            p2 = charts_dir / "phase7_go_deeper_projection.png"
            fig.savefig(p2)
            plt.close(fig)
            created.append(str(p2))

    template_path = export_human_listening_template(base_dir)
    created.append(str(template_path))
    return created
