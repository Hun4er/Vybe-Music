from __future__ import annotations

import gc
import json
import re
import unicodedata
from pathlib import Path
from typing import Any, Callable, Iterable

from pydantic import ValidationError

from src.preprocessing.audio import validate_audio_file
from src.preprocessing.emotion import normalize_affect_value
from src.preprocessing.taxonomy import map_source_moods
from src.utils.resources import ResourceGuard
from src.validation.schemas import CanonicalTrack, EmotionAnnotationRecord, RejectedRecord

WHITESPACE_RE = re.compile(r"\s+")


def normalize_unicode_text(value: Any) -> str | None:
    """
    Apply NFC normalization and collapse whitespace while strictly preserving
    Hindi, Devanagari, accented Latin, and all non-Latin Unicode scripts.
    """
    if value is None:
        return None
    text = unicodedata.normalize("NFC", str(value))
    text = WHITESPACE_RE.sub(" ", text).strip()
    return text or None


def normalize_string_list(values: Iterable[Any] | None) -> list[str]:
    if not values:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in values:
        clean = normalize_unicode_text(item)
        if not clean:
            continue
        key = clean.casefold()
        if key not in seen:
            seen.add(key)
            out.append(clean)
    return out


def normalize_language_code(value: Any) -> str | None:
    clean = normalize_unicode_text(value)
    if not clean:
        return None
    lower = clean.lower()
    aliases = {
        "english": "en",
        "en-us": "en",
        "en-gb": "en",
        "hindi": "hi",
        "hin": "hi",
        "tamil": "ta",
        "telugu": "te",
        "punjabi": "pa",
        "bengali": "bn",
        "marathi": "mr",
        "spanish": "es",
        "french": "fr",
        "instrumental": "zxx",
    }
    if lower in aliases:
        return aliases[lower]
    if len(lower) in (2, 3) and lower.isalpha():
        return lower
    return lower


def make_research_track_id(dataset_id: str, source_track_id: str) -> str:
    safe_source = re.sub(r"[^a-zA-Z0-9._-]+", "-", str(source_track_id).strip())
    return f"{dataset_id}:{safe_source}"


