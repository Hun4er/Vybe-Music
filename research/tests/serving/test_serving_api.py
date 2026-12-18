from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.serving.app import create_app
from src.serving.engine_loader import (
    classify_license_permissions,
    is_license_playable,
    load_engine_runtime,
)
from src.serving.settings import ServingSettings

RESEARCH_ROOT = Path(__file__).resolve().parents[2]
TEST_TOKEN = "test-internal-token-phase8-0001"


@pytest.fixture(scope="module")
def serving_client() -> TestClient:
    settings = ServingSettings(
        host="127.0.0.1",
        port=8099,
        env="test",
        internal_token=TEST_TOKEN,
        max_body_bytes=65536,
        base_dir=RESEARCH_ROOT,
    )
    runtime = load_engine_runtime(settings)
    app = create_app(settings, preloaded_runtime=runtime)
    return TestClient(app)


def _auth_headers() -> dict[str, str]:
    return {"X-VYBE-Internal-Token": TEST_TOKEN}


def test_health_and_engine_info(serving_client: TestClient) -> None:
    live = serving_client.get("/health/live")
    assert live.status_code == 200
    assert live.json()["status"] == "alive"

    ready = serving_client.get("/health/ready")
    assert ready.status_code == 200
    r_data = ready.json()
    assert r_data["ready"] is True
    assert r_data["baseline_count"] == 2802
    assert r_data["dynamic_count"] >= 0
    assert r_data["corpus_size"] == 2802 + r_data["dynamic_count"]
    assert r_data["playable_count"] == 2797 + r_data["dynamic_count"]
    assert r_data["restricted_count"] == 5

    # Auth required for internal endpoints
    unauth = serving_client.get("/internal/v1/engine/info")
    assert unauth.status_code == 401

    wrong = serving_client.get(
        "/internal/v1/engine/info",
        headers={"X-VYBE-Internal-Token": "wrong-token"},
    )
    assert wrong.status_code == 401

    info = serving_client.get("/internal/v1/engine/info", headers=_auth_headers())
    assert info.status_code == 200
    body = info.json()
    assert body["baseline_count"] == 2802
    assert body["corpus_size"] == 2802 + body["dynamic_count"]
    assert body["playable_count"] == 2797 + body["dynamic_count"]
    assert body["restricted_count"] == 5
    assert body["allow_dynamic_valence"] is False
    assert set(body["supported_modes"]) == {"stay", "deeper"}


def test_license_classification_excludes_sampling_plus() -> None:
    assert is_license_playable("CC BY-NC (inherited FMA/Jamendo/MedleyDB CC works)", "deam") is True
    assert is_license_playable("Public Domain Mark 1.0", "fma_small") is True
    assert is_license_playable("Sampling Plus", "fma_small") is False
    assert is_license_playable("Noncommercial Sampling Plus", "fma_small") is False
    assert is_license_playable(None) is False
    assert is_license_playable("") is False
    assert is_license_playable("All Rights Reserved", "fma_small") is False
    assert is_license_playable("Unknown License", "fma_small") is False

    deam_perms = classify_license_permissions(
        "CC BY-NC (inherited FMA/Jamendo/MedleyDB CC works)",
        "deam",
        artists=["Test Artist"],
        title="Test Track",
    )
    assert deam_perms["local_research_playable"] is True
    assert deam_perms["public_streaming_policy"] == "local_research_only"
    assert deam_perms["noncommercial_only"] is True
    assert deam_perms["requires_attribution"] is True
    assert "Test Artist" in (deam_perms["attribution_text"] or "")

    pd_perms = classify_license_permissions("Public Domain Mark 1.0", "fma_small")
    assert pd_perms["local_research_playable"] is True
    assert pd_perms["public_streaming_policy"] == "public_commercial_open"
    assert pd_perms["requires_attribution"] is False

    by_nd = classify_license_permissions("Attribution-NoDerivatives 4.0 International", "fma_small")
    assert by_nd["public_streaming_policy"] == "public_commercial_with_attribution"
    assert by_nd["no_derivatives"] is True
    assert by_nd["noncommercial_only"] is False

    nc_sa = classify_license_permissions("Attribution-NonCommercial-ShareAlike", "fma_small")
    assert nc_sa["public_streaming_policy"] == "public_noncommercial_with_attribution"
    assert nc_sa["noncommercial_only"] is True
    assert nc_sa["share_alike"] is True

    unknown = classify_license_permissions("Proprietary Custom License", "fma_small")
    assert unknown["local_research_playable"] is False
    assert unknown["public_streaming_policy"] == "unknown"
    assert unknown["eligibility_status"] == "verification_required"


