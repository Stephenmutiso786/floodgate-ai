import asyncio
import io

import httpx
from PIL import Image
from sqlalchemy import select

from app.models import IdentityVerification, User


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                             headers={"X-FG-Request": "web"})


def png_bytes(color="green") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), color).save(buffer, format="PNG")
    return buffer.getvalue()


def test_new_account_is_gated_until_private_profile_submission(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            response = await client.post("/api/v1/auth/register", json={
                "email": "profile-first@example.org", "full_name": "Profile First",
                "password": "A-long-test-password-392!",
            })
            assert response.status_code == 201, response.text
            created = response.json()
            token = created["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            assert created["user"]["profile_complete"] is False
            assert created["user"]["identity_status"] == "not_submitted"

            blocked = await client.get("/api/v1/locations", headers=headers)
            assert blocked.status_code == 428
            me = await client.get("/api/v1/auth/me", headers=headers)
            assert me.status_code == 200
            assert me.json()["profile_complete"] is False

            submitted = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254711223344", "national_id_number": "12345678"},
                files={
                    "id_front": ("front.png", png_bytes("red"), "image/png"),
                    "id_back": ("back.png", png_bytes("blue"), "image/png"),
                    "profile_picture": ("portrait.png", png_bytes("purple"), "image/png"),
                },
            )
            assert submitted.status_code == 200, submitted.text
            profile = submitted.json()
            assert profile["profile_complete"] is True
            assert profile["identity_status"] == "pending"
            assert profile["phone_number"] == "+254711223344"
            assert profile["phone_verified"] is False
            assert profile["has_profile_picture"] is True
            assert "national_id_number" not in profile
            assert (await client.get("/api/v1/locations", headers=headers)).status_code == 200

            picture = await client.get("/api/v1/auth/profile-picture", headers=headers)
            assert picture.status_code == 200
            assert picture.headers["cache-control"] == "private, no-store"
            assert picture.content.startswith(b"\x89PNG\r\n\x1a\n")
            with api_app.state.test_session_factory() as db:
                record = db.scalar(select(IdentityVerification))
                assert record.status == "pending"
                assert "12345678" not in record.national_id_ciphertext
                assert record.front_image_ciphertext != png_bytes("red").decode("latin1")
    asyncio.run(scenario())


def test_identity_documents_require_admin_and_review_is_audited(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await client.post("/api/v1/auth/register", json={
                "email": "id-review@example.org", "full_name": "ID Review",
                "password": "A-long-test-password-392!",
            })
            token = created.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            submitted = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254722334455", "national_id_number": "987654321"},
                files={"id_front": ("front.png", png_bytes("red"), "image/png"),
                       "id_back": ("back.png", png_bytes("blue"), "image/png")},
            )
            assert submitted.status_code == 200, submitted.text
            user_id = submitted.json()["id"]
            denied = await client.get(f"/api/v1/admin/users/{user_id}/identity-documents", headers=headers)
            assert denied.status_code == 403

            with api_app.state.test_session_factory() as db:
                user = db.get(User, user_id)
                user.role = "ADMIN"
                db.commit()
            docs = await client.get(f"/api/v1/admin/users/{user_id}/identity-documents", headers=headers)
            assert docs.status_code == 200, docs.text
            assert docs.headers["cache-control"] == "private, no-store"
            assert docs.json()["national_id_number"] == "987654321"
            assert docs.json()["front_image"]["data_base64"]
            review = await client.patch(f"/api/v1/admin/users/{user_id}/identity-review", headers=headers,
                                        json={"status": "verified"})
            assert review.status_code == 200, review.text
            assert review.json()["identity_status"] == "verified"
            rejected_without_reason = await client.patch(
                f"/api/v1/admin/users/{user_id}/identity-review", headers=headers,
                json={"status": "rejected"},
            )
            assert rejected_without_reason.status_code == 422
    asyncio.run(scenario())
