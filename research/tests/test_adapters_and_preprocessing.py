from __future__ import annotations

import json
from pathlib import Path

import pytest

from src.adapters.curated_multilingual import CuratedMultilingualAdapter
from src.adapters.deam import DeamAdapter
from src.adapters.fma import FmaAdapter
from src.adapters.mtg_jamendo import MtgJamendoAdapter
from src.adapters.saraga import SaragaHindustaniAdapter
from src.preprocessing.emotion import normalize_affect_value
from src.preprocessing.metadata import preprocess_raw_record, run_incremental_preprocessing
from src.utils.config import load_pipeline_configs
from src.utils.resources import HardwareLimits, ResourceGuard, ResourceLimitExceeded


def test_unicode_hindi_preservation_and_missing_metadata_rejection() -> None:
    cfgs = load_pipeline_configs()
    ds_cfg = cfgs["datasets"]["datasets"]["curated_multilingual"]

    raw_hindi = {
        "source_track_id": "cur-hi-1",
        "title": "तुम  ही हो  ",
        "artists": ["अरिजीत सिंह", "Arijit Singh"],
        "album": "आशिकी 2",
        "language": "Hindi",
        "language_source": "manual_isrc",
        "genres": ["Bollywood", "Acoustic"],
        "mood_tags": ["romantic", "melancholic"],
        "duration_seconds": 262.0,
    }
    track, _, rej = preprocess_raw_record(
        raw_hindi,
        dataset_cfg=ds_cfg,
        preprocessing_cfg=cfgs["preprocessing"],
        taxonomy_cfg=cfgs["taxonomy"],
        validate_audio=False,
    )
    assert rej is None
    assert track is not None
    assert track.title == "तुम ही हो"
    assert "अरिजीत सिंह" in track.artists
    assert track.language == "hi"
    # Missing valence/arousal MUST stay None (never treated as 0.0 neutral).
    assert track.valence is None
    assert track.arousal is None
    assert track.audio_available is False

    bad_track, _, bad_rej = preprocess_raw_record(
        {"source_track_id": "cur-bad-1", "title": "   ", "duration_seconds": 100},
        dataset_cfg=ds_cfg,
        preprocessing_cfg=cfgs["preprocessing"],
        taxonomy_cfg=cfgs["taxonomy"],
        validate_audio=False,
    )
    assert bad_track is None
    assert bad_rej is not None
    assert bad_rej.reason_code == "MISSING_REQUIRED_METADATA"


def test_emotion_normalization_and_invalid_annotation_handling() -> None:
    assert normalize_affect_value(5.0, "1_to_9") == 0.0
    assert normalize_affect_value(9.0, "1_to_9") == 1.0
    assert normalize_affect_value(1.0, "1_to_9") == -1.0
    assert normalize_affect_value(None, "1_to_9") is None

    with pytest.raises(ValueError, match="outside declared range"):
        normalize_affect_value(12.0, "1_to_9")
    with pytest.raises(ValueError, match="Non-numeric affect"):
        normalize_affect_value("broken", "1_to_9")


