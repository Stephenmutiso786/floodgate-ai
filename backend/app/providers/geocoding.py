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


async def _cache_get(key: str) -> Any | None:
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


async def _cache_set(key: str, value: Any) -> None:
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


async def reverse_location(latitude: float, longitude: float) -> dict[str, Any]:
    """Resolve a selected GPS/map point into human-readable OSM address fields."""
    provider = settings.geocoder_provider.lower()
    user_agent = settings.geocoder_user_agent
    # Local development works without extra setup. Production still requires an
    # operator supplied, identifying User-Agent and the explicit provider setting.
    if provider == "none" and settings.app_env.lower() != "production":
        provider = "nominatim"
        user_agent = user_agent or "FLOOD-GATE/1.0 (development reverse geocoding)"
    if provider != "nominatim":
        raise HTTPException(status_code=503, detail="Reverse location lookup is not configured.")
    if not user_agent:
        raise HTTPException(status_code=503, detail="Location provider is missing its application contact configuration.")
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        raise HTTPException(status_code=422, detail="Location coordinates are outside valid bounds.")

    rounded_latitude = round(latitude, 5)
    rounded_longitude = round(longitude, 5)
    cache_key = "geocoder:reverse:" + hashlib.sha256(
        f"{rounded_latitude:.5f},{rounded_longitude:.5f}".encode()
    ).hexdigest()
    cached = await _cache_get(cache_key)
    if isinstance(cached, dict):
        return cached

    await _throttle_global()
    base_url = settings.geocoder_base_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8.0), headers={"User-Agent": user_agent}) as client:
            response = await client.get(f"{base_url}/reverse", params={
                "lat": latitude,
                "lon": longitude,
                "format": "jsonv2",
                "addressdetails": 1,
                "zoom": 14,
            })
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPStatusError as error:
        if error.response.status_code == 404:
            payload = {}
        else:
            raise HTTPException(status_code=502, detail="Location provider could not resolve this point.")
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=502, detail="Location provider is unavailable or returned invalid data.")

    address = payload.get("address") if isinstance(payload, dict) else {}
    if not isinstance(address, dict):
        address = {}
    county = address.get("county") or address.get("state_district") or address.get("state") or ""
    locality = (address.get("city") or address.get("town") or address.get("village")
                or address.get("suburb") or address.get("hamlet") or "")
    sub_county = (address.get("city_district") or address.get("borough")
                  or address.get("municipality") or "")
    if str(sub_county).casefold() == str(county).casefold():
        sub_county = ""
    result = {
        "latitude": latitude,
        "longitude": longitude,
        "country_code": str(address.get("country_code", ""))[:2].upper(),
        "county": str(county)[:160],
        "sub_county": str(sub_county)[:160],
        "locality": str(locality)[:160],
        "display_name": str(payload.get("display_name", ""))[:500] if isinstance(payload, dict) else "",
        "attribution": ATTRIBUTION,
    }
    await _cache_set(cache_key, result)
    return result
