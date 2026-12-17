from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

BoundaryStatus = Literal["true_boundary", "dataset_excerpt", "synthetic_test", "unknown"]


@dataclass(frozen=True)
class TimeWindow:
    index: int
    start_seconds: float
    end_seconds: float


@dataclass(frozen=True)
class TrackBoundaryPlan:
    boundary_status: BoundaryStatus
    boundary_confidence: float
    opening_start: float
    opening_end: float
    closing_start: float
    closing_end: float


def classify_boundary_status(
    dataset_id: str,
    source_track_id: str,
    duration_seconds: float,
) -> tuple[BoundaryStatus, float]:
    """
    Distinguish true song boundaries from dataset excerpts and synthetic fixtures.
    DEAM IDs 2001..2058 are full songs; DEAM 1..2000 (45s) and FMA Small (30s) are excerpts.
    """
    if dataset_id == "local_cc0_audio":
        return "synthetic_test", 1.0
    if dataset_id == "deam":
        try:
            numeric_id = int(source_track_id)
            if numeric_id >= 2001 and duration_seconds >= 60.0:
                return "true_boundary", 0.95
        except (TypeError, ValueError):
            pass
        return "dataset_excerpt", 0.35
    if dataset_id == "fma_small":
        return "dataset_excerpt", 0.25
    return "unknown", 0.0


def build_sliding_windows(
    duration_seconds: float,
    *,
    window_seconds: float = 5.0,
    hop_seconds: float = 2.5,
) -> list[TimeWindow]:
    """
    Generate deterministic temporal analysis windows cleanly handling short files.
    Never creates out-of-bounds windows beyond duration_seconds.
    """
    if duration_seconds <= 0.0:
        return []
    if duration_seconds <= window_seconds:
        return [TimeWindow(index=0, start_seconds=0.0, end_seconds=round(duration_seconds, 4))]

    windows: list[TimeWindow] = []
    start = 0.0
    idx = 0
    while start < duration_seconds - 1e-6:
        end = min(duration_seconds, start + window_seconds)
        windows.append(
            TimeWindow(
                index=idx,
                start_seconds=round(start, 4),
                end_seconds=round(end, 4),
            )
        )
        if end >= duration_seconds - 1e-6:
            break
        start += hop_seconds
        idx += 1
    return windows


def build_transition_boundary_plan(
    dataset_id: str,
    source_track_id: str,
    duration_seconds: float,
    *,
    boundary_seconds: float = 10.0,
) -> TrackBoundaryPlan:
    status, conf = classify_boundary_status(dataset_id, source_track_id, duration_seconds)
    span = min(boundary_seconds, max(0.5, duration_seconds / 2.0))
    return TrackBoundaryPlan(
        boundary_status=status,
        boundary_confidence=conf,
        opening_start=0.0,
        opening_end=round(min(duration_seconds, span), 4),
        closing_start=round(max(0.0, duration_seconds - span), 4),
        closing_end=round(duration_seconds, 4),
    )


def build_emotion_aligned_window(
    timestamp_seconds: float,
    duration_seconds: float,
    *,
    context_seconds: float = 2.0,
    causal: bool = True,
) -> tuple[float, float] | None:
    """
    Return bounded audio context around a DEAM dynamic annotation timestamp.
    Causal mode strictly uses [max(0, t - context), min(duration, t)] to prevent future-audio leakage.
    """
    if duration_seconds <= 0.0 or timestamp_seconds < 0.0 or timestamp_seconds > duration_seconds + 0.5:
        return None
    clamped_t = min(duration_seconds, timestamp_seconds)
    if causal:
        start = max(0.0, clamped_t - context_seconds)
        end = clamped_t
    else:
        half = context_seconds / 2.0
        start = max(0.0, clamped_t - half)
        end = min(duration_seconds, clamped_t + half)
    if end - start < 0.05:
        end = min(duration_seconds, start + 0.25)
    return (round(start, 4), round(end, 4))