def preprocess_raw_record(
    raw: dict[str, Any],
    *,
    dataset_cfg: dict[str, Any],
    preprocessing_cfg: dict[str, Any],
    taxonomy_cfg: dict[str, Any],
    validate_audio: bool = True,
) -> tuple[CanonicalTrack | None, list[EmotionAnnotationRecord], RejectedRecord | None]:
    dataset_id = dataset_cfg["dataset_id"]
    dataset_version = str(dataset_cfg.get("version", "1.0"))
    val_cfg = preprocessing_cfg.get("validation") or {}
    audio_cfg = preprocessing_cfg.get("audio_validation") or {}

    source_track_id = normalize_unicode_text(raw.get("source_track_id"))
    title_raw = raw.get("title")
    title = normalize_unicode_text(title_raw)
    if not source_track_id or not title:
        return (
            None,
            [],
            RejectedRecord(
                dataset_id=dataset_id,
                source_track_id=source_track_id,
                reason_code="MISSING_REQUIRED_METADATA",
                reason_detail="Track missing source_track_id or title.",
                raw_preview=str(raw)[:200],
            ),
        )

    duration = raw.get("duration_seconds")
    if duration is not None:
        try:
            duration_val = float(duration)
        except (TypeError, ValueError):
            return (
                None,
                [],
                RejectedRecord(
                    dataset_id=dataset_id,
                    source_track_id=source_track_id,
                    reason_code="INVALID_DURATION",
                    reason_detail=f"Non-numeric duration_seconds: {duration!r}",
                ),
            )
        min_d = float(val_cfg.get("min_duration_seconds", 1.0))
        max_d = float(val_cfg.get("max_duration_seconds", 7200.0))
        if duration_val < min_d or duration_val > max_d:
            return (
                None,
                [],
                RejectedRecord(
                    dataset_id=dataset_id,
                    source_track_id=source_track_id,
                    reason_code="DURATION_OUT_OF_RANGE",
                    reason_detail=f"Duration {duration_val}s outside [{min_d}, {max_d}]",
                ),
            )
    else:
        duration_val = None

    release_year = raw.get("release_year")
    if release_year is not None and str(release_year).strip() != "":
        try:
            year_int: int | None = int(str(release_year).strip()[:4])
        except ValueError:
            return (
                None,
                [],
                RejectedRecord(
                    dataset_id=dataset_id,
                    source_track_id=source_track_id,
                    reason_code="INVALID_RELEASE_YEAR",
                    reason_detail=f"Invalid release year: {release_year!r}",
                ),
            )
    else:
        year_int = None

    artists_raw = [str(a) for a in (raw.get("artists") or []) if a is not None]
    artists = normalize_string_list(artists_raw)
    genres = normalize_string_list(raw.get("genres"))
    source_moods = normalize_string_list(raw.get("mood_tags"))
    vybe_moods, unmapped_moods = map_source_moods(dataset_id, source_moods, taxonomy_cfg)

    scale = raw.get("annotation_scale")
    valence_raw = raw.get("valence_raw")
    arousal_raw = raw.get("arousal_raw")
    dominance_raw = raw.get("dominance_raw")
    try:
        valence = (
            normalize_affect_value(valence_raw, scale)
            if scale and valence_raw is not None
            else None
        )
        arousal = (
            normalize_affect_value(arousal_raw, scale)
            if scale and arousal_raw is not None
            else None
        )
        dominance = (
            normalize_affect_value(dominance_raw, scale)
            if scale and dominance_raw is not None
            else None
        )
    except ValueError as exc:
        return (
            None,
            [],
            RejectedRecord(
                dataset_id=dataset_id,
                source_track_id=source_track_id,
                reason_code="INVALID_EMOTION_ANNOTATION",
                reason_detail=str(exc),
            ),
        )

    audio_path = normalize_unicode_text(raw.get("audio_path"))
    audio_available = False
    audio_format = normalize_unicode_text(raw.get("audio_format"))
    sample_rate = raw.get("sample_rate")
    channels = raw.get("channels")
    audio_checksum = raw.get("audio_checksum")

    if audio_path and validate_audio:
        res = validate_audio_file(
            audio_path,
            min_duration_seconds=float(val_cfg.get("min_duration_seconds", 1.0)),
            max_duration_seconds=float(val_cfg.get("max_duration_seconds", 7200.0)),
            silence_rms_threshold=float(audio_cfg.get("silence_rms_threshold", 0.0005)),
            clipping_amplitude_threshold=float(
                audio_cfg.get("clipping_amplitude_threshold", 0.999)
            ),
            max_clipping_ratio=float(audio_cfg.get("max_clipping_ratio", 0.05)),
        )
        if not res.valid:
            return (
                None,
                [],
                RejectedRecord(
                    dataset_id=dataset_id,
                    source_track_id=source_track_id,
                    reason_code="INVALID_OR_CORRUPT_AUDIO",
                    reason_detail=res.error or "Audio validation failed",
                ),
            )
        audio_available = res.audio_available
        audio_format = res.audio_format
        duration_val = res.duration_seconds if duration_val is None else duration_val
        sample_rate = res.sample_rate
        channels = res.channels
        audio_checksum = res.audio_checksum

    research_track_id = make_research_track_id(dataset_id, source_track_id)

    try:
        track = CanonicalTrack(
            research_track_id=research_track_id,
            dataset_id=dataset_id,
            dataset_version=dataset_version,
            source_track_id=source_track_id,
            recording_mbid=normalize_unicode_text(raw.get("recording_mbid")),
            isrc=normalize_unicode_text(raw.get("isrc")),
            title=title,
            title_raw=str(title_raw) if title_raw is not None else None,
            artists=artists,
            artists_raw=artists_raw,
            album=normalize_unicode_text(raw.get("album")),
            release_year=year_int,
            language=normalize_language_code(raw.get("language")),
            language_source=normalize_unicode_text(raw.get("language_source")),
            genres=genres,
            mood_tags=vybe_moods,
            source_mood_tags=source_moods,
            unmapped_mood_tags=unmapped_moods,
            duration_seconds=duration_val,
            audio_path=audio_path,
            audio_available=audio_available,
            audio_format=audio_format,
            sample_rate=sample_rate,
            channels=channels,
            audio_checksum=audio_checksum,
            valence=valence,
            arousal=arousal,
            dominance=dominance,
            valence_raw=float(valence_raw) if valence_raw is not None else None,
            arousal_raw=float(arousal_raw) if arousal_raw is not None else None,
            dominance_raw=float(dominance_raw) if dominance_raw is not None else None,
            annotation_scale=scale,
            annotation_source=normalize_unicode_text(raw.get("annotation_source")),
            annotation_confidence=raw.get("annotation_confidence"),
            annotation_count=raw.get("annotation_count"),
            annotation_type=raw.get("annotation_type") or "metadata_only",
            license=str(raw.get("license") or dataset_cfg["license"]),
            source_url=normalize_unicode_text(raw.get("source_url")),
            cultural_metadata=raw.get("cultural_metadata")
            if isinstance(raw.get("cultural_metadata"), dict)
            else None,
            official_split=raw.get("official_split"),
            schema_version=str(preprocessing_cfg.get("schema_version", "1.0.0")),
            processing_version=str(preprocessing_cfg.get("processing_version", "0.4.0")),
        )
    except ValidationError as exc:
        return (
            None,
            [],
            RejectedRecord(
                dataset_id=dataset_id,
                source_track_id=source_track_id,
                reason_code="SCHEMA_VALIDATION_ERROR",
                reason_detail=str(exc),
            ),
        )

    temporal_annotations: list[EmotionAnnotationRecord] = []
    for idx, entry in enumerate(raw.get("temporal_annotations") or []):
        try:
            t_scale = entry.get("annotation_scale") or scale or "1_to_9"
            v_norm = normalize_affect_value(entry.get("valence_raw"), t_scale)
            a_norm = normalize_affect_value(entry.get("arousal_raw"), t_scale)
            temporal_annotations.append(
                EmotionAnnotationRecord(
                    annotation_id=f"{research_track_id}:t{idx}",
                    research_track_id=research_track_id,
                    dataset_id=dataset_id,
                    source_track_id=source_track_id,
                    annotator_id=entry.get("annotator_id"),
                    time_offset_seconds=entry.get("time_offset_seconds"),
                    valence=v_norm,
                    arousal=a_norm,
                    valence_raw=entry.get("valence_raw"),
                    arousal_raw=entry.get("arousal_raw"),
                    annotation_scale=t_scale,
                    annotation_source=entry.get("annotation_source", "human"),
                    agreement_score=entry.get("agreement_score"),
                )
            )
        except ValueError:
            continue

    return track, temporal_annotations, None