def test_synthetic_adapters_mtg_deam_fma_saraga_and_batch_resume(tmp_path: Path) -> None:
    cfgs = load_pipeline_configs()

    # 1. Synthetic MTG-Jamendo fixture
    mtg_dir = tmp_path / "mtg"
    (mtg_dir / "splits" / "split-0").mkdir(parents=True)
    (mtg_dir / "autotagging_moodtheme.tsv").write_text(
        "TRACK_ID\tARTIST_ID\tALBUM_ID\tPATH\tDURATION\tTAGS\n"
        "track_1\tart_1\talb_1\t01/1.mp3\t195.5\tmood/theme---calm\tmood/theme---customtag\n"
        "track_2\tart_2\talb_2\t02/2.mp3\t210.0\tmood/theme---energetic\n",
        encoding="utf-8",
    )
    (mtg_dir / "raw.meta.tsv").write_text(
        "TRACK_ID\tARTIST_NAME\tTRACK_NAME\tALBUM_NAME\tRELEASE_DATE\tURL\n"
        "track_1\tKiran\tEvening Glow\tQuiet Hours\t2021-04-01\thttps://jamendo.com/track/1\n",
        encoding="utf-8",
    )
    (mtg_dir / "splits" / "split-0" / "autotagging_moodtheme-train.tsv").write_text(
        "TRACK_ID\tTAGS\ntrack_1\tmood/theme---calm\n", encoding="utf-8"
    )
    mtg_adapter = MtgJamendoAdapter(cfgs["datasets"]["datasets"]["mtg_jamendo_moodtheme"], mtg_dir)
    mtg_rows = list(mtg_adapter.iter_raw_records())
    assert len(mtg_rows) == 2
    assert mtg_rows[0]["official_split"] == "train"

    t0, _, _ = preprocess_raw_record(
        mtg_rows[0],
        dataset_cfg=cfgs["datasets"]["datasets"]["mtg_jamendo_moodtheme"],
        preprocessing_cfg=cfgs["preprocessing"],
        taxonomy_cfg=cfgs["taxonomy"],
        validate_audio=False,
    )
    assert t0 is not None
    assert "peaceful" in t0.mood_tags
    assert "customtag" in t0.unmapped_mood_tags

    # 2. Synthetic DEAM static + 2Hz dynamic fixture
    deam_dir = tmp_path / "deam"
    (deam_dir / "metadata").mkdir(parents=True)
    (deam_dir / "static_annotations_averaged_songs_1_2000.csv").write_text(
        "song_id,valence_mean,valence_std,arousal_mean,arousal_std\n10,7.0,0.4,3.0,0.5\n",
        encoding="utf-8",
    )
    (deam_dir / "metadata" / "metadata_2013.csv").write_text(
        "song_id,song_title,artist,genre\n10,Amber Waves,North Wind,Ambient\n",
        encoding="utf-8",
    )
    (deam_dir / "valence.csv").write_text("song_id,sample_15000ms\n10,0.5\n", encoding="utf-8")
    (deam_dir / "arousal.csv").write_text("song_id,sample_15000ms\n10,-0.25\n", encoding="utf-8")

    deam_adapter = DeamAdapter(cfgs["datasets"]["datasets"]["deam"], deam_dir)
    deam_rows = list(deam_adapter.iter_raw_records())
    dt, ann, drej = preprocess_raw_record(
        deam_rows[0],
        dataset_cfg=cfgs["datasets"]["datasets"]["deam"],
        preprocessing_cfg=cfgs["preprocessing"],
        taxonomy_cfg=cfgs["taxonomy"],
        validate_audio=False,
    )
    assert drej is None and dt is not None
    assert dt.valence == 0.5 and dt.valence_raw == 7.0
    assert dt.arousal == -0.5 and dt.arousal_raw == 3.0
    assert len(ann) == 1 and ann[0].time_offset_seconds == 15.0

    # 3. FMA + Saraga + Curated adapters smoke
    fma_dir = tmp_path / "fma"
    fma_dir.mkdir()
    (fma_dir / "tracks.csv").write_text(
        "track_id,title,artist,album,genre_top,duration,split\n42,Driftwood,River Band,Logs,Folk,30,validation\n",
        encoding="utf-8",
    )
    assert list(FmaAdapter(cfgs["datasets"]["datasets"]["fma_small"], fma_dir).iter_raw_records())[0]["official_split"] == "validation"

    # Real multi-index FMA tracks.csv format check (filters to small subset + training->train)
    fma_multi = tmp_path / "fma_multi"
    fma_multi.mkdir()
    (fma_multi / "tracks.csv").write_text(
        ",album,artist,set,set,track,track,track\n"
        ",title,name,split,subset,duration,genre_top,title\n"
        "track_id,,,,,,,\n"
        "2,AWOL Album,AWOL,training,small,168,Hip-Hop,Food\n"
        "99,Large Only,Someone,test,large,200,Rock,Skip Me\n",
        encoding="utf-8",
    )
    fma_multi_rows = list(FmaAdapter(cfgs["datasets"]["datasets"]["fma_small"], fma_multi).iter_raw_records())
    assert len(fma_multi_rows) == 1
    assert fma_multi_rows[0]["source_track_id"] == "2"
    assert fma_multi_rows[0]["official_split"] == "train"

    saraga_dir = tmp_path / "saraga"
    saraga_dir.mkdir()
    (saraga_dir / "raga_yaman.json").write_text(
        json.dumps(
            {
                "mbid": "mbid-yaman-1",
                "title": "Raag Yaman Alaap",
                "concert_title": "Evening Concert",
                "tonic": 138.6,
                "artists": [{"artist": {"name": "Ustad Demo"}, "instrument": {"name": "Vocal"}}],
                "raags": [{"common_name": "Yaman"}],
                "taals": [{"common_name": "Teentaal"}],
                "length": 320,
            }
        ),
        encoding="utf-8",
    )
    (saraga_dir / "raga_yaman.sections.txt").write_text("0.0\tAlaap\n", encoding="utf-8")
    saraga_rows = list(SaragaHindustaniAdapter(cfgs["datasets"]["datasets"]["saraga_hindustani"], saraga_dir).iter_raw_records())
    assert saraga_rows[0]["recording_mbid"] == "mbid-yaman-1"
    assert saraga_rows[0]["cultural_metadata"]["raags"] == ["Yaman"]
    assert saraga_rows[0]["cultural_metadata"]["taals"] == ["Teentaal"]
    assert saraga_rows[0]["cultural_metadata"]["instruments"] == ["Vocal"]
    assert saraga_rows[0]["mood_tags"] == []
    st, _, srej = preprocess_raw_record(
        saraga_rows[0],
        dataset_cfg=cfgs["datasets"]["datasets"]["saraga_hindustani"],
        preprocessing_cfg=cfgs["preprocessing"],
        taxonomy_cfg=cfgs["taxonomy"],
        validate_audio=False,
    )
    assert srej is None and st is not None and st.cultural_metadata is not None
    assert st.cultural_metadata["tonic"] == 138.6

    cur_dir = tmp_path / "cur"
    cur_dir.mkdir()
    raw_curated = {
        "source_track_id": "cur-hi-1",
        "title": "तुम ही हो",
        "artists": ["अरिजीत सिंह"],
        "language": "Hindi",
        "duration_seconds": 262.0,
    }
    (cur_dir / "curated_references.json").write_text(json.dumps([raw_curated]), encoding="utf-8")
    assert list(CuratedMultilingualAdapter(cfgs["datasets"]["datasets"]["curated_multilingual"], cur_dir).iter_raw_records())[0]["title"].startswith("तुम")

    # 4. Interrupted incremental checkpoint & resume preserves completed batches cleanly
    class StoppingGuard(ResourceGuard):
        calls = 0

        def check_memory(self):
            self.calls += 1
            if self.calls == 2:
                raise ResourceLimitExceeded("Simulated RAM ceiling")
            return self.sample()

    interim = tmp_path / "interim"
    stop_guard = StoppingGuard(limits=HardwareLimits(min_free_disk_gb=0.1), target_path=tmp_path)
    with pytest.raises(ResourceLimitExceeded):
        run_incremental_preprocessing(
            iter(mtg_rows),
            dataset_cfg=cfgs["datasets"]["datasets"]["mtg_jamendo_moodtheme"],
            preprocessing_cfg=cfgs["preprocessing"],
            taxonomy_cfg=cfgs["taxonomy"],
            interim_dir=interim,
            guard=stop_guard,
            batch_size=1,
            resume=False,
            validate_audio=False,
        )
    # First batch preserved even after stopping!
    ckpt = json.loads((interim / "checkpoint.json").read_text(encoding="utf-8"))
    assert ckpt["valid_count"] == 1

    ok_guard = ResourceGuard(limits=HardwareLimits(min_free_disk_gb=0.1), target_path=tmp_path)
    resumed = run_incremental_preprocessing(
        iter(mtg_rows),
        dataset_cfg=cfgs["datasets"]["datasets"]["mtg_jamendo_moodtheme"],
        preprocessing_cfg=cfgs["preprocessing"],
        taxonomy_cfg=cfgs["taxonomy"],
        interim_dir=interim,
        guard=ok_guard,
        batch_size=1,
        resume=True,
        validate_audio=False,
    )
    assert resumed["valid_count"] == 2
