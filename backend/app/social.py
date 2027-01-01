from __future__ import annotations

import json
import re
import secrets
from datetime import timedelta, timezone
from typing import Any

import jwt

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import case, event, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import get_db, settings
from app.limiter import enforce_rate_limit
from app.models import (AnonymousSocialLike, AuditLog, SocialBlock, SocialComment,
                        SocialContentReport, SocialConversation, SocialFollow, SocialLike,
                        SocialMessage, SocialModerationAction, SocialModerationAppeal,
                        SocialImpersonationSession, SocialPost, SocialPostTag, SocialStory,
                        User, UserProfileImage, utcnow)
from app.schemas import (SocialAppealReview, SocialCommentCreate, SocialMessageCreate,
                         SocialModerationActionCreate, SocialModerationAppealCreate,
                         SocialReportCreate, PrivacyUpdate, SocialSettingsUpdate, SocialAdminFollowUpdate,
                         SocialImpersonationCreate)
from app.security import (bearer, get_current_user as platform_current_user,
                          get_authenticated_user, opaque_hash, require_roles)
from app.social_media import (MAX_AUDIO_BYTES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES,
                              PHOTO_FILTERS, PHOTO_THEMES, prepare_social_media)

router = APIRouter(prefix="/api/v1/social", tags=["community-home"])


@event.listens_for(Session, "before_commit")
def _audit_impersonated_social_changes(db: Session) -> None:
    context = db.info.get("social_impersonation")
    if not context:
        return
    changed = [item for item in (*db.new, *db.dirty, *db.deleted)
               if not isinstance(item, (AuditLog, SocialImpersonationSession))]
    if changed:
        db.add(AuditLog(
            actor_id=context["admin_id"], action="social.impersonation_action",
            resource_type="user", resource_id=str(context["target_user_id"]),
            detail={"session_id": context["session_id"],
                    "changed_records": sorted({item.__class__.__name__ for item in changed})},
        ))


GUIDELINE_SECTIONS = [
    {"title": "Respect people and keep the community safe", "rules": [
        "Treat people with dignity. Do not post threats, targeted harassment, bullying, hateful attacks, or content intended to intimidate someone.",
        "Do not encourage violence, self-harm, dangerous stunts, or actions that could put another person or community at risk.",
        "Do not post sexual exploitation, non-consensual intimate imagery, or graphic violence. Any sexual content involving a child, grooming, or child exploitation is prohibited and may be escalated to the appropriate authorities.",
    ]},
    {"title": "Protect privacy and personal information", "rules": [
        "Do not publish another person’s phone number, national ID, home address, financial details, private messages, or precise live location without their clear permission.",
        "Only share photos, recordings, and identifying details of other people when you have permission and sharing does not put them at risk. Do not expose identity documents or verification evidence.",
    ]},
    {"title": "Be authentic and protect accounts", "rules": [
        "Do not impersonate another person, public official, emergency service, organization, or FLOOD GATE staff. Clearly label parody or fan accounts.",
        "Do not run scams, phishing, malware, spam, fake giveaways, coordinated fake engagement, or attempts to steal accounts or money.",
        "Do not evade a block, suspension, or account restriction by using another account to contact or target someone.",
    ]},
    {"title": "Share content you are allowed to use", "rules": [
        "Upload photos, videos, text, and audio that you created or have permission to share. Do not copy or repost someone else’s work in a way that violates their rights.",
        "FLOOD GATE does not provide a licensed music library. Use audio you own or are authorized to use.",
        "YouTube videos are shown through YouTube’s embedded player. Their availability and use remain subject to YouTube’s terms and the rights holder’s settings.",
    ]},
    {"title": "Keep flood and public-safety information honest", "rules": [
        "Do not knowingly submit false flood reports, fabricate damage, or present an unverified post as an official warning.",
        "Forecasts, model output, and community posts are not local gauge measurements or official emergency instructions. Attribute sources and direct people to the relevant official authorities for urgent directions.",
        "Do not obstruct emergency response or share instructions that could expose responders or residents to danger.",
    ]},
    {"title": "Use follows, comments, and messages responsibly", "rules": [
        "Respect other people’s boundaries in comments and private messages. Do not repeatedly send unwanted, threatening, or sexually explicit messages.",
        "Do not use comments or messages to advertise scams, distribute malware, solicit sensitive personal information, or coordinate harassment.",
    ]},
    {"title": "How reporting and moderation work", "rules": [
        "Use the report control on a post or account when content may break these rules. Include enough context for a moderator to review it; do not retaliate against the person you report.",
        "Authorized moderators review reports and may remove content, issue a warning, limit features, suspend an account for a set period, or close an account for severe or repeated violations.",
        "A user may appeal an account action from the FLOOD GATE appeal flow. Moderation actions and appeal outcomes are recorded for review.",
    ]},
]
GUIDELINES = [rule for section in GUIDELINE_SECTIONS for rule in section["rules"]]
GUIDELINES_UPDATED_AT = "2026-12-31"
POST_MENTION_RE = re.compile(r"(?<![A-Za-z0-9_])@([A-Za-z0-9_]{3,24})")
POST_AUDIO_TYPES = {
    "audio/mpeg": "audio/mpeg",
    "audio/mp3": "audio/mpeg",
    "audio/mp4": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
    "audio/m4a": "audio/mp4",
    "audio/aac": "audio/aac",
    "audio/ogg": "audio/ogg",
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/wav",
    "audio/webm": "audio/webm",
}
GUIDELINES_MODERATION_NOTE = (
    "Reports are reviewed by people. This release does not claim automated nudity or copyright detection. "
    "Community posts and model forecasts are not official emergency alerts."
)


async def _social_user_from_token(credentials: HTTPAuthorizationCredentials | None,
                                  db: Session) -> User | None:
    if not credentials:
        return None
    try:
        claims = jwt.decode(credentials.credentials, settings.jwt_secret.get_secret_value(), algorithms=["HS256"])
        if claims.get("type") != "access":
            raise HTTPException(status_code=401, detail="Invalid or expired access token.")
        if claims.get("scope") == "social_impersonation":
            session_id = claims.get("impersonation_session")
            session = db.get(SocialImpersonationSession, session_id) if session_id else None
            now = utcnow()
            expires = session.expires_at if session else None
            if expires and expires.tzinfo is None:
                expires = expires.replace(tzinfo=timezone.utc)
            admin = db.get(User, session.admin_id) if session else None
            if (not session or session.ended_at or not expires or expires <= now or
                    claims.get("impersonated_by") != session.admin_id or not admin or
                    admin.role != "SUPER_ADMIN" or not admin.is_active or
                    admin.account_status != "active"):
                raise HTTPException(status_code=401, detail="This social impersonation session has ended.")
            user = db.get(User, session.target_user_id)
            if not user or not user.is_active or user.account_status != "active":
                raise HTTPException(status_code=401, detail="The target account is unavailable.")
            db.info["social_impersonation"] = {
                "session_id": session.id, "admin_id": admin.id, "target_user_id": user.id,
            }
            return user
        if claims.get("scope"):
            raise HTTPException(status_code=401, detail="This token cannot be used in the community.")
        user = await get_authenticated_user(credentials, db)
        return await platform_current_user(user)
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired access token.")


async def optional_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                        db: Session = Depends(get_db)) -> User | None:
    try:
        return await _social_user_from_token(credentials, db)
    except HTTPException:
        return None


async def get_current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                           db: Session = Depends(get_db)) -> User:
    user = await _social_user_from_token(credentials, db)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required.",
                            headers={"WWW-Authenticate": "Bearer"})
    return user


