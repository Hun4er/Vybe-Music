from __future__ import annotations

import csv
import hashlib
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any

from src.validation.schemas import CanonicalTrack

PUNCT_RE = re.compile(r"[^\w\s]", re.UNICODE)
SPACE_RE = re.compile(r"\s+")
VERSION_TAG_RE = {
    "remaster": re.compile(r"\bremaster(?:ed)?\b", re.IGNORECASE),
    "live": re.compile(r"\b(?:live|unplugged|concert)\b", re.IGNORECASE),
    "remix": re.compile(r"\b(?:remix|rework|mix|edit|sped up|slowed)\b", re.IGNORECASE),
    "cover": re.compile(r"\b(?:cover|tribute|karaoke|instrumental version)\b", re.IGNORECASE),
}


def normalize_match_key(value: str | None) -> str:
    if not value:
        return ""
    nfc = unicodedata.normalize("NFC", value).casefold()
    stripped = PUNCT_RE.sub(" ", nfc)
    return SPACE_RE.sub(" ", stripped).strip()


def strip_version_tags(title: str | None) -> tuple[str, set[str]]:
    if not title:
        return "", set()
    tags: set[str] = set()
    cleaned = title
    for label, pattern in VERSION_TAG_RE.items():
        if pattern.search(cleaned):
            tags.add(label)
            cleaned = pattern.sub(" ", cleaned)
    return normalize_match_key(cleaned), tags


def classify_recording_relationship(title_a: str, title_b: str) -> str:
    _, tags_a = strip_version_tags(title_a)
    _, tags_b = strip_version_tags(title_b)
    diff = tags_a ^ tags_b
    for label in ("remix", "live", "cover", "remaster"):
        if label in diff:
            return label
    return "same_recording" if tags_a == tags_b else "different_release"


def _make_group_id(seed_key: str) -> str:
    return f"rg-{hashlib.sha1(seed_key.encode('utf-8')).hexdigest()[:12]}"


def deduplicate_and_group_tracks(
    tracks: list[CanonicalTrack],
    *,
    duration_tolerance_seconds: float = 3.0,
) -> dict[str, Any]:
    """
    Multi-level duplicate detection & recording grouping:
      1. Exact audio_checksum match -> same recording group + exact duplicate marked.
      2. Exact (dataset_id, source_track_id) dedup.
      3. Metadata candidate matching: normalized title + overlapping artist + duration within +-3s.
         Title-only matches WITHOUT artist overlap or with mismatched durations are NEVER blindly
         merged and instead recorded in `uncertain_matches` for human review.
    """
    seen_source_keys: set[tuple[str, str]] = set()
    checksum_to_group: dict[str, str] = {}
    unique_tracks: list[CanonicalTrack] = []
    exact_duplicates: list[dict[str, str]] = []
    uncertain_matches: list[dict[str, Any]] = []

    for track in tracks:
        src_key = (track.dataset_id, track.source_track_id)
        if src_key in seen_source_keys:
            exact_duplicates.append(
                {
                    "research_track_id": track.research_track_id,
                    "reason": "duplicate_source_id",
                    "matched_key": f"{track.dataset_id}:{track.source_track_id}",
                }
            )
            continue
        seen_source_keys.add(src_key)

        if track.audio_checksum:
            if track.audio_checksum in checksum_to_group:
                group_id = checksum_to_group[track.audio_checksum]
                track.recording_group_id = group_id
                exact_duplicates.append(
                    {
                        "research_track_id": track.research_track_id,
                        "reason": "identical_audio_checksum",
                        "matched_key": group_id,
                    }
                )
                continue
            group_id = _make_group_id(f"audio:{track.audio_checksum}")
            checksum_to_group[track.audio_checksum] = group_id
            track.recording_group_id = group_id

        unique_tracks.append(track)

    # Index by base normalized title for metadata candidate checks.
    title_buckets: dict[str, list[CanonicalTrack]] = defaultdict(list)
    for track in unique_tracks:
        base_title, _ = strip_version_tags(track.title)
        if not base_title:
            base_title = normalize_match_key(track.title)
        title_buckets[base_title].append(track)

    for base_title, bucket in title_buckets.items():
        if len(bucket) == 1:
            t = bucket[0]
            if not t.recording_group_id:
                t.recording_group_id = _make_group_id(f"track:{t.research_track_id}")
            continue

        anchor = bucket[0]
        if not anchor.recording_group_id:
            anchor.recording_group_id = _make_group_id(
                f"meta:{base_title}:{normalize_match_key(anchor.artists[0]) if anchor.artists else anchor.research_track_id}"
            )
        anchor_artists = {normalize_match_key(a) for a in anchor.artists if a}

        for candidate in bucket[1:]:
            if candidate.recording_group_id:
                continue
            cand_artists = {normalize_match_key(a) for a in candidate.artists if a}
            artist_overlap = bool(anchor_artists & cand_artists)
            both_have_durations = (
                anchor.duration_seconds is not None
                and candidate.duration_seconds is not None
            )
            duration_close = (
                abs(anchor.duration_seconds - candidate.duration_seconds)
                <= duration_tolerance_seconds
                if both_have_durations
                else False
            )
            mbid_match = bool(
                anchor.recording_mbid
                and candidate.recording_mbid
                and anchor.recording_mbid == candidate.recording_mbid
            )
            relationship = classify_recording_relationship(anchor.title, candidate.title)

            if mbid_match or (
                artist_overlap
                and duration_close
                and relationship in {"same_recording", "different_release", "remaster"}
            ):
                candidate.recording_group_id = anchor.recording_group_id
            elif artist_overlap and relationship in {"live", "remix", "cover"}:
                candidate.recording_group_id = _make_group_id(
                    f"variant:{relationship}:{candidate.research_track_id}"
                )
                uncertain_matches.append(
                    {
                        "track_a": anchor.research_track_id,
                        "track_b": candidate.research_track_id,
                        "title_a": anchor.title,
                        "title_b": candidate.title,
                        "relationship": relationship,
                        "decision": "kept_separate_for_variant",
                    }
                )
            else:
                # Never merge tracks solely because their titles match.
                candidate.recording_group_id = _make_group_id(
                    f"track:{candidate.research_track_id}"
                )
                uncertain_matches.append(
                    {
                        "track_a": anchor.research_track_id,
                        "track_b": candidate.research_track_id,
                        "title_a": anchor.title,
                        "title_b": candidate.title,
                        "relationship": "ambiguous_same_title",
                        "decision": "kept_separate_manual_review",
                    }
                )

    return {
        "tracks": unique_tracks,
        "exact_duplicates": exact_duplicates,
        "uncertain_matches": uncertain_matches,
    }


def write_uncertain_matches_csv(
    uncertain_matches: list[dict[str, Any]], output_path: Path
) -> Path:
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "track_a",
        "track_b",
        "title_a",
        "title_b",
        "relationship",
        "decision",
    ]
    with output_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        for row in uncertain_matches:
            writer.writerow({k: row.get(k, "") for k in fields})
    return output_path
