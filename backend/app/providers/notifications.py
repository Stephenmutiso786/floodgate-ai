from __future__ import annotations

import asyncio
from typing import Any

import httpx

from app.core import settings
from app.integrations import decrypt_secret
from app.models import ApiIntegration


class NotificationProviderError(RuntimeError):
    def __init__(self, message: str, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


def sms_configured(integration: ApiIntegration | None = None) -> bool:
    # Olympus documents contact management in the supplied API material, but
    # not the SMS send contract. A Contacts API token must never enable delivery.
    return False


def whatsapp_configured(integration: ApiIntegration | None = None) -> bool:
    if integration is not None:
        return bool(integration.enabled and integration.auth_type == "bearer"
                    and integration.secret_ciphertext and integration.endpoint_url
                    and str(integration.extra_config.get("phone_number_id", "")).strip()
                    and str(integration.extra_config.get("template_name", "")).strip())
    return settings.whatsapp_provider.lower() == "meta_cloud" and bool(
        settings.whatsapp_phone_number_id and settings.whatsapp_access_token
        and settings.whatsapp_template_name
    )


async def _post_with_retry(url: str, *, headers: dict[str, str], data: dict[str, Any] | None = None,
                           json_body: dict[str, Any] | None = None) -> httpx.Response:
    last_error = None
    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
        for attempt in range(3):
            try:
                response = await client.post(url, headers=headers, data=data, json=json_body)
                if response.status_code == 429 or response.status_code >= 500:
                    if attempt < 2:
                        await asyncio.sleep(0.4 * (2 ** attempt))
                        continue
                    raise NotificationProviderError(f"Provider returned HTTP {response.status_code}.", retryable=True)
                if response.status_code >= 400:
                    raise NotificationProviderError(f"Provider rejected the request with HTTP {response.status_code}.")
                return response
            except httpx.TransportError as error:
                last_error = error
                if attempt < 2:
                    await asyncio.sleep(0.4 * (2 ** attempt))
                    continue
                raise NotificationProviderError("Provider transport failed after retries.", retryable=True) from error
    raise NotificationProviderError(f"Provider request failed ({type(last_error).__name__}).", retryable=True)


async def send_sms(phone_number: str, message: str,
                   integration: ApiIntegration | None = None) -> str:
    raise NotificationProviderError(
        "Olympus SMS delivery is not configured. The current API documentation needs its send-message endpoint, request fields and response contract."
    )


async def send_whatsapp_warning(phone_number: str, *, severity: str, area: str,
                                title: str, message: str, safety_action: str,
                                information_source: str,
                                integration: ApiIntegration | None = None) -> str:
    if not whatsapp_configured(integration):
        raise NotificationProviderError("WhatsApp provider is not configured.")
    if integration is not None:
        access_token = decrypt_secret(integration.secret_ciphertext)
        phone_number_id = str(integration.extra_config.get("phone_number_id", "")).strip()
        template_name = str(integration.extra_config.get("template_name", "")).strip()
        template_language = str(integration.extra_config.get("template_language", "en")).strip() or "en"
        url = f"{integration.endpoint_url.rstrip('/')}/{phone_number_id}/messages"
    else:
        access_token = settings.whatsapp_access_token.get_secret_value()
        phone_number_id = settings.whatsapp_phone_number_id
        template_name = settings.whatsapp_template_name
        template_language = settings.whatsapp_template_language
        url = (f"https://graph.facebook.com/{settings.whatsapp_graph_api_version}/"
               f"{phone_number_id}/messages")
    parameters = [severity, area, title, message, safety_action, information_source]
    request_body = {
        "messaging_product": "whatsapp",
        "to": phone_number,
        "type": "template",
        "template": {
            "name": template_name,
            "language": {"code": template_language},
            "components": [{"type": "body", "parameters": [
                {"type": "text", "text": value[:1024]} for value in parameters
            ]}],
        },
    }
    response = await _post_with_retry(
        url,
        headers={"Authorization": f"Bearer {access_token}",
                 "Content-Type": "application/json"},
        json_body=request_body,
    )
    try:
        message_id = response.json()["messages"][0]["id"]
    except (ValueError, KeyError, TypeError, IndexError) as error:
        raise NotificationProviderError("WhatsApp provider returned an invalid response.") from error
    return str(message_id)
