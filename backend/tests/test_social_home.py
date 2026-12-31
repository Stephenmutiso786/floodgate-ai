import asyncio

import httpx
from sqlalchemy import select

from app.models import SocialPost, User
from tests.conftest import register, test_png_bytes as png_bytes


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                             headers={"X-FG-Request": "web"})


def auth(account):
    return {"Authorization": f"Bearer {account['access_token']}"}


def test_public_feed_watermarked_upload_anon_likes_and_mutual_follow_chat(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            alice = await register(client, "alice-social@example.org", "Alice Social")
            bob = await register(client, "bob-social@example.org", "Bob Social")

            created = await client.post("/api/v1/social/posts", headers=auth(alice),
                data={"caption": "Community field update", "media_kind": "image"},
                files={"media": ("field.png", png_bytes(), "image/png")})
            assert created.status_code == 201, created.text
            post = created.json()
            assert post["author"]["username"] == "alice_social"
            assert post["media_mime_type"] == "image/jpeg"

            feed = await client.get("/api/v1/social/feed")
            assert feed.status_code == 200, feed.text
            assert any(row["id"] == post["id"] for row in feed.json()["posts"])
            media = await client.get(post["media_url"])
            assert media.status_code == 200
            assert media.headers["content-type"].startswith("image/jpeg")
            assert media.content.startswith(b"\xff\xd8")
            assert media.headers["x-content-type-options"] == "nosniff"

            liked = await client.post(f"/api/v1/social/public/posts/{post['id']}/like")
            assert liked.status_code == 200, liked.text
            assert liked.json()["liked"] is True
            refreshed = await client.get("/api/v1/social/feed")
            public_post = next(row for row in refreshed.json()["posts"] if row["id"] == post["id"])
            assert public_post["liked_by_me"] is True
            assert public_post["likes"] == 1

            # Comments and posts require a signed-in, complete account.
            denied = await client.post(f"/api/v1/social/posts/{post['id']}/comments", json={"body": "hello"})
            assert denied.status_code == 401

            follow_alice = await client.post("/api/v1/social/profiles/alice_social/follow", headers=auth(bob))
            follow_bob = await client.post("/api/v1/social/profiles/bob_social/follow", headers=auth(alice))
            assert follow_alice.json()["status"] == follow_bob.json()["status"] == "active"
            opened = await client.post("/api/v1/social/conversations/bob_social", headers=auth(alice))
            assert opened.status_code == 201, opened.text
            conversation_id = opened.json()["id"]
            sent = await client.post(f"/api/v1/social/conversations/{conversation_id}/messages",
                                     headers=auth(alice), json={"body": "Are you safe?"})
            assert sent.status_code == 201, sent.text
            received = await client.get(f"/api/v1/social/conversations/{conversation_id}/messages",
                                        headers=auth(bob))
            assert received.status_code == 200
            assert received.json()[0]["body"] == "Are you safe?"

            blocked = await client.post("/api/v1/social/profiles/alice_social/block", headers=auth(bob))
            assert blocked.status_code == 200, blocked.text
            blocked_profile = await client.get("/api/v1/social/profiles/alice_social", headers=auth(bob))
            assert blocked_profile.status_code == 404
            blocked_chat = await client.get(f"/api/v1/social/conversations/{conversation_id}/messages",
                                           headers=auth(bob))
            assert blocked_chat.status_code == 403

    asyncio.run(scenario())


def test_unique_username_suggestions_private_feed_and_deactivation(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            owner = await register(client, "handle-owner@example.org", "Handle Owner")
            suggestions = await client.get("/api/v1/auth/usernames/suggestions?username=handle_owner")
            assert suggestions.status_code == 200
            assert suggestions.json()["available"] is False
            assert suggestions.json()["suggestions"]

            private = await client.patch("/api/v1/social/privacy", headers=auth(owner),
                                         json={"is_private": True})
            assert private.status_code == 200
            feed = await client.get("/api/v1/social/feed")
            assert all(post["author"]["username"] != "handle_owner" for post in feed.json()["posts"])

            deactivated = await client.post("/api/v1/auth/deactivate", headers=auth(owner))
            assert deactivated.status_code == 200, deactivated.text
            restored = await client.post("/api/v1/auth/reactivate", headers=auth(owner))
            assert restored.status_code == 200, restored.text
            assert restored.json()["account_status"] == "active"

    asyncio.run(scenario())


def test_admin_moderation_report_binding_and_appeal_review(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            author = await register(client, "moderated-author@example.org", "Moderated Author")
            reporter = await register(client, "content-reporter@example.org", "Content Reporter")
            admin = await register(client, "safety-admin@example.org", "Safety Admin")
            with api_app.state.test_session_factory() as db:
                admin_user = db.get(User, admin["user"]["id"])
                admin_user.role = "SUPER_ADMIN"
                db.commit()

            created = await client.post("/api/v1/social/posts", headers=auth(author),
                data={"caption": "Reportable update", "media_kind": "image"},
                files={"media": ("report.png", png_bytes(), "image/png")})
            assert created.status_code == 201, created.text
            report = await client.post("/api/v1/social/reports", headers=auth(reporter),
                                       json={"post_id": created.json()["id"], "reason": "spam"})
            assert report.status_code == 201, report.text
            report_id = report.json()["id"]

            reports = await client.get("/api/v1/social/admin/reports", headers=auth(admin))
            assert reports.status_code == 200
            assert reports.json()[0]["reported_user"]["id"] == author["user"]["id"]

            wrong_target = await client.post("/api/v1/social/admin/actions", headers=auth(admin), json={
                "user_id": reporter["user"]["id"], "report_id": report_id,
                "action": "suspend", "reason": "The linked report is about another account.",
                "suspension_hours": 24,
            })
            assert wrong_target.status_code == 409

            action = await client.post("/api/v1/social/admin/actions", headers=auth(admin), json={
                "user_id": author["user"]["id"], "report_id": report_id,
                "action": "suspend", "reason": "Reviewed report violates the spam rule.",
                "suspension_hours": 24,
            })
            assert action.status_code == 200, action.text
            assert action.json()["account_status"] == "suspended"
            appeal = await client.post("/api/v1/social/me/appeal", headers=auth(author),
                                       json={"message": "I disagree with this report and request a review."})
            assert appeal.status_code == 201, appeal.text
            reviewed = await client.post(f"/api/v1/social/admin/appeals/{appeal.json()['id']}/review",
                headers=auth(admin), json={"status": "accepted", "reviewer_note": "Appeal reviewed and accepted."})
            assert reviewed.status_code == 200, reviewed.text
            assert reviewed.json()["account_status"] == "active"

            with api_app.state.test_session_factory() as db:
                record = db.scalar(select(SocialPost).where(SocialPost.id == created.json()["id"]))
                assert record is not None
                assert db.get(User, author["user"]["id"]).account_status == "active"

    asyncio.run(scenario())
