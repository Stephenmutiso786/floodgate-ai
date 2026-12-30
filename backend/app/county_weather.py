from __future__ import annotations

from datetime import timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CountyWeatherSnapshot, utcnow


def store_county_weather(db: Session, readings: list[dict]) -> list[CountyWeatherSnapshot]:
    records: list[CountyWeatherSnapshot] = []
    for reading in readings:
        record = db.scalar(select(CountyWeatherSnapshot).where(
            CountyWeatherSnapshot.county == reading["county"]))
        payload = {
            "current": reading["current"],
            "next_24h_precipitation_mm": reading["next_24h_precipitation_mm"],
            "max_precipitation_probability_pct": reading["max_precipitation_probability_pct"],
            "hourly": [{**row, "valid_at": row["valid_at"].isoformat() if row["valid_at"] else None}
                       for row in reading["hourly"]],
        }
        values = {
            "latitude": reading["latitude"],
            "longitude": reading["longitude"],
            "provider": reading["provider"],
            "valid_at": reading["valid_at"],
            "retrieved_at": reading["retrieved_at"],
            "payload": payload,
            "attribution": reading.get("attribution", ""),
        }
        if record:
            for key, value in values.items():
                setattr(record, key, value)
        else:
            record = CountyWeatherSnapshot(county=reading["county"], **values)
            db.add(record)
        records.append(record)
    db.flush()
    return records


def county_weather_response(records: list[CountyWeatherSnapshot], *, status: str,
                            attribution: str, warning: str) -> dict:
    ordered = sorted(records, key=lambda record: record.county.casefold())
    return {
        "status": status,
        "provider": ordered[0].provider if ordered else "Open-Meteo",
        "attribution": attribution,
        "retrieved_at": ordered[0].retrieved_at if ordered else None,
        "county_count": len(ordered),
        "counties": [{
            "county": record.county,
            "latitude": record.latitude,
            "longitude": record.longitude,
            "provider": record.provider,
            "retrieved_at": record.retrieved_at,
            "valid_at": record.valid_at,
            "current": record.payload.get("current", {}),
            "next_24h_precipitation_mm": record.payload.get("next_24h_precipitation_mm"),
            "max_precipitation_probability_pct": record.payload.get("max_precipitation_probability_pct"),
            "hourly": record.payload.get("hourly", []),
        } for record in ordered],
        "warning": warning,
    }


def county_snapshot_is_fresh(records: list[CountyWeatherSnapshot], expected_count: int,
                             max_age_minutes: int = 20) -> bool:
    if len(records) != expected_count:
        return False
    retrieved_at = max(record.retrieved_at for record in records)
    if retrieved_at.tzinfo is None:
        retrieved_at = retrieved_at.replace(tzinfo=timezone.utc)
    return (utcnow() - retrieved_at).total_seconds() <= max_age_minutes * 60
