from __future__ import annotations

import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import HTTPException, Request

from app.core import settings

_windows: dict[str, deque[float]] = defaultdict(deque)
_lock = Lock()
_redis = None


async def enforce_rate_limit(request: Request, name: str, limit: int = 12, window_seconds: int = 60) -> None:
    client = request.client.host if request.client else "unknown"
    key = f"rate:{name}:{client}"
    if settings.redis_url:
        global _redis
        if _redis is None:
            from redis.asyncio import Redis
            _redis = Redis.from_url(settings.redis_url, decode_responses=True)
        try:
            count = await _redis.incr(key)
            if count == 1:
                await _redis.expire(key, window_seconds)
            if count > limit:
                raise HTTPException(status_code=429, detail="Too many requests. Try again shortly.", headers={"Retry-After": str(window_seconds)})
            return
        except HTTPException:
            raise
        except Exception:
            if settings.app_env.lower() == "production":
                raise HTTPException(status_code=503, detail="Request protection is temporarily unavailable.")
    if settings.app_env.lower() == "production":
        raise HTTPException(status_code=503, detail="Shared request protection is not configured.")
    now = time.monotonic()
    with _lock:
        events = _windows[key]
        while events and events[0] < now - window_seconds:
            events.popleft()
        if len(events) >= limit:
            raise HTTPException(status_code=429, detail="Too many requests. Try again shortly.", headers={"Retry-After": str(window_seconds)})
        events.append(now)
