from __future__ import annotations

import asyncio
import json
from datetime import timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import select
from fastapi import HTTPException

from app.agriculture_knowledge import refresh_knowledge_source
from app.celery_app import celery_app
from app.county_points import KENYA_COUNTY_POINTS
from app.county_weather import store_county_weather
from app.core import SessionLocal
from app.integrations import append_log, decrypt_secret, ensure_catalog, use_integration
from app.email_service import send_alert_email
from app.models import (AgricultureKnowledgeSource, Alert, ApiIntegration, ModelEvaluation, ModelTrainingJob, ModelVersion,
                        CountyWeatherSnapshot, MonitoredLocation, NotificationDelivery, ProviderState,
                        ResearchDataset, RiverDischargeForecast, User,
                        WeatherForecast, WeatherSnapshot, utcnow)
from app.providers.open_meteo import (ATTRIBUTION, PROVIDER_NAME, ProviderUnavailable,
                                      fetch_county_forecasts, fetch_forecast)
from app.providers.glofas import (ATTRIBUTION as RIVER_ATTRIBUTION,
                                  PROVIDER_NAME as RIVER_PROVIDER_NAME,
                                  RiverProviderUnavailable, fetch_river_discharge)
from app.providers.notifications import (NotificationProviderError, send_sms,
                                         send_whatsapp_warning)


async def _fetch(locations: list[tuple[int, float, float]], integration: ApiIntegration):
    results = []
    for location_id, lat, lon in locations:
        try:
            use_integration(integration, "weather_forecast")
            results.append((location_id, await fetch_forecast(lat, lon,
                                                              endpoint_url=integration.endpoint_url), None))
        except Exception as error:
            results.append((location_id, None, type(error).__name__))
    return results


@celery_app.task(name="app.tasks.refresh_monitored_locations", autoretry_for=(Exception,), retry_backoff=True, retry_kwargs={"max_retries": 3})
def refresh_monitored_locations() -> dict[str, int]:
    with SessionLocal() as db:
        ensure_catalog(db)
        integration = db.get(ApiIntegration, "open_meteo")
        locations = db.execute(select(MonitoredLocation.id, MonitoredLocation.latitude,
                                      MonitoredLocation.longitude).where(
            MonitoredLocation.is_active.is_(True)).order_by(MonitoredLocation.id)).all()
        if not locations:
            return {"requested": 0, "updated": 0, "failed": 0}
        outcomes = asyncio.run(_fetch([(row.id, row.latitude, row.longitude) for row in locations], integration))
        updated = failed = 0
        state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
        for location_id, data, error in outcomes:
            if error or not data:
                append_log(db, integration, "weather_forecast", "failure",
                           detail={"message": f"Refresh failed ({error or 'provider unavailable'}).", "location_id": location_id})
                failed += 1
                state.state = "degraded" if updated else "unavailable"
                state.last_failure_at = utcnow()
                state.last_error = "One or more provider requests failed; error details withheld."
                continue
            append_log(db, integration, "weather_forecast", "success", status_code=200,
                       detail={"location_id": location_id})
            db.add(WeatherSnapshot(location_id=location_id, provider=PROVIDER_NAME,
                                   product_kind="forecast_model", valid_at=data["valid_at"],
                                   retrieved_at=data["retrieved_at"], attribution=ATTRIBUTION,
                                   payload={"current": data["current"], "metadata": data["model_metadata"]}))
            for row in data["hourly"]:
                forecast = db.scalar(select(WeatherForecast).where(
                    WeatherForecast.location_id == location_id,
                    WeatherForecast.provider == PROVIDER_NAME,
                    WeatherForecast.valid_at == row["valid_at"],
                ))
                if forecast:
                    forecast.retrieved_at = data["retrieved_at"]
                    forecast.precipitation_mm = row["precipitation_mm"]
                    forecast.precipitation_probability = row["precipitation_probability"]
                    forecast.temperature_c = row["temperature_c"]
                    forecast.relative_humidity_pct = row["relative_humidity_pct"]
                    forecast.wind_speed_kmh = row["wind_speed_kmh"]
                else:
                    db.add(WeatherForecast(location_id=location_id, provider=PROVIDER_NAME,
                                           valid_at=row["valid_at"], retrieved_at=data["retrieved_at"],
                                           precipitation_mm=row["precipitation_mm"],
                                           precipitation_probability=row["precipitation_probability"],
                                           temperature_c=row["temperature_c"],
                                           relative_humidity_pct=row["relative_humidity_pct"],
                                           wind_speed_kmh=row["wind_speed_kmh"],
                                           payload={"provider_product": "hourly_forecast_model"}))
            updated += 1
        if updated:
            state.state = "degraded" if failed else "healthy"
            state.last_success_at = utcnow()
            state.last_error = "Some location refreshes failed; error details withheld." if failed else None
        elif failed:
            state.state = "unavailable"
        db.add(state)
        db.commit()
        return {"requested": len(locations), "updated": updated, "failed": failed}


