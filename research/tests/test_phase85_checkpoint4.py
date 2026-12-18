from __future__ import annotations

import hashlib
import json
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi.testclient import TestClient

from src.serving.app import create_app
from src.serving.settings import ServingSettings
from src.storage.dynamic_repository import DynamicFeatureStore
from src.utils.config import RESEARCH_ROOT


def _setup_isolated_root(tmp_path: Path) -> Path:
    root = tmp_path / "cp4_iso"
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
    dst_dir = root / "data" / "raw" / "fma_small" / "fma_small" / "000"
    dst_dir.mkdir(parents=True, exist_ok=True)
    for fname in ("000002.mp3", "000005.mp3", "000140.mp3"):
        shutil.copy2(
            RESEARCH_ROOT / "data" / "raw" / "fma_small" / "fma_small" / "000" / fname,
            dst_dir / fname,
        )
    return root


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(65536):
            h.update(chunk)
    return h.hexdigest()


def test_batch_ingest_fast_cached_refresh_and_level1_regression(tmp_path: Path) -> None:
    root = _setup_isolated_root(tmp_path)
    base_ac = root / "data" / "features" / "acoustic" / "acoustic_features.parquet"
    sha_before = _sha256(base_ac)

    settings = ServingSettings(base_dir=root, internal_token="cp4-test-tok", env="test")
    headers = {"X-VYBE-Internal-Token": "cp4-test-tok"}
    app = create_app(settings)

    with TestClient(app) as client:
        base_allowed = app.state.runtime.playable_ids[:30]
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
            (c["recording_id"], round(float(c["mode_compatibility_score"]), 8))
            for c in rec_before["recommendation"]["ranked_candidates"]
        ]

        # Batch publish 3 dynamic tracks in one atomic transaction + single refresh
        batch_payload = {
            "auto_refresh": True,
            "items": [
                {
                    "research_track_id": "fma_small:2",
                    "canonical_recording_id": "canon:fma_small:2",
                    "recording_group_id": "grp_2",
                    "dataset_id": "fma_small",
                    "source_track_id": "2",
                    "title": "Food",
                    "artists": ["AWOL"],
                    "audio_path": "fma_small/fma_small/000/000002.mp3",
                    "license": "Attribution-NonCommercial-ShareAlike 3.0 International",
                    "provider": "fma_small",
                    "provider_external_id": "2",
                    "audio_analysis_allowed": True,
                },
                {
                    "research_track_id": "fma_small:5",
                    "canonical_recording_id": "canon:fma_small:5",
                    "recording_group_id": "grp_5",
                    "dataset_id": "fma_small",
                    "source_track_id": "5",
                    "title": "This World",
                    "artists": ["AWOL"],
                    "audio_path": "fma_small/fma_small/000/000005.mp3",
                    "license": "Attribution-NonCommercial-ShareAlike 3.0 International",
                    "provider": "fma_small",
                    "provider_external_id": "5",
                    "audio_analysis_allowed": True,
                },
                {
                    "research_track_id": "fma_small:140",
                    "canonical_recording_id": "canon:fma_small:140",
                    "recording_group_id": "grp_140",
                    "dataset_id": "fma_small",
                    "source_track_id": "140",
                    "title": "Queen Of The Wires",
                    "artists": ["Alec K. Redfearn"],
                    "audio_path": "fma_small/fma_small/000/000140.mp3",
                    "license": "Attribution-Noncommercial-No Derivative Works 3.0 United States",
                    "provider": "fma_small",
                    "provider_external_id": "140",
                    "audio_analysis_allowed": True,
                },
            ],
        }
        r_batch = client.post("/internal/v1/catalog/ingest-batch", headers=headers, json=batch_payload)
        assert r_batch.status_code == 200, r_batch.text
        b_data = r_batch.json()
        assert b_data["published_count"] == 3
        assert b_data["dynamic_count"] == 3
        assert b_data["refresh_duration_ms"] < 1500.0
        good_ver = b_data["catalog_version"]

        # Concurrent fast cached refreshes preserve invariance
        with ThreadPoolExecutor(max_workers=3) as pool:
            futs = [pool.submit(client.post, "/internal/v1/catalog/refresh", headers=headers) for _ in range(3)]
            for fut in futs:
                rr = fut.result()
                assert rr.status_code == 200
                assert rr.json()["dynamic_count"] == 3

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
            (c["recording_id"], round(float(c["mode_compatibility_score"]), 8))
            for c in rec_after["recommendation"]["ranked_candidates"]
        ]
        assert scores_before == scores_after

        # Corrupt manifest preserves valid runtime on failed refresh
        store = DynamicFeatureStore(root)
        man = store.get_manifest()
        man["active_version"] = "dyn_nonexistent"
        store.manifest_path.write_text(json.dumps(man), encoding="utf-8")
        assert client.post("/internal/v1/catalog/refresh", headers=headers).status_code == 500
        info_ok = client.get("/internal/v1/engine/info", headers=headers).json()
        assert info_ok["catalog_version"] == good_ver

    assert _sha256(base_ac) == sha_before


def test_ood_dynamic_track_low_confidence_fallback() -> None:
    """Verifies fma_small:148 (indexed OOD dynamic track) triggers honest OOD fallback in Level 1."""
    settings = ServingSettings(base_dir=RESEARCH_ROOT, internal_token="cp4-ood-tok", env="test")
    headers = {"X-VYBE-Internal-Token": "cp4-ood-tok"}
    app = create_app(settings)
    with TestClient(app) as client:
        entry = client.get(
            "/internal/v1/catalog/recordings",
            params={"by_ids": "fma_small:148"},
            headers=headers,
        ).json()["items"][0]
        assert entry["ood_warning"] is True
        assert entry["reliability_tier"] == "low"

        resp = client.post(
            "/internal/v1/recommendations/query",
            headers=headers,
            json={
                "mode": "stay",
                "seed_recording_id": "fma_small:148",
                "requested_top_k": 5,
                "include_sequence": False,
            },
        )
        assert resp.status_code == 200
        rec = resp.json()["recommendation"]
        assert rec["fallback_status"] == "LEVEL_2_REDUCED_CONFIDENCE"
        assert "Reduced emotional prediction reliability" in rec["fallback_reason"]
        assert len(rec["ranked_candidates"]) == 5
