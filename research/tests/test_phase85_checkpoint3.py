from __future__ import annotations

import hashlib
import json
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from src.features.dynamic_extractor import (
    DynamicAcousticExtractor,
    DynamicAuthorizationError,
    DynamicPathSecurityError,
    DynamicTrackRequest,
    compute_sha256_file,
    verify_existing_recording_parity,
)
from src.features.transforms import (
    FrozenFeatureTransformer,
    reconstruct_and_persist_frozen_pca,
    verify_frozen_normalization,
)
from src.recommendation.feature_repository import FeatureRepository
from src.serving.app import create_app
from src.serving.settings import ServingSettings
from src.storage.dynamic_repository import (
    BaselineMutationForbiddenError,
    DuplicateDynamicRecordingError,
    DynamicCatalogError,
    DynamicFeatureStore,
)
from src.utils.config import RESEARCH_ROOT


def _setup_isolated_research_root(tmp_path: Path) -> tuple[Path, dict[str, str]]:
    """
    Create an isolated research workspace pointing cleanly to copies of frozen features,
    configs, and trained models so dynamic catalog tests never mutate production data/dynamic_catalog.
    """
    root = tmp_path / "research_iso"
    shutil.copytree(RESEARCH_ROOT / "configs", root / "configs")
    shutil.copytree(RESEARCH_ROOT / "models", root / "models")
    shutil.copytree(RESEARCH_ROOT / "data" / "features", root / "data" / "features")
    (root / "data" / "predictions").mkdir(parents=True, exist_ok=True)
    shutil.copy2(
        RESEARCH_ROOT / "data" / "predictions" / "static_emotion_predictions.parquet",
        root / "data" / "predictions" / "static_emotion_predictions.parquet",
    )
    (root / "data" / "processed").mkdir(parents=True, exist_ok=True)
    (root / "data" / "manifests").mkdir(parents=True, exist_ok=True)
    (root / "data" / "raw").mkdir(parents=True, exist_ok=True)

    # Copy two verified CC FMA Small MP3s (not in baseline 2,802) and one Sampling Plus check
    src_mp3_a = RESEARCH_ROOT / "data" / "raw" / "fma_small" / "fma_small" / "000" / "000002.mp3"
    src_mp3_b = RESEARCH_ROOT / "data" / "raw" / "fma_small" / "fma_small" / "000" / "000005.mp3"
    dst_dir = root / "data" / "raw" / "fma_small" / "fma_small" / "000"
    dst_dir.mkdir(parents=True, exist_ok=True)
    dst_a = dst_dir / "000002.mp3"
    dst_b = dst_dir / "000005.mp3"
    shutil.copy2(src_mp3_a, dst_a)
    shutil.copy2(src_mp3_b, dst_b)

    corrupt = dst_dir / "corrupt_fake.mp3"
    corrupt.write_bytes(b"NOT_A_VALID_MP3_STREAM_0000")

    return root, {
        "mp3_a": "fma_small/fma_small/000/000002.mp3",
        "mp3_b": "fma_small/fma_small/000/000005.mp3",
        "corrupt": "fma_small/fma_small/000/corrupt_fake.mp3",
    }


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(65536):
            h.update(chunk)
    return h.hexdigest()


def test_frozen_normalization_pca_parity_and_tamper_detection(tmp_path: Path) -> None:
    root, _ = _setup_isolated_research_root(tmp_path)

    norm_audit = verify_frozen_normalization(root, write_audit=False)
    assert norm_audit["parity_passed"] is True
    assert norm_audit["max_abs_error"] < 1e-9
    assert norm_audit["compared_rows"] == 2802
    assert norm_audit["train_row_count"] == 2052

    pca_meta = reconstruct_and_persist_frozen_pca(root, tolerance=1e-6)
    assert pca_meta["parity_verification"]["passed"] is True
    assert pca_meta["parity_verification"]["max_abs_error"] < 1e-6
    assert pca_meta["training_row_count"] == 2052
    assert pca_meta["compared_rows"] == 2802
    assert pca_meta["compared_dims"] == 32

    transformer = FrozenFeatureTransformer.load(root)
    assert len(transformer.feature_order) == 212

    # Schema validation: missing feature rejected
    with pytest.raises(ValueError, match="Missing required"):
        transformer.transform_raw_features({"tempo_bpm": 120.0})

    # Schema validation: non-finite rejected
    full_valid = {c: 0.5 for c in transformer.feature_order}
    bad_nan = {**full_valid, "tempo_bpm": float("nan")}
    with pytest.raises(ValueError, match="Non-finite"):
        transformer.transform_raw_features(bad_nan)

    # Checksum tampering on frozen PCA .npz detected fail-closed
    npz_path = root / "data" / "features" / "manifests" / "pca_v1_frozen_model.npz"
    npz_path.write_bytes(b"corrupted_weights_payload")
    with pytest.raises(ValueError, match="checksum mismatch"):
        FrozenFeatureTransformer.load(root)


