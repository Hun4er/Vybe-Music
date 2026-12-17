from __future__ import annotations

from src.serving.settings import apply_thread_caps

apply_thread_caps()

import uvicorn

from src.serving.settings import ServingSettings


def main() -> None:
    settings = ServingSettings.from_env()
    uvicorn.run(
        "src.serving.app:app",
        host=settings.host,
        port=settings.port,
        workers=1,
        log_level="info",
    )


if __name__ == "__main__":
    main()