def _assert_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin and origin not in settings.cors_origin_list:
        raise HTTPException(status_code=403, detail="Request origin is not allowed.")


def _user_card(user: User) -> dict[str, Any]:
    picture_version = int(user.updated_at.timestamp()) if user.updated_at else 0
    return {"id": user.id, "username": user.username, "full_name": user.full_name,
            "bio": user.bio, "is_private": user.is_private,
            "allow_comments": user.allow_comments,
            "allow_downloads": user.allow_downloads,
            "identity_status": user.identity_status,
            "badge_verified": user.badge_verified,
            "profile_picture_url": f"/api/v1/social/profiles/{user.username}/picture?v={picture_version}"
            if user.has_profile_picture and user.username else None}


def _blocked_between(db: Session, first_id: int, second_id: int) -> bool:
    return bool(db.scalar(select(SocialBlock.id).where(
        or_((SocialBlock.blocker_id == first_id) & (SocialBlock.blocked_id == second_id),
            (SocialBlock.blocker_id == second_id) & (SocialBlock.blocked_id == first_id))).limit(1)))


def _can_view_private(db: Session, author: User, viewer: User | None) -> bool:
    if not author.is_private:
        return True
    if not viewer:
        return False
    if author.id == viewer.id:
        return True
    if _blocked_between(db, author.id, viewer.id):
        return False
    return bool(db.scalar(select(SocialFollow.id).where(
        SocialFollow.follower_id == viewer.id, SocialFollow.followed_id == author.id,
        SocialFollow.status == "active").limit(1)))


def _post_visible(db: Session, post: SocialPost, viewer: User | None) -> bool:
    author = db.get(User, post.author_id)
    if not author or not author.is_active or author.account_status != "active" or post.is_hidden:
        return False
    if viewer:
        return not _blocked_between(db, viewer.id, author.id)
    return not author.is_private


def _post_public(db: Session, post: SocialPost, viewer: User | None,
                 visitor_token: str | None = None) -> dict[str, Any]:
    author = db.get(User, post.author_id)
    if not author or not _post_visible(db, post, viewer) or not _can_view_private(db, author, viewer):
        raise HTTPException(status_code=404, detail="This post is not available.")
    likes = (db.scalar(select(func.count(SocialLike.id)).where(SocialLike.post_id == post.id)) or 0) + \
        (db.scalar(select(func.count(AnonymousSocialLike.id)).where(AnonymousSocialLike.post_id == post.id)) or 0)
    liked = False
    if viewer:
        liked = bool(db.scalar(select(SocialLike.id).where(
            SocialLike.post_id == post.id, SocialLike.user_id == viewer.id).limit(1)))
    elif visitor_token:
        liked = bool(db.scalar(select(AnonymousSocialLike.id).where(
            AnonymousSocialLike.post_id == post.id,
            AnonymousSocialLike.visitor_hash == opaque_hash(visitor_token)).limit(1)))
    comments = db.scalar(select(func.count(SocialComment.id)).where(SocialComment.post_id == post.id)) or 0
    relationship = db.scalar(select(SocialFollow).where(
        SocialFollow.follower_id == viewer.id, SocialFollow.followed_id == author.id)) if viewer and viewer.id != author.id else None
    author_card = _user_card(author)
    author_card["following_me"] = bool(relationship and relationship.status == "active")
    author_card["follow_pending"] = bool(relationship and relationship.status == "pending")
    tagged_users: list[dict[str, Any]] = []
    mentions: list[dict[str, Any]] = []
    tag_rows = db.scalars(select(SocialPostTag).where(
        SocialPostTag.post_id == post.id).order_by(SocialPostTag.created_at.asc())).all()
    for tag_row in tag_rows:
        tagged_user = db.get(User, tag_row.user_id)
        if not tagged_user or not tagged_user.is_active or tagged_user.account_status != "active" or \
                not _can_view_private(db, tagged_user, viewer) or \
                viewer and _blocked_between(db, viewer.id, tagged_user.id):
            continue
        card = _user_card(tagged_user)
        if tag_row.tag_type == "mention":
            mentions.append(card)
        elif tag_row.tag_type == "tag":
            tagged_users.append(card)
    return {"id": post.id, "caption": post.caption, "media_kind": post.media_kind,
            "media_mime_type": post.media_mime_type, "media_bytes": post.media_bytes,
            "photo_filter": post.photo_filter, "photo_theme": post.photo_theme,
            "audio_title": post.audio_title,
            "audio_url": f"/api/v1/social/posts/{post.id}/audio" if post.audio_mime_type else None,
            "mentions": mentions, "tagged_users": tagged_users,
            "author": author_card, "likes": likes, "comments": comments,
            "liked_by_me": liked, "created_at": post.created_at,
            "media_url": f"/api/v1/social/posts/{post.id}/media"}


def _visible_post_or_404(db: Session, post_id: int, viewer: User | None) -> SocialPost:
    post = db.get(SocialPost, post_id)
    if not post or not _post_visible(db, post, viewer):
        raise HTTPException(status_code=404, detail="Post not found.")
    author = db.get(User, post.author_id)
    if not author or not _can_view_private(db, author, viewer):
        raise HTTPException(status_code=404, detail="Post not found.")
    return post


def _audit(db: Session, actor_id: int | None, action: str, resource: str,
           resource_id: int | None, detail: dict[str, Any] | None = None) -> None:
    db.add(AuditLog(actor_id=actor_id, action=action, resource_type=resource,
                    resource_id=str(resource_id) if resource_id is not None else None,
                    detail=detail or {}))


async def _read_upload(file: UploadFile, max_bytes: int) -> bytes:
    data = await file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(status_code=413, detail=f"The selected file exceeds the {max_bytes // (1024 * 1024)} MB upload limit.")
    if not data:
        raise HTTPException(status_code=422, detail="Choose a non-empty media file.")
    return data


async def _read_post_audio(file: UploadFile) -> tuple[bytes, str]:
    claimed_type = (file.content_type or "").split(";", 1)[0].strip().lower()
    mime_type = POST_AUDIO_TYPES.get(claimed_type)
    if not mime_type:
        raise HTTPException(status_code=415, detail="Choose an MP3, M4A, AAC, OGG, WAV, or WebM audio track.")
    data = await _read_upload(file, MAX_AUDIO_BYTES)
    signatures = {
        "audio/mpeg": data.startswith(b"ID3") or (len(data) > 1 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0),
        "audio/mp4": b"ftyp" in data[:32],
        "audio/aac": len(data) > 1 and data[0] == 0xFF and data[1] & 0xF6 == 0xF0,
        "audio/ogg": data.startswith(b"OggS"),
        "audio/wav": data.startswith(b"RIFF") and data[8:12] == b"WAVE",
        "audio/webm": data.startswith(b"\x1a\x45\xdf\xa3"),
    }
    if not signatures.get(mime_type, False):
        raise HTTPException(status_code=415, detail="The soundtrack file does not match its selected audio format.")
    return data, mime_type


