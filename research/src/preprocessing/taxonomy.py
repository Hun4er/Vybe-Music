from __future__ import annotations

from typing import Any


def map_source_moods(
    dataset_id: str,
    source_tags: list[str],
    taxonomy_cfg: dict[str, Any],
) -> tuple[list[str], list[str]]:
    """
    Map source dataset mood/theme tags to VYBE's provisional multi-label taxonomy.
    Preserves unmapped tags separately for manual review.
    """
    allowed_moods = set(taxonomy_cfg.get("vybe_moods") or [])
    mappings = (taxonomy_cfg.get("source_mappings") or {}).get(dataset_id) or {}

    vybe_moods: list[str] = []
    seen_vybe: set[str] = set()
    unmapped: list[str] = []
    seen_unmapped: set[str] = set()

    for raw_tag in source_tags:
        clean = str(raw_tag).strip().lower()
        if not clean:
            continue
        if clean.startswith("mood/theme---"):
            clean = clean.split("mood/theme---", 1)[1].strip()
        if clean in mappings:
            mapped_list = mappings.get(clean) or []
            for mood in mapped_list:
                if mood in allowed_moods and mood not in seen_vybe:
                    seen_vybe.add(mood)
                    vybe_moods.append(mood)
        elif clean in allowed_moods:
            if clean not in seen_vybe:
                seen_vybe.add(clean)
                vybe_moods.append(clean)
        else:
            if clean not in seen_unmapped:
                seen_unmapped.add(clean)
                unmapped.append(clean)

    return vybe_moods, unmapped