def run_incremental_preprocessing(
    raw_iter: Iterable[dict[str, Any]],
    *,
    dataset_cfg: dict[str, Any],
    preprocessing_cfg: dict[str, Any],
    taxonomy_cfg: dict[str, Any],
    interim_dir: Path,
    guard: ResourceGuard,
    batch_size: int = 100,
    resume: bool = False,
    validate_audio: bool = True,
    on_batch: Callable[[int, int], None] | None = None,
) -> dict[str, Any]:
    """
    Process records in configurable batches with checkpointing and safe stop on
    memory/disk pressure so already-completed batches are preserved on disk.
    """
    interim_dir = Path(interim_dir)
    interim_dir.mkdir(parents=True, exist_ok=True)
    tracks_jsonl = interim_dir / "tracks.jsonl"
    annotations_jsonl = interim_dir / "annotations.jsonl"
    rejected_jsonl = interim_dir / "rejected.jsonl"
    checkpoint_file = interim_dir / "checkpoint.json"

    processed_ids: set[str] = set()
    valid_count = 0
    rejected_count = 0
    annotations_count = 0

    if resume and checkpoint_file.exists():
        ckpt = json.loads(checkpoint_file.read_text(encoding="utf-8"))
        processed_ids = set(ckpt.get("processed_source_ids") or [])
        valid_count = int(ckpt.get("valid_count", 0))
        rejected_count = int(ckpt.get("rejected_count", 0))
        annotations_count = int(ckpt.get("annotations_count", 0))
    else:
        for path in (tracks_jsonl, annotations_jsonl, rejected_jsonl, checkpoint_file):
            if path.exists():
                path.unlink()

    seen_in_dataset: set[str] = set(processed_ids)
    batch_valid: list[str] = []
    batch_annotations: list[str] = []
    batch_rejected: list[str] = []
    batch_source_ids: list[str] = []

    def flush_batch() -> None:
        nonlocal valid_count, rejected_count, annotations_count
        if batch_valid:
            with tracks_jsonl.open("a", encoding="utf-8") as fh:
                fh.write("\n".join(batch_valid) + "\n")
            valid_count += len(batch_valid)
            batch_valid.clear()
        if batch_annotations:
            with annotations_jsonl.open("a", encoding="utf-8") as fh:
                fh.write("\n".join(batch_annotations) + "\n")
            annotations_count += len(batch_annotations)
            batch_annotations.clear()
        if batch_rejected:
            with rejected_jsonl.open("a", encoding="utf-8") as fh:
                fh.write("\n".join(batch_rejected) + "\n")
            rejected_count += len(batch_rejected)
            batch_rejected.clear()
        if batch_source_ids:
            processed_ids.update(batch_source_ids)
            batch_source_ids.clear()
        checkpoint_file.write_text(
            json.dumps(
                {
                    "dataset_id": dataset_cfg["dataset_id"],
                    "processed_source_ids": sorted(processed_ids),
                    "valid_count": valid_count,
                    "rejected_count": rejected_count,
                    "annotations_count": annotations_count,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        if on_batch:
            on_batch(valid_count, rejected_count)
        gc.collect()

    active_batch_size = max(1, int(batch_size))
    try:
        for raw in raw_iter:
            src_id = normalize_unicode_text(raw.get("source_track_id"))
            if src_id and src_id in seen_in_dataset:
                if src_id not in processed_ids:
                    batch_rejected.append(
                        RejectedRecord(
                            dataset_id=dataset_cfg["dataset_id"],
                            source_track_id=src_id,
                            reason_code="DUPLICATE_SOURCE_ID",
                            reason_detail=f"Duplicate source_track_id within dataset: {src_id}",
                        ).model_dump_json()
                    )
                continue

            guard.check_memory()
            guard.check_disk()

            track, ann_rows, rej = preprocess_raw_record(
                raw,
                dataset_cfg=dataset_cfg,
                preprocessing_cfg=preprocessing_cfg,
                taxonomy_cfg=taxonomy_cfg,
                validate_audio=validate_audio,
            )
            if track is not None:
                batch_valid.append(track.model_dump_json())
                seen_in_dataset.add(track.source_track_id)
                batch_source_ids.append(track.source_track_id)
                for row in ann_rows:
                    batch_annotations.append(row.model_dump_json())
            elif rej is not None:
                batch_rejected.append(rej.model_dump_json())
                if src_id:
                    seen_in_dataset.add(src_id)
                    batch_source_ids.append(src_id)

            if len(batch_valid) + len(batch_rejected) >= active_batch_size:
                flush_batch()
                active_batch_size = guard.recommended_batch_size(batch_size)
    finally:
        flush_batch()

    return {
        "dataset_id": dataset_cfg["dataset_id"],
        "valid_count": valid_count,
        "rejected_count": rejected_count,
        "annotations_count": annotations_count,
        "tracks_jsonl": str(tracks_jsonl),
        "annotations_jsonl": str(annotations_jsonl),
        "rejected_jsonl": str(rejected_jsonl),
        "checkpoint_file": str(checkpoint_file),
    }
