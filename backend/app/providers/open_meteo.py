from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any

import httpx

from app.core import settings

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
PROVIDER_NAME = "Open-Meteo"
ATTRIBUTION = "Weather forecast model output from Open-Meteo; not a local station measurement. Data attribution: Open-Meteo (CC BY 4.0)."


class ProviderUnavailable(RuntimeError):
    pass


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


async def fetch_forecast(latitude: float, longitude: float, *, endpoint_url: str | None = None) -> dict[str, Any]:
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "current": ",".join([
            "temperature_2m", "relative_humidity_2m", "apparent_temperature", "precipitation",
            "rain", "showers", "weather_code", "cloud_cover", "wind_speed_10m", "surface_pressure",
        ]),
        "hourly": ",".join([
            "precipitation", "precipitation_probability", "temperature_2m", "relative_humidity_2m", "wind_speed_10m",
        ]),
        "daily": ",".join(["precipitation_sum", "precipitation_probability_max", "temperature_2m_max", "temperature_2m_min"]),
        "forecast_days": 5,
        "timezone": "UTC",
    }
    timeout = httpx.Timeout(settings.open_meteo_timeout_seconds)
    last_error: Exception | None = None
    async with httpx.AsyncClient(timeout=timeout, headers={"User-Agent": settings.open_meteo_user_agent}) as client:
        for attempt in range(3):
            try:
                response = await client.get(endpoint_url or FORECAST_URL, params=params)
                if response.status_code == 429 or response.status_code >= 500:
                    if attempt < 2:
                        retry_after = response.headers.get("retry-after")
                        delay = min(float(retry_after), 3.0) if retry_after and retry_after.isdigit() else 0.25 * (2 ** attempt)
                        await asyncio.sleep(delay)
                        continue
                response.raise_for_status()
                data = response.json()
                if not isinstance(data.get("current"), dict) or not isinstance(data.get("hourly"), dict):
                    raise ProviderUnavailable("Weather provider returned an incomplete response.")
                hourly = data["hourly"]
                times = hourly.get("time", [])
                hourly_rows = []
                for index, raw_time in enumerate(times):
                    item: dict[str, Any] = {"valid_at": _parse_time(raw_time)}
                    for source, target in [
                        ("precipitation", "precipitation_mm"),
                        ("precipitation_probability", "precipitation_probability"),
                        ("temperature_2m", "temperature_c"),
                        ("relative_humidity_2m", "relative_humidity_pct"),
                        ("wind_speed_10m", "wind_speed_kmh"),
                    ]:
                        values = hourly.get(source, [])
                        item[target] = values[index] if index < len(values) else None
                    hourly_rows.append(item)
                now = datetime.now(timezone.utc)
                return {
                    "provider": PROVIDER_NAME,
                    "product_kind": "forecast_model",
                    "retrieved_at": now,
                    "valid_at": _parse_time(data["current"].get("time")),
                    "attribution": ATTRIBUTION,
                    "model_metadata": {
                        "latitude": data.get("latitude"), "longitude": data.get("longitude"),
                        "elevation_m": data.get("elevation"), "timezone": data.get("timezone"),
                        "current_units": data.get("current_units", {}),
                        "hourly_units": data.get("hourly_units", {}),
                        "daily": data.get("daily", {}),
                    },
                    "current": data["current"],
                    "hourly": hourly_rows,
                }
            except (httpx.HTTPError, ValueError) as error:
                last_error = error
                if attempt < 2:
                    await asyncio.sleep(0.25 * (2 ** attempt))
        raise ProviderUnavailable(f"Open-Meteo request failed after retries ({type(last_error).__name__ if last_error else 'unknown error'}).")