def test_license_summary_counts_match_audited_corpus(serving_client: TestClient) -> None:
    ready = serving_client.get("/health/ready").json()
    dyn = int(ready["dynamic_count"])
    summary = ready["license_summary"]
    assert summary["local_research_playable_count"] == 2797 + dyn
    assert summary["public_commercial_count"] + summary["public_noncommercial_count"] == 995 + dyn
    assert summary["local_research_only_count"] == 1802
    assert summary["restricted_count"] == 5
    assert summary["unknown_count"] == 0


def test_oversized_payload_rejected(serving_client: TestClient) -> None:
    big_payload = {"recording_ids": ["deam:2"] * 12000}
    resp = serving_client.post(
        "/internal/v1/recordings/validate",
        json=big_payload,
        headers=_auth_headers(),
    )
    assert resp.status_code == 413


def test_validate_and_catalog_excludes_restricted_tracks_when_playable_only(
    serving_client: TestClient,
) -> None:
    dyn = int(serving_client.get("/health/ready").json()["dynamic_count"])
    cat = serving_client.get(
        "/internal/v1/catalog/recordings",
        params={"playable_only": True, "limit": 10},
        headers=_auth_headers(),
    )
    assert cat.status_code == 200
    cat_body = cat.json()
    assert cat_body["total"] == 2797 + dyn
    assert len(cat_body["items"]) == 10
    assert all(item["playback_eligibility"] == "playable" for item in cat_body["items"])

    all_cat = serving_client.get(
        "/internal/v1/catalog/recordings",
        params={"playable_only": False, "q": "fma_small:", "limit": 100},
        headers=_auth_headers(),
    )
    assert all_cat.status_code == 200
    assert all_cat.json()["restricted_count"] == 5

    val = serving_client.post(
        "/internal/v1/recordings/validate",
        json={"recording_ids": ["deam:2", "youtube:dQw4w9WgXcQ"]},
        headers=_auth_headers(),
    )
    assert val.status_code == 200
    recs = val.json()["recordings"]
    assert recs["deam:2"]["supported"] is True
    assert recs["deam:2"]["playback_eligibility"] == "playable"
    assert recs["youtube:dQw4w9WgXcQ"]["supported"] is False
    assert recs["youtube:dQw4w9WgXcQ"]["mapping_status"] == "unsupported"