def test_existing_recording_reextraction_parity() -> None:
    parity = verify_existing_recording_parity(RESEARCH_ROOT, ["deam:10", "fma_small:10"])
    assert parity["compared_tracks"] == 2
    assert parity["overall_max_norm_diff"] < 1e-4
    assert parity["overall_max_pca_diff"] < 1e-5
    assert parity["overall_max_valence_diff"] < 1e-5
    assert parity["overall_max_arousal_diff"] < 1e-5
    assert parity["all_flags_match"] is True


def test_dynamic_security_license_and_invalid_audio_gates(tmp_path: Path) -> None:
    root, files = _setup_isolated_research_root(tmp_path)
    extractor = DynamicAcousticExtractor.load(root)
    raw_root = (root / "data" / "raw").resolve()

    # 1. Sampling Plus refused
    with pytest.raises(DynamicAuthorizationError):
        extractor.extract_recording(
            DynamicTrackRequest(
                research_track_id="fma_small:sp1",
                canonical_recording_id="canon_sp1",
                recording_group_id="grp_sp1",
                dataset_id="fma_small",
                source_track_id="sp1",
                title="Restricted Sampling Plus",
                audio_path=files["mp3_a"],
                license="Sampling Plus 1.0",
                provider="fma_small",
                audio_analysis_allowed=True,
            ),
            allowed_audio_root=raw_root,
        )

    # 2. YouTube refused
    with pytest.raises(DynamicAuthorizationError):
        extractor.extract_recording(
            DynamicTrackRequest(
                research_track_id="yt:abc",
                canonical_recording_id="canon_yt",
                recording_group_id="grp_yt",
                dataset_id="youtube",
                source_track_id="abc",
                title="YouTube Track",
                audio_path=files["mp3_a"],
                license="Creative Commons Attribution",
                provider="youtube",
                audio_analysis_allowed=True,
            ),
            allowed_audio_root=raw_root,
        )

    # 3. Path traversal refused
    with pytest.raises(DynamicPathSecurityError):
        extractor.extract_recording(
            DynamicTrackRequest(
                research_track_id="fma_small:trav",
                canonical_recording_id="canon_trav",
                recording_group_id="grp_trav",
                dataset_id="fma_small",
                source_track_id="trav",
                title="Traversal Attack",
                audio_path="../../configs/datasets.yaml",
                license="Attribution 4.0",
                provider="fma_small",
                audio_analysis_allowed=True,
            ),
            allowed_audio_root=raw_root,
        )

    # 4. Corrupt audio rejected cleanly
    with pytest.raises(ValueError, match="Acoustic extraction failed"):
        extractor.extract_recording(
            DynamicTrackRequest(
                research_track_id="fma_small:corrupt",
                canonical_recording_id="canon_corrupt",
                recording_group_id="grp_corrupt",
                dataset_id="fma_small",
                source_track_id="corrupt",
                title="Corrupt Audio",
                audio_path=files["corrupt"],
                license="Attribution 4.0",
                provider="fma_small",
                audio_analysis_allowed=True,
            ),
            allowed_audio_root=raw_root,
        )