def _post_tag_targets(db: Session, author: User, caption: str,
                      tagged_usernames_json: str) -> list[tuple[User, str]]:
    try:
        requested_tags = json.loads(tagged_usernames_json or "[]")
    except (TypeError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=422, detail="The tagged people list is invalid.") from error
    if not isinstance(requested_tags, list) or len(requested_tags) > 10:
        raise HTTPException(status_code=422, detail="You can tag up to 10 people on a post.")
    normalized_tags: list[str] = []
    for username in requested_tags:
        if not isinstance(username, str):
            raise HTTPException(status_code=422, detail="Choose people from the account suggestions.")
        normalized = username.strip().lstrip("@").lower()
        if not re.fullmatch(r"[a-z0-9_]{3,24}", normalized):
            raise HTTPException(status_code=422, detail="Choose people from the account suggestions.")
        if normalized not in normalized_tags:
            normalized_tags.append(normalized)

    mentioned_names = list(dict.fromkeys(match.lower() for match in POST_MENTION_RE.findall(caption)))[:10]
    wanted = set(normalized_tags) | set(mentioned_names)
    if not wanted:
        return []
    targets = db.scalars(select(User).where(
        func.lower(User.username).in_(wanted), User.is_active.is_(True),
        User.account_status == "active")).all()
    by_username = {target.username.lower(): target for target in targets if target.username}
    missing_explicit = [name for name in normalized_tags if name not in by_username]
    if missing_explicit:
        raise HTTPException(status_code=422, detail="One or more tagged accounts are unavailable.")
    resolved: dict[tuple[int, str], User] = {}
    for username in normalized_tags:
        target = by_username[username]
        if target.id == author.id:
            continue
        if _blocked_between(db, author.id, target.id):
            raise HTTPException(status_code=422, detail="A blocked account cannot be tagged in this post.")
        if not _can_view_private(db, target, author):
            raise HTTPException(status_code=422, detail="Follow and receive approval from a private account before tagging it.")
        resolved[(target.id, "tag")] = target
    for username in mentioned_names:
        target = by_username.get(username)
        if not target or target.id == author.id or _blocked_between(db, author.id, target.id) or \
                not _can_view_private(db, target, author):
            continue
        resolved[(target.id, "mention")] = target
    return [(target, tag_type) for (_, tag_type), target in resolved.items()]


@router.get("/guidelines")
async def community_guidelines():
    return {"title": "FLOOD GATE Community Guidelines", "updated_at": GUIDELINES_UPDATED_AT,
            "sections": GUIDELINE_SECTIONS, "guidelines": GUIDELINES,
            "moderation_note": GUIDELINES_MODERATION_NOTE}