async def _fetch_river_discharge(locations: list[tuple[int, float, float]], integration: ApiIntegration):
    results = []
    for location_id, latitude, longitude in locations:
        try:
            use_integration(integration, "river_discharge_forecast")
            secret = decrypt_secret(integration.secret_ciphertext)
            data = await fetch_river_discharge(
                latitude, longitude, endpoint_url=integration.endpoint_url,
                api_key=secret if integration.auth_type == "api_key_query" else None,
                auth_field=integration.auth_field,
            )
            results.append((location_id, data, None))
        except Exception as error:
            results.append((location_id, None, type(error).__name__))
    return results


@celery_app.task(name="app.tasks.refresh_river_discharge", autoretry_for=(Exception,),
                 retry_backoff=True, retry_kwargs={"max_retries": 3})
def refresh_river_discharge() -> dict[str, int]:
    with SessionLocal() as db:
        ensure_catalog(db)
        integration = db.get(ApiIntegration, "open_meteo_flood")
        locations = db.execute(select(MonitoredLocation.id, MonitoredLocation.latitude,
                                      MonitoredLocation.longitude).where(
            MonitoredLocation.is_active.is_(True)).order_by(MonitoredLocation.id)).all()
        if not locations:
            return {"requested": 0, "updated": 0, "failed": 0}
        outcomes = asyncio.run(_fetch_river_discharge(
            [(row.id, row.latitude, row.longitude) for row in locations], integration))
        updated = failed = 0
        state = db.get(ProviderState, RIVER_PROVIDER_NAME) or ProviderState(name=RIVER_PROVIDER_NAME)
        for location_id, data, error in outcomes:
            if error or not data:
                append_log(db, integration, "river_discharge_forecast", "failure",
                           detail={"message": f"Refresh failed ({error or 'provider unavailable'}).", "location_id": location_id})
                failed += 1
                state.state = "degraded" if updated else "unavailable"
                state.last_failure_at = utcnow()
                state.last_error = "One or more modeled discharge requests failed; error details withheld."
                continue
            append_log(db, integration, "river_discharge_forecast", "success", status_code=200,
                       detail={"location_id": location_id})
            for item in data["series"]:
                row = db.scalar(select(RiverDischargeForecast).where(
                    RiverDischargeForecast.location_id == location_id,
                    RiverDischargeForecast.provider == RIVER_PROVIDER_NAME,
                    RiverDischargeForecast.valid_date == item["valid_date"],
                ))
                values = {
                    "product_kind": "modelled_river_discharge",
                    "retrieved_at": data["retrieved_at"],
                    "discharge_m3s": item["discharge_m3s"],
                    "model_latitude": data["model_coordinates"]["latitude"],
                    "model_longitude": data["model_coordinates"]["longitude"],
                    "payload": {"model": data["model"], "units": data["units"],
                                "attribution": RIVER_ATTRIBUTION},
                }
                if row:
                    for key, value in values.items():
                        setattr(row, key, value)
                else:
                    db.add(RiverDischargeForecast(
                        location_id=location_id, provider=RIVER_PROVIDER_NAME,
                        valid_date=item["valid_date"], **values))
            updated += 1
        if updated:
            state.state = "degraded" if failed else "healthy"
            state.last_success_at = utcnow()
            state.last_error = "Some location refreshes failed; error details withheld." if failed else None
        elif failed:
            state.state = "unavailable"
        db.add(state)
        db.commit()
        return {"requested": len(locations), "updated": updated, "failed": failed}