def test_dynamic_publish_duplicate_revoke_rollback_and_serving_seed_candidate(tmp_path: Path) -> None:
    root, files = _setup_isolated_research_root(tmp_path)
    base_ac = root / "data" / "features" / "acoustic" / "acoustic_features.parquet"
    baseline_sha_before = _sha256(base_ac)

    settings = ServingSettings(base_dir=root, internal_token="cp3-test-token", env="test")
    headers = {"X-VYBE-Internal-Token": "cp3-test-token"}
    app = create_app(settings)

    with TestClient(app) as client:
        info0 = client.get("/internal/v1/engine/info", headers=headers).json()
        assert info0["baseline_count"] == 2802
        assert info0["dynamic_count"] == 0

        # Snapshot baseline-only recommendation scores on a fixed allowed list
        base_allowed = app.state.runtime.playable_ids[:40]
        rec_before = client.post(
            "/internal/v1/recommendations/query",
            headers=headers,
            json={
                "mode": "stay",
                "seed_recording_id": "deam:10",
                "requested_top_k": 5,
                "include_sequence": False,
                "allowed_recording_ids": base_allowed,
            },
        ).json()
        scores_before = [
            (c["recording_id"], round(c["mode_compatibility_score"], 7))
            for c in rec_before["recommendation"]["ranked_candidates"]
        ]

        # Ingest dynamic track A via real FastAPI endpoint
        ingest_a = {
            "research_track_id": "fma_small:2",
            "canonical_recording_id": "canon:fma_small:2",
            "recording_group_id": "grp_fma_2",
            "dataset_id": "fma_small",
            "source_track_id": "2",
            "title": "Food",
            "artists": ["AWOL"],
            "genres": ["Hip-Hop"],
            "audio_path": f"data/raw/{files['mp3_a']}",
            "license": "Attribution-NonCommercial-ShareAlike 3.0 International",
            "provider": "fma_small",
            "provider_external_id": "2",
            "audio_analysis_allowed": True,
            "auto_refresh": True,
        }
        r1 = client.post("/internal/v1/catalog/ingest", headers=headers, json=ingest_a)
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        assert d1["dynamic_count"] == 1
        assert -1.0 <= d1["predicted_valence"] <= 1.0
        assert -1.0 <= d1["predicted_arousal"] <= 1.0
        v1_id = d1["catalog_version"]

        # Duplicate recording ID blocked (409)
        r_dup = client.post("/internal/v1/catalog/ingest", headers=headers, json=ingest_a)
        assert r_dup.status_code == 409

        # Ingest track B
        ingest_b = {
            **ingest_a,
            "research_track_id": "fma_small:5",
            "canonical_recording_id": "canon:fma_small:5",
            "recording_group_id": "grp_fma_5",
            "source_track_id": "5",
            "title": "This World",
            "audio_path": f"data/raw/{files['mp3_b']}",
            "provider_external_id": "5",
        }
        r2 = client.post("/internal/v1/catalog/ingest", headers=headers, json=ingest_b)
        assert r2.status_code == 200
        assert r2.json()["dynamic_count"] == 2

        # Baseline recommendation scores strictly unchanged when queried on baseline pool
        rec_after = client.post(
            "/internal/v1/recommendations/query",
            headers=headers,
            json={
                "mode": "stay",
                "seed_recording_id": "deam:10",
                "requested_top_k": 5,
                "include_sequence": False,
                "allowed_recording_ids": base_allowed,
            },
        ).json()
        scores_after = [
            (c["recording_id"], round(c["mode_compatibility_score"], 7))
            for c in rec_after["recommendation"]["ranked_candidates"]
        ]
        assert scores_before == scores_after

        # New dynamic recording works as Stay in the Vibe & Go Deeper seed and as candidate
        r_seed_stay = client.post(
            "/internal/v1/recommendations/query",
            headers=headers,
            json={
                "mode": "stay",
                "seed_recording_id": "fma_small:2",
                "requested_top_k": 5,
                "include_sequence": True,
                "allowed_recording_ids": base_allowed + ["fma_small:2", "fma_small:5"],
            },
        )
        assert r_seed_stay.status_code == 200
        cands = [c["recording_id"] for c in r_seed_stay.json()["recommendation"]["ranked_candidates"]]
        assert "fma_small:5" in cands

        r_seed_deep = client.post(
            "/internal/v1/recommendations/query",
            headers=headers,
            json={
                "mode": "deeper",
                "seed_recording_id": "fma_small:2",
                "progression_direction": "calmer",
                "progression_strength": "moderate",
                "requested_top_k": 5,
                "include_sequence": True,
                "allowed_recording_ids": base_allowed + ["fma_small:2", "fma_small:5"],
            },
        )
        assert r_seed_deep.status_code == 200

        # Concurrent catalog refreshes cannot corrupt repository state
        with ThreadPoolExecutor(max_workers=3) as pool:
            futs = [pool.submit(client.post, "/internal/v1/catalog/refresh", headers=headers) for _ in range(3)]
            for fut in futs:
                res = fut.result()
                assert res.status_code == 200
                assert res.json()["dynamic_count"] == 2

        # Immutable baseline mutation refused cleanly (403)
        r_base_rev = client.post(
            "/internal/v1/catalog/revoke",
            headers=headers,
            json={"recording_id": "deam:10", "reason": "test", "mode": "revoke"},
        )
        assert r_base_rev.status_code == 403

        # Revoking dynamic track hides it immediately after refresh
        r_rev = client.post(
            "/internal/v1/catalog/revoke",
            headers=headers,
            json={"recording_id": "fma_small:5", "reason": "license_revoked", "mode": "revoke"},
        )
        assert r_rev.status_code == 200
        assert r_rev.json()["dynamic_count"] == 1
        r_val = client.post(
            "/internal/v1/recordings/validate",
            headers=headers,
            json={"recording_ids": ["fma_small:5"]},
        ).json()
        assert r_val["recordings"]["fma_small:5"]["supported"] is False

        # Rollback to earlier v1 snapshot restores dynamic_count == 1 (before fma_small:5 existed)
        r_rb = client.post(
            "/internal/v1/catalog/rollback",
            headers=headers,
            json={"target_version": v1_id, "auto_refresh": True},
        )
        assert r_rb.status_code == 200
        assert r_rb.json()["catalog_version"] == v1_id

        # Simulate corrupted manifest on disk: failed refresh returns 500 AND preserves valid runtime!
        store = DynamicFeatureStore(root)
        man = store.get_manifest()
        man["active_version"] = "dyn_corrupt_missing_version"
        store.manifest_path.write_text(json.dumps(man), encoding="utf-8")

        r_bad_ref = client.post("/internal/v1/catalog/refresh", headers=headers)
        assert r_bad_ref.status_code == 500
        r_still_ok = client.get("/internal/v1/engine/info", headers=headers)
        assert r_still_ok.status_code == 200
        assert r_still_ok.json()["catalog_version"] == v1_id

    assert _sha256(base_ac) == baseline_sha_before
