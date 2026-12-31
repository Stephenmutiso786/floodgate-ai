from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
from typing import Any, Awaitable, Callable

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core import get_db, settings
from app.integrations import append_log, decrypt_secret, ensure_catalog, use_integration
from app.models import ApiIntegration

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/videos", tags=["video-feed"])
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
CACHE_SECONDS = 60 * 60

try:
    from redis.asyncio import Redis

    _redis: Any = Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=0.25,
        socket_timeout=0.25,
    ) if settings.redis_url else None
except Exception:  # Redis is optional for development; local TTL cache remains available.
    _redis = None


class YouTubeService:
    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
        self._lock = asyncio.Lock()

    async def _cached(self, cache_key: str,
                      loader: Callable[[], Awaitable[list[dict[str, Any]]]]) -> list[dict[str, Any]]:
        cached = self._cache.get(cache_key)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        async with self._lock:
            cached = self._cache.get(cache_key)
            if cached and cached[0] > time.monotonic():
                return cached[1]
            if _redis is not None:
                try:
                    redis_value = await _redis.get(cache_key)
                    if redis_value:
                        videos = json.loads(redis_value)
                        if isinstance(videos, list):
                            self._cache[cache_key] = (time.monotonic() + CACHE_SECONDS, videos)
                            return videos
                except Exception as error:
                    logger.warning("YouTube shared cache read failed (%s).", type(error).__name__)
            try:
                videos = await loader()
            except Exception as error:
                logger.warning("YouTube request failed (%s).", type(error).__name__)
                raise
            self._cache[cache_key] = (time.monotonic() + CACHE_SECONDS, videos)
            if _redis is not None:
                try:
                    await _redis.setex(cache_key, CACHE_SECONDS, json.dumps(videos))
                except Exception as error:
                    logger.warning("YouTube shared cache write failed (%s).", type(error).__name__)
            return videos

    async def _request(self, endpoint: str, params: dict[str, str | int], *, api_key: str,
                       search: bool, max_results: int = 12) -> list[dict[str, Any]]:
        request_params = {"part": "snippet", "maxResults": max_results, **params}
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0), follow_redirects=False) as client:
            response = await client.get(
                f"https://www.googleapis.com/youtube/v3/{endpoint}", params=request_params,
                headers={"x-goog-api-key": api_key, "Accept": "application/json"},
            )
            response.raise_for_status()
            payload = response.json()
        rows = payload.get("items", [])
        videos = []
        for row in rows if isinstance(rows, list) else []:
            snippet = row.get("snippet") if isinstance(row, dict) else None
            if not isinstance(snippet, dict):
                continue
            row_id = row.get("id")
            video_id = row_id.get("videoId") if search and isinstance(row_id, dict) else row_id
            if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
                continue
            thumbnails = snippet.get("thumbnails") or {}
            thumbnail = next((thumbnails.get(size, {}).get("url") for size in ("high", "medium", "default")
                              if isinstance(thumbnails.get(size), dict) and thumbnails[size].get("url")), None)
            videos.append({
                "id": video_id,
                "title": str(snippet.get("title") or "Untitled video")[:300],
                "description": str(snippet.get("description") or "")[:5000],
                "published_at": snippet.get("publishedAt"),
                "channel_title": str(snippet.get("channelTitle") or "")[:200],
                "thumbnail_url": thumbnail,
            })
        return videos

    async def get_popular_videos(self, api_key: str, region_code: str = "KE",
                                 max_results: int = 12) -> list[dict[str, Any]]:
        max_results = max(1, min(50, max_results))
        region_code = region_code.strip().upper()
        key_fingerprint = hashlib.sha256(api_key.encode()).hexdigest()[:16]
        return await self._cached(
            f"youtube:popular:{region_code}:{max_results}:{key_fingerprint}",
            lambda: self._request("videos", {"chart": "mostPopular", "regionCode": region_code},
                                  api_key=api_key, search=False, max_results=max_results),
        )

    async def search_videos(self, api_key: str, query: str, max_results: int = 12) -> list[dict[str, Any]]:
        clean_query = " ".join(query.split())[:100]
        max_results = max(1, min(50, max_results))
        key_fingerprint = hashlib.sha256(api_key.encode()).hexdigest()[:16]
        cache_key = f"youtube:search:{clean_query.casefold()}:{max_results}:{key_fingerprint}"
        return await self._cached(
            cache_key,
            lambda: self._request("search", {
                "type": "video", "q": clean_query,
            }, api_key=api_key, search=True, max_results=max_results),
        )


youtube_service = YouTubeService()


@router.get("")
async def video_feed(q: str | None = Query(default=None, min_length=2, max_length=100),
                     db: Session = Depends(get_db)):
    if q is not None:
        q = " ".join(q.split())
        if q and len(q) < 2:
            raise HTTPException(status_code=422, detail="Search YouTube with at least two characters.")
        if not q:
            q = None
    ensure_catalog(db)
    integration = db.get(ApiIntegration, "youtube_data_api")
    source = "search" if q else "popular"
    if not integration or not integration.enabled:
        return {"configured": False, "source": source, "videos": [],
                "message": "The YouTube feed is not enabled by a Super Admin yet."}
    try:
        use_integration(integration, "youtube_video_search" if q else "youtube_popular_feed")
    except HTTPException as error:
        return {"configured": False, "source": source, "videos": [], "message": error.detail}
    if not integration.secret_ciphertext:
        return {"configured": False, "source": source, "videos": [],
                "message": "Add and save the YouTube API key in Super Admin → API Management."}
    api_key = decrypt_secret(integration.secret_ciphertext)
    started = time.perf_counter()
    try:
        if q:
            videos = await youtube_service.search_videos(api_key or "", q)
        else:
            region_code = str(integration.extra_config.get("region_code") or settings.youtube_region_code or "KE").strip().upper()
            if not re.fullmatch(r"[A-Z]{2}", region_code):
                region_code = "KE"
            videos = await youtube_service.get_popular_videos(api_key or "", region_code)
        append_log(db, integration, source, "success",
                   duration_ms=int((time.perf_counter() - started) * 1000),
                   detail={"result_count": len(videos), "cache_ttl_seconds": CACHE_SECONDS})
        db.commit()
    except Exception as error:
        logger.warning("YouTube feed request failed (%s).", type(error).__name__)
        status_code = error.response.status_code if isinstance(error, httpx.HTTPStatusError) else None
        append_log(db, integration, "video_feed", "failure", status_code=status_code,
                   duration_ms=int((time.perf_counter() - started) * 1000),
                   detail={"message": f"YouTube feed request failed ({type(error).__name__})."})
        db.commit()
        videos = []
    return {
        "configured": True,
        "source": source,
        "videos": videos,
        "message": None if videos else "No YouTube videos are available right now. Check the API key, region and quota in API Management.",
    }
