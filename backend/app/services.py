from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

def baseline_screen(rainfall_mm: float, river_level_m: float | None):
    # Transparent demonstration heuristic only. Not a validated flood forecast.
    score = min(55, round(rainfall_mm * 0.55))
    if river_level_m is not None:
        score += min(45, round(river_level_m * 9))
    score = min(100, score)
    level = "CRITICAL" if score >= 80 else "HIGH" if score >= 60 else "MODERATE" if score >= 30 else "LOW"
    return score, level

@dataclass
class ProviderResult:
    provider: str
    dataset: str
    observed_at: datetime | None
    retrieved_at: datetime
    units: str | None
    data: dict[str, Any]
    limitations: list[str]

class WeatherProvider(Protocol):
    async def current_conditions(self, latitude: float, longitude: float) -> ProviderResult: ...

class SatelliteProvider(Protocol):
    async def vegetation_summary(self, latitude: float, longitude: float, start_date: str, end_date: str) -> ProviderResult: ...
    async def flood_extent(self, latitude: float, longitude: float, start_date: str, end_date: str) -> ProviderResult: ...

# Real provider adapters must be added with credentials, attribution, caching,
# retries, quality flags and observed/retrieved timestamps. No fake feeds.
