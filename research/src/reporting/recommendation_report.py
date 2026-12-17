from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.reporting.eda import VYBE_ACCENT, VYBE_ACCENT_2, VYBE_BG, VYBE_TEXT, _apply_vybe_style


def generate_recommendation_report(*, base_dir: Path) -> dict[str, Any]:
    root = Path(base_dir)
    eval_path = root / "data" / "evaluation" / "phase6_evaluation_summary.json"
    if not eval_path.exists():
        raise FileNotFoundError("Missing phase6_evaluation_summary.json")
    data = json.loads(eval_path.read_text(encoding="utf-8"))

    ablation = data.get("ablation_comparison") or {}
    robustness = data.get("robustness_and_fairness") or {}
    ret = data.get("retrieval_diagnostics") or {}

    charts_dir = root / "reports" / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)
    charts: list[str] = []

    if ablation:
        modes = list(ablation.keys())
        dists = [float(ablation[m].get("deam_proxy_va_dist_at_k") or 0.0) for m in modes]
        jaccards = [float(ablation[m].get("jaccard_overlap_vs_hybrid") or 0.0) for m in modes]
        fig, axes = plt.subplots(1, 2, figsize=(12, 4.5))
        axes[0].barh(modes, dists, color=VYBE_ACCENT, edgecolor=VYBE_BG)
        _apply_vybe_style(axes[0], "Ablation: Held-Out DEAM Proxy V/A Dist@10 (Lower=Closer)", "Mean V/A Distance", "")
        axes[1].barh(modes, jaccards, color=VYBE_ACCENT_2, edgecolor=VYBE_BG)
        _apply_vybe_style(axes[1], "Ablation: Rank Jaccard@10 Overlap vs Hybrid", "Jaccard@10", "")
        plt.tight_layout()
        p1 = charts_dir / "ablation_comparison.png"
        fig.savefig(p1, dpi=150, bbox_inches="tight")
        plt.close(fig)
        charts.append(str(p1))

    ds_share = robustness.get("recommended_dataset_share_pct") or {}
    corpus_share = robustness.get("corpus_dataset_share_pct") or {}
    if ds_share:
        keys = sorted(set(ds_share.keys()) | set(corpus_share.keys()))
        x = range(len(keys))
        fig, ax = plt.subplots(figsize=(6.5, 4.2))
        ax.bar([i - 0.18 for i in x], [corpus_share.get(k, 0.0) for k in keys], width=0.35, label="Corpus %", color="#60A5FA")
        ax.bar([i + 0.18 for i in x], [ds_share.get(k, 0.0) for k in keys], width=0.35, label="Recommended Top-10 %", color=VYBE_ACCENT)
        ax.set_xticks(list(x))
        ax.set_xticklabels(keys)
        _apply_vybe_style(ax, "Corpus vs Recommended Top-10 Dataset Exposure (%)", "Dataset", "Share (%)")
        ax.legend(facecolor=VYBE_BG, edgecolor="#292536", labelcolor=VYBE_TEXT, fontsize=8)
        p2 = charts_dir / "robustness_exposure.png"
        fig.savefig(p2, dpi=150, bbox_inches="tight")
        plt.close(fig)
        charts.append(str(p2))

    lines = [
        "# VYBE Phase 6 Recommendation Evaluation Report",
        "",
        f"- **Evaluated DEAM Test Queries:** {data.get('deam_test_query_count')}",
        f"- **Duplicate/Seed Leaks:** {ret.get('duplicate_or_seed_leaks')}",
        f"- **Pooled vs Exact Recall@10:** {ret.get('pooled_vs_exact_recall_at_k')}",
        f"- **Full-212 vs PCA-32 Overlap@10:** {ret.get('full_212_vs_pca32_overlap_at_k')}",
        f"- **Cross-Genre Rate@10:** {ret.get('mean_cross_genre_rate_at_k')}",
        f"- **Human Transition Ratings Present:** {robustness.get('human_transition_ratings_present')}",
        "",
        "## Ablation Summary",
        "",
        "| Variant | Mean Overall Score | Jaccard@10 vs Hybrid | DEAM Proxy V/A Dist@10 | FMA Top-10 Share |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for mode, vals in ablation.items():
        lines.append(
            f"| `{mode}` | {vals.get('mean_overall_score')} | {vals.get('jaccard_overlap_vs_hybrid')} | "
            f"{vals.get('deam_proxy_va_dist_at_k')} | {vals.get('mean_fma_share_at_k')} |"
        )
    out_md = root / "reports" / "phase6_recommendation_report.md"
    out_md.write_text("\n".join(lines), encoding="utf-8")
    return {"report_path": str(out_md), "charts": charts}
