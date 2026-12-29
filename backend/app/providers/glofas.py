from __future__ import annotations

import asyncio
import math
from datetime import date, datetime, timezone
from typing import Any

import httpx

from app.core import settings

PROVIDER_NAME = "Open-Meteo Flood API / GloFAS"
ATTRIBUTION = (
    "Modelled daily river discharge from GloFAS via Open-Meteo. Approximate 5 km river-cell output; "
    "not a gauge observation, river stage, or local flood warning. Zero/missing values do not prove a local river is safe."
)


class RiverProviderUnavailable(RuntimeError):
    pass


async def fetch_river_discharge(latitude: float, longitude: float, *, endpoint_url: str | None = None,
                                api_key: str | None = None, auth_field: str | None = None) -> dict[str, Any]:
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "daily": "river_discharge",
        "past_days": settings.flood_api_past_days,
        "forecast_days": settings.flood_api_forecast_days,
        "timezone": "GMT",
    }
    if endpoint_url is None and api_key is None and settings.flood_api_key:
        api_key = settings.flood_api_key.get_secret_value()
    url = endpoint_url or settings.flood_api_url
    if api_key:
        url = url.replace("https://flood-api.", "https://customer-api.")
        params[auth_field or "apikey"] = api_key
    timeout = httpx.Timeout(settings.flood_api_timeout_seconds)
    last_error: Exception | None = None
    async with httpx.AsyncClient(
        timeout=timeout,
        headers={"User-Agent": settings.open_meteo_user_agent},
    ) as client:
        for attempt in range(3):
            try:
                response = await client.get(url, params=params)
                if response.status_code == 429 or response.status_code >= 500:
                    if attempt < 2:
                        retry_after = response.headers.get("retry-after", "")
                        delay = float(retry_after) if retry_after.isdigit() else 0.3 * (2 ** attempt)
                        await asyncio.sleep(min(delay, 4.0))
                        continue
                response.raise_for_status()
                payload = response.json()
                daily = payload.get("daily") if isinstance(payload, dict) else None
                dates = daily.get("time") if isinstance(daily, dict) else None
                discharges = daily.get("river_discharge") if isinstance(daily, dict) else None
                if not isinstance(dates, list) or not isinstance(discharges, list) or len(dates) != len(discharges):
                    raise RiverProviderUnavailable("Flood provider returned incomplete daily discharge data.")
                series = []
                for raw_date, raw_value in zip(dates, discharges):
                    try:
                        valid_date = date.fromisoformat(raw_date)
                    except (TypeError, ValueError) as error:
                        raise RiverProviderUnavailable("Flood provider returned an invalid daily date.") from error
                    if raw_value is None:
                        value = None
                    else:
                        try:
                            value = float(raw_value)
                        except (TypeError, ValueError) as error:
                            raise RiverProviderUnavailable("Flood provider returned an invalid discharge value.") from error
                        if not math.isfinite(value) or value < 0:
                            raise RiverProviderUnavailable("Flood provider returned an out-of-range discharge value.")
                    series.append({"valid_date": valid_date, "discharge_m3s": value})
                if not series:
                    raise RiverProviderUnavailable("Flood provider returned an empty daily discharge series.")
                return {
                    "provider": PROVIDER_NAME,
                    "product_kind": "modelled_river_discharge",
                    "model": "GloFAS v4 seamless via Open-Meteo Flood API",
                    "retrieved_at": datetime.now(timezone.utc),
                    "requested_coordinates": {"latitude": latitude, "longitude": longitude},
                    "model_coordinates": {"latitude": payload.get("latitude"), "longitude": payload.get("longitude")},
                    "timezone": payload.get("timezone", "GMT"),
                    "units": (payload.get("daily_units") or {}).get("river_discharge", "m³/s"),
                    "attribution": ATTRIBUTION,
                    "series": series,
                }
            except (httpx.HTTPError, ValueError) as error:
                last_error = error
                if attempt < 2:
                    await asyncio.sleep(0.3 * (2 ** attempt))
        raise RiverProviderUnavailable(
            f"Flood provider request failed after retries ({type(last_error).__name__ if last_error else 'unknown error'})."
        )
