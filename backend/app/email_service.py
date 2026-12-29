from __future__ import annotations

import asyncio
import smtplib
from email.message import EmailMessage
from urllib.parse import urlencode

from app.core import settings


def smtp_configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def _send(subject: str, recipient: str, body: str) -> None:
    if not smtp_configured():
        raise RuntimeError("Email delivery is not configured.")
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = settings.smtp_from
    message["To"] = recipient
    message.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as client:
        if settings.smtp_starttls:
            client.starttls()
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password.get_secret_value() if settings.smtp_password else "")
        client.send_message(message)


async def send_account_link(recipient: str, name: str, purpose: str, token: str) -> None:
    if purpose not in {"verify_email", "password_reset"}:
        raise ValueError("Unsupported account email action.")
    endpoint = "verify-email" if purpose == "verify_email" else "reset-password"
    link = f"{settings.frontend_base_url.rstrip('/')}/{endpoint}?{urlencode({'token': token})}"
    subject = "Verify your FLOOD GATE email" if purpose == "verify_email" else "Reset your FLOOD GATE password"
    duration = "24 hours" if purpose == "verify_email" else "1 hour"
    body = (
        f"Hello {name},\n\nUse this link to {('verify your email address' if purpose == 'verify_email' else 'choose a new password')}:\n"
        f"{link}\n\nThis link expires in {duration}. If you did not request this, you can ignore this message.\n"
    )
    await asyncio.to_thread(_send, subject, recipient, body)


async def send_alert_email(recipient: str, name: str, title: str, area: str,
                           severity: str, message: str, safety_action: str,
                           information_source: str) -> None:
    body = (
        f"Hello {name},\n\nFLOOD GATE alert for {area}\nSeverity: {severity}\n\n{title}\n\n"
        f"{message}\n\nRecommended safety action: {safety_action}\n\n"
        f"Information source: {information_source}\n\nFollow instructions from your local emergency authorities.\n"
    )
    await asyncio.to_thread(_send, f"FLOOD GATE alert: {severity} — {area}", recipient, body)
