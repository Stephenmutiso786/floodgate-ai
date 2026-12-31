import asyncio
import shutil
import subprocess

import httpx
from sqlalchemy import select

from app.models import AuditLog, MonitoredLocation, Observation, SocialPost, User
from tests.conftest import register, test_png_bytes as png_bytes


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                             headers={"X-FG-Request": "web"})


def auth(account):
    return {"Authorization": f"Bearer {account['access_token']}"}


def test_community_guidelines_are_available_as_readable_sections(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            response = await client.get("/api/v1/social/guidelines")
            assert response.status_code == 200
            data = response.json()
            assert data["title"] == "FLOOD GATE Community Guidelines"
            assert len(data["sections"]) >= 6
            assert all(section["title"] and section["rules"] for section in data["sections"])
            assert "does not claim automated" in data["moderation_note"].lower()

    asyncio.run(scenario())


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
            permalink = await client.get(f"/api/v1/social/posts/{post['id']}")
            assert permalink.status_code == 200, permalink.text
            assert permalink.json()["author"]["username"] == "alice_social"
            profile = await client.get("/api/v1/social/profiles/alice_social")
            assert profile.status_code == 200, profile.text
            assert profile.json()["post_count"] == 1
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


def test_video_post_streams_ranges_and_downloads_processed_watermarked_file(api_app, tmp_path):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        import pytest
        pytest.skip("ffmpeg is required to exercise the video upload pipeline")
    source = tmp_path / "source.mp4"
    subprocess.run([
        ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi",
        "-i", "color=c=navy:s=320x480:d=1:r=24", "-an", "-c:v", "libx264",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(source),
    ], check=True, timeout=30)
    clip = source.read_bytes()

    async def scenario():
        async with client_for(api_app) as client:
            creator = await register(client, "video-creator@example.org", "Video Creator")
            created = await client.post("/api/v1/social/posts", headers=auth(creator),
                data={"caption": "Video buffering check", "media_kind": "video"},
                files={"media": ("source.mp4", clip, "video/mp4")})
            assert created.status_code == 201, created.text
            post = created.json()
            assert post["media_mime_type"] == "video/mp4"
            assert post["media_bytes"] > 0

            first_part = await client.get(post["media_url"], headers={"Range": "bytes=0-63"})
            assert first_part.status_code == 206
            assert first_part.headers["content-range"] == f"bytes 0-63/{post['media_bytes']}"
            assert len(first_part.content) == 64
            assert first_part.content[4:8] == b"ftyp"

            last_part = await client.get(post["media_url"], headers={"Range": "bytes=-64"})
            assert last_part.status_code == 206
            assert last_part.headers["content-range"] == f"bytes {post['media_bytes'] - 64}-{post['media_bytes'] - 1}/{post['media_bytes']}"
            assert len(last_part.content) == 64

            full_media = await client.get(post["media_url"])
            assert full_media.status_code == 200
            assert len(full_media.content) == post["media_bytes"]
            assert full_media.content != clip

            download = await client.get(f"/api/v1/social/posts/{post['id']}/download")
            assert download.status_code == 200
            assert download.content == full_media.content
            assert "attachment; filename=\"flood-gate-post-" in download.headers["content-disposition"]

    asyncio.run(scenario())


def test_community_observation_human_review_is_authorized_audited_and_stays_non_predictive(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            reporter = await register(client, "field-reporter@example.org", "Field Reporter")
            admin = await register(client, "report-reviewer@example.org", "Report Reviewer")
            headers = auth(reporter)
            created = await client.post("/api/v1/observations", headers=headers, json={
                "location_name": "River bridge", "county": "Tana River",
                "latitude": -1.2, "longitude": 40.1, "river_level_m": 2.4,
                "notes": "Water approached the bridge marker at 08:00.",
            })
            assert created.status_code == 201, created.text
            report_id = created.json()["observation"]["id"]
            assert created.json()["observation"]["review_status"] == "pending"
            assert created.json()["risk_assessment"] is None

            denied = await client.get("/api/v1/admin/observations", headers=headers)
            assert denied.status_code == 403
            with api_app.state.test_session_factory() as db:
                db.get(User, admin["user"]["id"]).role = "ADMIN"
                db.commit()

            queue = await client.get("/api/v1/admin/observations?review_status=pending", headers=auth(admin))
            assert queue.status_code == 200, queue.text
            assert queue.json()["reports"][0]["id"] == report_id
            reviewed = await client.patch(f"/api/v1/admin/observations/{report_id}/review",
                headers=auth(admin), json={"status": "verified",
                    "review_notes": "Checked the county field log reference TANA-OBS-31 and confirmed location and observed time."})
            assert reviewed.status_code == 200, reviewed.text
            assert reviewed.json()["review_status"] == "verified"
            assert "does not create a flood prediction" in reviewed.json()["message"]

            verified = await client.get("/api/v1/admin/observations?review_status=verified", headers=auth(admin))
            assert verified.status_code == 200
            assert verified.json()["reports"][0]["reviewer"]["id"] == admin["user"]["id"]
            with api_app.state.test_session_factory() as db:
                assert db.scalar(select(AuditLog.id).where(
                    AuditLog.actor_id == admin["user"]["id"], AuditLog.action == "observation.verified",
                    AuditLog.resource_id == str(report_id)))
            my_reports = await client.get("/api/v1/observations", headers=headers)
            assert my_reports.status_code == 200
            assert my_reports.json()[0]["review_status"] == "verified"

    asyncio.run(scenario())


def test_monitoring_officer_county_scope_limits_reports_and_warning_drafts(api_app):
    async def scenario():
        async with client_for(api_app) as client:
            reporter = await register(client, "county-reporter@example.org", "County Reporter")
            officer = await register(client, "county-officer@example.org", "County Officer")
            admin = await register(client, "county-admin@example.org", "County Admin")
            with api_app.state.test_session_factory() as db:
                db.get(User, officer["user"]["id"]).role = "MONITORING_OFFICER"
                db.get(User, admin["user"]["id"]).role = "ADMIN"
                db.add_all([
                    Observation(user_id=reporter["user"]["id"], location_name="Hola bridge", county="Tana River County",
                                latitude=-1.5, longitude=40.0, source="community_report"),
                    Observation(user_id=reporter["user"]["id"], location_name="Kilifi crossing", county="Kilifi",
                                latitude=-3.6, longitude=39.8, source="community_report"),
                ])
                tracked_location = MonitoredLocation(owner_id=reporter["user"]["id"], name="Hola bridge",
                    county="Tana River", latitude=-1.5, longitude=40.0)
                db.add(tracked_location)
                db.commit()
                tracked_location_id = tracked_location.id

            officer_headers = auth(officer)
            assert (await client.get("/api/v1/observations", headers=officer_headers)).json() == []
            assignment = await client.put(f"/api/v1/admin/users/{officer['user']['id']}/county-assignments",
                headers=auth(admin), json={"counties": ["tana river"]})
            assert assignment.status_code == 200, assignment.text
            assert assignment.json()["counties"] == ["Tana River"]
            scoped = await client.get("/api/v1/observations", headers=officer_headers)
            assert scoped.status_code == 200
            assert [row["county"] for row in scoped.json()] == ["Tana River County"]

            payload = {"area_label": "Kilifi County", "severity": "HIGH", "title": "Kilifi river rise",
                       "message": "A local report describes water rising near the crossing.",
                       "safety_action": "Avoid the crossing and follow county emergency instructions.",
                       "information_source": "Community report submitted today"}
            outside = await client.post("/api/v1/admin/alerts", headers=officer_headers, json=payload)
            assert outside.status_code == 403
            payload["area_label"] = "Tana River County and Kilifi County"
            mixed = await client.post("/api/v1/admin/alerts", headers=officer_headers, json=payload)
            assert mixed.status_code == 403
            payload["location_id"] = tracked_location_id
            payload["area_label"] = "Kilifi County"
            mismatched_location = await client.post("/api/v1/admin/alerts", headers=officer_headers, json=payload)
            assert mismatched_location.status_code == 403
            payload.pop("location_id")
            payload["area_label"] = "Hola, Tana River County"
            inside = await client.post("/api/v1/admin/alerts", headers=officer_headers, json=payload)
            assert inside.status_code == 201, inside.text
            payload["area_label"] = "Nairobi County"
            national_draft = await client.post("/api/v1/admin/alerts", headers=auth(admin), json=payload)
            assert national_draft.status_code == 201, national_draft.text
            officer_alerts = await client.get("/api/v1/admin/alerts", headers=officer_headers)
            assert officer_alerts.status_code == 200
            assert [row["id"] for row in officer_alerts.json()] == [inside.json()["id"]]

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
