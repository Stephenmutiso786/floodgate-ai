from __future__ import annotations

import json
from pathlib import Path


_DATA_PATH = Path(__file__).with_name("data") / "kenya_county_points.json"
KENYA_COUNTY_POINTS: list[dict[str, str | float]] = json.loads(_DATA_PATH.read_text(encoding="utf-8"))

if len(KENYA_COUNTY_POINTS) != 47 or len({item["county"] for item in KENYA_COUNTY_POINTS}) != 47:
    raise RuntimeError("Kenya county forecast points must contain 47 unique counties.")
