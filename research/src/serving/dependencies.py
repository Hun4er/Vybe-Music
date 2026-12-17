from __future__ import annotations

import hmac
from fastapi import Header, HTTPException, Request, status

from src.serving.engine_loader import EngineRuntimeState


def get_runtime(request: Request) -> EngineRuntimeState:
    runtime: EngineRuntimeState | None = getattr(request.app.state, "runtime", None)
    if runtime is None or not runtime.ready or runtime.engine is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "RECOMMENDATION_ENGINE_NOT_READY",
                "message": "Recommendation engine is initializing or unavailable.",
            },
        )
    return runtime


def verify_internal_token(
    request: Request,
    x_vybe_internal_token: str | None = Header(default=None, alias="X-VYBE-Internal-Token"),
) -> None:
    runtime: EngineRuntimeState | None = getattr(request.app.state, "runtime", None)
    expected = (
        runtime.settings.internal_token
        if runtime is not None
        else request.app.state.settings.internal_token
    )
    if not x_vybe_internal_token or not hmac.compare_digest(
        x_vybe_internal_token, expected
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "UNAUTHORIZED_INTERNAL_CALL",
                "message": "Missing or invalid internal authentication token.",
            },
        )
