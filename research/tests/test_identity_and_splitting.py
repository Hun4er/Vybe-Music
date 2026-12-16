from __future__ import annotations

import pytest

from src.identity.dedup import classify_recording_relationship, deduplicate_and_group_tracks
from src.identity.provider_map import build_provider_mappings
from src.splitting.splitter import (
    DataLeakageError,
    assert_no_recording_leakage,
    assign_splits,
    summarize_splits_by_dataset,
)
from src.validation.schemas import CanonicalTrack


def _make_track(tid: str, title: str, artist: str, dur: float = 200.0, checksum: str | None = None) -> CanonicalTrack:
    return CanonicalTrack(
        research_track_id=f"ds:{tid}",
        dataset_id="ds",
        dataset_version="1.0",
        source_track_id=tid,
        title=title,
        artists=[artist] if artist else [],
        duration_seconds=dur,
        audio_checksum=checksum,
        audio_available=bool(checksum),
        license="CC-BY",
    )


def test_dedup_relationship_classification_and_no_blind_title_merge() -> None:
    assert classify_recording_relationship("Sunrise", "Sunrise (Remastered)") == "remaster"
    assert classify_recording_relationship("Sunrise", "Sunrise (Live)") == "live"
    assert classify_recording_relationship("Sunrise", "Sunrise (Lofi Remix)") == "remix"
    assert classify_recording_relationship("Sunrise", "Sunrise (Acoustic Cover)") == "cover"

    t1 = _make_track("1", "Night Sky", "Asha", 200.0, checksum="abc123")
    t2 = _make_track("2", "Night Sky Copy", "Asha", 200.0, checksum="abc123")  # exact checksum duplicate
    t3 = _make_track("3", "Night Sky (Remastered)", "Asha", 201.0)  # same recording variant
    t4 = _make_track("4", "Night Sky (Remix)", "Asha", 200.0)  # remix kept separate
    t5 = _make_track("5", "Night Sky", "Different Artist", 240.0)  # same title ONLY -> never merged!

    res = deduplicate_and_group_tracks([t1, t2, t3, t4, t5])
    assert len(res["exact_duplicates"]) == 1
    assert res["exact_duplicates"][0]["reason"] == "identical_audio_checksum"
    kept = res["tracks"]
    assert len(kept) == 4

    by_id = {t.source_track_id: t for t in kept}
    assert by_id["1"].recording_group_id == by_id["3"].recording_group_id
    assert by_id["1"].recording_group_id != by_id["4"].recording_group_id
    assert by_id["1"].recording_group_id != by_id["5"].recording_group_id
    assert any(m["relationship"] == "ambiguous_same_title" for m in res["uncertain_matches"])

    mappings = build_provider_mappings(kept)
    assert len(mappings) == 4
    assert mappings[0].research_track_id == kept[0].research_track_id


def test_deterministic_splitting_and_leakage_detection() -> None:
    tracks_a = [_make_track(str(i), f"Song {i}", f"Artist {i}", 180.0) for i in range(1, 21)]
    # Make track 2 share recording_group_id with track 1
    tracks_a[0].recording_group_id = "rg-shared"
    tracks_a[1].recording_group_id = "rg-shared"

    tracks_b = [t.model_copy(deep=True) for t in tracks_a]
    splits_a = assign_splits(tracks_a, seed=42)
    splits_b = assign_splits(tracks_b, seed=42)

    assert [t.research_track_id for t in splits_a["train"]] == [t.research_track_id for t in splits_b["train"]]
    assert len(splits_a["train"]) + len(splits_a["validation"]) + len(splits_a["test"]) == 20
    assert tracks_a[0].split == tracks_a[1].split

    # Manually force leakage and verify assertion fails loudly.
    tracks_a[0].split = "train"
    tracks_a[1].split = "test"
    with pytest.raises(DataLeakageError):
        assert_no_recording_leakage(tracks_a)

    # Track-weighted allocation produces exact 70/15/15 on flexible groups (N=100)
    flex_tracks = [_make_track(f"f{i}", f"Track {i}", f"Artist {i}", 180.0) for i in range(100)]
    flex_splits = assign_splits(flex_tracks, seed=42, prefer_official_split=False)
    assert len(flex_splits["train"]) == 70
    assert len(flex_splits["validation"]) == 15
    assert len(flex_splits["test"]) == 15
    by_ds = summarize_splits_by_dataset(flex_tracks)
    assert by_ds["ds"]["ratio_assigned"] == 100
