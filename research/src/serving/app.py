from __future__ import annotations

from src.serving.settings import apply_thread_caps

apply_thread_caps()

import os
import threading
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from src.serving.engine_loader import EngineRuntimeState, load_engine_runtime
from src.serving.routes import internal_router
from src.serving.settings import ServingSettings, get_settings


def create_app(
    settings: ServingSettings | None = None,
    *,
    preloaded_runtime: EngineRuntimeState | None = None,
) -> FastAPI:
    resolved_settings = settings or get_settings()
    is_prod = resolved_settings.env == "production"

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        if preloaded_runtime is not None:
            app_instance.state.runtime = preloaded_runtime
        else:
            app_instance.state.runtime = load_engine_runtime(resolved_settings)
        yield

    app = FastAPI(
        title="VYBE Recommendation Service (Internal)",
        version="0.8.0",
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.runtime = preloaded_runtime
    app.state.refresh_lock = threading.Lock()
    app.state.dynamic_extractor = None

    @app.middleware("http")
    async def enforce_body_size_and_correlation(request: Request, call_next: Any):
        max_bytes = resolved_settings.max_body_bytes
        content_len = request.headers.get("content-length")
        if content_len:
            try:
                if int(content_len) > max_bytes:
                    return JSONResponse(
                        status_code=413,
                        content={
                            "detail": {
                                "code": "PAYLOAD_TOO_LARGE",
                                "message": f"Request body exceeds {max_bytes} byte internal limit.",
                            }
                        },
                    )
            except ValueError:
                pass
        if request.method in ("POST", "PUT", "PATCH"):
            raw_body = await request.body()
            if len(raw_body) > max_bytes:
                return JSONResponse(
                    status_code=413,
                    content={
                        "detail": {
                            "code": "PAYLOAD_TOO_LARGE",
                            "message": f"Request body exceeds {max_bytes} byte internal limit.",
                        }
                    },
                )
        response = await call_next(request)
        corr = request.headers.get("x-correlation-id")
        if corr:
            response.headers["X-Correlation-Id"] = corr
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/health/live")
    def health_live() -> dict[str, Any]:
        rt: EngineRuntimeState | None = getattr(app.state, "runtime", None)
        uptime = (
            round(time.monotonic() - rt.started_at_monotonic, 2)
            if rt is not None
            else 0.0
        )
        return {"status": "alive", "pid": os.getpid(), "uptime_seconds": uptime}

    @app.get("/health/ready")
    def health_ready() -> JSONResponse:
        rt: EngineRuntimeState | None = getattr(app.state, "runtime", None)
        if rt is None or not rt.ready or rt.engine is None:
            return JSONResponse(
                status_code=503,
                content={
                    "status": "starting",
                    "ready": False,
                    "engine_loaded": False,
                    "error": rt.error if rt else "Runtime not initialized",
                },
            )
        rss_mb, avail_gb = rt.memory_snapshot()
        return JSONResponse(
            status_code=200,
            content={
                "status": "ready",
                "ready": True,
                "engine_loaded": True,
                "catalog_version": rt.catalog_version,
                "baseline_count": rt.baseline_count,
                "dynamic_count": rt.dynamic_count,
                "corpus_size": len(rt.engine.repo.track_ids),
                "playable_count": len(rt.playable_ids),
                "restricted_count": rt.restricted_count,
                "unavailable_count": rt.unavailable_count,
                "license_summary": rt.license_summary,
                "rss_mb": rss_mb,
                "available_ram_gb": avail_gb,
                "load_duration_ms": rt.load_duration_ms,
            },
        )

    app.include_router(internal_router)
    return app


app = create_app()
