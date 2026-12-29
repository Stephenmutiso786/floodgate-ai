import asyncio

import httpx
from pydantic import SecretStr

from app.core import settings
from app.providers.notifications import send_sms, send_whatsapp_warning


class FakeResponse:
    def __init__(self, payload, status_code=201):
        self.payload = payload
        self.status_code = status_code

    def json(self):
        return self.payload


def test_africas_talking_sms_request_stays_server_side(monkeypatch):
    captured = {}

    async def fake_post(self, url, *, headers, data=None, json=None):
        captured.update(url=url, headers=headers, data=data, json=json)
        return FakeResponse({"SMSMessageData": {"Recipients": [{
            "status": "Success", "messageId": "ATX-1",
        }]}})

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    monkeypatch.setattr(settings, "sms_provider", "africastalking")
    monkeypatch.setattr(settings, "sms_username", "sandbox-user")
    monkeypatch.setattr(settings, "sms_api_key", SecretStr("test-only-secret"))
    monkeypatch.setattr(settings, "sms_sender_id", "FLOODGATE")

    reference = asyncio.run(send_sms("+254712345678", "Test warning"))
    assert reference == "ATX-1"
    assert captured["url"] == settings.sms_api_base_url
    assert captured["headers"]["apiKey"] == "test-only-secret"
    assert captured["data"]["to"] == "+254712345678"
    assert captured["data"]["username"] == "sandbox-user"
    assert captured["data"]["from"] == "FLOODGATE"


def test_whatsapp_uses_approved_template_and_records_provider_reference(monkeypatch):
    captured = {}

    async def fake_post(self, url, *, headers, data=None, json=None):
        captured.update(url=url, headers=headers, data=data, json=json)
        return FakeResponse({"messages": [{"id": "wamid.test-1"}]})

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    monkeypatch.setattr(settings, "whatsapp_provider", "meta_cloud")
    monkeypatch.setattr(settings, "whatsapp_phone_number_id", "phone-id")
    monkeypatch.setattr(settings, "whatsapp_access_token", SecretStr("test-only-token"))
    monkeypatch.setattr(settings, "whatsapp_template_name", "flood_warning")
    monkeypatch.setattr(settings, "whatsapp_template_language", "en")

    reference = asyncio.run(send_whatsapp_warning(
        "+254712345678", severity="HIGH", area="Hola", title="River warning",
        message="Water level is rising.", safety_action="Avoid the crossing.",
        information_source="County station",
    ))
    assert reference == "wamid.test-1"
    assert captured["url"].endswith("/phone-id/messages")
    assert captured["headers"]["Authorization"] == "Bearer test-only-token"
    body = captured["json"]
    assert body["type"] == "template"
    assert body["template"]["name"] == "flood_warning"
    assert [item["text"] for item in body["template"]["components"][0]["parameters"]] == [
        "HIGH", "Hola", "River warning", "Water level is rising.",
        "Avoid the crossing.", "County station",
    ]
