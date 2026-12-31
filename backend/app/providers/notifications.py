from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx

from app.core import settings
from app.integrations import decrypt_secret, validate_endpoint_url
from app.models import ApiIntegration


class NotificationProviderError(RuntimeError):
    def __init__(self, message: str, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


def sms_configured(integration: ApiIntegration | None = None) -> bool:
    if not integration or not integration.enabled or integration.auth_type != "bearer" or not integration.secret_ciphertext:
        return False
    if integration.key == "mobilesasa_sms":
        sender_id = str(integration.extra_config.get("sender_id", "")).strip()
        return integration.endpoint_url == "https://api.mobilesasa.com/v1/send/message" and bool(
            sender_id and (len(sender_id) <= 11 and sender_id.isalnum() or
                           sender_id.isdigit() and 8 <= len(sender_id) <= 15)
        )
    if integration.key == "olympus_sms":
        return bool(integration.endpoint_url and
                    str(integration.extra_config.get("sender_id", "")).strip())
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
    if integration is not None and integration.key == "mobilesasa_sms":
        return await _send_mobilesasa_sms(phone_number, message, integration)
    return await _send_olympus_sms(phone_number, message, integration)


async def _send_mobilesasa_sms(phone_number: str, message: str,
                               integration: ApiIntegration | None) -> str:
    if not sms_configured(integration):
        raise NotificationProviderError("Mobile Sasa SMS is not configured with a saved bearer token and sender ID.")
    if integration.endpoint_url != "https://api.mobilesasa.com/v1/send/message":
        raise NotificationProviderError("Mobile Sasa endpoint must use the official single-message API URL.")
    recipient = phone_number.strip().replace(" ", "").replace("-", "")
    if not recipient.startswith("+"):
        recipient = f"+{recipient}"
    if not recipient[1:].isdigit() or not 8 <= len(recipient[1:]) <= 15:
        raise NotificationProviderError("Enter a valid phone number with its country code.")
    message = message.strip()
    if not message:
        raise NotificationProviderError("SMS message cannot be empty.")
    sender_id = str(integration.extra_config.get("sender_id", "")).strip()
    secret = decrypt_secret(integration.secret_ciphertext)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0), follow_redirects=False) as client:
            response = await client.post(
                integration.endpoint_url,
                headers={"Authorization": f"Bearer {secret}",
                         "Content-Type": "application/json", "Accept": "application/json"},
                json={"senderID": sender_id, "phone": recipient, "message": message[:1500]},
            )
    except httpx.HTTPError as error:
        # The provider may have queued the SMS before the connection failed; never auto-retry a send.
        raise NotificationProviderError(
            "Mobile Sasa did not return a send confirmation. Check provider message history before retrying."
        ) from error
    if not response.is_success:
        raise NotificationProviderError(
            f"Mobile Sasa returned HTTP {response.status_code}; check provider message history before retrying."
        )
    try:
        payload = response.json()
    except ValueError as error:
        raise NotificationProviderError("Mobile Sasa returned an invalid SMS response.") from error
    if not isinstance(payload, dict) or payload.get("status") is not True or str(payload.get("responseCode")) != "0200":
        provider_message = str(payload.get("message", ""))[:220] if isinstance(payload, dict) else ""
        response_code = str(payload.get("responseCode", "")) if isinstance(payload, dict) else ""
        if response_code == "0402":
            detail = "Mobile Sasa has insufficient SMS balance. Top up the account before sending."
        elif response_code == "0401":
            detail = "Mobile Sasa rejected the saved API token. Check the token in API Management."
        elif response_code == "0403":
            detail = "The Mobile Sasa token does not have permission to send SMS."
        elif response_code == "0409":
            detail = "Mobile Sasa blocked this duplicate message. An OTP sender must allow duplicate sends for repeat codes."
        else:
            detail = f"Mobile Sasa did not accept the SMS request: {provider_message or 'invalid provider response'}"
        raise NotificationProviderError(detail)
    reference = payload.get("messageId")
    if not reference:
        raise NotificationProviderError("Mobile Sasa accepted the request without returning a message ID.")
    return str(reference)


async def _send_olympus_sms(phone_number: str, message: str,
                            integration: ApiIntegration | None = None) -> str:
    if not sms_configured(integration):
        raise NotificationProviderError("Olympus SMS is not configured with a saved token and sender ID.")
    parts = urlsplit(validate_endpoint_url(integration.endpoint_url))
    if not parts.path.rstrip("/").endswith("/api/v3/contacts"):
        raise NotificationProviderError("Olympus endpoint must use the OTS v3 contacts API base URL.")
    send_path = parts.path.rstrip("/")[:-len("/contacts")] + "/sms/send"
    url = validate_endpoint_url(urlunsplit((parts.scheme, parts.netloc, send_path, "", "")))
    recipient = phone_number.strip().replace(" ", "").replace("-", "")
    if recipient.startswith("+"):
        recipient = recipient[1:]
    if not recipient.isdigit() or not 8 <= len(recipient) <= 15:
        raise NotificationProviderError("Olympus requires the recipient phone number with its country code.")
    sender_id = str(integration.extra_config.get("sender_id", "")).strip()
    if not sender_id or not sender_id.isalnum() or not (
        (sender_id.isdigit() and 8 <= len(sender_id) <= 15) or
        (not sender_id.isdigit() and len(sender_id) <= 11)
    ):
        raise NotificationProviderError("Configure an Olympus sender ID with 1–11 letters or an 8–15 digit sender number.")
    secret = decrypt_secret(integration.secret_ciphertext)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0), follow_redirects=False) as client:
            response = await client.post(
                url,
                headers={"Authorization": f"Bearer {secret}",
                         "Content-Type": "application/json", "Accept": "application/json"},
                json={"recipient": recipient, "sender_id": sender_id,
                      "type": "plain", "message": message[:1500]},
            )
    except httpx.HTTPError as error:
        raise NotificationProviderError(
            "Olympus SMS request did not return a confirmation. Check provider message history before retrying."
        ) from error
    if not response.is_success:
        raise NotificationProviderError(
            f"Olympus returned HTTP {response.status_code}; check provider message history before retrying."
        )
    try:
        payload = response.json()
    except ValueError as error:
        raise NotificationProviderError("Olympus returned an invalid SMS response.") from error
    if not isinstance(payload, dict) or str(payload.get("status", "")).casefold() != "success":
        provider_message = str(payload.get("message", ""))[:220] if isinstance(payload, dict) else ""
        raise NotificationProviderError(
            f"Olympus did not accept the SMS request: {provider_message or 'invalid provider response'}"
        )
    data = payload.get("data")
    if not isinstance(data, dict):
        raise NotificationProviderError("Olympus accepted the request without returning an SMS reference.")
    reference = data.get("uid") or data.get("id")
    if not reference:
        raise NotificationProviderError("Olympus accepted the request without returning an SMS reference.")
    return str(reference)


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