@router.get("/feed")
async def social_feed(request: Request, scope: str = Query(default="for_you", pattern="^(for_you|following)$"),
                     before_id: int | None = Query(default=None, ge=1),
                     limit: int = Query(default=12, ge=1, le=24),
                     viewer: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    query = select(SocialPost).join(User, User.id == SocialPost.author_id).where(
        SocialPost.is_hidden.is_(False), User.is_active.is_(True), User.account_status == "active")
    if scope == "following":
        if not viewer:
            raise HTTPException(status_code=401, detail="Sign in to view accounts you follow.")
        followed_ids = select(SocialFollow.followed_id).where(
            SocialFollow.follower_id == viewer.id, SocialFollow.status == "active")
        query = query.where(or_(SocialPost.author_id == viewer.id, SocialPost.author_id.in_(followed_ids)))
        blocked_ids = select(SocialBlock.blocked_id).where(SocialBlock.blocker_id == viewer.id)
        blocker_ids = select(SocialBlock.blocker_id).where(SocialBlock.blocked_id == viewer.id)
        query = query.where(SocialPost.author_id.not_in(blocked_ids), SocialPost.author_id.not_in(blocker_ids))
    elif not viewer:
        query = query.where(User.is_private.is_(False))
    else:
        query = query.where(or_(User.is_private.is_(False), SocialPost.author_id == viewer.id,
                                SocialPost.author_id.in_(select(SocialFollow.followed_id).where(
                                    SocialFollow.follower_id == viewer.id, SocialFollow.status == "active"))))
        blocked_ids = select(SocialBlock.blocked_id).where(SocialBlock.blocker_id == viewer.id)
        blocker_ids = select(SocialBlock.blocker_id).where(SocialBlock.blocked_id == viewer.id)
        query = query.where(SocialPost.author_id.not_in(blocked_ids), SocialPost.author_id.not_in(blocker_ids))
    if before_id:
        query = query.where(SocialPost.id < before_id)
    rows = list(db.scalars(query.order_by(SocialPost.id.desc()).limit(limit)).all())
    return {"scope": scope, "posts": [_post_public(db, row, viewer, request.cookies.get("fg_social_visitor")) for row in rows],
            "next_before_id": rows[-1].id if len(rows) == limit else None}


@router.post("/posts", status_code=status.HTTP_201_CREATED)
async def create_social_post(request: Request, caption: str = Form(default=""), media_kind: str = Form(default="image"),
                            photo_filter: str = Form(default="original"), photo_theme: str = Form(default="classic"),
                            tagged_usernames: str = Form(default="[]"), music_title: str = Form(default=""),
                            music_rights_confirmed: bool = Form(default=False), media: UploadFile = File(...),
                            music: UploadFile | None = File(default=None),
                            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"social-post:{user.id}", limit=8, window_seconds=3600)
    if media_kind not in {"image", "video"}:
        raise HTTPException(status_code=422, detail="Choose an image or video post.")
    caption = caption.strip()
    if len(caption) > 2200:
        raise HTTPException(status_code=422, detail="Captions must be 2,200 characters or less.")
    if photo_filter not in PHOTO_FILTERS or photo_theme not in PHOTO_THEMES:
        raise HTTPException(status_code=422, detail="Choose an available photo filter and theme.")
    tag_targets = _post_tag_targets(db, user, caption, tagged_usernames)
    audio_data = audio_mime = audio_label = None
    if music:
        if media_kind != "image":
            raise HTTPException(status_code=422, detail="Background music can currently be added to photo posts.")
        if not music_rights_confirmed:
            raise HTTPException(status_code=422, detail="Confirm that you own or have permission to use this audio.")
        audio_data, audio_mime = await _read_post_audio(music)
        audio_label = re.sub(r"[\x00-\x1f\x7f]", "", music_title).strip()[:120]
        if not audio_label:
            audio_label = "Original soundtrack"
    elif music_title.strip():
        raise HTTPException(status_code=422, detail="Choose an audio file before naming a soundtrack.")
    max_bytes = MAX_IMAGE_BYTES if media_kind == "image" else MAX_VIDEO_BYTES
    raw = await _read_upload(media, max_bytes)
    processed, mime = prepare_social_media(raw, media.content_type or "", media_kind,
                                           photo_filter=photo_filter, photo_theme=photo_theme)
    post = SocialPost(author_id=user.id, caption=caption, media_kind=media_kind,
                      media_mime_type=mime, media_data=processed, media_bytes=len(processed),
                      photo_filter=photo_filter, photo_theme=photo_theme,
                      audio_data=audio_data, audio_mime_type=audio_mime, audio_title=audio_label)
    db.add(post)
    db.flush()
    for tagged_user, tag_type in tag_targets:
        db.add(SocialPostTag(post_id=post.id, user_id=tagged_user.id, tag_type=tag_type))
    db.commit()
    db.refresh(post)
    return _post_public(db, post, user)


@router.get("/posts/{post_id}")
async def get_social_post(post_id: int, request: Request,
                          viewer: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    post = _visible_post_or_404(db, post_id, viewer)
    return _post_public(db, post, viewer, request.cookies.get("fg_social_visitor"))


@router.get("/posts/{post_id}/media")
async def social_post_media(post_id: int, request: Request, viewer: User | None = Depends(optional_user),
                            db: Session = Depends(get_db)):
    stream_token = request.query_params.get("stream_token")
    if stream_token:
        try:
            claims = jwt.decode(stream_token, settings.jwt_secret.get_secret_value(), algorithms=["HS256"])
            if claims.get("scope") != "social_media_stream" or claims.get("post_id") != post_id:
                raise HTTPException(status_code=401, detail="Media stream link is invalid or expired.")
            stream_user = db.get(User, int(claims["sub"]))
            if not stream_user or not stream_user.is_active or stream_user.account_status != "active":
                raise HTTPException(status_code=401, detail="Media stream account is unavailable.")
            viewer = stream_user
        except (jwt.InvalidTokenError, KeyError, TypeError, ValueError) as error:
            raise HTTPException(status_code=401, detail="Media stream link is invalid or expired.") from error
    post = db.get(SocialPost, post_id)
    if not post or post.is_hidden:
        raise HTTPException(status_code=404, detail="Post media not found.")
    author = db.get(User, post.author_id)
    if not author or author.account_status != "active" or not author.is_active or \
            not _can_view_private(db, author, viewer) or \
            viewer and _blocked_between(db, viewer.id, author.id):
        raise HTTPException(status_code=404, detail="Post media not found.")
    data = post.media_data
    headers = {"Accept-Ranges": "bytes", "Cache-Control": "private, no-store",
               "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline"}
    range_header = request.headers.get("range")
    if range_header:
        try:
            unit, separator, spec = range_header.partition("=")
            if unit.strip().lower() != "bytes" or not separator or "," in spec:
                raise ValueError("unsupported range")
            start_text, dash, end_text = spec.strip().partition("-")
            if not dash or (not start_text and not end_text):
                raise ValueError("empty range")
            if not start_text:
                suffix_length = int(end_text)
                if suffix_length <= 0:
                    raise ValueError("invalid suffix length")
                start = max(0, len(data) - suffix_length)
                end = len(data) - 1
            else:
                start = int(start_text)
                end = min(int(end_text) if end_text else len(data) - 1, len(data) - 1)
            if start < 0 or start > end or start >= len(data):
                raise ValueError("invalid range")
        except ValueError as error:
            raise HTTPException(status_code=416, detail="Requested media range is invalid.",
                                headers={"Content-Range": f"bytes */{len(data)}"}) from error
        headers.update({"Content-Range": f"bytes {start}-{end}/{len(data)}", "Content-Length": str(end - start + 1)})
        return Response(data[start:end + 1], status_code=206, media_type=post.media_mime_type, headers=headers)
    headers["Content-Length"] = str(len(data))
    return Response(data, media_type=post.media_mime_type, headers=headers)


@router.get("/posts/{post_id}/audio")
async def social_post_audio(post_id: int, viewer: User | None = Depends(optional_user),
                            db: Session = Depends(get_db)):
    post = _visible_post_or_404(db, post_id, viewer)
    if not post.audio_data or post.media_kind != "image":
        raise HTTPException(status_code=404, detail="This photo does not have a soundtrack.")
    return Response(post.audio_data, media_type=post.audio_mime_type or "application/octet-stream",
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
                             "Content-Disposition": "inline"})


@router.post("/posts/{post_id}/media-token")
async def create_social_media_stream_token(post_id: int, user: User = Depends(get_current_user),
                                           db: Session = Depends(get_db)):
    _visible_post_or_404(db, post_id, user)
    expires = utcnow() + timedelta(minutes=10)
    token = jwt.encode({"sub": str(user.id), "scope": "social_media_stream",
                        "post_id": post_id, "exp": expires},
                       settings.jwt_secret.get_secret_value(), algorithm="HS256")
    return {"stream_token": token, "expires_at": expires.isoformat()}


@router.get("/posts/{post_id}/download")
async def download_social_post(post_id: int, viewer: User | None = Depends(optional_user),
                               db: Session = Depends(get_db)):
    post = _visible_post_or_404(db, post_id, viewer)
    author = db.get(User, post.author_id)
    if author and not author.allow_downloads and (not viewer or viewer.id != author.id):
        raise HTTPException(status_code=403, detail="This creator has turned off post downloads.")
    extension = "mp4" if post.media_kind == "video" else "jpg"
    return Response(
        post.media_data,
        media_type=post.media_mime_type,
        headers={"Cache-Control": "private, no-store",
                 "Content-Disposition": f'attachment; filename="flood-gate-post-{post.id}.{extension}"',
                 "X-Content-Type-Options": "nosniff"},
    )


@router.delete("/posts/{post_id}")
async def delete_social_post(post_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    post = db.get(SocialPost, post_id)
    if not post or post.author_id != user.id:
        raise HTTPException(status_code=404, detail="Post not found.")
    db.delete(post)
    db.commit()
    return {"message": "Post removed."}


@router.post("/posts/{post_id}/like")
async def toggle_post_like(post_id: int, request: Request, response: Response,
                           user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    post = _visible_post_or_404(db, post_id, user)
    existing = db.scalar(select(SocialLike).where(SocialLike.post_id == post_id,
                                                  SocialLike.user_id == user.id))
    if existing:
        db.delete(existing)
        liked = False
    else:
        db.add(SocialLike(post_id=post_id, user_id=user.id))
        liked = True
    db.commit()
    return {"liked": liked, "likes": db.scalar(select(func.count(SocialLike.id)).where(
        SocialLike.post_id == post_id)) or 0}


@router.post("/public/posts/{post_id}/like")
async def toggle_anonymous_like(post_id: int, request: Request, response: Response,
                                db: Session = Depends(get_db)):
    _assert_origin(request)
    await enforce_rate_limit(request, "social-anonymous-like", limit=30, window_seconds=3600)
    post = _visible_post_or_404(db, post_id, None)
    visitor = request.cookies.get("fg_social_visitor")
    if not visitor or len(visitor) < 32:
        visitor = secrets.token_urlsafe(32)
        response.set_cookie("fg_social_visitor", visitor, max_age=365 * 24 * 3600,
                            httponly=True, secure=settings.cookie_secure, samesite="lax", path="/")
    visitor_hash = opaque_hash(visitor)
    existing = db.scalar(select(AnonymousSocialLike).where(
        AnonymousSocialLike.post_id == post_id, AnonymousSocialLike.visitor_hash == visitor_hash))
    if existing:
        db.delete(existing)
        liked = False
    else:
        db.add(AnonymousSocialLike(post_id=post_id, visitor_hash=visitor_hash))
        liked = True
    db.commit()
    return {"liked": liked, "likes": (db.scalar(select(func.count(SocialLike.id)).where(
        SocialLike.post_id == post_id)) or 0) + (db.scalar(select(func.count(AnonymousSocialLike.id)).where(
            AnonymousSocialLike.post_id == post_id)) or 0)}


@router.get("/posts/{post_id}/comments")
async def list_post_comments(post_id: int, limit: int = Query(default=100, ge=1, le=300),
                            viewer: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    post = _visible_post_or_404(db, post_id, viewer)
    author = db.get(User, post.author_id)
    if author and not author.allow_comments and (not viewer or viewer.id != author.id):
        return []
    rows = db.scalars(select(SocialComment).where(SocialComment.post_id == post_id)
                      .order_by(SocialComment.created_at.asc()).limit(limit)).all()
    return [{"id": row.id, "post_id": row.post_id, "parent_id": row.parent_id,
             "body": row.body, "author": _user_card(db.get(User, row.author_id)),
             "created_at": row.created_at} for row in rows]


@router.post("/posts/{post_id}/comments", status_code=status.HTTP_201_CREATED)
async def create_post_comment(post_id: int, payload: SocialCommentCreate,
                              user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    post = _visible_post_or_404(db, post_id, user)
    author = db.get(User, post.author_id)
    if author and not author.allow_comments and author.id != user.id:
        raise HTTPException(status_code=403, detail="This creator has turned off comments.")
    parent = db.get(SocialComment, payload.parent_id) if payload.parent_id else None
    if payload.parent_id and (not parent or parent.post_id != post_id):
        raise HTTPException(status_code=404, detail="Reply target not found on this post.")
    row = SocialComment(post_id=post_id, author_id=user.id, parent_id=payload.parent_id,
                        body=payload.body)
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "post_id": row.post_id, "parent_id": row.parent_id,
            "body": row.body, "author": _user_card(user), "created_at": row.created_at}


@router.get("/stories")
async def list_stories(viewer: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    now = utcnow()
    query = select(SocialStory, User).join(User, User.id == SocialStory.author_id).where(
        SocialStory.expires_at > now, User.is_active.is_(True), User.account_status == "active")
    if viewer:
        blocked_ids = select(SocialBlock.blocked_id).where(SocialBlock.blocker_id == viewer.id)
        blocker_ids = select(SocialBlock.blocker_id).where(SocialBlock.blocked_id == viewer.id)
        followed = select(SocialFollow.followed_id).where(SocialFollow.follower_id == viewer.id,
                                                          SocialFollow.status == "active")
        query = query.where(or_(User.is_private.is_(False), User.id == viewer.id, User.id.in_(followed)))
        query = query.where(User.id.not_in(blocked_ids), User.id.not_in(blocker_ids))
    else:
        query = query.where(User.is_private.is_(False))
    rows = db.execute(query.order_by(SocialStory.created_at.desc()).limit(100)).all()
    return [{"id": story.id, "caption": story.caption, "media_kind": story.media_kind,
             "media_mime_type": story.media_mime_type,
             "media_url": f"/api/v1/social/stories/{story.id}/media",
             "author": _user_card(author), "created_at": story.created_at,
             "expires_at": story.expires_at} for story, author in rows]


@router.post("/stories", status_code=status.HTTP_201_CREATED)
async def create_story(request: Request, caption: str = Form(default=""), media_kind: str = Form(default="image"),
                       media: UploadFile = File(...), user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"social-story:{user.id}", limit=5, window_seconds=3600)
    if media_kind not in {"image", "video"}:
        raise HTTPException(status_code=422, detail="Choose an image or video story.")
    if len(caption.strip()) > 500:
        raise HTTPException(status_code=422, detail="Story captions must be 500 characters or less.")
    raw = await _read_upload(media, MAX_IMAGE_BYTES if media_kind == "image" else MAX_VIDEO_BYTES)
    processed, mime = prepare_social_media(raw, media.content_type or "", media_kind, story=True)
    story = SocialStory(author_id=user.id, caption=caption.strip(), media_kind=media_kind,
                        media_mime_type=mime, media_data=processed, media_bytes=len(processed),
                        expires_at=utcnow() + timedelta(hours=24))
    db.add(story)
    db.commit()
    db.refresh(story)
    return {"id": story.id, "caption": story.caption, "media_kind": story.media_kind,
            "media_mime_type": story.media_mime_type, "media_url": f"/api/v1/social/stories/{story.id}/media",
            "author": _user_card(user), "created_at": story.created_at, "expires_at": story.expires_at}


@router.get("/stories/{story_id}/media")
async def story_media(story_id: int, viewer: User | None = Depends(optional_user),
                      db: Session = Depends(get_db)):
    row = db.get(SocialStory, story_id)
    author = db.get(User, row.author_id) if row else None
    if not row or row.expires_at <= utcnow() or not author or not _can_view_private(db, author, viewer) or \
            (viewer and _blocked_between(db, viewer.id, author.id)):
        raise HTTPException(status_code=404, detail="Story not found.")
    return Response(row.media_data, media_type=row.media_mime_type,
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/profiles/search")
async def search_profiles(q: str = Query(min_length=2, max_length=80),
                          viewer: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    term = q.strip().lower().lstrip("@")
    search_term = f"%{term}%"
    conditions = [User.is_active.is_(True), User.account_status == "active",
                  or_(User.username.ilike(search_term), User.full_name.ilike(search_term))]
    if viewer:
        conditions.append(User.id != viewer.id)
    rows = list(db.scalars(select(User).where(*conditions)
                            .order_by(User.username.asc()).limit(15)).all())
    return {"users": [_user_card(user) for user in rows
                      if not viewer or not _blocked_between(db, viewer.id, user.id)]}


@router.get("/profiles/suggestions")
async def suggest_profiles(limit: int = Query(default=8, ge=1, le=24),
                           viewer: User = Depends(get_authenticated_user),
                           db: Session = Depends(get_db)):
    conditions = [User.is_active.is_(True), User.account_status == "active",
                  User.username.is_not(None), User.profile_complete.is_(True),
                  User.id != viewer.id]
    already_followed = select(SocialFollow.followed_id).where(
        SocialFollow.follower_id == viewer.id,
        SocialFollow.status.in_(("active", "pending")),
    )
    conditions.append(~User.id.in_(already_followed))
    blocked = select(SocialBlock.id).where(or_(
        (SocialBlock.blocker_id == viewer.id) & (SocialBlock.blocked_id == User.id),
        (SocialBlock.blocker_id == User.id) & (SocialBlock.blocked_id == viewer.id),
    )).exists()
    conditions.append(~blocked)
    rows = db.scalars(select(User).where(*conditions)
                      .order_by(case((User.role == "SUPER_ADMIN", 0),
                                     (User.role == "ADMIN", 1), else_=2),
                                User.created_at.desc(), User.username.asc())
                      .limit(limit)).all()
    suggestions = []
    for target in rows:
        card = _user_card(target)
        card["following_me"] = False
        card["follow_pending"] = False
        suggestions.append(card)
    return {"users": suggestions}


@router.get("/profiles/{username}/picture")
async def social_profile_picture(username: str, viewer: User | None = Depends(optional_user),
                                 db: Session = Depends(get_db)):
    target = db.scalar(select(User).where(User.username == username.lower(),
                                          User.is_active.is_(True), User.account_status == "active"))
    if (not target or (viewer and _blocked_between(db, viewer.id, target.id)) or
            not _can_view_private(db, target, viewer)):
        raise HTTPException(status_code=404, detail="Profile picture not found.")
    picture = db.get(UserProfileImage, target.id)
    if not picture:
        raise HTTPException(status_code=404, detail="Profile picture not found.")
    return Response(picture.image_data, media_type=picture.mime_type,
                    headers={"Cache-Control": "private, no-store",
                             "X-Content-Type-Options": "nosniff"})


@router.get("/profiles/{username}")
async def get_profile(username: str, viewer: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    target = db.scalar(select(User).where(User.username == username.lower(), User.is_active.is_(True),
                                         User.account_status == "active"))
    if not target:
        raise HTTPException(status_code=404, detail="Profile not found.")
    if viewer and _blocked_between(db, viewer.id, target.id):
        raise HTTPException(status_code=404, detail="Profile not found.")
    visible = _can_view_private(db, target, viewer)
    result = _user_card(target)
    result["followers"] = db.scalar(select(func.count(SocialFollow.id)).where(
        SocialFollow.followed_id == target.id, SocialFollow.status == "active")) or 0
    result["following"] = db.scalar(select(func.count(SocialFollow.id)).where(
        SocialFollow.follower_id == target.id, SocialFollow.status == "active")) or 0
    result["following_me"] = bool(viewer and db.scalar(select(SocialFollow.id).where(
        SocialFollow.follower_id == viewer.id, SocialFollow.followed_id == target.id,
        SocialFollow.status == "active").limit(1)))
    result["follow_pending"] = bool(viewer and db.scalar(select(SocialFollow.id).where(
        SocialFollow.follower_id == viewer.id, SocialFollow.followed_id == target.id,
        SocialFollow.status == "pending").limit(1)))
    result["post_count"] = db.scalar(select(func.count(SocialPost.id)).where(
        SocialPost.author_id == target.id, SocialPost.is_hidden.is_(False))) or 0 if visible else 0
    if visible:
        posts = db.scalars(select(SocialPost).where(SocialPost.author_id == target.id,
                                                   SocialPost.is_hidden.is_(False))
                           .order_by(SocialPost.id.desc()).limit(24)).all()
        result["posts"] = [_post_public(db, post, viewer) for post in posts]
    else:
        result["posts"] = []
    return result


@router.post("/profiles/{username}/follow")
async def follow_profile(username: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = db.scalar(select(User).where(User.username == username.lower(), User.is_active.is_(True)))
    if not target or target.account_status != "active":
        raise HTTPException(status_code=404, detail="Profile not found.")
    if target.id == user.id:
        raise HTTPException(status_code=409, detail="You cannot follow your own account.")
    if _blocked_between(db, user.id, target.id):
        raise HTTPException(status_code=409, detail="Following is unavailable while either account is blocked.")
    existing = db.scalar(select(SocialFollow).where(SocialFollow.follower_id == user.id,
                                                    SocialFollow.followed_id == target.id))
    if existing:
        return {"status": existing.status}
    relationship = SocialFollow(follower_id=user.id, followed_id=target.id,
                                status="pending" if target.is_private else "active")
    db.add(relationship)
    db.commit()
    return {"status": relationship.status}


@router.delete("/profiles/{username}/follow")
async def unfollow_profile(username: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = db.scalar(select(User).where(User.username == username.lower()))
    if target:
        relationship = db.scalar(select(SocialFollow).where(
            SocialFollow.follower_id == user.id, SocialFollow.followed_id == target.id))
        if relationship:
            db.delete(relationship)
            db.commit()
    return {"status": "not_following"}


@router.get("/follow-requests")
async def list_follow_requests(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(SocialFollow, User).join(User, User.id == SocialFollow.follower_id).where(
        SocialFollow.followed_id == user.id, SocialFollow.status == "pending").order_by(
            SocialFollow.created_at.desc())).all()
    return [{"id": follow.id, "user": _user_card(requester), "created_at": follow.created_at}
            for follow, requester in rows]


@router.post("/follow-requests/{follow_id}/accept")
async def accept_follow_request(follow_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    follow = db.get(SocialFollow, follow_id)
    if not follow or follow.followed_id != user.id or follow.status != "pending":
        raise HTTPException(status_code=404, detail="Follow request not found.")
    follow.status = "active"
    db.commit()
    return {"status": "active"}


@router.post("/profiles/{username}/block")
async def block_profile(username: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = db.scalar(select(User).where(User.username == username.lower()))
    if not target or target.id == user.id:
        raise HTTPException(status_code=404, detail="Profile not found.")
    if not db.scalar(select(SocialBlock.id).where(SocialBlock.blocker_id == user.id,
                                                  SocialBlock.blocked_id == target.id)):
        db.add(SocialBlock(blocker_id=user.id, blocked_id=target.id))
    db.query(SocialFollow).filter(or_(
        (SocialFollow.follower_id == user.id) & (SocialFollow.followed_id == target.id),
        (SocialFollow.follower_id == target.id) & (SocialFollow.followed_id == user.id))).delete(synchronize_session=False)
    db.commit()
    return {"status": "blocked"}


@router.delete("/profiles/{username}/block")
async def unblock_profile(username: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = db.scalar(select(User).where(User.username == username.lower()))
    if target:
        db.query(SocialBlock).filter(SocialBlock.blocker_id == user.id,
                                     SocialBlock.blocked_id == target.id).delete(synchronize_session=False)
        db.commit()
    return {"status": "unblocked"}


@router.patch("/privacy")
async def update_privacy(payload: PrivacyUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.is_private = payload.is_private
    db.commit()
    return {"is_private": user.is_private}


def _social_settings(user: User) -> dict[str, bool]:
    return {"is_private": user.is_private, "allow_comments": user.allow_comments,
            "allow_messages": user.allow_messages, "allow_downloads": user.allow_downloads}


@router.get("/settings")
async def get_social_settings(user: User = Depends(get_current_user)):
    return _social_settings(user)


@router.patch("/settings")
async def update_social_settings(payload: SocialSettingsUpdate,
                                 user: User = Depends(get_current_user),
                                 db: Session = Depends(get_db)):
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Choose at least one setting to update.")
    for name, value in changes.items():
        if value is None:
            raise HTTPException(status_code=422, detail="Privacy settings must be true or false.")
        setattr(user, name, value)
    _audit(db, user.id, "social.privacy_settings_updated", "user", user.id,
           {"settings_updated": sorted(changes)})
    db.commit()
    return _social_settings(user)


@router.post("/reports", status_code=status.HTTP_201_CREATED)
async def create_content_report(payload: SocialReportCreate, request: Request,
                                user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"social-report:{user.id}", limit=10, window_seconds=3600)
    post = db.get(SocialPost, payload.post_id) if payload.post_id else None
    reported = db.scalar(select(User).where(User.username == payload.reported_username)) if payload.reported_username else None
    if payload.post_id and not post:
        raise HTTPException(status_code=404, detail="Post not found.")
    if not post and not reported:
        raise HTTPException(status_code=422, detail="Choose a post or account to report.")
    target_user_id = reported.id if reported else post.author_id if post else None
    if target_user_id == user.id:
        raise HTTPException(status_code=409, detail="You cannot report your own account.")
    if post and reported and post.author_id != reported.id:
        raise HTTPException(status_code=422, detail="The reported account does not own this post.")
    report = SocialContentReport(reporter_id=user.id, post_id=post.id if post else None,
                                reported_user_id=target_user_id, reason=payload.reason.strip().lower(),
                                details=payload.details.strip() if payload.details else None)
    db.add(report)
    db.commit()
    db.refresh(report)
    _audit(db, user.id, "social.content_reported", "social_content_report", report.id,
           {"reason": report.reason, "post_id": report.post_id,
            "reported_user_id": report.reported_user_id})
    db.commit()
    return {"id": report.id, "status": report.status}


def _conversation_for_user(db: Session, conversation_id: int, user_id: int) -> SocialConversation:
    row = db.get(SocialConversation, conversation_id)
    if not row or user_id not in {row.user_low_id, row.user_high_id}:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    partner_id = row.user_high_id if user_id == row.user_low_id else row.user_low_id
    if _blocked_between(db, user_id, partner_id):
        raise HTTPException(status_code=403, detail="This conversation is unavailable while either account is blocked.")
    return row


@router.get("/conversations")
async def list_conversations(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(SocialConversation).where(or_(
        SocialConversation.user_low_id == user.id, SocialConversation.user_high_id == user.id))
        .order_by(SocialConversation.updated_at.desc()).limit(100)).all()
    result = []
    for row in rows:
        partner_id = row.user_high_id if row.user_low_id == user.id else row.user_low_id
        partner = db.get(User, partner_id)
        if not partner or partner.account_status != "active" or _blocked_between(db, user.id, partner_id):
            continue
        last = db.scalar(select(SocialMessage).where(SocialMessage.conversation_id == row.id)
                         .order_by(SocialMessage.id.desc()).limit(1))
        result.append({"id": row.id, "partner": _user_card(partner),
                       "last_message": last.body if last else "Start a conversation",
                       "updated_at": row.updated_at})
    return result


@router.post("/conversations/{username}", status_code=status.HTTP_201_CREATED)
async def start_conversation(username: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    partner = db.scalar(select(User).where(User.username == username.lower(), User.is_active.is_(True)))
    if not partner or partner.id == user.id or partner.account_status != "active":
        raise HTTPException(status_code=404, detail="Account not found.")
    if not partner.allow_messages:
        raise HTTPException(status_code=403, detail="This account is not accepting new messages.")
    if _blocked_between(db, user.id, partner.id):
        raise HTTPException(status_code=403, detail="Messaging is unavailable while either account is blocked.")
    mutual = db.scalar(select(SocialFollow.id).where(
        SocialFollow.follower_id == user.id, SocialFollow.followed_id == partner.id,
        SocialFollow.status == "active").limit(1)) and db.scalar(select(SocialFollow.id).where(
            SocialFollow.follower_id == partner.id, SocialFollow.followed_id == user.id,
            SocialFollow.status == "active").limit(1))
    if not mutual:
        raise HTTPException(status_code=403, detail="Private chats are available after you both follow each other.")
    low_id, high_id = sorted((user.id, partner.id))
    row = db.scalar(select(SocialConversation).where(SocialConversation.user_low_id == low_id,
                                                     SocialConversation.user_high_id == high_id))
    if not row:
        row = SocialConversation(user_low_id=low_id, user_high_id=high_id)
        db.add(row)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            row = db.scalar(select(SocialConversation).where(SocialConversation.user_low_id == low_id,
                                                              SocialConversation.user_high_id == high_id))
    return {"id": row.id, "partner": _user_card(partner)}


@router.get("/conversations/{conversation_id}/messages")
async def list_messages(conversation_id: int, before_id: int | None = Query(default=None, ge=1),
                        limit: int = Query(default=100, ge=1, le=200),
                        user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = _conversation_for_user(db, conversation_id, user.id)
    query = select(SocialMessage).where(SocialMessage.conversation_id == row.id)
    if before_id:
        query = query.where(SocialMessage.id < before_id)
    messages = list(db.scalars(query.order_by(SocialMessage.id.desc()).limit(limit)).all())
    unread = [message for message in messages if message.sender_id != user.id and message.read_at is None]
    for message in unread:
        message.read_at = utcnow()
    if unread:
        db.commit()
    messages.reverse()
    return [{"id": message.id, "sender_id": message.sender_id, "body": message.body,
             "created_at": message.created_at, "read_at": message.read_at}
            for message in messages]


@router.post("/conversations/{conversation_id}/messages", status_code=status.HTTP_201_CREATED)
async def send_message(conversation_id: int, payload: SocialMessageCreate, request: Request,
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = _conversation_for_user(db, conversation_id, user.id)
    recipient_id = row.user_high_id if row.user_low_id == user.id else row.user_low_id
    recipient = db.get(User, recipient_id)
    if not recipient or not recipient.allow_messages:
        raise HTTPException(status_code=403, detail="This account is not accepting messages.")
    await enforce_rate_limit(request, f"social-chat:{user.id}", limit=40, window_seconds=60)
    message = SocialMessage(conversation_id=row.id, sender_id=user.id, body=payload.body)
    row.updated_at = utcnow()
    db.add(message)
    db.commit()
    db.refresh(message)
    return {"id": message.id, "sender_id": message.sender_id, "body": message.body,
            "created_at": message.created_at, "read_at": message.read_at}


@router.get("/me/appeal")
async def my_appeal(user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(SocialModerationAppeal).where(SocialModerationAppeal.user_id == user.id)
                      .order_by(SocialModerationAppeal.created_at.desc()).limit(10)).all()
    actions = db.scalars(select(SocialModerationAction).where(SocialModerationAction.target_user_id == user.id)
                         .order_by(SocialModerationAction.created_at.desc()).limit(20)).all()
    return {"account_status": user.account_status, "suspended_until": user.suspended_until,
            "actions": [{"id": action.id, "action": action.action, "reason": action.reason,
                         "created_at": action.created_at, "expires_at": action.expires_at}
                        for action in actions],
            "appeals": [{"id": appeal.id, "status": appeal.status, "message": appeal.message,
                         "reviewer_note": appeal.reviewer_note, "created_at": appeal.created_at,
                         "reviewed_at": appeal.reviewed_at} for appeal in rows]}


@router.post("/me/appeal", status_code=status.HTTP_201_CREATED)
async def submit_appeal(payload: SocialModerationAppealCreate, request: Request,
                        user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    if user.account_status == "active":
        raise HTTPException(status_code=409, detail="Only restricted or closed accounts can appeal a moderation action.")
    await enforce_rate_limit(request, f"social-appeal:{user.id}", limit=3, window_seconds=24 * 3600)
    latest_action = db.scalar(select(SocialModerationAction).where(
        SocialModerationAction.target_user_id == user.id).order_by(SocialModerationAction.id.desc()).limit(1))
    pending = db.scalar(select(SocialModerationAppeal.id).where(
        SocialModerationAppeal.user_id == user.id, SocialModerationAppeal.status == "pending").limit(1))
    if pending:
        raise HTTPException(status_code=409, detail="An appeal is already awaiting review.")
    appeal = SocialModerationAppeal(user_id=user.id, action_id=latest_action.id if latest_action else None,
                                    message=payload.message)
    db.add(appeal)
    db.commit()
    db.refresh(appeal)
    _audit(db, user.id, "social.moderation_appeal_submitted", "social_moderation_appeal", appeal.id)
    db.commit()
    return {"id": appeal.id, "status": appeal.status}


@router.get("/admin/users")
async def admin_social_users(q: str = Query(default="", max_length=80),
                             user: User = Depends(require_roles("SUPER_ADMIN")),
                             db: Session = Depends(get_db)):
    query = select(User).where(User.is_active.is_(True), User.account_status == "active")
    term = q.strip().lstrip("@").lower()
    if term:
        query = query.where(or_(User.username.ilike(f"%{term}%"), User.full_name.ilike(f"%{term}%")))
    users = db.scalars(query.order_by(User.username.asc()).limit(50)).all()
    return [{**_user_card(target), "role": target.role} for target in users]


@router.get("/admin/follows")
async def admin_social_follows(user_id: int | None = Query(default=None, ge=1),
                               direction: str = Query(default="both", pattern="^(both|followers|following)$"),
                               user: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    query = select(SocialFollow)
    if user_id and direction == "followers":
        query = query.where(SocialFollow.followed_id == user_id)
    elif user_id and direction == "following":
        query = query.where(SocialFollow.follower_id == user_id)
    elif user_id:
        query = query.where(or_(SocialFollow.follower_id == user_id,
                                SocialFollow.followed_id == user_id))
    rows = db.scalars(query.order_by(SocialFollow.created_at.desc()).limit(100)).all()
    return [{"id": row.id, "status": row.status, "created_at": row.created_at,
             "follower": _user_card(db.get(User, row.follower_id)),
             "followed": _user_card(db.get(User, row.followed_id))} for row in rows]


@router.put("/admin/follows")
async def update_social_follow(payload: SocialAdminFollowUpdate,
                               user: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    if payload.follower_id == payload.followed_id:
        raise HTTPException(status_code=422, detail="An account cannot follow itself.")
    follower = db.get(User, payload.follower_id)
    followed = db.get(User, payload.followed_id)
    if not follower or not followed or not follower.is_active or not followed.is_active:
        raise HTTPException(status_code=404, detail="Both accounts must be active.")
    relationship = db.scalar(select(SocialFollow).where(
        SocialFollow.follower_id == follower.id,
        SocialFollow.followed_id == followed.id,
    ))
    if payload.status != "removed":
        raise HTTPException(status_code=403,
                            detail="Follow relationships must be created or accepted by the account holders. Super Admins may remove an existing relationship for a documented safety or support action.")
    if not relationship:
        raise HTTPException(status_code=404, detail="There is no existing follow relationship to remove.")
    db.delete(relationship)
    _audit(db, user.id, "social.admin_follow_updated", "social_follow",
           relationship.id if relationship else None,
           {"follower_id": follower.id, "followed_id": followed.id,
            "status": payload.status})
    db.commit()
    return {"status": payload.status, "follower": _user_card(follower),
            "followed": _user_card(followed)}


@router.post("/admin/impersonations")
async def start_social_impersonation(payload: SocialImpersonationCreate,
                                     user: User = Depends(require_roles("SUPER_ADMIN")),
                                     db: Session = Depends(get_db)):
    target = db.get(User, payload.target_user_id)
    if not target or not target.is_active or target.account_status != "active":
        raise HTTPException(status_code=404, detail="Choose an active account to view as.")
    if target.id == user.id or target.role in {"SUPER_ADMIN", "ADMIN"}:
        raise HTTPException(status_code=403, detail="Social impersonation is limited to active non-admin accounts.")
    now = utcnow()
    expires = now + timedelta(minutes=15)
    session_id = secrets.token_urlsafe(24)
    session = SocialImpersonationSession(id=session_id, admin_id=user.id,
                                         target_user_id=target.id, started_at=now,
                                         expires_at=expires)
    db.add(session)
    _audit(db, user.id, "social.impersonation_started", "social_impersonation",
           session_id, {"target_user_id": target.id, "expires_at": expires.isoformat()})
    db.commit()
    access_token = jwt.encode({
        "sub": str(target.id), "role": target.role, "type": "access",
        "scope": "social_impersonation", "impersonated_by": user.id,
        "impersonation_session": session_id, "iat": now, "exp": expires,
        "jti": secrets.token_urlsafe(16),
    }, settings.jwt_secret.get_secret_value(), algorithm="HS256")
    return {"session_id": session_id, "access_token": access_token,
            "expires_at": expires, "user": _user_card(target)}


@router.post("/admin/impersonations/{session_id}/stop")
async def stop_social_impersonation(session_id: str,
                                    user: User = Depends(require_roles("SUPER_ADMIN")),
                                    db: Session = Depends(get_db)):
    session = db.get(SocialImpersonationSession, session_id)
    if not session or session.admin_id != user.id:
        raise HTTPException(status_code=404, detail="Impersonation session not found.")
    if not session.ended_at:
        session.ended_at = utcnow()
        _audit(db, user.id, "social.impersonation_stopped", "social_impersonation",
               session_id, {"target_user_id": session.target_user_id})
        db.commit()
    return {"status": "stopped"}


@router.get("/admin/reports")
async def admin_social_reports(limit: int = Query(default=100, ge=1, le=300),
                               user: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    rows = db.scalars(select(SocialContentReport).order_by(
        SocialContentReport.created_at.desc()).limit(limit)).all()
    result = []
    for report in rows:
        reporter = db.get(User, report.reporter_id)
        reported = db.get(User, report.reported_user_id) if report.reported_user_id else None
        post = db.get(SocialPost, report.post_id) if report.post_id else None
        result.append({"id": report.id, "reason": report.reason, "details": report.details,
                       "status": report.status, "created_at": report.created_at,
                       "reporter": _user_card(reporter) if reporter else None,
                       "reported_user": _user_card(reported) if reported else None,
                       "post": {"id": post.id, "caption": post.caption, "is_hidden": post.is_hidden} if post else None})
    return result


@router.patch("/admin/reports/{report_id}")
async def review_social_report(report_id: int, status_value: str = Query(pattern="^(reviewed|dismissed)$"),
                               user: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    report = db.get(SocialContentReport, report_id)
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")
    report.status = status_value
    report.reviewed_by_id = user.id
    report.reviewed_at = utcnow()
    _audit(db, user.id, f"social.report_{status_value}", "social_content_report", report.id)
    db.commit()
    return {"id": report.id, "status": report.status}


@router.post("/admin/posts/{post_id}/hide")
async def moderate_social_post(post_id: int, hidden: bool, reason: str = Query(min_length=10, max_length=500),
                               user: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    post = db.get(SocialPost, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="Post not found.")
    post.is_hidden = hidden
    post.moderation_note = reason.strip() if hidden else None
    _audit(db, user.id, "social.post_hidden" if hidden else "social.post_restored", "social_post", post.id,
           {"reason": reason.strip()})
    db.commit()
    return {"id": post.id, "is_hidden": post.is_hidden}


@router.post("/admin/actions")
async def create_moderation_action(payload: SocialModerationActionCreate,
                                   user: User = Depends(require_roles("SUPER_ADMIN")),
                                   db: Session = Depends(get_db)):
    target = db.get(User, payload.user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Account not found.")
    if target.role == "SUPER_ADMIN":
        raise HTTPException(status_code=409, detail="A Super Admin account cannot be moderated through the community queue.")
    report = db.get(SocialContentReport, payload.report_id) if payload.report_id else None
    if payload.report_id and not report:
        raise HTTPException(status_code=404, detail="Content report not found.")
    if report and report.reported_user_id != target.id:
        raise HTTPException(status_code=409, detail="The selected report does not belong to this account.")
    expires = None
    if payload.action == "suspend":
        expires = utcnow() + timedelta(hours=payload.suspension_hours or 24)
        target.account_status = "suspended"
        target.suspended_until = expires
    elif payload.action == "close":
        target.account_status = "closed"
        target.suspended_until = None
    elif payload.action == "restore":
        target.account_status = "active"
        target.suspended_until = None
    action = SocialModerationAction(target_user_id=target.id, moderator_id=user.id,
                                    report_id=payload.report_id, action=payload.action,
                                    reason=payload.reason, expires_at=expires)
    db.add(action)
    if report:
        report.status = "reviewed"
        report.reviewed_by_id = user.id
        report.reviewed_at = utcnow()
    _audit(db, user.id, f"social.account_{payload.action}", "user", target.id,
           {"reason": payload.reason, "report_id": payload.report_id,
            "expires_at": expires.isoformat() if expires else None})
    db.commit()
    db.refresh(action)
    return {"id": action.id, "user_id": target.id, "account_status": target.account_status,
            "action": action.action, "expires_at": action.expires_at}


@router.get("/admin/appeals")
async def admin_social_appeals(user: User = Depends(__import__("app.security", fromlist=["require_roles"]).require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    rows = db.scalars(select(SocialModerationAppeal).order_by(
        SocialModerationAppeal.created_at.desc()).limit(200)).all()
    return [{"id": appeal.id, "status": appeal.status, "message": appeal.message,
             "reviewer_note": appeal.reviewer_note, "created_at": appeal.created_at,
             "user": _user_card(db.get(User, appeal.user_id))}
            for appeal in rows]


@router.post("/admin/appeals/{appeal_id}/review")
async def review_social_appeal(appeal_id: int, payload: SocialAppealReview,
                               user: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    appeal = db.get(SocialModerationAppeal, appeal_id)
    if not appeal or appeal.status != "pending":
        raise HTTPException(status_code=404, detail="Pending appeal not found.")
    target = db.get(User, appeal.user_id)
    appeal.status = payload.status
    appeal.reviewer_note = payload.reviewer_note
    appeal.reviewed_by_id = user.id
    appeal.reviewed_at = utcnow()
    if payload.status == "accepted" and target:
        target.account_status = "active"
        target.suspended_until = None
    _audit(db, user.id, f"social.appeal_{payload.status}", "social_moderation_appeal", appeal.id,
           {"user_id": appeal.user_id})
    db.commit()
    return {"id": appeal.id, "status": appeal.status,
            "account_status": target.account_status if target else "unknown"}
