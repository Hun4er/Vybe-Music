from __future__ import annotations

import json
import shutil
from pathlib import Path

from src.cli import main
from src.utils.config import RESEARCH_ROOT


def test_end_to_end_synthetic_cli_reproducibility_and_error_exit_codes(tmp_path: Path) -> None:
    base_dir = tmp_path / "research_copy"
    shutil.copytree(RESEARCH_ROOT / "configs", base_dir / "configs")

    # Populate synthetic curated multilingual + MTG-Jamendo fixtures inside isolated tmp base_dir.
    cur_dir = base_dir / "data" / "manifests" / "curated_multilingual"
    cur_dir.mkdir(parents=True)
    (cur_dir / "curated_references.json").write_text(
        json.dumps(
            [
                {
                    "source_track_id": "hi-1",
                    "title": "रोशनी",
                    "artists": ["कविता"],
                    "language": "Hindi",
                    "mood_tags": ["peaceful", "hopeful"],
                    "duration_seconds": 210,
                },
                {
                    "source_track_id": "en-1",
                    "title": "Dusk Echo",
                    "artists": ["Alex"],
                    "language": "English",
                    "mood_tags": ["dreamy"],
                    "duration_seconds": 190,
                },
                {
                    "source_track_id": "en-2",
                    "title": "Night Drive",
                    "artists": ["Mira"],
                    "language": "English",
                    "mood_tags": ["energetic"],
                    "duration_seconds": 205,
                },
                {
                    "source_track_id": "en-3",
                    "title": "Rain Room",
                    "artists": ["Sam"],
                    "language": "English",
                    "mood_tags": ["melancholic"],
                    "duration_seconds": 230,
                },
                {
                    "source_track_id": "en-4",
                    "title": "Mixed Float NaN Check",
                    "artists": ["Nora"],
                    "language": "English",
                    "mood_tags": ["reflective"],
                    "release_year": 2022,
                    "sample_rate": 44100,
                    "channels": 2,
                    "duration_seconds": 180,
                },
            ]
        ),
        encoding="utf-8",
    )

    assert main(["--base-dir", str(base_dir), "inspect"]) == 0
    assert main(["--base-dir", str(base_dir), "validate", "--dataset", "curated_multilingual"]) == 0
    assert main(["--base-dir", str(base_dir), "preprocess", "--dataset", "curated_multilingual", "--skip-audio-validation"]) == 0
    assert main(["--base-dir", str(base_dir), "merge"]) == 0
    assert main(["--base-dir", str(base_dir), "split", "--seed", "42"]) == 0
    assert main(["--base-dir", str(base_dir), "report", "--label", "synthetic_unit_test_fixture"]) == 0

    assert (base_dir / "data" / "processed" / "canonical_tracks.parquet").exists()
    assert (base_dir / "data" / "processed" / "dynamic_annotations.parquet").exists()
    assert (base_dir / "data" / "processed" / "phase5_feature_inputs.parquet").exists()
    assert (base_dir / "data" / "splits" / "train.parquet").exists()
    assert (base_dir / "data" / "splits" / "validation.parquet").exists()
    assert (base_dir / "data" / "splits" / "test.parquet").exists()
    assert (base_dir / "data" / "manifests" / "latest_split_manifest.json").exists()
    assert (base_dir / "data" / "manifests" / "train_manifest.json").exists()
    assert (base_dir / "data" / "manifests" / "leakage_validation_report.json").exists()
    assert (base_dir / "data" / "manifests" / "phase5_feature_input_contract.json").exists()
    assert (base_dir / "reports" / "eda_report.md").exists()

    p5_contract = json.loads((base_dir / "data" / "manifests" / "phase5_feature_input_contract.json").read_text(encoding="utf-8"))
    assert p5_contract["contract_version"] == "1.0.0"
    assert p5_contract["task_eligibility"]["metadata_only_recommendation_research"] == 5

    summary = json.loads((base_dir / "reports" / "eda_summary.json").read_text(encoding="utf-8"))
    assert summary["valid_records"] == 5
    assert summary["language_distribution"]["hi"] == 1

    # Verify leakage report includes temporal annotation metrics
    leakage_report = json.loads(
        (base_dir / "data" / "manifests" / "leakage_validation_report.json").read_text(encoding="utf-8")
    )
    assert leakage_report["passed"] is True
    assert leakage_report["leaked_recording_groups"] == 0
    assert leakage_report["temporal_cross_split_leakage"] == 0
    assert leakage_report["orphan_dynamic_annotations"] == 0

    # Non-zero exit codes on invalid dataset or large unapproved download
    assert main(["--base-dir", str(base_dir), "validate", "--dataset", "unknown_id"]) == 2
    assert main(["--base-dir", str(base_dir), "acquire", "--dataset", "deam"]) == 2


def test_split_preserves_dynamic_annotation_alignment(tmp_path: Path) -> None:
    """Merged dynamic emotion annotations stay aligned to recording groups without temporal split leakage."""
    base_dir = tmp_path / "research_dyn"
    shutil.copytree(RESEARCH_ROOT / "configs", base_dir / "configs")
    cur_dir = base_dir / "data" / "manifests" / "curated_multilingual"
    cur_dir.mkdir(parents=True)
    (cur_dir / "curated_references.json").write_text(
        json.dumps(
            [
                {"source_track_id": "d-1", "title": "Track One", "artists": ["A"], "duration_seconds": 60},
                {"source_track_id": "d-2", "title": "Track Two", "artists": ["B"], "duration_seconds": 60},
                {"source_track_id": "d-3", "title": "Track Three", "artists": ["C"], "duration_seconds": 60},
            ]
        ),
        encoding="utf-8",
    )
    assert main(["--base-dir", str(base_dir), "preprocess", "--dataset", "curated_multilingual", "--skip-audio-validation"]) == 0

    interim_dir = base_dir / "data" / "interim" / "curated_multilingual"
    first_track = json.loads((interim_dir / "tracks.jsonl").read_text(encoding="utf-8").splitlines()[0])
    target_id = str(first_track["research_track_id"])
    (interim_dir / "annotations.jsonl").write_text(
        json.dumps(
            {
                "annotation_id": "dyn-1",
                "research_track_id": target_id,
                "dataset_id": "curated_multilingual",
                "source_track_id": "d-1",
                "annotator_id": "aggregate_mean",
                "time_offset_seconds": 15.0,
                "valence": 0.25,
                "arousal": 0.1,
                "dominance": None,
                "valence_raw": 6.0,
                "arousal_raw": 5.4,
                "dominance_raw": None,
                "annotation_scale": "1_to_9",
                "annotation_source": "test_fixture",
                "agreement_score": 0.5,
            }
        )
        + "\n",
        encoding="utf-8",
    )

    assert main(["--base-dir", str(base_dir), "merge", "--datasets", "curated_multilingual"]) == 0
    assert main(["--base-dir", str(base_dir), "split", "--seed", "42"]) == 0

    leakage = json.loads(
        (base_dir / "data" / "manifests" / "leakage_validation_report.json").read_text(encoding="utf-8")
    )
    assert leakage["dynamic_annotations_checked"] == 1
    assert leakage["tracks_with_dynamic_annotations"] == 1
    assert leakage["orphan_dynamic_annotations"] == 0
    assert leakage["temporal_cross_split_leakage"] == 0