@celery_app.task(name="app.tasks.refresh_county_weather", autoretry_for=(Exception,),
                 retry_backoff=True, retry_kwargs={"max_retries": 3})
def refresh_county_weather() -> dict[str, int]:
    with SessionLocal() as db:
        ensure_catalog(db)
        integration = db.get(ApiIntegration, "open_meteo")
        try:
            use_integration(integration, "county_weather_readings")
            readings = asyncio.run(fetch_county_forecasts(
                KENYA_COUNTY_POINTS, endpoint_url=integration.endpoint_url))
        except Exception as error:
            append_log(db, integration, "county_weather_readings", "failure",
                       detail={"message": f"County refresh failed ({type(error).__name__})."})
            state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
            has_saved = bool(db.scalar(select(CountyWeatherSnapshot.id).limit(1)))
            state.state = "degraded" if has_saved else "unavailable"
            state.last_failure_at = utcnow()
            state.last_error = "County forecast refresh failed; details withheld from status."
            db.add(state)
            db.commit()
            return {"requested": len(KENYA_COUNTY_POINTS), "updated": 0,
                    "failed": len(KENYA_COUNTY_POINTS)}
        records = store_county_weather(db, readings)
        append_log(db, integration, "county_weather_readings", "success", status_code=200,
                   detail={"county_count": len(records)})
        state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
        state.state = "healthy"
        state.last_success_at = utcnow()
        state.last_error = None
        db.add(state)
        db.commit()
        return {"requested": len(KENYA_COUNTY_POINTS), "updated": len(records), "failed": 0}


@celery_app.task(name="app.tasks.refresh_agriculture_knowledge_sources",
                 autoretry_for=(Exception,), retry_backoff=True, retry_kwargs={"max_retries": 3})
def refresh_agriculture_knowledge_sources() -> dict[str, int]:
    with SessionLocal() as db:
        sources = db.scalars(select(AgricultureKnowledgeSource).where(
            AgricultureKnowledgeSource.enabled.is_(True)).order_by(
                AgricultureKnowledgeSource.last_fetched_at.asc().nulls_first(),
                AgricultureKnowledgeSource.id.asc()).limit(100)).all()
        async def refresh_batch():
            semaphore = asyncio.Semaphore(5)

            async def refresh_one(source):
                async with semaphore:
                    return await refresh_knowledge_source(db, source)

            return await asyncio.gather(*(refresh_one(source) for source in sources))

        results = asyncio.run(refresh_batch())
        updated = sum(1 for result in results if result)
        failed = len(results) - updated
        db.commit()
        return {"requested": len(sources), "updated": updated, "failed": failed}


@celery_app.task(bind=True, name="app.tasks.deliver_alert_email", max_retries=3)
def deliver_alert_email(self, alert_id: int, user_id: int) -> dict[str, str]:
    with SessionLocal() as db:
        delivery = db.scalar(select(NotificationDelivery).where(
            NotificationDelivery.alert_id == alert_id,
            NotificationDelivery.user_id == user_id,
            NotificationDelivery.channel == "email"))
        alert = db.get(Alert, alert_id)
        user = db.get(User, user_id)
        if not delivery or delivery.status in {"accepted", "delivered", "sending"}:
            return {"status": "already_delivered_or_missing"}
        if not alert or not user or not user.is_active or not user.is_verified or not user.email_alerts_enabled:
            delivery.status = "cancelled"
            delivery.last_error = "Recipient or alert is no longer eligible for email delivery."
            db.commit()
            return {"status": "cancelled"}
        delivery.status = "sending"
        delivery.attempts += 1
        db.commit()
        try:
            asyncio.run(send_alert_email(user.email, user.full_name, alert.title,
                                         alert.area_label, alert.severity, alert.message,
                                         alert.safety_action, alert.information_source))
            # SMTP acceptance confirms transfer to the configured mail server, not inbox delivery.
            delivery.status = "accepted"
            delivery.provider_reference = f"smtp:{alert.id}:{user.id}"
            delivery.last_error = None
            db.commit()
            return {"status": "accepted"}
        except Exception as error:
            delivery.status = "retrying" if self.request.retries < self.max_retries else "failed"
            delivery.last_error = f"SMTP delivery failed ({type(error).__name__})."
            db.commit()
            if self.request.retries < self.max_retries:
                raise self.retry(exc=error, countdown=min(60, 2 ** (self.request.retries + 1)))
            raise


