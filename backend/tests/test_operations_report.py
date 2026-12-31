import asyncio

import httpx
from sqlalchemy import select

from app.models import AuditLog, User
from tests.conftest import register


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                             headers={"X-FG-Request": "web"})


def test_operations_report_returns_audited_private_pdf(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            account = await register(client, email="operations-report@example.org")
            token = account["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            with api_app.state.test_session_factory() as db:
                user = db.get(User, account["user"]["id"])
                user.role = "MONITORING_OFFICER"
                db.commit()

            response = await client.get("/api/v1/admin/reports/operations.pdf", headers=headers)
            assert response.status_code == 200, response.text
            assert response.headers["content-type"].startswith("application/pdf")
            assert response.headers["cache-control"] == "private, no-store"
            assert response.content.startswith(b"%PDF-1.4")
            assert b"No validated flood-event prediction model is deployed" in response.content
            with api_app.state.test_session_factory() as db:
                assert db.scalar(select(AuditLog).where(
                    AuditLog.action == "admin.operations_report_downloaded"
                )) is not None

    asyncio.run(scenario())
