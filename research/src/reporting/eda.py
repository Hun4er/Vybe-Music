from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

import matplotlib
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.validation.schemas import CanonicalTrack

VYBE_BG = "#0B0912"
VYBE_SURFACE = "#12101B"
VYBE_ACCENT = "#C084FC"
VYBE_ACCENT_2 = "#A855F7"
VYBE_TEXT = "#F5F5F7"
VYBE_MUTED = "#B4AFBF"


def _apply_vybe_style(ax: Any, title: str, xlabel: str = "", ylabel: str = "") -> None:
    ax.set_facecolor(VYBE_SURFACE)
    ax.figure.set_facecolor(VYBE_BG)
    ax.set_title(title, color=VYBE_TEXT, fontsize=11, pad=10)
    if xlabel:
        ax.set_xlabel(xlabel, color=VYBE_MUTED, fontsize=9)
    if ylabel:
        ax.set_ylabel(ylabel, color=VYBE_MUTED, fontsize=9)
    ax.tick_params(colors=VYBE_MUTED, labelsize=8)
    for spine in ax.spines.values():
        spine.set_color("#292536")


def generate_eda_report(
    tracks: list[CanonicalTrack],
    *,
    rejected_records: list[dict[str, Any]] | None = None,
    duplicate_count: int = 0,
    uncertain_count: int = 0,
    dynamic_annotations_count: int = 0,
    dynamic_tracks_count: int = 0,
    reports_dir: Path,
    source_label: str = "processed_research_data",
) -> dict[str, Any]:
    reports_dir = Path(reports_dir)
    charts_dir = reports_dir / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)

    rejected_records = rejected_records or []
    total_valid = len(tracks)
    total_rejected = len(rejected_records)
    total_seen = total_valid + total_rejected

    audio_available_count = sum(1 for t in tracks if t.audio_available)
    real_music_audio_count = sum(
        1 for t in tracks if t.audio_available and t.dataset_id != "local_cc0_audio"
    )
    local_test_audio_count = sum(
        1 for t in tracks if t.audio_available and t.dataset_id == "local_cc0_audio"
    )
    metadata_only_count = sum(1 for t in tracks if not t.audio_available)
    sample_rate_counts = Counter(
        str(t.sample_rate) for t in tracks if t.audio_available and t.sample_rate
    )
    format_counts = Counter(
        t.audio_format for t in tracks if t.audio_available and t.audio_format
    )
    durations = [t.duration_seconds for t in tracks if t.duration_seconds is not None]
    valences = [t.valence for t in tracks if t.valence is not None]
    arousals = [t.arousal for t in tracks if t.arousal is not None]

    dataset_counts = Counter(t.dataset_id for t in tracks)
    lang_counts = Counter(t.language or "unknown" for t in tracks)
    split_counts = Counter(t.split or "unassigned" for t in tracks)
    genre_counts = Counter(g for t in tracks for g in t.genres)
    mood_counts = Counter(m for t in tracks for m in t.mood_tags)
    rej_reasons = Counter(r.get("reason_code", "UNKNOWN") for r in rejected_records)

    missing_pct = {
        "artists": round(100.0 * sum(1 for t in tracks if not t.artists) / max(1, total_valid), 2),
        "album": round(100.0 * sum(1 for t in tracks if not t.album) / max(1, total_valid), 2),
        "language": round(100.0 * sum(1 for t in tracks if not t.language) / max(1, total_valid), 2),
        "genres": round(100.0 * sum(1 for t in tracks if not t.genres) / max(1, total_valid), 2),
        "mood_tags": round(100.0 * sum(1 for t in tracks if not t.mood_tags) / max(1, total_valid), 2),
        "valence_arousal": round(
            100.0 * sum(1 for t in tracks if t.valence is None or t.arousal is None) / max(1, total_valid),
            2,
        ),
        "audio_file": round(100.0 * sum(1 for t in tracks if not t.audio_available) / max(1, total_valid), 2),
    }

    charts_created: list[str] = []

    if durations:
        fig, ax = plt.subplots(figsize=(7, 4))
        ax.hist(durations, bins=min(20, max(5, len(durations) // 4)), color=VYBE_ACCENT, edgecolor=VYBE_BG)
        _apply_vybe_style(ax, "Track Duration Distribution", "Duration (seconds)", "Tracks")
        fig.tight_layout()
        p = charts_dir / "duration_distribution.png"
        fig.savefig(p, dpi=140)
        plt.close(fig)
        charts_created.append(str(p))

    if mood_counts:
        top_moods = mood_counts.most_common(12)
        fig, ax = plt.subplots(figsize=(7, 4))
        labels = [m[0] for m in top_moods][::-1]
        vals = [m[1] for m in top_moods][::-1]
        ax.barh(labels, vals, color=VYBE_ACCENT)
        _apply_vybe_style(ax, "VYBE Provisional Mood Distribution", "Track Tag Count", "Mood")
        fig.tight_layout()
        p = charts_dir / "mood_distribution.png"
        fig.savefig(p, dpi=140)
        plt.close(fig)
        charts_created.append(str(p))

    if dataset_counts:
        fig, ax = plt.subplots(figsize=(6.5, 3.8))
        ax.bar(list(dataset_counts.keys()), list(dataset_counts.values()), color=VYBE_ACCENT_2)
        _apply_vybe_style(ax, "Records by Source Dataset", "Dataset ID", "Valid Tracks")
        fig.tight_layout()
        p = charts_dir / "dataset_distribution.png"
        fig.savefig(p, dpi=140)
        plt.close(fig)
        charts_created.append(str(p))

    if split_counts:
        fig, ax = plt.subplots(figsize=(6.5, 3.8))
        ax.bar(list(split_counts.keys()), list(split_counts.values()), color=VYBE_ACCENT)
        _apply_vybe_style(ax, "Train / Validation / Test Split Distribution", "Split", "Tracks")
        fig.tight_layout()
        p = charts_dir / "split_distribution.png"
        fig.savefig(p, dpi=140)
        plt.close(fig)
        charts_created.append(str(p))

    va_pairs = [(t.valence, t.arousal) for t in tracks if t.valence is not None and t.arousal is not None]
    if va_pairs:
        fig, ax = plt.subplots(figsize=(5.5, 5.5))
        xs = [p[0] for p in va_pairs]
        ys = [p[1] for p in va_pairs]
        ax.scatter(xs, ys, color=VYBE_ACCENT, alpha=0.75, s=26)
        ax.axhline(0.0, color="#3A334D", linestyle="--", linewidth=1)
        ax.axvline(0.0, color="#3A334D", linestyle="--", linewidth=1)
        ax.set_xlim(-1.05, 1.05)
        ax.set_ylim(-1.05, 1.05)
        _apply_vybe_style(ax, "Normalized Valence vs. Arousal", "Valence [-1, 1]", "Arousal [-1, 1]")
        fig.tight_layout()
        p = charts_dir / "valence_arousal_scatter.png"
        fig.savefig(p, dpi=140)
        plt.close(fig)
        charts_created.append(str(p))

    split_by_dataset: dict[str, dict[str, int]] = {}
    emotion_by_dataset: dict[str, dict[str, int]] = {}
    for t in tracks:
        row = split_by_dataset.setdefault(
            t.dataset_id, {"train": 0, "validation": 0, "test": 0, "total": 0}
        )
        if t.split in {"train", "validation", "test"}:
            row[t.split] += 1
        row["total"] += 1

        erow = emotion_by_dataset.setdefault(
            t.dataset_id,
            {"tracks": 0, "audio_available": 0, "static_va": 0, "mood_tags": 0, "cultural_meta": 0},
        )
        erow["tracks"] += 1
        if t.audio_available:
            erow["audio_available"] += 1
        if t.valence is not None and t.arousal is not None:
            erow["static_va"] += 1
        if t.mood_tags:
            erow["mood_tags"] += 1
        if t.cultural_metadata:
            erow["cultural_meta"] += 1

    unique_recording_groups = len(
        {t.recording_group_id or t.research_track_id for t in tracks}
    )

    summary = {
        "source_label": source_label,
        "total_seen_records": total_seen,
        "valid_records": total_valid,
        "unique_recording_groups": unique_recording_groups,
        "rejected_records": total_rejected,
        "rejected_reasons": dict(rej_reasons),
        "exact_duplicates_removed": duplicate_count,
        "uncertain_matches_flagged": uncertain_count,
        "dynamic_annotations_count": dynamic_annotations_count,
        "dynamic_tracks_count": dynamic_tracks_count,
        "audio_available_records": audio_available_count,
        "record_categories": {
            "real_music_recordings": real_music_audio_count,
            "local_test_audio": local_test_audio_count,
            "metadata_only_records": metadata_only_count,
        },
        "audio_validation_stats": {
            "sample_rates": dict(sample_rate_counts),
            "formats": dict(format_counts),
        },
        "missing_metadata_percent": missing_pct,
        "dataset_distribution": dict(dataset_counts),
        "split_by_dataset": split_by_dataset,
        "coverage_by_dataset": emotion_by_dataset,
        "language_distribution": dict(lang_counts),
        "genre_distribution": dict(genre_counts.most_common(20)),
        "mood_distribution": dict(mood_counts),
        "split_distribution": dict(split_counts),
        "duration_stats_seconds": {
            "count": len(durations),
            "min": round(float(pd.Series(durations).min()), 2) if durations else None,
            "median": round(float(pd.Series(durations).median()), 2) if durations else None,
            "max": round(float(pd.Series(durations).max()), 2) if durations else None,
        },
        "valence_stats": {
            "count": len(valences),
            "mean": round(float(pd.Series(valences).mean()), 4) if valences else None,
        },
        "arousal_stats": {
            "count": len(arousals),
            "mean": round(float(pd.Series(arousals).mean()), 4) if arousals else None,
        },
        "charts": charts_created,
    }

    summary_path = reports_dir / "eda_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")

    md_lines = [
        f"# VYBE Phase 4 Exploratory Data Analysis ({source_label})",
        "",
        f"- **Total seen records:** {total_seen}",
        f"- **Valid canonical records:** {total_valid}",
        f"- **Rejected records:** {total_rejected}",
        f"- **Exact duplicates removed:** {duplicate_count}",
        f"- **Uncertain title/artist matches flagged for manual review:** {uncertain_count}",
        f"- **Audio files locally available:** {audio_available_count} ({100.0 - missing_pct['audio_file']:.2f}%)",
        f"  - **Real music recordings (DEAM / FMA / Saraga / MTG):** {real_music_audio_count}",
        f"  - **Local CC0 development test audio (`local_cc0_audio`):** {local_test_audio_count}",
        f"  - **Metadata-only records (no audio file):** {metadata_only_count}",
        f"- **Valence/Arousal human annotations present:** {len(va_pairs)} tracks",
        f"- **Dynamic temporal emotion rows (2 Hz):** {dynamic_annotations_count} rows across {dynamic_tracks_count} tracks",
        f"- **Unique recording groups:** {unique_recording_groups}",
        "",
        "## Per-Dataset Coverage Summary",
        "",
        "| Dataset | Tracks | Valid Audio | Static V/A | Mood Tags | Cultural Metadata |",
        "| --- | --- | --- | --- | --- | --- |",
        *[
            f"| `{ds}` | {vals['tracks']} | {vals['audio_available']} | {vals['static_va']} | {vals['mood_tags']} | {vals['cultural_meta']} |"
            for ds, vals in sorted(emotion_by_dataset.items())
        ],
        "",
        "## Split Distribution by Dataset",
        "",
        "| Dataset | Train | Validation | Test | Total |",
        "| --- | --- | --- | --- | --- |",
        *[
            f"| `{ds}` | {vals['train']} | {vals['validation']} | {vals['test']} | {vals['total']} |"
            for ds, vals in sorted(split_by_dataset.items())
        ],
        "",
        "## Missing Metadata Percentages",
        "",
        "| Field | Missing (%) |",
        "| --- | --- |",
        *[f"| `{k}` | {v}% |" for k, v in missing_pct.items()],
        "",
        "## Distributions",
        "",
        f"- **Datasets:** {dict(dataset_counts)}",
        f"- **Languages:** {dict(lang_counts)}",
        f"- **Splits:** {dict(split_counts)}",
        f"- **Provisional VYBE Mood Tags:** {dict(mood_counts)}",
        "",
        "## Bias & Coverage Assessment",
        "",
        "- High `language: unknown` or Western-independent concentration reflects MTG-Jamendo metadata gaps; Hindi, Bollywood, and Indian regional coverage requires explicit future curation rather than assuming cross-cultural transfer.",
        "- Missing valence/arousal percentages are kept strictly `null` (`None`) and never defaulted to neutral.",
        "",
        "## Charts Generated",
        "",
        *[f"- `{Path(c).name}`" for c in charts_created],
    ]
    md_path = reports_dir / "eda_report.md"
    md_path.write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    return {
        "summary": summary,
        "summary_path": str(summary_path),
        "report_path": str(md_path),
        "charts": charts_created,
    }
