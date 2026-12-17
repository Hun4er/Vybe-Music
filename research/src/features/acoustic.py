from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import pandas as pd

from src.features.audio_loader import load_audio_for_analysis
from src.features.dynamics import extract_dynamics_and_loudness_features
from src.features.emotional import (
    extract_aligned_emotion_windows,
    summarize_track_emotion_trajectory,
)
from src.features.harmonic import extract_harmonic_features
from src.features.rhythmic import extract_rhythmic_features
from src.features.spectral import (
    build_shared_spectrogram_context,
    extract_spectral_and_timbral_features,
)
from src.features.temporal import extract_temporal_features
from src.features.transition import extract_transition_boundary_features


@dataclass
class TrackExtractionOutput:
    acoustic_row: dict[str, Any]
    temporal_windows: list[dict[str, Any]]
    transition_row: dict[str, Any] | None
    emotional_row: dict[str, Any]
    aligned_emotion_rows: list[dict[str, Any]]
    stage_timings_sec: dict[str, float]


def extract_single_track_features(
    track_meta: dict[str, Any],
    *,
    features_cfg: dict[str, Any],
    config_hash: str,
    dynamic_df: pd.DataFrame | None = None,
) -> TrackExtractionOutput:
    """
    Extract all Phase 5 representations for one recording in a single audio-decode + single-STFT pass:
      - Audio loading & checksum/finite checks
      - Shared STFT / Mel / MFCC
      - Time-domain, loudness/dynamics, spectral/timbral, harmonic, rhythmic
      - Temporal windows & macro evolution
      - Transition opening/closing boundaries
      - Human emotion trajectory & causal audio-emotion alignment (DEAM only)
    """
    ap = features_cfg.get("audio_processing") or {}
    seg = features_cfg.get("segmentation") or {}
    ac = features_cfg.get("acoustic") or {}

    research_track_id = str(track_meta["research_track_id"])
    recording_group_id = str(track_meta["recording_group_id"])
    dataset_id = str(track_meta["dataset_id"])
    dataset_version = str(track_meta.get("dataset_version") or "unknown")
    source_track_id = str(track_meta.get("source_track_id") or "")
    dataset_split = str(track_meta.get("split") or "unassigned")

    schema_ver = str(features_cfg.get("feature_schema_version", "1.0.0"))
    pipe_ver = str(features_cfg.get("extraction_pipeline_version", "0.5.0"))

    base_meta = {
        "research_track_id": research_track_id,
        "recording_group_id": recording_group_id,
        "dataset_id": dataset_id,
        "dataset_version": dataset_version,
        "source_track_id": source_track_id,
        "dataset_split": dataset_split,
        "feature_schema_version": schema_ver,
        "extraction_pipeline_version": pipe_ver,
        "extraction_configuration_hash": config_hash,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    t_total_start = time.perf_counter()
    quality_flags: list[str] = []

    try:
        t0 = time.perf_counter()
        loaded = load_audio_for_analysis(
            track_meta["audio_path"],
            research_track_id=research_track_id,
            analysis_sample_rate=int(ap.get("analysis_sample_rate", 22050)),
            min_duration_seconds=float(ap.get("min_duration_seconds", 1.0)),
            max_duration_seconds=float(ap.get("max_duration_seconds", 7200.0)),
            silence_rms_threshold=float(ac.get("silence_rms_threshold", 0.0005)),
            clipping_threshold=float(ac.get("clipping_amplitude_threshold", 0.999)),
            expected_checksum=track_meta.get("audio_checksum"),
            verify_checksum=bool(ap.get("verify_audio_checksum", True)),
        )
        t_decode = time.perf_counter() - t0

        if loaded.is_silent:
            quality_flags.append("near_silent_audio")
        if loaded.is_clipped:
            quality_flags.append("excessive_clipping")
        if dataset_id == "local_cc0_audio":
            quality_flags.append("synthetic_test_audio")

        t1 = time.perf_counter()
        ctx = build_shared_spectrogram_context(
            loaded.waveform,
            loaded.analysis_sample_rate,
            n_fft=int(ac.get("n_fft", 2048)),
            hop_length=int(ac.get("hop_length", 512)),
            n_mels=int(ac.get("n_mels", 64)),
            n_mfcc=int(ac.get("n_mfcc", 20)),
        )
        dyn_feats, rms_frames = extract_dynamics_and_loudness_features(
            loaded.waveform,
            ctx,
            peak_amplitude=loaded.peak_amplitude,
            stereo_width_ratio=loaded.stereo_width_ratio,
            silence_rms_threshold=float(ac.get("silence_rms_threshold", 0.0005)),
        )
        spec_feats, spec_frames = extract_spectral_and_timbral_features(
            ctx,
            rolloff_percent=float(ac.get("rolloff_percent", 0.85)),
            n_contrast_bands=int(ac.get("n_spectral_contrast_bands", 6)),
            mel_summary_groups=int(ac.get("mel_summary_groups", 8)),
        )
        harm_feats, chroma_ent_frames = extract_harmonic_features(ctx)
        rhythm_feats, weak_rhythm = extract_rhythmic_features(
            ctx,
            duration_seconds=loaded.duration_seconds,
            percussive_energy_ratio=harm_feats["percussive_energy_ratio"],
            weak_percussion_threshold=float(ac.get("weak_percussion_ratio_threshold", 0.15)),
            min_beats_reliable=int(ac.get("min_beats_for_reliable_tempo", 3)),
        )
        if weak_rhythm:
            quality_flags.append("unreliable_rhythm_weak_percussion")
        if harm_feats["estimated_key_confidence"] < 0.25:
            quality_flags.append("low_key_confidence")
        t_acoustic = time.perf_counter() - t1

        t2 = time.perf_counter()
        temp_feats, temporal_windows = extract_temporal_features(
            ctx,
            rms_frames=rms_frames,
            spectral_frames=spec_frames,
            chroma_entropy_frames=chroma_ent_frames,
            duration_seconds=loaded.duration_seconds,
            window_seconds=float(seg.get("window_seconds", 5.0)),
            hop_seconds=float(seg.get("hop_seconds", 2.5)),
        )
        for win in temporal_windows:
            win["research_track_id"] = research_track_id
            win["dataset_split"] = dataset_split
        t_temporal = time.perf_counter() - t2

        t3 = time.perf_counter()
        emotional_row = summarize_track_emotion_trajectory(
            research_track_id=research_track_id,
            recording_group_id=recording_group_id,
            dataset_id=dataset_id,
            dataset_split=dataset_split,
            static_valence=track_meta.get("valence"),
            static_arousal=track_meta.get("arousal"),
            static_valence_raw=track_meta.get("valence_raw"),
            static_arousal_raw=track_meta.get("arousal_raw"),
            dynamic_df=dynamic_df,
        )
        aligned_emotion_rows = extract_aligned_emotion_windows(
            research_track_id=research_track_id,
            recording_group_id=recording_group_id,
            dataset_split=dataset_split,
            duration_seconds=loaded.duration_seconds,
            ctx=ctx,
            rms_frames=rms_frames,
            spectral_frames=spec_frames,
            dynamic_df=dynamic_df,
            context_seconds=float(seg.get("emotion_context_seconds", 2.0)),
            causal=bool(seg.get("causal_emotion_windows", True)),
        )
        transition_row = extract_transition_boundary_features(
            research_track_id=research_track_id,
            recording_group_id=recording_group_id,
            dataset_id=dataset_id,
            source_track_id=source_track_id,
            dataset_split=dataset_split,
            duration_seconds=loaded.duration_seconds,
            ctx=ctx,
            rms_frames=rms_frames,
            spectral_frames=spec_frames,
            boundary_seconds=float(seg.get("boundary_seconds", 10.0)),
            silence_rms_threshold=float(ac.get("silence_rms_threshold", 0.0005)),
            emotional_endpoints={
                "va_start_valence": emotional_row.get("va_start_valence"),
                "va_start_arousal": emotional_row.get("va_start_arousal"),
                "va_end_valence": emotional_row.get("va_end_valence"),
                "va_end_arousal": emotional_row.get("va_end_arousal"),
            },
        )
        t_transition = time.perf_counter() - t3

        status = "partial" if "unreliable_rhythm_weak_percussion" in quality_flags else "valid"
        total_dur = time.perf_counter() - t_total_start

        acoustic_row: dict[str, Any] = {
            **base_meta,
            "audio_checksum": loaded.audio_checksum,
            "audio_duration": loaded.duration_seconds,
            "original_sample_rate": loaded.original_sample_rate,
            "analysis_sample_rate": loaded.analysis_sample_rate,
            "channel_count": loaded.original_channels,
            "processing_status": status,
            "feature_quality_flags": "|".join(quality_flags) if quality_flags else "clean",
            "extraction_duration_seconds": round(total_dur, 4),
        }
        acoustic_row.update(dyn_feats)
        acoustic_row.update(spec_feats)
        acoustic_row.update(harm_feats)
        acoustic_row.update(rhythm_feats)
        acoustic_row.update(temp_feats)

        return TrackExtractionOutput(
            acoustic_row=acoustic_row,
            temporal_windows=temporal_windows,
            transition_row=transition_row,
            emotional_row=emotional_row,
            aligned_emotion_rows=aligned_emotion_rows,
            stage_timings_sec={
                "decode": t_decode,
                "acoustic": t_acoustic,
                "temporal": t_temporal,
                "transition_and_emotion": t_transition,
                "total": total_dur,
            },
        )

    except Exception as exc:
        total_dur = time.perf_counter() - t_total_start
        failed_row: dict[str, Any] = {
            **base_meta,
            "audio_checksum": track_meta.get("audio_checksum"),
            "audio_duration": track_meta.get("duration_seconds"),
            "original_sample_rate": track_meta.get("sample_rate"),
            "analysis_sample_rate": int(ap.get("analysis_sample_rate", 22050)),
            "channel_count": track_meta.get("channels"),
            "processing_status": "failed",
            "feature_quality_flags": f"error:{type(exc).__name__}:{exc}",
            "extraction_duration_seconds": round(total_dur, 4),
        }
        em_fallback = summarize_track_emotion_trajectory(
            research_track_id=research_track_id,
            recording_group_id=recording_group_id,
            dataset_id=dataset_id,
            dataset_split=dataset_split,
            static_valence=track_meta.get("valence"),
            static_arousal=track_meta.get("arousal"),
            static_valence_raw=track_meta.get("valence_raw"),
            static_arousal_raw=track_meta.get("arousal_raw"),
            dynamic_df=dynamic_df,
        )
        return TrackExtractionOutput(
            acoustic_row=failed_row,
            temporal_windows=[],
            transition_row=None,
            emotional_row=em_fallback,
            aligned_emotion_rows=[],
            stage_timings_sec={"decode": 0.0, "acoustic": 0.0, "temporal": 0.0, "transition_and_emotion": 0.0, "total": total_dur},
        )
