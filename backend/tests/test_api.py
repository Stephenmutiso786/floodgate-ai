import asyncio
import json
from datetime import date, datetime, timedelta, timezone

import httpx
from sqlalchemy import select

from app.integrations import append_log, ensure_catalog
from app.models import ApiIntegration, NotificationDelivery, User
from tests.conftest import register


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                             headers={"X-FG-Request": "web"})


def enable_test_integration(api_app, key):
    with api_app.state.test_session_factory() as db:
        ensure_catalog(db)
        integration = db.get(ApiIntegration, key)
        integration.enabled = True
        integration.auth_type = "bearer"
        integration.secret_ciphertext = "test-only-encrypted-secret"
        db.commit()


def test_liveness(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            response = await client.get("/api/v1/health/live")
            assert response.status_code == 200
            assert response.json()["status"] == "alive"
    asyncio.run(scenario())


def test_register_login_and_refresh_rotation(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            assert created["user"]["role"] == "RESIDENT"
            assert created["access_token"]
            old_refresh = client.cookies.get("fg_refresh")
            assert old_refresh

            me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {created['access_token']}"})
            assert me.status_code == 200
            assert me.json()["email"] == "resident@example.org"

            refreshed = await client.post("/api/v1/auth/refresh")
            assert refreshed.status_code == 200, refreshed.text
            new_refresh = client.cookies.get("fg_refresh")
            assert new_refresh and new_refresh != old_refresh

            client.cookies.set("fg_refresh", old_refresh)
            replay = await client.post("/api/v1/auth/refresh")
            assert replay.status_code == 401
            client.cookies.set("fg_refresh", new_refresh)
            final = await client.post("/api/v1/auth/refresh")
            assert final.status_code == 401
    asyncio.run(scenario())


def test_registration_only(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            data = await register(client)
            assert data["user"]["email"] == "resident@example.org"
    asyncio.run(scenario())


def test_registration_validation_and_authentication_required(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            invalid = await client.post("/api/v1/auth/register", json={
                "email": "resident@example.org", "full_name": "A", "password": "short",
            })
            assert invalid.status_code == 422
            response = await client.get("/api/v1/locations")
            assert response.status_code == 401
            data = await register(client)
            wrong = await client.post("/api/v1/auth/login", json={
                "email": "resident@example.org", "password": "Wrong-password-000!",
            })
            assert wrong.status_code == 401
            assert data["user"]["is_active"] is True
    asyncio.run(scenario())


def test_location_ownership_and_community_report_isolation(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            first = await register(client, "first@example.org", "First Resident")
            first_headers = {"Authorization": f"Bearer {first['access_token']}"}
            location = await client.post("/api/v1/locations", headers=first_headers, json={
                "name": "Home", "country_code": "ke", "county": "Tana River",
                "locality": "Hola", "latitude": -1.5, "longitude": 40.0,
            })
            assert location.status_code == 201, location.text
            assert location.json()["country_code"] == "KE"
            duplicate = await client.post("/api/v1/locations", headers=first_headers, json={
                "name": "Home", "country_code": "KE", "county": "Tana River",
                "locality": "Hola", "latitude": -1.5, "longitude": 40.0,
            })
            assert duplicate.status_code == 409

            second = await register(client, "second@example.org", "Second Resident")
            second_headers = {"Authorization": f"Bearer {second['access_token']}"}
            denied = await client.delete(f"/api/v1/locations/{location.json()['id']}", headers=second_headers)
            assert denied.status_code == 404
            own = await client.get("/api/v1/locations", headers=second_headers)
            assert own.json() == []

            report = await client.post("/api/v1/observations", headers=first_headers, json={
                "location_name": "Hola", "county": "Tana River", "latitude": -1.5,
                "longitude": 40.0, "rainfall_mm": 18.4, "notes": "User-reported rainfall",
            })
            assert report.status_code == 201, report.text
            assert report.json()["risk_assessment"] is None
            first_reports = await client.get("/api/v1/observations", headers=first_headers)
            second_reports = await client.get("/api/v1/observations", headers=second_headers)
            assert len(first_reports.json()) == 1
            assert second_reports.json() == []
    asyncio.run(scenario())


def test_role_protected_warning_approval_and_in_app_delivery(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            resident = await register(client)
            token = resident["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            location = (await client.post("/api/v1/locations", headers=headers, json={
                "name": "River-side", "country_code": "KE", "county": "Tana River",
                "locality": "Hola", "latitude": -1.5, "longitude": 40.0,
            })).json()
            payload = {
                "location_id": location["id"], "area_label": "Hola, Tana River", "severity": "HIGH",
                "title": "Verified river observation", "message": "A monitoring officer confirmed elevated river level.",
                "safety_action": "Avoid river crossings and follow county emergency instructions.",
                "information_source": "County monitoring station, reference ST-11",
            }
            forbidden = await client.post("/api/v1/admin/alerts", headers=headers, json=payload)
            assert forbidden.status_code == 403

            with api_app.state.test_session_factory() as db:
                user = db.scalar(select(User).where(User.email == "resident@example.org"))
                user.role = "ADMIN"
                db.commit()
            created = await client.post("/api/v1/admin/alerts", headers=headers, json=payload)
            assert created.status_code == 201, created.text
            assert created.json()["state"] == "draft"
            approved = await client.post(f"/api/v1/admin/alerts/{created.json()['id']}/approve", headers=headers)
            assert approved.status_code == 200, approved.text
            assert approved.json()["alert"]["state"] == "active"
            assert approved.json()["in_app_recipient_count"] == 1
            guest = (await client.post("/api/v1/public/session")).json()["session_token"]
            public = await client.get("/api/v1/alerts/public", headers={"X-FG-Guest-Session": guest})
            assert len(public.json()["alerts"]) == 1
            notifications = await client.get("/api/v1/notifications", headers=headers)
            assert len(notifications.json()) == 1
    asyncio.run(scenario())


def test_admin_api_does_not_accept_public_user(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            resident = await register(client)
            response = await client.get("/api/v1/admin/users", headers={
                "Authorization": f"Bearer {resident['access_token']}"
            })
            assert response.status_code == 403
    asyncio.run(scenario())


def test_farm_records_are_private_and_deletable(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            first = await register(client, "farm-owner@example.org", "Farm Owner")
            first_headers = {"Authorization": f"Bearer {first['access_token']}"}
            created = await client.post("/api/v1/farms", headers=first_headers, json={
                "name": "River Bend", "county": "Tana River", "crop_type": "Maize",
                "latitude": -1.5, "longitude": 40.0, "area_hectares": 2.5,
            })
            assert created.status_code == 201, created.text
            second = await register(client, "another-owner@example.org", "Another Owner")
            second_headers = {"Authorization": f"Bearer {second['access_token']}"}
            assert (await client.get("/api/v1/farms", headers=second_headers)).json() == []
            denied = await client.delete(f"/api/v1/farms/{created.json()['id']}", headers=second_headers)
            assert denied.status_code == 404
            own = await client.get("/api/v1/farms", headers=first_headers)
            assert len(own.json()) == 1
            removed = await client.delete(f"/api/v1/farms/{created.json()['id']}", headers=first_headers)
            assert removed.status_code == 200
    asyncio.run(scenario())


def test_email_warning_preferences_require_configured_provider(api_app, monkeypatch):
    from app.core import settings

    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            headers = {"Authorization": f"Bearer {created['access_token']}"}
            denied = await client.patch("/api/v1/auth/notification-preferences", headers=headers,
                                        json={"email_alerts_enabled": True})
            assert denied.status_code == 503
            with api_app.state.test_session_factory() as db:
                account = db.scalar(select(User).where(User.email == "resident@example.org"))
                account.is_verified = True
                db.commit()
            monkeypatch.setattr(settings, "smtp_host", "smtp.test")
            monkeypatch.setattr(settings, "smtp_from", "alerts@example.org")
            enabled = await client.patch("/api/v1/auth/notification-preferences", headers=headers,
                                         json={"email_alerts_enabled": True})
            assert enabled.status_code == 200, enabled.text
            assert enabled.json()["email_alerts_enabled"] is True
    asyncio.run(scenario())


def test_phone_verification_and_system_selected_phone_preferences_are_persisted(api_app, monkeypatch):
    import app.main as main_module
    sent_messages = []

    async def fake_send_sms(phone_number, message, integration=None):
        sent_messages.append((phone_number, message))
        return "sms-provider:accepted"

    monkeypatch.setattr(main_module, "sms_configured", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(main_module, "send_sms", fake_send_sms)
    enable_test_integration(api_app, "mobilesasa_sms")

    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            headers = {"Authorization": f"Bearer {created['access_token']}"}
            invalid_phone = await client.post("/api/v1/auth/phone-verification/request", headers=headers,
                                              json={"phone_number": "0712345678"})
            assert invalid_phone.status_code == 422
            requested = await client.post("/api/v1/auth/phone-verification/request", headers=headers,
                                          json={"phone_number": "+254712345678"})
            assert requested.status_code == 202, requested.text
            assert sent_messages and sent_messages[0][0] == "+254712345678"
            code = sent_messages[0][1].split("code is ", 1)[1].split(".", 1)[0]
            confirmed = await client.post("/api/v1/auth/phone-verification/confirm", headers=headers,
                                          json={"code": code})
            assert confirmed.status_code == 200, confirmed.text
            assert confirmed.json()["phone_verified"] is True
            assert confirmed.json()["phone_number"] == "+254712345678"
            enabled = await client.patch("/api/v1/auth/notification-preferences", headers=headers,
                                         json={"phone_alerts_enabled": True})
            assert enabled.status_code == 200, enabled.text
            assert enabled.json()["phone_alerts_enabled"] is True
            assert enabled.json()["phone_delivery_channel"] == "sms"
            rejected_channel_choice = await client.patch("/api/v1/auth/notification-preferences", headers=headers,
                                                        json={"sms_alerts_enabled": False})
            assert rejected_channel_choice.status_code == 422
    asyncio.run(scenario())


def test_phone_verification_expires_after_five_wrong_codes(api_app, monkeypatch):
    import app.main as main_module
    sent_messages = []

    async def fake_send_sms(phone_number, message, integration=None):
        sent_messages.append(message)
        return "sms-provider:accepted"

    monkeypatch.setattr(main_module, "sms_configured", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(main_module, "send_sms", fake_send_sms)
    enable_test_integration(api_app, "mobilesasa_sms")

    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            headers = {"Authorization": f"Bearer {created['access_token']}"}
            requested = await client.post("/api/v1/auth/phone-verification/request", headers=headers,
                                          json={"phone_number": "+254712345679"})
            assert requested.status_code == 202
            code = sent_messages[0].split("code is ", 1)[1].split(".", 1)[0]
            wrong_code = "000000" if code != "000000" else "999999"
            for _ in range(5):
                invalid = await client.post("/api/v1/auth/phone-verification/confirm", headers=headers,
                                            json={"code": wrong_code})
                assert invalid.status_code == 400
            expired = await client.post("/api/v1/auth/phone-verification/confirm", headers=headers,
                                        json={"code": "123456"})
            assert expired.status_code == 400
    asyncio.run(scenario())


def test_alert_approval_queues_sms_for_verified_opted_in_recipient(api_app, monkeypatch):
    import app.main as main_module
    import app.tasks as task_module

    queued = []
    monkeypatch.setattr(main_module, "sms_configured", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(task_module.deliver_alert_sms, "delay",
                        lambda alert_id, user_id: queued.append((alert_id, user_id)))

    async def scenario():
        async with client_for(api_app) as client:
            resident = await register(client)
            token = resident["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            location = (await client.post("/api/v1/locations", headers=headers, json={
                "name": "Phone alert location", "country_code": "KE", "county": "Tana River",
                "locality": "Hola", "latitude": -1.5, "longitude": 40.0,
            })).json()
            with api_app.state.test_session_factory() as db:
                user = db.scalar(select(User).where(User.email == "resident@example.org"))
                user.role = "ADMIN"
                user.phone_number = "+254712345678"
                user.phone_verified = True
                user.phone_alerts_enabled = True
                db.commit()
            payload = {
                "location_id": location["id"], "area_label": "Hola, Tana River", "severity": "HIGH",
                "title": "River level warning", "message": "A verified monitor reports rising water levels.",
                "safety_action": "Avoid river crossings and follow county emergency instructions.",
                "information_source": "County monitoring station report",
            }
            draft = await client.post("/api/v1/admin/alerts", headers=headers, json=payload)
            assert draft.status_code == 201, draft.text
            approved = await client.post(f"/api/v1/admin/alerts/{draft.json()['id']}/approve", headers=headers)
            assert approved.status_code == 200, approved.text
            assert approved.json()["sms_eligible_count"] == 1
            assert queued == [(draft.json()["id"], resident["user"]["id"])]
            with api_app.state.test_session_factory() as db:
                delivery = db.scalar(select(NotificationDelivery).where(
                    NotificationDelivery.alert_id == draft.json()["id"],
                    NotificationDelivery.channel == "sms"))
                assert delivery.status == "queued"
    asyncio.run(scenario())


def test_alert_approval_selects_whatsapp_when_mobile_sasa_is_not_enabled(api_app, monkeypatch):
    import app.main as main_module
    import app.tasks as task_module

    queued = []
    monkeypatch.setattr(main_module, "sms_configured", lambda *_args, **_kwargs: False)
    monkeypatch.setattr(main_module, "whatsapp_configured", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(task_module.deliver_alert_whatsapp, "delay",
                        lambda alert_id, user_id: queued.append((alert_id, user_id)))

    async def scenario():
        async with client_for(api_app) as client:
            resident = await register(client, "phone-fallback@example.org", "Phone Fallback")
            headers = {"Authorization": f"Bearer {resident['access_token']}"}
            location = (await client.post("/api/v1/locations", headers=headers, json={
                "name": "Fallback location", "country_code": "KE", "county": "Tana River",
                "locality": "Hola", "latitude": -1.5, "longitude": 40.0,
            })).json()
            with api_app.state.test_session_factory() as db:
                recipient = db.get(User, resident["user"]["id"])
                recipient.role = "ADMIN"
                recipient.phone_number = "+254712345680"
                recipient.phone_verified = True
                recipient.phone_alerts_enabled = True
                db.commit()
            payload = {
                "location_id": location["id"], "area_label": "Hola, Tana River", "severity": "HIGH",
                "title": "River warning", "message": "The river is rising.",
                "safety_action": "Avoid the crossing.", "information_source": "County monitoring station",
            }
            draft = await client.post("/api/v1/admin/alerts", headers=headers, json=payload)
            assert draft.status_code == 201, draft.text
            approved = await client.post(f"/api/v1/admin/alerts/{draft.json()['id']}/approve", headers=headers)
            assert approved.status_code == 200, approved.text
            assert approved.json()["sms_eligible_count"] == 0
            assert approved.json()["whatsapp_eligible_count"] == 1
            assert queued == [(draft.json()["id"], resident["user"]["id"])]
            with api_app.state.test_session_factory() as db:
                deliveries = db.scalars(select(NotificationDelivery).where(
                    NotificationDelivery.alert_id == draft.json()["id"],
                    NotificationDelivery.user_id == resident["user"]["id"],
                    NotificationDelivery.channel.in_(["sms", "whatsapp"]))).all()
                assert len(deliveries) == 1
                assert deliveries[0].channel == "whatsapp"
    asyncio.run(scenario())


def test_location_search_is_explicitly_disabled_without_provider(api_app):
    from app.core import settings

    async def scenario():
        original = settings.geocoder_provider
        settings.geocoder_provider = "none"
        try:
            async with client_for(api_app) as client:
                guest = (await client.post("/api/v1/public/session")).json()["session_token"]
                response = await client.get("/api/v1/locations/search?q=Hola%20Kenya",
                                            headers={"X-FG-Guest-Session": guest})
                assert response.status_code == 503
                assert "not configured" in response.json()["detail"]
        finally:
            settings.geocoder_provider = original
    asyncio.run(scenario())


def test_cookie_refresh_requires_browser_request_header(api_app):
    async def scenario():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api_app), base_url="http://test") as client:
            response = await client.post("/api/v1/auth/refresh")
            assert response.status_code == 403
    asyncio.run(scenario())


def test_weather_provider_response_persists_source_and_forecast(api_app, monkeypatch):
    from app.main import ATTRIBUTION

    async def fake_forecast(latitude, longitude, *, endpoint_url=None):
        valid = datetime.now(timezone.utc)
        return {
            "provider": "Open-Meteo", "product_kind": "forecast_model",
            "retrieved_at": valid, "valid_at": valid,
            "attribution": ATTRIBUTION, "model_metadata": {"latitude": latitude, "longitude": longitude},
            "current": {"precipitation": 1.2, "temperature_2m": 22.1},
            "hourly": [{"valid_at": valid + timedelta(hours=1), "precipitation_mm": 3.4,
                        "precipitation_probability": 70, "temperature_c": 22.0,
                        "relative_humidity_pct": 64, "wind_speed_kmh": 12.0}],
        }

    monkeypatch.setattr("app.main.fetch_forecast", fake_forecast)

    async def scenario():
        async with client_for(api_app) as client:
            user = await register(client)
            headers = {"Authorization": f"Bearer {user['access_token']}"}
            created = await client.post("/api/v1/locations", headers=headers, json={
                "name": "Provider test", "country_code": "KE", "latitude": -1.0, "longitude": 37.0,
            })
            location_id = created.json()["id"]
            refreshed = await client.post(f"/api/v1/locations/{location_id}/weather/refresh", headers=headers)
            assert refreshed.status_code == 200, refreshed.text
            assert refreshed.json()["provider"] == "Open-Meteo"
            stored = await client.get(f"/api/v1/locations/{location_id}/weather", headers=headers)
            assert stored.json()["status"] == "fresh"
            assert stored.json()["hourly"][0]["precipitation_mm"] == 3.4
            assert "not local gauge observations" in stored.json()["warning"]
    asyncio.run(scenario())


def test_glofas_modelled_discharge_is_persisted_and_location_scoped(api_app, monkeypatch):
    from app.main import RIVER_ATTRIBUTION, RIVER_PROVIDER_NAME

    async def fake_river_discharge(latitude, longitude, *, endpoint_url=None, api_key=None, auth_field=None):
        return {
            "provider": RIVER_PROVIDER_NAME,
            "product_kind": "modelled_river_discharge",
            "model": "GloFAS test model",
            "retrieved_at": datetime.now(timezone.utc),
            "requested_coordinates": {"latitude": latitude, "longitude": longitude},
            "model_coordinates": {"latitude": latitude + 0.01, "longitude": longitude - 0.01},
            "timezone": "GMT", "units": "m³/s", "attribution": RIVER_ATTRIBUTION,
            "series": [
                {"valid_date": date(2026, 12, 29), "discharge_m3s": 31.4},
                {"valid_date": date(2026, 12, 30), "discharge_m3s": 34.2},
            ],
        }

    monkeypatch.setattr("app.main.fetch_river_discharge", fake_river_discharge)

    async def scenario():
        async with client_for(api_app) as client:
            first = await register(client, "river-owner@example.org", "River Owner")
            headers = {"Authorization": f"Bearer {first['access_token']}"}
            location = await client.post("/api/v1/locations", headers=headers, json={
                "name": "River model point", "country_code": "KE", "county": "Tana River",
                "latitude": -1.5, "longitude": 40.0,
            })
            location_id = location.json()["id"]
            refreshed = await client.post(f"/api/v1/locations/{location_id}/river-discharge/refresh",
                                          headers=headers)
            assert refreshed.status_code == 200, refreshed.text
            assert refreshed.json()["product_kind"] == "modelled_river_discharge"
            stored = await client.get(f"/api/v1/locations/{location_id}/river-discharge", headers=headers)
            assert stored.status_code == 200
            assert stored.json()["series"][0]["discharge_m3s"] == 31.4
            assert stored.json()["model"] == "GloFAS test model"
            assert "not a gauge observation" in stored.json()["warning"]

            second = await register(client, "other-river-owner@example.org", "Another Resident")
            denied = await client.get(f"/api/v1/locations/{location_id}/river-discharge", headers={
                "Authorization": f"Bearer {second['access_token']}"
            })
            assert denied.status_code == 404
    asyncio.run(scenario())


def test_geocoder_result_parser_rejects_invalid_coordinates():
    from app.providers.geocoding import _normalise_results

    results = _normalise_results([
        {"display_name": "Hola, Kenya", "lat": "-1.49", "lon": "40.03",
         "address": {"country_code": "ke", "county": "Tana River", "town": "Hola"}},
        {"display_name": "bad", "lat": "not-a-number", "lon": "200"},
    ])
    assert len(results) == 1
    assert results[0]["country_code"] == "KE"
    assert results[0]["latitude"] == -1.49
    assert "OpenStreetMap contributors" in results[0]["attribution"]


def test_research_dataset_registration_and_training_queue_are_role_protected(api_app, monkeypatch):
    metadata = {
        "source_name": "Sourced study", "source_url": "https://example.org/dataset",
        "license": "CC BY 4.0", "geography": "Tana River County",
        "period": "2020-2024", "label_definition": "documented flood event within 24 hours",
        "sampling_method": "station observations matched to event reports",
        "known_limitations": "coverage gaps are documented",
    }

    async def scenario():
        async with client_for(api_app) as client:
            resident = await register(client)
            headers = {"Authorization": f"Bearer {resident['access_token']}"}
            denied = await client.post("/api/v1/research/datasets", headers=headers,
                                       data={"provenance": json.dumps(metadata)},
                                       files={"file": ("events.csv", b"x,y\n1,0\n", "text/csv")})
            assert denied.status_code == 403
            with api_app.state.test_session_factory() as db:
                account = db.scalar(select(User).where(User.email == "resident@example.org"))
                account.role = "RESEARCHER"
                db.commit()
            registered = await client.post("/api/v1/research/datasets", headers=headers,
                                           data={"provenance": json.dumps(metadata)},
                                           files={"file": ("events.csv", b"x,y\n1,0\n", "text/csv")})
            assert registered.status_code == 201, registered.text
            assert registered.json()["provenance"]["source_name"] == "Sourced study"
            assert "csv_content" not in registered.json()
            duplicate = await client.post("/api/v1/research/datasets", headers=headers,
                                          data={"provenance": json.dumps(metadata)},
                                          files={"file": ("events-copy.csv", b"x,y\n1,0\n", "text/csv")})
            assert duplicate.status_code == 409

            with api_app.state.test_session_factory() as db:
                account = db.scalar(select(User).where(User.email == "resident@example.org"))
                account.role = "ADMIN"
                db.commit()
            monkeypatch.setattr("app.tasks.train_research_dataset.delay", lambda job_id: None)
            started = await client.post("/api/v1/admin/training-jobs", headers=headers,
                                        json={"dataset_id": registered.json()["id"]})
            assert started.status_code == 202, started.text
            assert started.json()["status"] == "queued"
            duplicate_job = await client.post("/api/v1/admin/training-jobs", headers=headers,
                                              json={"dataset_id": registered.json()["id"]})
            assert duplicate_job.status_code == 409
    asyncio.run(scenario())


def test_configured_ai_adapters_can_run_logged_synthetic_inference(api_app, monkeypatch):
    async def fake_run_model(*args, **kwargs):
        return {"synthetic_probe": True}, 12

    monkeypatch.setattr("app.main.run_model", fake_run_model)

    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            headers = {"Authorization": f"Bearer {created['access_token']}"}
            with api_app.state.test_session_factory() as db:
                db.get(User, created["user"]["id"]).role = "SUPER_ADMIN"
                ensure_catalog(db)
                keys = ("crop_disease_ai", "livestock_triage_ai", "farm_prediction_ai")
                for key in keys:
                    record = db.get(ApiIntegration, key)
                    record.enabled = True
                    record.auth_type = "none"
                    record.endpoint_url = "https://models.example.org/v1"
                    record.extra_config = {"provider_mode": "openai_compatible", "model_id": "test-model"}
                db.commit()

            for key in keys:
                response = await client.post(
                    f"/api/v1/admin/api-integrations/{key}/inference-test", headers=headers)
                assert response.status_code == 200, response.text
                assert response.json()["status"] == "inference_ready"
                assert response.json()["contract_valid"] is True

            with api_app.state.test_session_factory() as db:
                for key in keys:
                    record = db.get(ApiIntegration, key)
                    assert record.health_status == "inference_ready"
                    append_log(db, record, "connection.test", "success", status_code=200)
                    assert record.health_status == "inference_ready"
                db.commit()

    asyncio.run(scenario())