def _alert_delivery_context(db, alert_id: int, user_id: int, channel: str):
    delivery = db.scalar(select(NotificationDelivery).where(
        NotificationDelivery.alert_id == alert_id,
        NotificationDelivery.user_id == user_id,
        NotificationDelivery.channel == channel))
    alert = db.get(Alert, alert_id)
    user = db.get(User, user_id)
    return delivery, alert, user


def _eligible_for_alert_channel(alert, user, channel: str) -> bool:
    if not alert or alert.state != "active" or not user or not user.is_active:
        return False
    if alert.expires_at:
        expiry = alert.expires_at if alert.expires_at.tzinfo else alert.expires_at.replace(tzinfo=timezone.utc)
        if expiry <= utcnow():
            return False
    if channel == "sms":
        return bool(user.phone_verified and user.phone_number and user.sms_alerts_enabled)
    if channel == "whatsapp":
        return bool(user.phone_verified and user.phone_number and user.whatsapp_alerts_enabled)
    return False


def _send_phone_alert(self, alert_id: int, user_id: int, channel: str) -> dict[str, str]:
    with SessionLocal() as db:
        delivery, alert, user = _alert_delivery_context(db, alert_id, user_id, channel)
        if not delivery or delivery.status in {"accepted", "delivered", "sending"}:
            return {"status": "already_accepted_or_missing"}
        if not _eligible_for_alert_channel(alert, user, channel):
            delivery.status = "cancelled"
            delivery.last_error = "Recipient or alert is no longer eligible for this channel."
            db.commit()
            return {"status": "cancelled"}
        delivery.status = "sending"
        delivery.attempts += 1
        db.commit()
        integration_key = "mobilesasa_sms" if channel == "sms" else "whatsapp_cloud"
        ensure_catalog(db)
        integration = db.get(ApiIntegration, integration_key)
        try:
            use_integration(integration, f"alert_{channel}")
            if channel == "sms":
                reference = asyncio.run(send_sms(
                    user.phone_number,
                    f"FLOOD GATE {alert.severity}: {alert.area_label}. {alert.title}. "
                    f"{alert.message} Action: {alert.safety_action} Source: {alert.information_source}"[:1500],
                    integration=integration,
                ))
            else:
                reference = asyncio.run(send_whatsapp_warning(
                    user.phone_number, severity=alert.severity, area=alert.area_label,
                    title=alert.title, message=alert.message,
                    safety_action=alert.safety_action,
                    information_source=alert.information_source,
                    integration=integration,
                ))
            append_log(db, integration, f"alert_{channel}", "success", status_code=200,
                       detail={"alert_id": alert.id, "delivery_id": delivery.id})
            # Provider acceptance is not handset delivery; no delivery receipt webhook is configured.
            delivery.status = "accepted"
            delivery.provider_reference = reference[:160]
            delivery.last_error = None
            db.commit()
            return {"status": "accepted"}
        except NotificationProviderError as error:
            append_log(db, integration, f"alert_{channel}", "failure",
                       detail={"message": "Notification provider did not accept the alert.", "alert_id": alert.id})
            delivery.status = "retrying" if error.retryable and self.request.retries < self.max_retries else "failed"
            delivery.last_error = f"{channel.title()} provider failure: {str(error)[:420]}"
            db.commit()
            if error.retryable and self.request.retries < self.max_retries:
                raise self.retry(exc=error, countdown=min(60, 2 ** (self.request.retries + 1)))
            raise
        except HTTPException as error:
            append_log(db, integration, f"alert_{channel}", "failure",
                       detail={"message": "Integration is disabled, unconfigured, or over its usage limit.", "alert_id": alert.id})
            delivery.status = "failed"
            delivery.last_error = f"{channel.title()} delivery blocked by API integration settings ({error.status_code})."
            db.commit()
            return {"status": "failed"}
        except Exception as error:
            append_log(db, integration, f"alert_{channel}", "failure",
                       detail={"message": f"Notification delivery failed ({type(error).__name__}).", "alert_id": alert.id})
            delivery.status = "retrying" if self.request.retries < self.max_retries else "failed"
            delivery.last_error = f"{channel.title()} delivery task failed ({type(error).__name__})."
            db.commit()
            if self.request.retries < self.max_retries:
                raise self.retry(exc=error, countdown=min(60, 2 ** (self.request.retries + 1)))
            raise