def test_session_lifecycle_stay_deeper_read_only_and_once_per_occurrence(
    serving_client: TestClient,
) -> None:
    # 1. Unsupported seed fails cleanly with 422
    bad_init = serving_client.post(
        "/internal/v1/session/initialize",
        json={"seed_recording_id": "youtube:dQw4w9WgXcQ", "mode": "stay"},
        headers=_auth_headers(),
    )
    assert bad_init.status_code == 422

    # 2. Initialize Stay session
    init_resp = serving_client.post(
        "/internal/v1/session/initialize",
        json={"seed_recording_id": "deam:2", "mode": "stay", "session_id": "srv-test-1"},
        headers=_auth_headers(),
    )
    assert init_resp.status_code == 200
    state = init_resp.json()
    assert state["state_revision"] == 0
    assert state["selected_mode"] == "stay"

    # 3. Query Stay recommendations (read-only; state_revision stays 0)
    stay_q = serving_client.post(
        "/internal/v1/recommendations/query",
        json={
            "mode": "stay",
            "seed_recording_id": "deam:2",
            "session_state": state,
            "requested_top_k": 5,
            "planning_horizon": 3,
            "playable_only": True,
        },
        headers=_auth_headers(),
    )
    assert stay_q.status_code == 200
    stay_data = stay_q.json()
    stay_rec = stay_data["recommendation"]
    assert stay_rec["state_revision"] == 0
    assert len(stay_rec["ranked_candidates"]) == 5
    first_id = stay_rec["ranked_candidates"][0]["recording_id"]
    assert stay_data["candidate_catalog"][first_id]["playback_eligibility"] == "playable"

    # 4. Change mode to Deeper (default acoustic_immersion -> preserves original anchor)
    chg = serving_client.post(
        "/internal/v1/session/change-mode",
        json={
            "session_state": state,
            "event_id": "ev-mode-1",
            "expected_state_revision": 0,
            "new_mode": "deeper",
            "new_direction": "calmer",
            "new_strength": "moderate",
        },
        headers=_auth_headers(),
    )
    assert chg.status_code == 200
    deeper_state = chg.json()
    assert deeper_state["state_revision"] == 1
    assert deeper_state["selected_mode"] == "deeper"
    assert deeper_state["progression_direction"] == "calmer"
    assert deeper_state["original_anchor"]["seed_recording_id"] == "deam:2"

    # 5. Query Deeper recommendations (read-only; state_revision remains 1)
    deep_q = serving_client.post(
        "/internal/v1/recommendations/query",
        json={
            "mode": "deeper",
            "seed_recording_id": "deam:2",
            "progression_direction": "calmer",
            "session_state": deeper_state,
            "requested_top_k": 5,
            "planning_horizon": 3,
        },
        headers=_auth_headers(),
    )
    assert deep_q.status_code == 200
    deep_rec = deep_q.json()["recommendation"]
    assert deep_rec["state_revision"] == 1
    cand_id = deep_rec["ranked_candidates"][0]["recording_id"]

    # 6. Sequence planning works directly
    seq = serving_client.post(
        "/internal/v1/recommendations/sequence",
        json={
            "mode": "deeper",
            "seed_recording_id": "deam:2",
            "progression_direction": "calmer",
            "horizon": 3,
            "planner": "greedy",
            "session_state": deeper_state,
        },
        headers=_auth_headers(),
    )
    assert seq.status_code == 200
    assert len(seq.json()["proposed_sequence"]["steps"]) == 3

    # 7. Queue recommendation does NOT advance progression
    q_ev = serving_client.post(
        "/internal/v1/session/advance",
        json={
            "session_state": deeper_state,
            "event": {
                "event_id": "ev-q-1",
                "session_id": "srv-test-1",
                "expected_state_revision": 1,
                "event_type": "queue_recommendation",
                "recording_id": cand_id,
                "simulated": False,
            },
        },
        headers=_auth_headers(),
    )
    assert q_ev.status_code == 200
    s2 = q_ev.json()
    assert s2["state_revision"] == 2
    assert s2["progression_step_count"] == 0

    # 8. Playback started does NOT advance progression
    play_ev = serving_client.post(
        "/internal/v1/session/advance",
        json={
            "session_state": s2,
            "event": {
                "event_id": "ev-play-1",
                "session_id": "srv-test-1",
                "expected_state_revision": 2,
                "event_type": "simulated_playback_started",
                "recording_id": cand_id,
                "playback_occurrence_id": "occ-live-1",
                "simulated": False,
            },
        },
        headers=_auth_headers(),
    )
    assert play_ev.status_code == 200
    s3 = play_ev.json()
    assert s3["progression_step_count"] == 0

    # 9. Playback completed advances progression ONCE for occ-live-1
    comp_ev = serving_client.post(
        "/internal/v1/session/advance",
        json={
            "session_state": s3,
            "event": {
                "event_id": "ev-comp-1",
                "session_id": "srv-test-1",
                "expected_state_revision": 3,
                "event_type": "simulated_playback_completed",
                "recording_id": cand_id,
                "playback_occurrence_id": "occ-live-1",
                "advance_progression": True,
                "simulated": False,
            },
        },
        headers=_auth_headers(),
    )
    assert comp_ev.status_code == 200
    s4 = comp_ev.json()
    assert s4["progression_step_count"] == 1
    assert "occ-live-1" in s4["advanced_occurrence_ids"]

    # 10. Different event_id for the SAME playback_occurrence_id MUST NOT advance progression again
    dup_comp = serving_client.post(
        "/internal/v1/session/advance",
        json={
            "session_state": s4,
            "event": {
                "event_id": "ev-comp-dup-2",
                "session_id": "srv-test-1",
                "expected_state_revision": 4,
                "event_type": "simulated_playback_completed",
                "recording_id": cand_id,
                "playback_occurrence_id": "occ-live-1",
                "advance_progression": True,
                "simulated": False,
            },
        },
        headers=_auth_headers(),
    )
    assert dup_comp.status_code == 200
    s5 = dup_comp.json()
    assert s5["progression_step_count"] == 1
    assert s5["fallback_status"] == "progression_already_advanced_for_occurrence"

    # 11. Stale revision returns 409 conflict
    stale = serving_client.post(
        "/internal/v1/session/advance",
        json={
            "session_state": s5,
            "event": {
                "event_id": "ev-stale",
                "session_id": "srv-test-1",
                "expected_state_revision": 1,
                "event_type": "skip",
                "recording_id": cand_id,
                "simulated": False,
            },
        },
        headers=_auth_headers(),
    )
    assert stale.status_code == 409

    # 12. Production mode disables OpenAPI docs
    prod_settings = ServingSettings(
        env="production",
        internal_token="prod-secret-token-value-1234567890",
        base_dir=RESEARCH_ROOT,
    )
    prod_app = create_app(prod_settings, preloaded_runtime=serving_client.app.state.runtime)
    prod_client = TestClient(prod_app)
    assert prod_client.get("/docs").status_code == 404
    assert prod_client.get("/openapi.json").status_code == 404
