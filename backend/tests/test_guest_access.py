import asyncio
from datetime import datetime, timedelta, timezone

import httpx
import jwt
from sqlalchemy import select

from app.core import settings
from app.models import Alert, MonitoredLocation, User, utcnow
from tests.conftest import register


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                             headers={"X-FG-Request": "web"})


async def guest_headers(client):
    response = await client.post("/api/v1/public/session")
    assert response.status_code == 201, response.text
    return {"X-FG-Guest-Session": response.json()["session_token"]}


def test_guest_can_read_public_alerts_but_not_private_location_or_admin_data(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            anonymous = await guest_headers(client)
            with api_app.state.test_session_factory() as db:
                location = MonitoredLocation(owner_id=created["user"]["id"], name="Private sensor",
                                             latitude=-1.4, longitude=40.0, country_code="KE")
                db.add(location)
                db.flush()
                db.add(Alert(location_id=location.id, created_by_id=created["user"]["id"],
                             approved_by_id=created["user"]["id"], area_label="Public county notice",
                             severity="HIGH", title="Approved warning", message="Avoid the river crossing.",
                             safety_action="Follow county emergency directions.", information_source="County notice 18",
                             state="active", starts_at=utcnow() - timedelta(minutes=2),
                             expires_at=utcnow() + timedelta(hours=2)))
                db.commit()

            public = await client.get("/api/v1/alerts/public", headers=anonymous)
            assert public.status_code == 200
            assert len(public.json()["alerts"]) == 1
            alert = public.json()["alerts"][0]
            assert alert["title"] == "Approved warning"
            assert "location_id" not in alert
            assert "created_by_id" not in alert
            assert (await client.get("/api/v1/alerts/public")).status_code == 401
            assert (await client.get("/api/v1/locations")).status_code == 401
            assert (await client.get("/api/v1/admin/access-settings")).status_code == 401
    asyncio.run(scenario())


def test_super_admin_can_control_public_modules_and_guest_endpoints_enforce_it(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client, "super@example.org", "System Administrator")
            anonymous = await guest_headers(client)
            with api_app.state.test_session_factory() as db:
                user = db.scalar(select(User).where(User.email == "super@example.org"))
                user.role = "SUPER_ADMIN"
                db.commit()
            headers = {"Authorization": f"Bearer {created['access_token']}"}
            settings = await client.get("/api/v1/admin/access-settings", headers=headers)
            assert settings.status_code == 200, settings.text
            assert settings.json()["enabled"] is True
            updated = await client.put("/api/v1/admin/access-settings", headers=headers, json={
                "enabled": True, "public_modules": ["alerts"],
                "requests_per_minute": 15, "session_minutes": 60,
            })
            assert updated.status_code == 200, updated.text
            assert updated.json()["public_modules"] == ["alerts"]
            assert (await client.get("/api/v1/public/weather?latitude=-1.2&longitude=36.8", headers=anonymous)).status_code == 403
            assert (await client.get("/api/v1/public/predictions/status", headers=anonymous)).status_code == 403
            assert (await client.get("/api/v1/locations/search?q=Nairobi", headers=anonymous)).status_code == 403
            assert (await client.get("/api/v1/alerts/public", headers=anonymous)).status_code == 200
    asyncio.run(scenario())


def test_regular_user_cannot_change_guest_access_policy(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client)
            response = await client.put("/api/v1/admin/access-settings", headers={
                "Authorization": f"Bearer {created['access_token']}"
            }, json={"enabled": False, "public_modules": [], "requests_per_minute": 30, "session_minutes": 60})
            assert response.status_code == 403
    asyncio.run(scenario())


def test_guest_weather_returns_attributed_provider_output(api_app, monkeypatch):
    async def scenario():
        async def fake_forecast(latitude, longitude, *, endpoint_url=None):
            return {"provider": "Open-Meteo", "product_kind": "forecast_model", "retrieved_at": utcnow(),
                    "valid_at": utcnow(), "attribution": "Open-Meteo attribution", "current": {
                        "temperature_2m": 24, "precipitation": 0.1, "relative_humidity_2m": 65,
                        "wind_speed_10m": 8,
                    }, "hourly": [{"valid_at": utcnow(), "precipitation_mm": 0.1,
                                  "precipitation_probability": 10, "temperature_c": 24,
                                  "relative_humidity_pct": 65, "wind_speed_kmh": 8}]}

        monkeypatch.setattr("app.main.fetch_forecast", fake_forecast)
        async with client_for(api_app) as client:
            anonymous = await guest_headers(client)
            response = await client.get("/api/v1/public/weather?latitude=-1.2864&longitude=36.8172", headers=anonymous)
            assert response.status_code == 200, response.text
            assert response.json()["provider"] == "Open-Meteo"
            assert response.json()["current"]["temperature_2m"] == 24
            assert response.json()["attribution"] == "Open-Meteo attribution"
            assert "not a local gauge" in response.json()["warning"]
    asyncio.run(scenario())


def test_public_session_expires_and_guest_endpoints_reject_expired_session(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client, "expiry@example.org", "Expiry Administrator")
            with api_app.state.test_session_factory() as db:
                user = db.scalar(select(User).where(User.email == "expiry@example.org"))
                user.role = "SUPER_ADMIN"
                db.commit()
            admin_headers = {"Authorization": f"Bearer {created['access_token']}"}
            updated = await client.put("/api/v1/admin/access-settings", headers=admin_headers, json={
                "enabled": True, "public_modules": ["alerts"],
                "requests_per_minute": 30, "session_minutes": 15,
            })
            assert updated.status_code == 200, updated.text
            issued = await client.post("/api/v1/public/session")
            assert issued.status_code == 201, issued.text
            assert issued.json()["session_minutes"] == 15
            claims = jwt.decode(issued.json()["session_token"], settings.jwt_secret.get_secret_value(),
                                algorithms=["HS256"])
            assert claims["type"] == "guest"
            assert claims["scope"] == "public-explore"

            expired = jwt.encode({
                "type": "guest", "scope": "public-explore",
                "iat": datetime.now(timezone.utc) - timedelta(minutes=2),
                "exp": datetime.now(timezone.utc) - timedelta(minutes=1), "jti": "expired-test-session",
            }, settings.jwt_secret.get_secret_value(), algorithm="HS256")
            rejected = await client.get("/api/v1/alerts/public", headers={"X-FG-Guest-Session": expired})
            assert rejected.status_code == 401
    asyncio.run(scenario())


def test_guest_access_config_enforces_configured_request_limit(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await register(client, "limit@example.org", "Limit Administrator")
            with api_app.state.test_session_factory() as db:
                user = db.scalar(select(User).where(User.email == "limit@example.org"))
                user.role = "SUPER_ADMIN"
                db.commit()
            headers = {"Authorization": f"Bearer {created['access_token']}"}
            saved = await client.put("/api/v1/admin/access-settings", headers=headers, json={
                "enabled": True, "public_modules": ["dashboard", "map", "alerts", "weather", "predictions", "agriculture", "education"],
                "requests_per_minute": 5, "session_minutes": 30,
            })
            assert saved.status_code == 200, saved.text
            responses = [await client.get("/api/v1/public/access") for _ in range(6)]
            assert [response.status_code for response in responses[:5]] == [200] * 5
            assert responses[5].status_code == 429
    asyncio.run(scenario())