@celery_app.task(bind=True, name="app.tasks.deliver_alert_sms", max_retries=3)
def deliver_alert_sms(self, alert_id: int, user_id: int) -> dict[str, str]:
    return _send_phone_alert(self, alert_id, user_id, "sms")


@celery_app.task(bind=True, name="app.tasks.deliver_alert_whatsapp", max_retries=3)
def deliver_alert_whatsapp(self, alert_id: int, user_id: int) -> dict[str, str]:
    return _send_phone_alert(self, alert_id, user_id, "whatsapp")


@celery_app.task(name="app.tasks.train_research_dataset")
def train_research_dataset(job_id: int) -> dict[str, str]:
    with SessionLocal() as db:
        job = db.get(ModelTrainingJob, job_id)
        if not job or job.status != "queued" or not job.dataset_id:
            return {"status": "not_queued"}
        dataset = db.get(ResearchDataset, job.dataset_id)
        if not dataset:
            job.status = "failed"
            job.error = "Registered research dataset is unavailable."
            job.finished_at = utcnow()
            db.commit()
            return {"status": "failed"}
        job.status = "running"
        job.started_at = utcnow()
        csv_content = dataset.csv_content
        provenance = dataset.provenance
        dataset_fingerprint = dataset.sha256
        requested_by_id = job.requested_by_id
        db.commit()

    try:
        from app.ml.training import FEATURES, train_research_candidate

        with TemporaryDirectory(prefix="floodgate-training-") as temp_dir:
            work = Path(temp_dir)
            csv_path = work / "research.csv"
            csv_path.write_bytes(csv_content)
            csv_path.with_suffix(".csv.metadata.json").write_text(
                json.dumps(provenance), encoding="utf-8")
            result = train_research_candidate(csv_path, work / "artifacts")
            artifact_path = Path(result.pop("artifact_path"))
            artifact_blob = artifact_path.read_bytes()

        with SessionLocal() as db:
            job = db.get(ModelTrainingJob, job_id)
            dataset = db.get(ResearchDataset, job.dataset_id) if job and job.dataset_id else None
            if not job or not dataset:
                return {"status": "record_missing"}
            existing = db.scalar(select(ModelVersion).where(ModelVersion.version == result["model_version"]))
            if existing:
                job.status = "failed"
                job.error = "This exact dataset already has a registered model candidate."
                job.finished_at = utcnow()
                dataset.status = "trained"
                db.commit()
                return {"status": "duplicate_candidate"}
            model = ModelVersion(
                name="Flood event within 24 hours",
                version=result["model_version"],
                algorithm=result["algorithm"],
                artifact_uri=f"database://model-versions/{result['model_version']}",
                artifact_blob=artifact_blob,
                feature_schema=list(FEATURES),
                metrics=result["model_comparison"],
                validation_status="research_candidate",
                dataset_fingerprint=dataset_fingerprint,
                created_by_id=requested_by_id,
            )
            db.add(model)
            db.flush()
            db.add(ModelEvaluation(model_version_id=model.id,
                                   dataset_fingerprint=dataset_fingerprint,
                                   metrics={"comparison": result["model_comparison"],
                                            "provenance": result["provenance"],
                                            "review_required": True,
                                            "public_warning_eligible": False}))
            result["artifact_path"] = model.artifact_uri
            result["artifact_bytes"] = len(artifact_blob)
            job.status = "completed"
            job.finished_at = utcnow()
            job.result = result
            job.error = None
            dataset.status = "trained"
            db.commit()
            return {"status": "completed", "model_version": model.version}
    except Exception as error:
        with SessionLocal() as db:
            job = db.get(ModelTrainingJob, job_id)
            if job:
                job.status = "failed"
                job.finished_at = utcnow()
                job.error = f"Research training failed ({type(error).__name__}): {str(error)[:800]}"
                if job.dataset_id:
                    dataset = db.get(ResearchDataset, job.dataset_id)
                    if dataset:
                        dataset.status = "registered"
                db.commit()
        return {"status": "failed", "error_type": type(error).__name__}
