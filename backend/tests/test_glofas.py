import asyncio

import httpx
from pydantic import SecretStr

from app.core import settings
from app.providers.glofas import fetch_river_discharge


class FakeResponse:
    status_code = 200
    headers = {}

    def json(self):
        return {
            "latitude": -1.51,
            "longitude": 40.02,
            "timezone": "GMT",
            "daily_units": {"river_discharge": "m³/s"},
            "daily": {
                "time": ["2026-12-29", "2026-12-30"],
                "river_discharge": [31.4, None],
            },
        }

    def raise_for_status(self):
        return None


def test_glofas_provider_parses_daily_series_and_labels_model_coordinates(monkeypatch):
    calls = []

    async def fake_get(self, url, *, params):
        calls.append((url, params))
        return FakeResponse()

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    result = asyncio.run(fetch_river_discharge(-1.5, 40.0))

    assert result["product_kind"] == "modelled_river_discharge"
    assert result["model_coordinates"] == {"latitude": -1.51, "longitude": 40.02}
    assert result["series"][0]["valid_date"].isoformat() == "2026-12-29"
    assert result["series"][0]["discharge_m3s"] == 31.4
    assert result["series"][1]["discharge_m3s"] is None
    assert calls[0][1]["daily"] == "river_discharge"
    assert calls[0][1]["timezone"] == "GMT"
    assert "not a gauge observation" in result["attribution"]


def test_glofas_optional_commercial_key_uses_customer_endpoint(monkeypatch):
    calls = []

    async def fake_get(self, url, *, params):
        calls.append((url, params))
        return FakeResponse()

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    monkeypatch.setattr(settings, "flood_api_key", SecretStr("test-commercial-key"))
    asyncio.run(fetch_river_discharge(-1.5, 40.0))

    assert calls[0][0] == "https://customer-api.open-meteo.com/v1/flood"
    assert calls[0][1]["apikey"] == "test-commercial-key"
