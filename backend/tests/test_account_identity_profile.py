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
                "email": "profile-first@example.org", "full_name": "Profile First", "username": "profile_first",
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
                data={"phone_number": "+254711223344", "national_id_number": "12345678", "selfie_consent": "true"},
                files={
                    "id_front": ("front.png", png_bytes("red"), "image/png"),
                    "id_back": ("back.png", png_bytes("blue"), "image/png"),
                    "selfie_image": ("selfie.png", png_bytes("green"), "image/png"),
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
            social_picture = await client.get(
                "/api/v1/social/profiles/profile_first/picture", headers=headers,
            )
            assert social_picture.status_code == 200
            assert social_picture.headers["cache-control"] == "private, no-store"
            assert social_picture.content == picture.content
            with api_app.state.test_session_factory() as db:
                record = db.scalar(select(IdentityVerification))
                assert record.status == "pending"
                assert "12345678" not in record.national_id_ciphertext
                assert record.front_image_ciphertext != png_bytes("red").decode("latin1")
                assert record.selfie_image_ciphertext
                assert record.selfie_consent_at is not None
    asyncio.run(scenario())


def test_profile_requires_live_selfie_and_explicit_consent(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await client.post("/api/v1/auth/register", json={
                "email": "selfie-required@example.org", "full_name": "Selfie Required", "username": "selfie_required",
                "password": "A-long-test-password-392!",
            })
            headers = {"Authorization": f"Bearer {created.json()['access_token']}"}
            documents = {"id_front": ("front.png", png_bytes("red"), "image/png"),
                         "id_back": ("back.png", png_bytes("blue"), "image/png")}
            without_selfie = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254711224400", "national_id_number": "12345678", "selfie_consent": "true"},
                files=documents,
            )
            assert without_selfie.status_code == 422

            without_consent = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254711224400", "national_id_number": "12345678", "selfie_consent": "false"},
                files={**documents, "selfie_image": ("selfie.png", png_bytes("green"), "image/png")},
            )
            assert without_consent.status_code == 422

    asyncio.run(scenario())


def test_identity_documents_require_admin_and_review_is_audited(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await client.post("/api/v1/auth/register", json={
                "email": "id-review@example.org", "full_name": "ID Review", "username": "id_review",
                "password": "A-long-test-password-392!",
            })
            token = created.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            submitted = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254722334455", "national_id_number": "987654321", "selfie_consent": "true"},
                files={"id_front": ("front.png", png_bytes("red"), "image/png"),
                       "id_back": ("back.png", png_bytes("blue"), "image/png"),
                       "selfie_image": ("selfie.png", png_bytes("green"), "image/png")},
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
            assert docs.json()["selfie_image"]["data_base64"]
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


def test_admin_cannot_verify_identity_without_consent_record(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await client.post("/api/v1/auth/register", json={
                "email": "legacy-identity@example.org", "full_name": "Legacy Identity", "username": "legacy_identity",
                "password": "A-long-test-password-392!",
            })
            user_id = created.json()["user"]["id"]
            headers = {"Authorization": f"Bearer {created.json()['access_token']}"}
            submitted = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254722334466", "national_id_number": "987654321", "selfie_consent": "true"},
                files={"id_front": ("front.png", png_bytes("red"), "image/png"),
                       "id_back": ("back.png", png_bytes("blue"), "image/png"),
                       "selfie_image": ("selfie.png", png_bytes("green"), "image/png")},
            )
            assert submitted.status_code == 200, submitted.text
            with api_app.state.test_session_factory() as db:
                target = db.get(User, user_id)
                target.role = "ADMIN"
                record = db.scalar(select(IdentityVerification).where(IdentityVerification.user_id == user_id))
                record.selfie_image_ciphertext = None
                record.selfie_consent_at = None
                db.commit()
            rejected = await client.patch(
                f"/api/v1/admin/users/{user_id}/identity-review", headers=headers,
                json={"status": "verified"},
            )
            assert rejected.status_code == 409

    asyncio.run(scenario())


def test_super_admin_profile_is_verified_by_role_without_id_upload(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await client.post("/api/v1/auth/register", json={
                "email": "super-profile@example.org", "full_name": "Platform Steward", "username": "super_profile",
                "password": "A-long-test-password-392!",
            })
            assert created.status_code == 201, created.text
            token = created.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            user_id = created.json()["user"]["id"]
            with api_app.state.test_session_factory() as db:
                user = db.get(User, user_id)
                user.role = "SUPER_ADMIN"
                user.profile_complete = False
                user.identity_status = "not_submitted"
                db.commit()

            profile = await client.get("/api/v1/auth/me", headers=headers)
            assert profile.status_code == 200, profile.text
            assert profile.json()["profile_complete"] is True
            assert profile.json()["identity_status"] == "verified"

            completed = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254733445566"},
            )
            assert completed.status_code == 200, completed.text
            assert completed.json()["identity_status"] == "verified"
            with api_app.state.test_session_factory() as db:
                assert db.scalar(select(IdentityVerification).where(
                    IdentityVerification.user_id == user_id
                )) is None

    asyncio.run(scenario())


def test_profile_can_be_edited_and_phone_change_requires_reverification(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            created = await client.post("/api/v1/auth/register", json={
                "email": "profile-edit@example.org", "full_name": "Editable Profile", "username": "profile_edit",
                "password": "A-long-test-password-392!",
            })
            token = created.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}
            submitted = await client.post(
                "/api/v1/auth/profile/complete", headers=headers,
                data={"phone_number": "+254744556677", "national_id_number": "A12345678", "selfie_consent": "true"},
                files={"id_front": ("front.png", png_bytes("red"), "image/png"),
                       "id_back": ("back.png", png_bytes("blue"), "image/png"),
                       "selfie_image": ("selfie.png", png_bytes("green"), "image/png")},
            )
            assert submitted.status_code == 200, submitted.text
            user_id = submitted.json()["id"]
            with api_app.state.test_session_factory() as db:
                user = db.get(User, user_id)
                user.phone_verified = True
                user.sms_alerts_enabled = True
                user.whatsapp_alerts_enabled = True
                db.commit()

            updated = await client.patch("/api/v1/auth/profile", headers=headers, json={
                "full_name": "Updated Profile Name", "phone_number": "+254755667788",
            })
            assert updated.status_code == 200, updated.text
            assert updated.json()["full_name"] == "Updated Profile Name"
            assert updated.json()["phone_number"] == "+254755667788"
            assert updated.json()["phone_verified"] is False
            with api_app.state.test_session_factory() as db:
                user = db.get(User, user_id)
                assert user.sms_alerts_enabled is False
                assert user.whatsapp_alerts_enabled is False

    asyncio.run(scenario())
