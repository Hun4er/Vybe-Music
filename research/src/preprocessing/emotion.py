from __future__ import annotations

import math

SCALE_RANGES: dict[str, tuple[float, float]] = {
    "1_to_9": (1.0, 9.0),
    "-1_to_1": (-1.0, 1.0),
    "0_to_1": (0.0, 1.0),
    "-10_to_10": (-10.0, 10.0),
}


def normalize_affect_value(
    raw_value: float | str | None,
    scale_name: str,
) -> float | None:
    """
    Normalize valence/arousal/dominance to [-1.0, 1.0] ONLY after verifying
    the declared scale range. Missing stays None (never treated as 0.0 neutral).
    """
    if raw_value is None:
        return None
    if isinstance(raw_value, str):
        stripped = raw_value.strip()
        if not stripped or stripped.lower() in {"nan", "na", "null", "none"}:
            return None
        try:
            numeric = float(stripped)
        except ValueError as exc:
            raise ValueError(f"Non-numeric affect value: {raw_value!r}") from exc
    else:
        numeric = float(raw_value)

    if math.isnan(numeric) or math.isinf(numeric):
        raise ValueError(f"Non-finite affect value: {raw_value!r}")

    if scale_name not in SCALE_RANGES:
        raise ValueError(f"Unsupported annotation scale: {scale_name!r}")

    low, high = SCALE_RANGES[scale_name]
    if numeric < low - 1e-6 or numeric > high + 1e-6:
        raise ValueError(
            f"Affect value {numeric} outside declared range [{low}, {high}] for {scale_name}"
        )

    clamped = max(low, min(high, numeric))
    if scale_name == "-1_to_1":
        return round(clamped, 6)
    normalized = ((clamped - low) / (high - low)) * 2.0 - 1.0
    return round(normalized, 6)
