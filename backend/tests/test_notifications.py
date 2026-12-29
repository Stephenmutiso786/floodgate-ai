import asyncio

import httpx
from pydantic import SecretStr

from app.core import settings
from app.providers.notifications import (NotificationProviderError, send_sms,
                                        send_whatsapp_warning, sms_configured)


class FakeResponse:
    def __init__(self, payload, status_code=201):
        self.payload = payload
        self.status_code = status_code

    def json(self):
        return self.payload


def test_olympus_contacts_credentials_do_not_enable_sms_delivery():
    assert sms_configured() is False
    try:
        asyncio.run(send_sms("+254712345678", "Test warning"))
    except NotificationProviderError as error:
        assert "Olympus SMS delivery is not configured" in str(error)
    else:
        raise AssertionError("SMS delivery must remain disabled until Olympus documents its send contract.")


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
