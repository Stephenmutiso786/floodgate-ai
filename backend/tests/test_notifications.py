import asyncio

import httpx
from pydantic import SecretStr

from app.core import settings
from app.integrations import encrypt_secret
from app.models import ApiIntegration
from app.providers.notifications import (NotificationProviderError, send_sms,
                                        send_whatsapp_warning, sms_configured)


class FakeResponse:
    def __init__(self, payload, status_code=201):
        self.payload = payload
        self.status_code = status_code
        self.is_success = 200 <= status_code < 400

    def json(self):
        return self.payload


def test_mobilesasa_sms_uses_single_message_api_contract(monkeypatch):
    monkeypatch.setattr(settings, "integration_encryption_key", SecretStr("test-integration-encryption-key-0123456789"))
    integration = ApiIntegration(
        key="mobilesasa_sms", display_name="Mobile Sasa SMS", category="SMS notifications",
        enabled=True, auth_type="bearer", endpoint_url="https://api.mobilesasa.com/v1/send/message",
        secret_ciphertext=encrypt_secret("test-only-token"),
        extra_config={"sender_id": "FLOODGATE"},
    )
    captured = {}

    async def fake_post(self, url, *, headers, data=None, json=None):
        captured.update(url=url, headers=headers, data=data, json=json)
        return FakeResponse({"status": True, "responseCode": "0200", "messageId": "sms-test-1"})

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    monkeypatch.setattr("app.providers.notifications.validate_endpoint_url", lambda value: value)
    assert sms_configured(integration) is True
    reference = asyncio.run(send_sms("+254712345678", "Test warning", integration))
    assert reference == "sms-test-1"
    assert captured["url"] == "https://api.mobilesasa.com/v1/send/message"
    assert captured["headers"]["Authorization"] == "Bearer test-only-token"
    assert captured["json"] == {
        "senderID": "FLOODGATE", "phone": "+254712345678", "message": "Test warning",
    }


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
