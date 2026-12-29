from __future__ import annotations

import hashlib
import json
import time
from threading import Lock
from typing import Any

import httpx
from fastapi import HTTPException

from app.core import settings

ATTRIBUTION = "Location search data © OpenStreetMap contributors (ODbL)."
_local_lock = Lock()
_last_local_request = 0.0
_redis = None


def _normalise_results(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, list):
        raise ValueError("Geocoder returned an invalid result list.")
    results = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        try:
            latitude = float(item["lat"])
            longitude = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            continue
        address = item.get("address") if isinstance(item.get("address"), dict) else {}
        results.append({
            "display_name": str(item.get("display_name", ""))[:500],
            "latitude": latitude,
            "longitude": longitude,
            "country_code": str(address.get("country_code", ""))[:2].upper(),
            "county": address.get("county") or address.get("state_district") or address.get("state"),
            "sub_county": address.get("municipality") or address.get("county"),
            "locality": address.get("city") or address.get("town") or address.get("village") or address.get("suburb"),
            "attribution": ATTRIBUTION,
        })
    return results


async def _cache_get(key: str) -> list[dict[str, Any]] | None:
    if not settings.redis_url:
        return None
    global _redis
    if _redis is None:
        from redis.asyncio import Redis
        _redis = Redis.from_url(settings.redis_url, decode_responses=True)
    try:
        raw = await _redis.get(key)
        return json.loads(raw) if raw else None
    except Exception:
        if settings.app_env.lower() == "production":
            raise HTTPException(status_code=503, detail="Location search cache is temporarily unavailable.")
        return None


async def _cache_set(key: str, value: list[dict[str, Any]]) -> None:
    if not settings.redis_url:
        return
    try:
        await _redis.set(key, json.dumps(value), ex=21600)
    except Exception:
        if settings.app_env.lower() == "production":
            raise HTTPException(status_code=503, detail="Location search cache is temporarily unavailable.")


async def _throttle_global() -> None:
    """Enforce one uncached search per second across application workers."""
    if settings.redis_url:
        global _redis
        if _redis is None:
            from redis.asyncio import Redis
            _redis = Redis.from_url(settings.redis_url, decode_responses=True)
        try:
            granted = await _redis.set("geocoder:nominatim:global-window", "1", nx=True, ex=2)
        except Exception:
            if settings.app_env.lower() == "production":
                raise HTTPException(status_code=503, detail="Location search protection is temporarily unavailable.")
            granted = True
        if not granted:
            raise HTTPException(status_code=429, detail="Location search is rate limited. Wait one second and submit again.", headers={"Retry-After": "1"})
        return
    global _last_local_request
    with _local_lock:
        now = time.monotonic()
        if now - _last_local_request < 1:
            raise HTTPException(status_code=429, detail="Location search is rate limited. Wait one second and submit again.", headers={"Retry-After": "1"})
        _last_local_request = now


async def search_locations(query: str, limit: int = 5) -> list[dict[str, Any]]:
    if settings.geocoder_provider.lower() != "nominatim":
        raise HTTPException(status_code=503, detail="Location text search is not configured. Select a point on the map or enter coordinates.")
    if not settings.geocoder_user_agent:
        raise HTTPException(status_code=503, detail="Location search provider is missing its required application contact configuration.")

    cache_key = "geocoder:search:" + hashlib.sha256(query.strip().casefold().encode()).hexdigest()
    cached = await _cache_get(cache_key)
    if cached is not None:
        return cached[:limit]

    await _throttle_global()
    base_url = settings.geocoder_base_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8.0), headers={"User-Agent": settings.geocoder_user_agent}) as client:
            response = await client.get(f"{base_url}/search", params={
                "q": query,
                "format": "jsonv2",
                "addressdetails": 1,
                "limit": limit,
                "countrycodes": "ke",
            })
            response.raise_for_status()
            results = _normalise_results(response.json())
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=502, detail="Location search provider is unavailable or returned invalid data.")

    await _cache_set(cache_key, results)
    return results
