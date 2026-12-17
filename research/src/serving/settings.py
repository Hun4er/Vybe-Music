from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


DEV_DEFAULT_INTERNAL_TOKEN = "vybe-dev-internal-token-change-in-production"


def apply_thread_caps() -> None:
    """Cap BLAS/OpenMP numerical worker threads prior to heavy imports."""
    for env_key in (
        "OMP_NUM_THREADS",
        "OPENBLAS_NUM_THREADS",
        "MKL_NUM_THREADS",
        "NUMEXPR_NUM_THREADS",
        "VECLIB_MAXIMUM_THREADS",
        "NUMBA_NUM_THREADS",
    ):
        os.environ.setdefault(env_key, "1")


class ServingSettings(BaseModel):
    host: str = Field(default="127.0.0.1")
    port: int = Field(default=8001, ge=1, le=65535)
    env: Literal["development", "test", "production"] = "development"
    internal_token: str = Field(default=DEV_DEFAULT_INTERNAL_TOKEN)
    max_body_bytes: int = Field(default=262144, ge=4096, le=2097152)
    base_dir: Path = Field(
        default_factory=lambda: Path(__file__).resolve().parents[2]
    )
    workers: int = Field(default=1, ge=1, le=1)
    max_memory_gb: float = Field(default=4.0, gt=0.5)
    min_available_system_memory_gb: float = Field(default=2.0, gt=0.25)

    @classmethod
    def from_env(cls) -> "ServingSettings":
        env_mode = os.environ.get("VYBE_REC_ENV", "development").strip().lower()
        if env_mode not in ("development", "test", "production"):
            env_mode = "development"
        token = os.environ.get("VYBE_REC_INTERNAL_TOKEN", "").strip()
        if not token:
            if env_mode == "production":
                raise RuntimeError(
                    "VYBE_REC_INTERNAL_TOKEN is required when VYBE_REC_ENV=production."
                )
            token = DEV_DEFAULT_INTERNAL_TOKEN
        base_raw = os.environ.get("VYBE_REC_BASE_DIR", "").strip()
        base_dir = (
            Path(base_raw).resolve()
            if base_raw
            else Path(__file__).resolve().parents[2]
        )
        return cls(
            host=os.environ.get("VYBE_REC_HOST", "127.0.0.1").strip() or "127.0.0.1",
            port=int(os.environ.get("VYBE_REC_PORT", "8001")),
            env=env_mode,  # type: ignore[arg-type]
            internal_token=token,
            max_body_bytes=int(os.environ.get("VYBE_REC_MAX_BODY_BYTES", "262144")),
            base_dir=base_dir,
            workers=1,
        )


@lru_cache(maxsize=1)
def get_settings() -> ServingSettings:
    return ServingSettings.from_env()
