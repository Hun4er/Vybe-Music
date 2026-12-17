from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.features.normalization import NON_FEATURE_COLUMNS, get_ordered_feature_columns


def validate_feature_store_tables(
    *,
    phase5_inputs_df: pd.DataFrame,
    acoustic_df: pd.DataFrame,
    normalized_df: pd.DataFrame | None = None,
    transitions_df: pd.DataFrame | None = None,
    emotional_df: pd.DataFrame | None = None,
    temporal_df: pd.DataFrame | None = None,
    aligned_emotion_df: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """
    Validate dimensions, feature ordering, finiteness (no silent zeros on failed rows),
    duplicate IDs, split alignment against Phase 4 inputs, and absence of target leakage.
    """
    errors: list[str] = []
    warnings: list[str] = []

    if acoustic_df.empty:
        return {"passed": False, "errors": ["acoustic_features table is empty"], "warnings": []}

    dup_tracks = int(acoustic_df.duplicated(subset=["research_track_id"]).sum())
    if dup_tracks > 0:
        errors.append(f"Duplicate research_track_id entries in acoustic_features: {dup_tracks}")

    # Verify split and recording_group_id alignment against Phase 4 contract.
    p4_map = phase5_inputs_df.set_index("research_track_id")[
        ["recording_group_id", "split", "dataset_id"]
    ].to_dict(orient="index")
    split_mismatches = 0
    invalid_refs = 0
    for row in acoustic_df.itertuples(index=False):
        ref = p4_map.get(row.research_track_id)
        if ref is None:
            invalid_refs += 1
        elif row.dataset_split != ref["split"] or row.recording_group_id != ref["recording_group_id"]:
            split_mismatches += 1
    if invalid_refs > 0:
        errors.append(f"Invalid research_track_id references missing from Phase 4 inputs: {invalid_refs}")
    if split_mismatches > 0:
        errors.append(f"Dataset split or recording_group_id mismatches vs Phase 4: {split_mismatches}")

    valid_rows = acoustic_df[acoustic_df["processing_status"].isin(["valid", "partial"])]
    failed_rows = acoustic_df[acoustic_df["processing_status"] == "failed"]

    feature_cols = get_ordered_feature_columns(acoustic_df)
    nan_count = 0
    inf_count = 0
    constant_cols: list[str] = []

    if not valid_rows.empty and feature_cols:
        mat = valid_rows[feature_cols].to_numpy(dtype=np.float64)
        nan_count = int(np.isnan(mat).sum())
        inf_count = int(np.isinf(mat).sum())
        if nan_count > 0 or inf_count > 0:
            errors.append(f"Non-finite values in valid acoustic rows: nan={nan_count}, inf={inf_count}")
        stds = np.std(mat, axis=0)
        constant_cols = [feature_cols[i] for i, s in enumerate(stds) if s < 1e-12]

    # Ensure failed rows remain null across numeric acoustic vectors (no arbitrary zeros).
    if not failed_rows.empty and feature_cols:
        non_null_failed = int(failed_rows[feature_cols].notna().sum().sum())
        if non_null_failed > 0:
            errors.append(
                f"Failed rows contain {non_null_failed} populated/zeroed acoustic values instead of null."
            )

    if normalized_df is not None and not normalized_df.empty:
        norm_cols = get_ordered_feature_columns(normalized_df)
        if any(
            c.startswith(("va_", "static_", "target_")) for c in normalized_df.columns if c not in NON_FEATURE_COLUMNS
        ):
            errors.append("Target leakage detected: emotional columns present inside normalized_features.")
        if norm_cols != feature_cols:
            warnings.append("Normalized feature column set differs from raw acoustic feature set.")
        else:
            nmat = normalized_df[norm_cols].to_numpy(dtype=np.float64)
            if not np.all(np.isfinite(nmat)):
                errors.append("Non-finite values found in normalized_features matrix.")

    # Verify DEAM emotional targets only belong to DEAM and remain aligned cleanly.
    if emotional_df is not None and not emotional_df.empty:
        non_deam_em = emotional_df[
            (emotional_df["dataset_id"] != "deam")
            & (
                emotional_df["static_valence"].notna()
                | (emotional_df["has_static_emotion"] == True)  # noqa: E712
            )
        ]
        if not non_deam_em.empty:
            errors.append(f"Non-DEAM tracks assigned static emotion values: {len(non_deam_em)}")
        inconsistent_flag = emotional_df[
            (emotional_df["has_static_emotion"] == True)  # noqa: E712
            & (emotional_df["static_valence"].isna() | emotional_df["static_arousal"].isna())
        ]
        if not inconsistent_flag.empty:
            errors.append(
                f"Inconsistent has_static_emotion=True with NaN/null target: {len(inconsistent_flag)}"
            )

    # Verify aligned DEAM dynamic windows stay within recording split & audio boundaries.
    if aligned_emotion_df is not None and not aligned_emotion_df.empty:
        invalid_bounds = int(
            (
                (aligned_emotion_df["window_start_seconds"] < 0)
                | (aligned_emotion_df["window_end_seconds"] < aligned_emotion_df["window_start_seconds"])
            ).sum()
        )
        if invalid_bounds > 0:
            errors.append(f"Invalid aligned emotion window bounds: {invalid_bounds}")
        bad_al_split = 0
        for rec in aligned_emotion_df[["research_track_id", "dataset_split"]].drop_duplicates().itertuples(index=False):
            ref = p4_map.get(rec.research_track_id)
            if ref is None or ref["split"] != rec.dataset_split:
                bad_al_split += 1
        if bad_al_split > 0:
            errors.append(f"Temporal emotion alignment cross-split mismatch count: {bad_al_split}")

    # Verify transition boundary segments remain bounded [0, opening_end] and [closing_start, closing_end].
    if transitions_df is not None and not transitions_df.empty:
        bad_trans = int(
            (
                (transitions_df["opening_start_seconds"] < 0)
                | (transitions_df["opening_end_seconds"] < transitions_df["opening_start_seconds"])
                | (transitions_df["closing_end_seconds"] < transitions_df["closing_start_seconds"])
            ).sum()
        )
        if bad_trans > 0:
            errors.append(f"Invalid transition boundary timestamps: {bad_trans}")

    # Verify temporal windows remain non-negative and sequential.
    if temporal_df is not None and not temporal_df.empty:
        bad_win = int(
            (
                (temporal_df["start_seconds"] < 0)
                | (temporal_df["end_seconds"] < temporal_df["start_seconds"])
            ).sum()
        )
        if bad_win > 0:
            errors.append(f"Invalid temporal window boundaries: {bad_win}")

    status_counts = {str(k): int(v) for k, v in acoustic_df["processing_status"].value_counts().items()}

    return {
        "passed": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "counts": {
            "total_acoustic_rows": int(acoustic_df.shape[0]),
            "valid_and_partial_rows": int(valid_rows.shape[0]),
            "failed_rows": int(failed_rows.shape[0]),
            "feature_dimensions": len(feature_cols),
            "constant_feature_count": len(constant_cols),
            "nan_count": nan_count,
            "inf_count": inf_count,
            "status_breakdown": status_counts,
        },
        "constant_columns": constant_cols,
    }
