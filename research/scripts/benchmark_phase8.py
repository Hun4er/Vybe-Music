from __future__ import annotations

import json
import os
import statistics
import time
from pathlib import Path
from typing import Any

import psutil
from fastapi.testclient import TestClient

from src.serving.app import create_app
from src.serving.engine_loader import load_engine_runtime
from src.serving.settings import ServingSettings

RESEARCH_ROOT = Path(__file__).resolve().parents[1]
TOKEN = "benchmark-internal-token-phase8"


def _p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, int(0.95 * len(ordered)))
    return round(ordered[idx], 3)


def main() -> None:
    settings = ServingSettings(
        host="127.0.0.1",
        port=8098,
        env="test",
        internal_token=TOKEN,
        base_dir=RESEARCH_ROOT,
    )
    t0 = time.perf_counter()
    runtime = load_engine_runtime(settings)
    cold_start_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    app = create_app(settings, preloaded_runtime=runtime)
    client = TestClient(app)
    headers = {"X-VYBE-Internal-Token": TOKEN}

    proc = psutil.Process(os.getpid())
    baseline_rss_mb = round(proc.memory_info().rss / (1024 * 1024), 2)

    init_res = client.post(
        "/internal/v1/session/initialize",
        json={"seed_recording_id": "deam:2", "mode": "stay", "session_id": "bench-1"},
        headers=headers,
    ).json()

    stay_latencies: list[float] = []
    deeper_latencies: list[float] = []
    seq_latencies: list[float] = []

    for _ in range(15):
        t_q = time.perf_counter()
        r = client.post(
            "/internal/v1/recommendations/query",
            json={
                "mode": "stay",
                "seed_recording_id": "deam:2",
                "session_state": init_res,
                "requested_top_k": 10,
                "planning_horizon": 3,
                "include_sequence": False,
            },
            headers=headers,
        )
        assert r.status_code == 200
        stay_latencies.append((time.perf_counter() - t_q) * 1000.0)

        t_d = time.perf_counter()
        rd = client.post(
            "/internal/v1/recommendations/query",
            json={
                "mode": "deeper",
                "seed_recording_id": "deam:2",
                "progression_direction": "calmer",
                "requested_top_k": 10,
                "planning_horizon": 3,
                "include_sequence": False,
            },
            headers=headers,
        )
        assert rd.status_code == 200
        deeper_latencies.append((time.perf_counter() - t_d) * 1000.0)

    for _ in range(5):
        t_s = time.perf_counter()
        rs = client.post(
            "/internal/v1/recommendations/query",
            json={
                "mode": "deeper",
                "seed_recording_id": "deam:2",
                "progression_direction": "acoustic_immersion",
                "requested_top_k": 10,
                "planning_horizon": 3,
                "include_sequence": True,
            },
            headers=headers,
        )
        assert rs.status_code == 200
        seq_latencies.append((time.perf_counter() - t_s) * 1000.0)

    peak_rss_mb = round(proc.memory_info().rss / (1024 * 1024), 2)
    avail_gb = round(psutil.virtual_memory().available / (1024 ** 3), 3)

    summary: dict[str, Any] = {
        "cold_start_ms": cold_start_ms,
        "corpus_size": len(runtime.catalog_list),
        "playable_count": len(runtime.playable_ids),
        "restricted_count": runtime.restricted_count,
        "python_stay_query_mean_ms": round(statistics.mean(stay_latencies), 3),
        "python_stay_query_p95_ms": _p95(stay_latencies),
        "python_deeper_query_mean_ms": round(statistics.mean(deeper_latencies), 3),
        "python_deeper_query_p95_ms": _p95(deeper_latencies),
        "python_query_with_3step_sequence_mean_ms": round(statistics.mean(seq_latencies), 3),
        "python_query_with_3step_sequence_p95_ms": _p95(seq_latencies),
        "serving_baseline_rss_mb": baseline_rss_mb,
        "serving_peak_rss_mb": peak_rss_mb,
        "system_available_ram_gb": avail_gb,
        "workers": 1,
    }
    out_path = RESEARCH_ROOT / "data" / "recommendations" / "phase8_benchmarks.json"
    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
