from __future__ import annotations

import hashlib
from collections import defaultdict
from typing import Any

from src.validation.schemas import CanonicalTrack


class DataLeakageError(AssertionError):
    """Raised when the same recording_group_id spans multiple dataset splits."""


def _group_key(track: CanonicalTrack, group_by_artist: bool) -> str:
    if group_by_artist and track.artists:
        return f"artist:{track.artists[0].casefold()}"
    return track.recording_group_id or f"track:{track.research_track_id}"


def assign_splits(
    tracks: list[CanonicalTrack],
    *,
    seed: int = 42,
    ratios: dict[str, float] | None = None,
    prefer_official_split: bool = True,
    group_by_artist: bool = False,
) -> dict[str, list[CanonicalTrack]]:
    """
    Deterministic, leakage-safe dataset splitting.
    - Preserves official benchmark splits (`official_split`) when all members of a
      recording group share one official split and `prefer_official_split=True`.
    - Allocates flexible recording groups using deterministic track-count deficit
      balancing so overall splits approach the configured 70/15/15 ratio without
      ever splitting a recording group across train/validation/test.
    """
    ratios = ratios or {"train": 0.70, "validation": 0.15, "test": 0.15}
    target_ratios = {
        "train": float(ratios.get("train", 0.70)),
        "validation": float(ratios.get("validation", 0.15)),
        "test": float(ratios.get("test", 0.15)),
    }

    groups: dict[str, list[CanonicalTrack]] = defaultdict(list)
    for track in tracks:
        groups[_group_key(track, group_by_artist)].append(track)

    ordered_keys = sorted(
        groups.keys(),
        key=lambda k: hashlib.sha256(f"{seed}:{k}".encode("utf-8")).hexdigest(),
    )

    assigned_buckets: dict[str, list[CanonicalTrack]] = {
        "train": [],
        "validation": [],
        "test": [],
    }

    flexible_keys: list[str] = []
    for key in ordered_keys:
        members = groups[key]
        official_values = {m.official_split for m in members if m.official_split}
        if prefer_official_split and len(official_values) == 1:
            target = next(iter(official_values))
            for m in members:
                m.split = target
            assigned_buckets[target].extend(members)
        else:
            flexible_keys.append(key)

    if flexible_keys:
        total_flex_tracks = sum(len(groups[k]) for k in flexible_keys)
        target_counts = {
            split_name: total_flex_tracks * weight
            for split_name, weight in target_ratios.items()
        }
        flex_counts = {"train": 0, "validation": 0, "test": 0}
        split_order = ("train", "validation", "test")

        for key in flexible_keys:
            members = groups[key]
            best_split = max(
                split_order,
                key=lambda s: (target_counts[s] - flex_counts[s], -split_order.index(s)),
            )
            for m in members:
                m.split = best_split
            assigned_buckets[best_split].extend(members)
            flex_counts[best_split] += len(members)

    assert_no_recording_leakage(tracks, check_artists=group_by_artist)
    return assigned_buckets


def summarize_splits_by_dataset(
    tracks: list[CanonicalTrack],
) -> dict[str, dict[str, int]]:
    summary: dict[str, dict[str, int]] = {}
    for track in tracks:
        bucket = summary.setdefault(
            track.dataset_id,
            {
                "train": 0,
                "validation": 0,
                "test": 0,
                "total": 0,
                "official_preserved": 0,
                "ratio_assigned": 0,
            },
        )
        if track.split in {"train", "validation", "test"}:
            bucket[track.split] += 1
        bucket["total"] += 1
        if track.official_split and track.split == track.official_split:
            bucket["official_preserved"] += 1
        else:
            bucket["ratio_assigned"] += 1
    return summary


def assert_no_recording_leakage(
    tracks: list[CanonicalTrack],
    *,
    check_artists: bool = False,
) -> dict[str, Any]:
    group_splits: dict[str, set[str]] = defaultdict(set)
    artist_splits: dict[str, set[str]] = defaultdict(set)

    for track in tracks:
        if not track.split:
            continue
        gid = track.recording_group_id or track.research_track_id
        group_splits[gid].add(track.split)
        if check_artists and track.artists:
            artist_splits[track.artists[0].casefold()].add(track.split)

    leaked_groups = [gid for gid, splits in group_splits.items() if len(splits) > 1]
    if leaked_groups:
        raise DataLeakageError(
            f"Recording group leakage detected across splits: {leaked_groups[:5]}"
        )

    leaked_artists = [a for a, splits in artist_splits.items() if len(splits) > 1]
    if check_artists and leaked_artists:
        raise DataLeakageError(
            f"Artist leakage detected across splits: {leaked_artists[:5]}"
        )

    return {
        "total_tracks": len(tracks),
        "unique_recording_groups": len(group_splits),
        "leaked_recording_groups": 0,
        "passed": True,
    }
