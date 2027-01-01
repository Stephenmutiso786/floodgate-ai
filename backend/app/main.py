from __future__ import annotations

from contextlib import asynccontextmanager
import asyncio
import csv
import base64
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import hmac
import io
import json
import math
import re
import xml.etree.ElementTree as ET
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
from secrets import randbelow, token_urlsafe
from typing import Any

import jwt
import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only
from sqlalchemy import delete

from app.core import Base, engine, get_db, settings
from app.agriculture_knowledge import (knowledge_source_public, refresh_knowledge_source,
                                       relevant_knowledge_sources)
from app.county_points import KENYA_COUNTY_POINTS
from app.county_weather import county_snapshot_is_fresh, county_weather_response, store_county_weather
from app.email_service import send_account_link, smtp_configured
from app.limiter import enforce_rate_limit
from app.pdf_reports import render_text_pdf
from app.integrations import (AI_PROVIDER_PRESETS, AUTH_TYPES, CATALOG, CATALOG_BY_KEY, SUPPORTED_ADAPTERS, append_log,
                              decrypt_secret, encrypt_secret, ensure_catalog,
                              integration_public, run_model, test_connection,
                              request_auth, use_integration, validate_endpoint_url)
from app.models import (AgricultureKnowledgeSource, AgricultureLearningCase, AgriculturePrediction, Alert, ApiIntegration, ApiIntegrationLog,
                        CountyWeatherSnapshot,
                        AuditLog, CropScan, EmailActionToken, Farm, FloodPrediction, IdentityVerification,
                        GuestAccessPolicy,
                        InAppNotification, ModelTrainingJob, ModelVersion,
                        LivestockAnimal, LivestockCareRecord, LivestockHealthAssessment,
                        FarmMedia, UserProfileImage,
                        ModelEvaluation, MonitoredLocation, NotificationDelivery, Observation,
                        PhoneVerification,
                        RiverDischargeForecast,
                        ResearchDataset,
                        ProviderState, RefreshSession, User, UserCountyAssignment, WeatherForecast,
                        WeatherSnapshot, utcnow)
from app.providers.open_meteo import (ATTRIBUTION, PROVIDER_NAME, ProviderUnavailable,
                                      fetch_county_forecasts, fetch_forecast)
from app.providers.geocoding import reverse_location, search_locations
from app.providers.glofas import (ATTRIBUTION as RIVER_ATTRIBUTION,
                                  PROVIDER_NAME as RIVER_PROVIDER_NAME,
                                  RiverProviderUnavailable, fetch_river_discharge)
from app.providers.notifications import (NotificationProviderError, send_sms,
                                         sms_configured, whatsapp_configured)
from app.schemas import (AdminSmsSend, AgricultureKnowledgeSourceCreate, AgricultureKnowledgeSourceUpdate,
                         AgricultureLearningFeedback, AgricultureLearningReview,
                         AgriculturePredictionCreate, AgriculturePredictionPublic,
                         AlertCreate, AiProviderConnectionRequest, ApiIntegrationUpdate, ApiMessage, AuthResponse,
                         CropScanPublic, CropScanReanalyzeRequest, CustomApiCreate, EmailTokenRequest,
                         FarmBoundaryUpdate, FarmCreate, FarmMediaPublic, FarmPublic,
                         LivestockAnimalCreate, LivestockAnimalPublic,
                         LivestockAssessmentCreate, LivestockAssessmentPublic,
                         LivestockCareRecordCreate, LivestockCareRecordPublic,
                         LocationCreate, LocationPublic, LoginRequest,
                         ModelReview, NotificationPreferences, ProfileUpdate,
                         NotificationPreferencesUpdate, ObservationCreate, ObservationReview, PasswordResetComplete,
                         CountyAssignmentsUpdate,
                         PhoneVerificationConfirm, PhoneVerificationRequest,
                         PasswordResetRequest, RefreshResponse, RoleUpdate, IdentityReviewUpdate, GuestAccessSettingsUpdate,
                         ResearchDatasetPublic, TrainingJobCreate, UserCreate, UserPublic, UsernameUpdate,
                         UserBioUpdate, WeatherBundle)
from app.security import (create_access_token, create_refresh_session,
                          bearer, get_current_user, hash_password, opaque_hash,
                          require_roles, revoke_refresh_session,
                          rotate_refresh_session, verify_password,
                          DUMMY_PASSWORD_HASH, get_authenticated_user)
from app.social import router as social_router
from app.videos import router as videos_router

ADMIN_ROLES = ("SUPER_ADMIN", "ADMIN")
ALERT_AUTHOR_ROLES = ("SUPER_ADMIN", "ADMIN", "MONITORING_OFFICER")
RESEARCH_ROLES = ADMIN_ROLES + ("RESEARCHER",)
RESEARCH_PROVENANCE_FIELDS = {"source_name", "source_url", "license", "geography", "period",
                              "label_definition", "sampling_method", "known_limitations"}
PUBLIC_ACCESS_MODULES = ("dashboard", "map", "alerts", "weather", "predictions", "agriculture", "education")
DEFAULT_PUBLIC_MODULES = list(PUBLIC_ACCESS_MODULES)


def _validate_stored_encryption_key() -> None:
    """Fail startup when a production deploy cannot read existing encrypted records."""
    if settings.app_env.lower() != "production":
        return

    with Session(engine) as db:
        ciphertext = db.scalar(
            select(ApiIntegration.secret_ciphertext)
            .where(ApiIntegration.secret_ciphertext.is_not(None))
            .limit(1)
        )
        if not ciphertext:
            ciphertext = db.scalar(
                select(IdentityVerification.national_id_ciphertext)
                .where(IdentityVerification.national_id_ciphertext != "")
                .limit(1)
            )

    if ciphertext:
        try:
            decrypt_secret(ciphertext)
        except HTTPException as error:
            raise RuntimeError(
                "The database contains encrypted records that this deployment cannot read. "
                "Restore the original INTEGRATION_ENCRYPTION_KEY before serving traffic."
            ) from error


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.validate_runtime()
    _validate_stored_encryption_key()
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Location-aware environmental monitoring. Provider data and research output carry provenance and scientific limitations.",
    lifespan=lifespan,
)


class SecurityHeadersMiddleware:
    def __init__(self, application):
        self.application = application

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.application(scope, receive, send)
            return

        async def send_with_security_headers(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.extend([
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                    (b"permissions-policy", b"geolocation=(self), camera=(self), microphone=()"),
                ])
                if settings.app_env.lower() == "production":
                    headers.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
                message["headers"] = headers
            await send(message)

        await self.application(scope, receive, send_with_security_headers)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID", "X-FG-Request", "X-FG-Guest-Session"],
)
app.add_middleware(SecurityHeadersMiddleware)


def _audit(db: Session, actor_id: int | None, action: str, resource: str, resource_id: str | int | None = None, detail: dict[str, Any] | None = None) -> None:
    db.add(AuditLog(actor_id=actor_id, action=action, resource_type=resource,
                    resource_id=str(resource_id) if resource_id is not None else None, detail=detail or {}))


def _apply_super_admin_profile_policy(db: Session, user: User) -> bool:
    """Complete privileged profiles; the verified badge is derived from the role."""
    if user.role != "SUPER_ADMIN":
        return False
    changed = not user.profile_complete
    user.profile_complete = True
    if changed:
        _audit(db, user.id, "account.super_admin_profile_completed", "user", user.id,
               {"automatic_super_admin_badge": True, "identity_documents_required_for_badge": False})
    return changed


def _set_refresh_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key="fg_refresh", value=token, httponly=True, secure=settings.cookie_secure,
        samesite=settings.cookie_samesite, max_age=settings.refresh_token_days * 86400,
        path="/api/v1/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie("fg_refresh", path="/api/v1/auth", httponly=True,
                           secure=settings.cookie_secure, samesite=settings.cookie_samesite)


def _require_cookie_request_protection(request: Request) -> None:
    if request.headers.get("x-fg-request") != "web":
        raise HTTPException(status_code=403, detail="A valid browser request header is required for this session action.")
    origin = request.headers.get("origin")
    if origin and origin not in settings.cors_origin_list:
        raise HTTPException(status_code=403, detail="Request origin is not allowed.")


def _action_token(db: Session, user: User, purpose: str, lifetime: timedelta) -> str:
    raw = token_urlsafe(36)
    db.add(EmailActionToken(user_id=user.id, purpose=purpose, token_hash=opaque_hash(raw),
                            expires_at=utcnow() + lifetime))
    return raw


def _active_action_token(db: Session, raw: str, purpose: str) -> EmailActionToken | None:
    record = db.scalar(select(EmailActionToken).where(
        EmailActionToken.token_hash == opaque_hash(raw),
        EmailActionToken.purpose == purpose,
        EmailActionToken.consumed_at.is_(None),
    ))
    if not record:
        return None
    expiry = record.expires_at
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    return record if expiry > utcnow() else None


def _username_suggestions(db: Session, requested: str, limit: int = 5) -> list[str]:
    base = re.sub(r"[^a-z0-9_]", "", requested.lower()).strip("_") or "floodgate_user"
    base = base[:18]
    candidates: list[str] = []
    for suffix in range(2, 100):
        candidate = f"{base}_{suffix}"
        if not db.scalar(select(User.id).where(User.username == candidate)):
            candidates.append(candidate)
        if len(candidates) >= limit:
            break
    return candidates


def _county_key(value: str | None) -> str:
    normalized = re.sub(r"\s+", " ", (value or "").strip().casefold())
    return re.sub(r"\s+county$", "", normalized)


def _county_column_key(column):
    return func.trim(func.replace(func.lower(func.trim(column)), " county", ""))


def _counties_named_in_text(value: str | None) -> set[str]:
    text_value = re.sub(r"\s+", " ", (value or "").strip().casefold())
    matches = set()
    for item in KENYA_COUNTY_POINTS:
        county = _county_key(str(item["county"]))
        if re.search(rf"\b{re.escape(county)}(?:\s+county)?\b", text_value):
            matches.add(county)
    return matches


@app.get("/api/v1/health/live")
async def liveness():
    return {"status": "alive", "service": "FLOOD GATE API", "version": app.version}


@app.get("/api/v1/health/ready")
async def readiness(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        raise HTTPException(status_code=503, detail="Database readiness check failed.")
    provider = db.get(ProviderState, PROVIDER_NAME)
    return {
        "status": "ready",
        "database": "connected",
        "weather_provider": provider.state if provider else "not_checked",
        "prediction_model": "not_configured",
        "warning": "Readiness does not mean operational flood forecasts are available.",
    }


@app.get("/api/v1/auth/usernames/suggestions")
async def suggest_usernames(request: Request, username: str = Query(min_length=3, max_length=24),
                            db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "username-suggestions", limit=30)
    normalized = re.sub(r"[^a-z0-9_]", "", username.lower()).strip("_")
    if len(normalized) < 3:
        raise HTTPException(status_code=422, detail="Use at least three letters or numbers for a username.")
    available = not bool(db.scalar(select(User.id).where(User.username == normalized)))
    return {"available": available, "username": normalized,
            "suggestions": [] if available else _username_suggestions(db, normalized)}


@app.post("/api/v1/auth/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: UserCreate, request: Request, response: Response, db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "register", limit=5)
    username = payload.username.strip().lower()
    if db.scalar(select(User.id).where(User.username == username)):
        raise HTTPException(status_code=409, detail={
            "message": "That username is already taken.",
            "suggestions": _username_suggestions(db, username),
        })
    if settings.require_email_verification and not smtp_configured():
        raise HTTPException(status_code=503, detail="Email verification is required but SMTP delivery is not configured.")
    password_hash = hash_password(payload.password)
    user = User(email=payload.email.lower(), full_name=payload.full_name.strip(), username=username,
                password_hash=password_hash, role="RESIDENT",
                is_active=True, is_verified=not settings.require_email_verification,
                profile_complete=False)
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        if db.scalar(select(User.id).where(User.username == username)):
            raise HTTPException(status_code=409, detail={
                "message": "That username was just claimed by another person.",
                "suggestions": _username_suggestions(db, username),
            })
        raise HTTPException(status_code=409, detail="An account with that email already exists.")
    token = None
    if settings.require_email_verification:
        token = _action_token(db, user, "verify_email", timedelta(hours=24))
    _audit(db, user.id, "account.registered", "user", user.id)
    access_token = None
    if not settings.require_email_verification:
        access_token = create_access_token(user)
        refresh_token = create_refresh_session(db, user, request)
        _set_refresh_cookie(response, refresh_token)
    db.commit()
    db.refresh(user)
    if token:
        try:
            await send_account_link(user.email, user.full_name, "verify_email", token)
        except Exception:
            raise HTTPException(status_code=503, detail="Account created, but verification email delivery failed. Use the resend verification endpoint after SMTP is restored.")
    return AuthResponse(access_token=access_token, user=user, verification_required=settings.require_email_verification)


@app.post("/api/v1/auth/login", response_model=AuthResponse)
async def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "login", limit=10)
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    # Run the password verifier for unknown emails too, reducing timing-based account discovery.
    valid = verify_password(payload.password, user.password_hash if user else DUMMY_PASSWORD_HASH)
    if not user or not valid or not user.is_active:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    if settings.require_email_verification and not user.is_verified:
        raise HTTPException(status_code=403, detail="Verify your email before signing in.")
    _apply_super_admin_profile_policy(db, user)
    access_token = create_access_token(user)
    refresh_token = create_refresh_session(db, user, request)
    _audit(db, user.id, "account.login", "user", user.id)
    db.commit()
    _set_refresh_cookie(response, refresh_token)
    return AuthResponse(access_token=access_token, user=user)


@app.post("/api/v1/auth/refresh", response_model=RefreshResponse)
async def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    _require_cookie_request_protection(request)
    raw = request.cookies.get("fg_refresh")
    result = rotate_refresh_session(db, raw) if raw else None
    if not result:
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Refresh session is invalid or expired.")
    user, replacement = result
    _apply_super_admin_profile_policy(db, user)
    _set_refresh_cookie(response, replacement)
    db.commit()
    return RefreshResponse(access_token=create_access_token(user), user=user)


@app.post("/api/v1/auth/logout", response_model=ApiMessage)
async def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    _require_cookie_request_protection(request)
    revoke_refresh_session(db, request.cookies.get("fg_refresh"))
    _clear_refresh_cookie(response)
    return ApiMessage(message="Session ended.")


@app.get("/api/v1/auth/sessions")
async def list_account_sessions(request: Request, user: User = Depends(get_authenticated_user),
                                db: Session = Depends(get_db)):
    now = utcnow()
    rows = db.scalars(select(RefreshSession).where(
        RefreshSession.user_id == user.id,
        RefreshSession.revoked_at.is_(None),
        RefreshSession.expires_at > now,
    ).order_by(RefreshSession.created_at.desc()).limit(50)).all()
    current = request.cookies.get("fg_refresh", "").split(".", 1)[0]
    return [{"id": row.id, "created_at": row.created_at,
             "last_used_at": row.last_used_at, "expires_at": row.expires_at,
             "user_agent": row.user_agent, "ip_address": row.ip_address,
             "is_current": row.id == current} for row in rows]


@app.delete("/api/v1/auth/sessions/{session_id}", response_model=ApiMessage)
async def revoke_account_session(session_id: str, request: Request, response: Response,
                                 user: User = Depends(get_authenticated_user),
                                 db: Session = Depends(get_db)):
    session = db.get(RefreshSession, session_id)
    if not session or session.user_id != user.id or session.revoked_at is not None:
        raise HTTPException(status_code=404, detail="Active session not found.")
    session.revoked_at = utcnow()
    _audit(db, user.id, "account.session_revoked", "refresh_session", session.id)
    if request.cookies.get("fg_refresh", "").startswith(f"{session.id}."):
        _clear_refresh_cookie(response)
    db.commit()
    return ApiMessage(message="That device session has been ended.")


@app.post("/api/v1/auth/logout-all", response_model=ApiMessage)
async def logout_all_sessions(response: Response, user: User = Depends(get_authenticated_user),
                             db: Session = Depends(get_db)):
    ended = db.query(RefreshSession).filter(
        RefreshSession.user_id == user.id,
        RefreshSession.revoked_at.is_(None),
    ).update({RefreshSession.revoked_at: utcnow()}, synchronize_session=False)
    _clear_refresh_cookie(response)
    _audit(db, user.id, "account.sessions_revoked", "user", user.id, {"count": ended})
    db.commit()
    return ApiMessage(message=f"Ended {ended} active session(s). Sign in again on this device.")


@app.put("/api/v1/auth/username", response_model=UserPublic)
async def update_username(payload: UsernameUpdate, request: Request,
                          user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"username-change:{user.id}", limit=8, window_seconds=3600)
    username = payload.username.strip().lower()
    existing = db.scalar(select(User.id).where(User.username == username, User.id != user.id))
    if existing:
        raise HTTPException(status_code=409, detail={
            "message": "That username is already taken.",
            "suggestions": _username_suggestions(db, username),
        })
    user.username = username
    _audit(db, user.id, "account.username_set", "user", user.id)
    db.commit()
    db.refresh(user)
    return user


@app.put("/api/v1/auth/bio", response_model=UserPublic)
async def update_user_bio(payload: UserBioUpdate, user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    user.bio = payload.bio or None
    _audit(db, user.id, "account.bio_updated", "user", user.id,
           {"bio_present": bool(user.bio)})
    db.commit()
    db.refresh(user)
    return user


@app.post("/api/v1/auth/deactivate", response_model=ApiMessage)
async def deactivate_account(request: Request, response: Response,
                             user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role == "SUPER_ADMIN":
        raise HTTPException(status_code=409, detail="A Super Admin account must transfer its role before deactivation.")
    user.account_status = "deactivated"
    db.query(RefreshSession).filter(RefreshSession.user_id == user.id,
                                    RefreshSession.revoked_at.is_(None)).update({"revoked_at": utcnow()})
    _audit(db, user.id, "account.deactivated", "user", user.id)
    db.commit()
    _clear_refresh_cookie(response)
    return ApiMessage(message="Account deactivated. Sign in again if you want to reactivate it.")


@app.post("/api/v1/auth/reactivate", response_model=UserPublic)
async def reactivate_account(user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    if user.account_status != "deactivated":
        raise HTTPException(status_code=409, detail="Only a deactivated account can be reactivated here.")
    user.account_status = "active"
    _audit(db, user.id, "account.reactivated", "user", user.id)
    db.commit()
    db.refresh(user)
    return user


@app.get("/api/v1/auth/me", response_model=UserPublic)
async def me(user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    if _apply_super_admin_profile_policy(db, user):
        db.commit()
        db.refresh(user)
    return user


async def _read_verified_image(upload: UploadFile, label: str, maximum_bytes: int) -> tuple[bytes, str]:
    data = await upload.read(maximum_bytes + 1)
    if len(data) > maximum_bytes:
        raise HTTPException(status_code=413, detail=f"{label} must be {maximum_bytes // (1024 * 1024)} MB or smaller.")
    try:
        with Image.open(io.BytesIO(data)) as source:
            image_format = source.format
            if getattr(source, "n_frames", 1) != 1:
                raise HTTPException(status_code=415, detail=f"{label} must be a still image.")
            if source.width * source.height > 32_000_000:
                raise HTTPException(status_code=413, detail=f"{label} dimensions are too large.")
            source.verify()
        format_details = {"JPEG": ("image/jpeg", "JPEG"), "PNG": ("image/png", "PNG"), "WEBP": ("image/webp", "WEBP")}
        if image_format not in format_details:
            raise HTTPException(status_code=415, detail=f"{label} must be a valid JPEG, PNG or WebP image.")
        detected, save_format = format_details[image_format]
        if upload.content_type not in {detected, "image/jpg" if detected == "image/jpeg" else detected}:
            raise HTTPException(status_code=415, detail=f"{label} must be a valid JPEG, PNG or WebP image.")
        with Image.open(io.BytesIO(data)) as source:
            image = ImageOps.exif_transpose(source)
            if save_format == "JPEG" and image.mode not in {"RGB", "L"}:
                image = image.convert("RGB")
            cleaned = io.BytesIO()
            if save_format == "JPEG":
                image.save(cleaned, format=save_format, quality=94, optimize=True)
            elif save_format == "WEBP":
                image.save(cleaned, format=save_format, quality=94, method=5)
            else:
                image.save(cleaned, format=save_format, optimize=True)
            clean_data = cleaned.getvalue()
        if len(clean_data) > maximum_bytes:
            raise HTTPException(status_code=413, detail=f"Processed {label.lower()} exceeds the permitted size.")
        return clean_data, detected
    except HTTPException:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as error:
        raise HTTPException(status_code=415, detail=f"{label} must be a valid JPEG, PNG or WebP image.") from error


@app.post("/api/v1/auth/profile/complete", response_model=UserPublic)
async def complete_profile(
    request: Request,
    phone_number: str = Form(..., min_length=9, max_length=16),
    national_id_number: str | None = Form(default=None, max_length=20),
    id_front: UploadFile | None = File(default=None),
    id_back: UploadFile | None = File(default=None),
    selfie_image: UploadFile | None = File(default=None),
    selfie_consent: bool = Form(default=False),
    apply_for_badge: bool = Form(default=False),
    profile_picture: UploadFile | None = File(default=None),
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
):
    await enforce_rate_limit(request, f"profile-complete:{user.id}", limit=4, window_seconds=3600)
    phone_number = phone_number.strip()
    if not re.fullmatch(r"\+[1-9]\d{7,14}", phone_number):
        raise HTTPException(status_code=422, detail="Enter a phone number in international format, for example +2547XXXXXXXX.")
    is_super_admin = user.role == "SUPER_ADMIN"
    identity_application = not is_super_admin or apply_for_badge
    if identity_application and (not national_id_number or not id_front or not id_back or not selfie_image):
        raise HTTPException(status_code=422, detail="Submit your national ID number, front and back images, and a live camera selfie for identity review.")
    if identity_application and not selfie_consent:
        raise HTTPException(status_code=422, detail="Consent to encrypted selfie storage and administrator identity review is required.")
    if db.scalar(select(User.id).where(User.phone_number == phone_number, User.id != user.id)):
        raise HTTPException(status_code=409, detail="That phone number is already associated with another account.")
    if identity_application:
        national_id_number = re.sub(r"[\s-]", "", national_id_number or "")
        if not re.fullmatch(r"[A-Za-z0-9]{5,20}", national_id_number):
            raise HTTPException(status_code=422, detail="Enter a valid national ID number.")
        front_data, front_mime = await _read_verified_image(id_front, "Front of national ID", 5 * 1024 * 1024)
        back_data, back_mime = await _read_verified_image(id_back, "Back of national ID", 5 * 1024 * 1024)
        selfie_data, selfie_mime = await _read_verified_image(selfie_image, "Live selfie", 5 * 1024 * 1024)
    else:
        front_data = back_data = b""
        front_mime = back_mime = ""
        selfie_data = b""
        selfie_mime = ""
    if profile_picture is not None and profile_picture.filename:
        picture_data, picture_mime = await _read_verified_image(profile_picture, "Profile picture", 2 * 1024 * 1024)
        stored_picture = db.get(UserProfileImage, user.id)
        if stored_picture is None:
            stored_picture = UserProfileImage(user_id=user.id, image_data=picture_data, mime_type=picture_mime)
            db.add(stored_picture)
        else:
            stored_picture.image_data = picture_data
            stored_picture.mime_type = picture_mime
        user.has_profile_picture = True

    if identity_application:
        identity = db.scalar(select(IdentityVerification).where(IdentityVerification.user_id == user.id))
        if identity is None:
            identity = IdentityVerification(user_id=user.id, national_id_ciphertext="", front_image_ciphertext="",
                                            front_image_mime_type=front_mime, back_image_ciphertext="",
                                            back_image_mime_type=back_mime)
            db.add(identity)
        identity.national_id_ciphertext = encrypt_secret(national_id_number)
        identity.front_image_ciphertext = encrypt_secret(base64.b64encode(front_data).decode("ascii"))
        identity.front_image_mime_type = front_mime
        identity.back_image_ciphertext = encrypt_secret(base64.b64encode(back_data).decode("ascii"))
        identity.back_image_mime_type = back_mime
        identity.selfie_image_ciphertext = encrypt_secret(base64.b64encode(selfie_data).decode("ascii"))
        identity.selfie_image_mime_type = selfie_mime
        identity.selfie_received_at = utcnow()
        identity.selfie_consent_at = utcnow() if selfie_consent else None
        identity.status = "pending"
        identity.reviewer_notes = None
        identity.reviewed_by_id = None
        identity.reviewed_at = None
    if user.phone_number != phone_number:
        user.phone_number = phone_number
        user.phone_verified = False
        user.phone_alerts_enabled = False
        user.sms_alerts_enabled = False
        user.whatsapp_alerts_enabled = False
    if identity_application:
        user.identity_status = "pending"
    elif is_super_admin:
        existing_identity = db.scalar(select(IdentityVerification).where(IdentityVerification.user_id == user.id))
        user.identity_status = existing_identity.status if existing_identity else "not_submitted"
    user.profile_complete = True
    _audit(db, user.id,
           "identity.badge_application_submitted" if apply_for_badge else "account.profile_completed",
           "user", user.id,
           {"identity_review": "pending" if identity_application else "role_exempt",
            "identity_documents_required_for_badge": identity_application, "phone_number_present": True,
            "profile_picture_present": user.has_profile_picture,
            "identity_selfie_present": identity_application})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That phone number is already associated with another account.")
    db.refresh(user)
    return user


@app.patch("/api/v1/auth/profile", response_model=UserPublic)
async def update_profile(payload: ProfileUpdate, request: Request,
                         user: User = Depends(get_authenticated_user),
                         db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"profile-update:{user.id}", limit=20, window_seconds=3600)
    full_name = payload.full_name.strip()
    if len(full_name) < 2:
        raise HTTPException(status_code=422, detail="Enter a name with at least two characters.")
    phone_number = payload.phone_number
    if phone_number and not re.fullmatch(r"\+[1-9]\d{7,14}", phone_number):
        raise HTTPException(status_code=422, detail="Enter a phone number in international format, for example +2547XXXXXXXX.")
    if phone_number and db.scalar(select(User.id).where(User.phone_number == phone_number, User.id != user.id)):
        raise HTTPException(status_code=409, detail="That phone number is already associated with another account.")
    old_phone_number = user.phone_number
    user.full_name = full_name
    if payload.bio is not None:
        user.bio = payload.bio or None
    if phone_number != old_phone_number:
        user.phone_number = phone_number
        user.phone_verified = False
        user.phone_alerts_enabled = False
        user.sms_alerts_enabled = False
        user.whatsapp_alerts_enabled = False
    _audit(db, user.id, "account.profile_updated", "user", user.id,
           {"phone_changed": phone_number != old_phone_number,
            "phone_number_present": bool(phone_number),
            "bio_updated": payload.bio is not None})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That phone number is already associated with another account.")
    db.refresh(user)
    return user


@app.get("/api/v1/auth/profile-picture")
async def profile_picture(user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    stored_picture = db.get(UserProfileImage, user.id)
    if not stored_picture:
        raise HTTPException(status_code=404, detail="No profile picture has been uploaded.")
    return Response(content=stored_picture.image_data, media_type=stored_picture.mime_type,
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@app.put("/api/v1/auth/profile-picture")
async def update_profile_picture(
    request: Request,
    picture: UploadFile = File(...),
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
):
    await enforce_rate_limit(request, f"profile-picture:{user.id}", limit=10, window_seconds=3600)
    data, mime_type = await _read_verified_image(picture, "Profile picture", 2 * 1024 * 1024)
    stored_picture = db.get(UserProfileImage, user.id)
    if stored_picture is None:
        db.add(UserProfileImage(user_id=user.id, image_data=data, mime_type=mime_type))
    else:
        stored_picture.image_data = data
        stored_picture.mime_type = mime_type
    user.has_profile_picture = True
    user.updated_at = utcnow()
    _audit(db, user.id, "account.profile_picture_updated", "user", user.id)
    db.commit()
    return {"message": "Profile picture updated."}


@app.post("/api/v1/auth/verify-email", response_model=ApiMessage)
async def verify_email(payload: EmailTokenRequest, db: Session = Depends(get_db)):
    record = _active_action_token(db, payload.token, "verify_email")
    if not record:
        raise HTTPException(status_code=400, detail="Verification link is invalid or expired.")
    user = db.get(User, record.user_id)
    if not user:
        raise HTTPException(status_code=400, detail="Account no longer exists.")
    user.is_verified = True
    record.consumed_at = utcnow()
    _audit(db, user.id, "account.email_verified", "user", user.id)
    db.commit()
    return ApiMessage(message="Email verified. You can now sign in.")


@app.post("/api/v1/auth/verification/resend", response_model=ApiMessage)
async def resend_verification(payload: PasswordResetRequest, request: Request, db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "resend-verification", limit=3)
    if not smtp_configured():
        raise HTTPException(status_code=503, detail="Email delivery is not configured.")
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    if user and user.is_active and not user.is_verified:
        raw = _action_token(db, user, "verify_email", timedelta(hours=24))
        db.commit()
        try:
            await send_account_link(user.email, user.full_name, "verify_email", raw)
        except Exception:
            raise HTTPException(status_code=503, detail="Verification email delivery failed.")
    return ApiMessage(message="If the account needs verification, a message has been sent.")


@app.post("/api/v1/auth/password-reset/request", response_model=ApiMessage)
async def request_password_reset(payload: PasswordResetRequest, request: Request, db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "password-reset", limit=3)
    if not smtp_configured():
        raise HTTPException(status_code=503, detail="Password reset email delivery is not configured.")
    user = db.scalar(select(User).where(User.email == payload.email.lower(), User.is_active.is_(True)))
    if user:
        raw = _action_token(db, user, "password_reset", timedelta(hours=1))
        db.commit()
        try:
            await send_account_link(user.email, user.full_name, "password_reset", raw)
        except Exception:
            raise HTTPException(status_code=503, detail="Password reset email delivery failed.")
    return ApiMessage(message="If an active account exists for that email, reset instructions have been sent.")


@app.post("/api/v1/auth/password-reset/complete", response_model=ApiMessage)
async def complete_password_reset(payload: PasswordResetComplete, db: Session = Depends(get_db)):
    record = _active_action_token(db, payload.token, "password_reset")
    if not record:
        raise HTTPException(status_code=400, detail="Password reset link is invalid or expired.")
    user = db.get(User, record.user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=400, detail="Account is unavailable.")
    user.password_hash = hash_password(payload.new_password)
    record.consumed_at = utcnow()
    db.query(RefreshSession).filter(RefreshSession.user_id == user.id, RefreshSession.revoked_at.is_(None)).update({"revoked_at": utcnow()})
    _audit(db, user.id, "account.password_reset", "user", user.id)
    db.commit()
    return ApiMessage(message="Password updated. Sign in again on your devices.")


@app.get("/api/v1/locations", response_model=list[LocationPublic])
async def list_locations(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return list(db.scalars(select(MonitoredLocation).where(
        MonitoredLocation.owner_id == user.id, MonitoredLocation.is_active.is_(True)
    ).order_by(MonitoredLocation.created_at.desc())).all())


@app.get("/api/v1/locations/search")
async def search_location_names(request: Request, q: str = Query(min_length=3, max_length=160),
                                limit: int = Query(default=5, ge=1, le=5),
                                credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                                db: Session = Depends(get_db)):
    # This is an explicit submit action, not client-side autocomplete. Nominatim's public
    # service is optional and globally throttled; coordinates can always be entered manually.
    policy = _guest_policy(db)
    _public_module(policy, "map")
    await enforce_rate_limit(request, "guest-public", limit=policy.requests_per_minute, window_seconds=60)
    if credentials:
        await get_authenticated_user(credentials, db)
    else:
        _require_guest_session(request)
    if request:
        await enforce_rate_limit(request, "location-search", limit=10, window_seconds=60)
    results = await search_locations(q.strip(), limit)
    return {"results": results, "provider": settings.geocoder_provider, "query_mode": "user_submitted_search"}


@app.get("/api/v1/locations/reverse")
async def reverse_location_details(request: Request,
                                   latitude: float = Query(ge=-90, le=90),
                                   longitude: float = Query(ge=-180, le=180),
                                   user: User = Depends(get_current_user)):
    await enforce_rate_limit(request, f"location-reverse:{user.id}", limit=20, window_seconds=60)
    details = await reverse_location(latitude, longitude)
    return {**details, "provider": settings.geocoder_provider}


def _notification_preferences(user: User, db: Session) -> NotificationPreferences:
    sms_integration = _api_record(db, "mobilesasa_sms")
    whatsapp_integration = _api_record(db, "whatsapp_cloud")
    sms_available = sms_configured(sms_integration)
    whatsapp_available = whatsapp_configured(whatsapp_integration)
    return NotificationPreferences(
        email_alerts_enabled=user.email_alerts_enabled,
        phone_alerts_enabled=user.phone_alerts_enabled,
        in_app_alerts_enabled=user.in_app_alerts_enabled,
        phone_delivery_channel="sms" if sms_available else "whatsapp" if whatsapp_available else None,
        phone_verified=user.phone_verified,
        phone_number=user.phone_number,
        channels_available={
            "email": smtp_configured(),
            "sms": sms_available,
            "whatsapp": whatsapp_available,
        },
    )


@app.post("/api/v1/auth/phone-verification/request", status_code=status.HTTP_202_ACCEPTED)
async def request_phone_verification(payload: PhoneVerificationRequest, request: Request,
                                     user: User = Depends(get_authenticated_user),
                                     db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"phone-verification:{user.id}", limit=3, window_seconds=600)
    await enforce_rate_limit(request, "phone-verification-ip", limit=10, window_seconds=3600)
    sms_integration = _api_record(db, "mobilesasa_sms")
    if not sms_configured(sms_integration):
        raise HTTPException(status_code=503, detail="Phone verification is unavailable because SMS delivery is not configured.")
    code = f"{randbelow(1_000_000):06d}"
    secret = settings.jwt_secret.get_secret_value().encode("utf-8")
    code_hash = hmac.new(secret, f"{user.id}:{payload.phone_number}:{code}".encode("utf-8"), "sha256").hexdigest()
    db.query(PhoneVerification).filter(
        PhoneVerification.user_id == user.id,
        PhoneVerification.consumed_at.is_(None),
    ).update({"consumed_at": utcnow()})
    challenge = PhoneVerification(
        user_id=user.id, phone_number=payload.phone_number, code_hash=code_hash,
        expires_at=utcnow() + timedelta(minutes=10), attempts=0,
    )
    db.add(challenge)
    db.commit()
    try:
        use_integration(sms_integration, "phone_verification_sms")
        await send_sms(payload.phone_number,
                       f"Your FLOOD GATE verification code is {code}. It expires in 10 minutes.",
                       integration=sms_integration)
        append_log(db, sms_integration, "phone_verification_sms", "success", status_code=200)
        db.commit()
    except NotificationProviderError as error:
        append_log(db, sms_integration, "phone_verification_sms", "failure",
                   detail={"message": "SMS provider could not accept the verification message."})
        challenge.consumed_at = utcnow()
        db.commit()
        raise HTTPException(status_code=502, detail="SMS provider could not accept the verification message.") from error
    except HTTPException as error:
        append_log(db, sms_integration, "phone_verification_sms", "failure",
                   detail={"message": f"SMS send blocked by integration settings ({error.status_code})."})
        challenge.consumed_at = utcnow()
        db.commit()
        raise
    return {"message": "Verification code accepted by the SMS provider. Delivery may take a short time."}


@app.post("/api/v1/auth/phone-verification/confirm", response_model=NotificationPreferences)
async def confirm_phone_verification(payload: PhoneVerificationConfirm,
                                     user: User = Depends(get_authenticated_user),
                                     db: Session = Depends(get_db)):
    challenge = db.scalar(select(PhoneVerification).where(
        PhoneVerification.user_id == user.id,
        PhoneVerification.consumed_at.is_(None),
    ).order_by(PhoneVerification.created_at.desc()).with_for_update())
    now = utcnow()
    expires_at = (challenge.expires_at if challenge and challenge.expires_at.tzinfo
                  else challenge.expires_at.replace(tzinfo=timezone.utc) if challenge else now)
    if not challenge or expires_at <= now or challenge.attempts >= 5:
        if challenge and challenge.consumed_at is None:
            challenge.consumed_at = now
            db.commit()
        raise HTTPException(status_code=400, detail="Verification code is invalid or expired. Request a new code.")
    secret = settings.jwt_secret.get_secret_value().encode("utf-8")
    candidate = hmac.new(secret, f"{user.id}:{challenge.phone_number}:{payload.code}".encode("utf-8"), "sha256").hexdigest()
    challenge.attempts += 1
    if not hmac.compare_digest(candidate, challenge.code_hash):
        if challenge.attempts >= 5:
            challenge.consumed_at = now
        db.commit()
        raise HTTPException(status_code=400, detail="Verification code is invalid or expired.")
    if db.scalar(select(User.id).where(User.phone_number == challenge.phone_number, User.id != user.id)):
        challenge.consumed_at = now
        db.commit()
        raise HTTPException(status_code=409, detail="That phone number is already associated with another account.")
    changed = user.phone_number != challenge.phone_number
    user.phone_number = challenge.phone_number
    user.phone_verified = True
    if changed:
        user.phone_alerts_enabled = False
        user.sms_alerts_enabled = False
        user.whatsapp_alerts_enabled = False
    challenge.consumed_at = now
    _audit(db, user.id, "account.phone_verified", "user", user.id)
    try:
        db.commit()
    except IntegrityError as error:
        challenge_id = challenge.id
        db.rollback()
        raced_challenge = db.get(PhoneVerification, challenge_id)
        if raced_challenge:
            raced_challenge.consumed_at = now
            db.commit()
        raise HTTPException(status_code=409, detail="That phone number is already associated with another account.") from error
    return _notification_preferences(user, db)


@app.get("/api/v1/auth/notification-preferences", response_model=NotificationPreferences)
async def get_notification_preferences(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _notification_preferences(user, db)


@app.patch("/api/v1/auth/notification-preferences", response_model=NotificationPreferences)
async def update_notification_preferences(payload: NotificationPreferencesUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sms_integration = _api_record(db, "mobilesasa_sms")
    whatsapp_integration = _api_record(db, "whatsapp_cloud")
    sms_available = sms_configured(sms_integration)
    whatsapp_available = whatsapp_configured(whatsapp_integration)
    if payload.email_alerts_enabled is True and not user.is_verified:
        raise HTTPException(status_code=409, detail="Verify the account email before enabling email warnings.")
    if payload.email_alerts_enabled is True and not smtp_configured():
        raise HTTPException(status_code=503, detail="Email warning delivery is not configured by the platform operator.")
    if payload.phone_alerts_enabled is True and (not user.phone_verified or not user.phone_number):
        raise HTTPException(status_code=409, detail="Verify a phone number before enabling phone warnings.")
    if payload.phone_alerts_enabled is True and not (sms_available or whatsapp_available):
        raise HTTPException(status_code=503, detail="Phone warning delivery is unavailable until an administrator configures Mobile Sasa or WhatsApp.")
    changes = payload.model_dump(exclude_none=True)
    for key, value in changes.items():
        setattr(user, key, value)
    _audit(db, user.id, "notification_preferences.updated", "user", user.id,
           changes)
    db.commit()
    return _notification_preferences(user, db)


@app.post("/api/v1/locations", response_model=LocationPublic, status_code=status.HTTP_201_CREATED)
async def create_location(payload: LocationCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    existing_count = db.scalar(select(func.count(MonitoredLocation.id)).where(
        MonitoredLocation.owner_id == user.id, MonitoredLocation.is_active.is_(True))) or 0
    if existing_count >= 50:
        raise HTTPException(status_code=409, detail="This account has reached the 50 active monitoring location limit.")
    location = MonitoredLocation(owner_id=user.id, **payload.model_dump())
    db.add(location)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That location is already being monitored in this account.")
    _audit(db, user.id, "location.created", "monitored_location", location.id)
    db.commit()
    db.refresh(location)
    return location


@app.get("/api/v1/farms", response_model=list[FarmPublic])
async def list_farms(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return list(db.scalars(select(Farm).where(Farm.owner_id == user.id).order_by(Farm.created_at.desc())).all())


@app.post("/api/v1/farms", response_model=FarmPublic, status_code=status.HTTP_201_CREATED)
async def create_farm(payload: FarmCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    existing_count = db.scalar(select(func.count(Farm.id)).where(Farm.owner_id == user.id)) or 0
    if existing_count >= 100:
        raise HTTPException(status_code=409, detail="This account has reached the 100 farm profile limit.")
    farm = Farm(owner_id=user.id, **payload.model_dump())
    db.add(farm)
    db.flush()
    _audit(db, user.id, "farm.created", "farm", farm.id)
    db.commit()
    db.refresh(farm)
    return farm


def _owned_farm(db: Session, farm_id: int, user: User) -> Farm:
    farm = db.scalar(select(Farm).where(Farm.id == farm_id, Farm.owner_id == user.id))
    if not farm:
        raise HTTPException(status_code=404, detail="Farm not found in this account.")
    return farm


def _latest_gibs_date_on_or_before(capabilities: bytes, requested_day: date) -> date | None:
    root = ET.fromstring(capabilities)
    for layer in root.iter():
        if not layer.tag.endswith("Layer"):
            continue
        name = next((node.text for node in layer if node.tag.endswith("Name")), None)
        if name != "VIIRS_SNPP_CorrectedReflectance_TrueColor":
            continue
        available: list[date] = []
        for node in layer:
            if not node.tag.endswith("Extent") or node.attrib.get("name", "").lower() != "time":
                continue
            for value in (node.text or "").split(","):
                pieces = value.strip().split("/")
                try:
                    first = date.fromisoformat(pieces[0][:10])
                    last = date.fromisoformat(pieces[1][:10]) if len(pieces) > 1 else first
                except (ValueError, IndexError):
                    continue
                if first <= requested_day:
                    available.append(min(last, requested_day))
        return max(available) if available else None
    return None


def _is_nonempty_imagery(content: bytes) -> bool:
    try:
        with Image.open(io.BytesIO(content)) as image:
            return not all(low == high for low, high in image.convert("RGB").getextrema())
    except (UnidentifiedImageError, OSError, ValueError):
        return False


@app.put("/api/v1/farms/{farm_id}/boundary", response_model=FarmPublic)
async def save_farm_boundary(farm_id: int, payload: FarmBoundaryUpdate,
                             user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    farm = _owned_farm(db, farm_id, user)
    farm.boundary_points = [point.model_dump() for point in payload.boundary_points]
    if farm.area_hectares is None and payload.area_hectares is not None:
        farm.area_hectares = payload.area_hectares
    _audit(db, user.id, "farm.boundary_updated", "farm", farm.id,
           {"corner_count": len(farm.boundary_points)})
    db.commit()
    db.refresh(farm)
    return farm


@app.get("/api/v1/farms/{farm_id}/media", response_model=list[FarmMediaPublic])
async def list_farm_media(farm_id: int, user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    _owned_farm(db, farm_id, user)
    return list(db.scalars(select(FarmMedia).where(
        FarmMedia.farm_id == farm_id, FarmMedia.owner_id == user.id
    ).order_by(FarmMedia.created_at.desc())).all())


@app.get("/api/v1/farms/{farm_id}/media/{media_id}/content")
async def get_farm_media_content(farm_id: int, media_id: int,
                                 user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    item = db.scalar(select(FarmMedia).where(
        FarmMedia.id == media_id, FarmMedia.farm_id == farm_id, FarmMedia.owner_id == user.id
    ))
    if not item:
        raise HTTPException(status_code=404, detail="Farm media not found in this account.")
    return Response(item.media_data, media_type=item.mime_type, headers={
        "Cache-Control": "private, no-store", "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
    })


@app.post("/api/v1/farms/{farm_id}/media", response_model=FarmMediaPublic,
          status_code=status.HTTP_201_CREATED)
async def upload_farm_media(farm_id: int, request: Request, file: UploadFile = File(...),
                            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    farm = _owned_farm(db, farm_id, user)
    await enforce_rate_limit(request, f"farm-media-upload:{user.id}", limit=12, window_seconds=3600)
    content = await file.read(50 * 1024 * 1024 + 1)
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Farm media files are limited to 50 MB each.")
    if not content:
        raise HTTPException(status_code=422, detail="Choose a non-empty photo or video.")
    declared = (file.content_type or "").lower()
    if declared.startswith("image/"):
        if len(content) > 8 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Farm photos are limited to 8 MB each.")
        mime_type = _image_format(content, declared)
        media_type = "photo"
    elif declared in {"video/mp4", "video/webm", "video/quicktime"}:
        valid_mp4 = len(content) >= 12 and content[4:8] == b"ftyp"
        valid_webm = content.startswith(b"\x1aE\xdf\xa3")
        if not (valid_mp4 or valid_webm):
            raise HTTPException(status_code=415, detail="Upload a valid MP4, WebM or QuickTime video.")
        mime_type = declared
        media_type = "video"
    else:
        raise HTTPException(status_code=415, detail="Upload a JPEG, PNG, WebP photo or MP4, WebM or QuickTime video.")
    recent_count = db.scalar(select(func.count(FarmMedia.id)).where(
        FarmMedia.owner_id == user.id, FarmMedia.created_at >= utcnow() - timedelta(days=1)
    )) or 0
    if recent_count >= 20:
        raise HTTPException(status_code=429, detail="This account can save up to 20 farm media items per day.")
    requested_name = (file.filename or "farm-media").replace("\\", "/").split("/")[-1]
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", requested_name)[:180] or "farm-media"
    item = FarmMedia(farm_id=farm.id, owner_id=user.id, media_type=media_type,
                     mime_type=mime_type, file_name=safe_name, media_data=content)
    db.add(item)
    db.flush()
    _audit(db, user.id, "farm.media_uploaded", "farm_media", item.id,
           {"farm_id": farm.id, "media_type": media_type, "size_bytes": len(content)})
    db.commit()
    db.refresh(item)
    return item


@app.post("/api/v1/farms/{farm_id}/satellite-snapshot", response_model=FarmMediaPublic,
          status_code=status.HTTP_201_CREATED)
async def capture_farm_satellite_snapshot(farm_id: int, request: Request,
                                          observation_date: str | None = Query(default=None, max_length=10),
                                          user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    farm = _owned_farm(db, farm_id, user)
    await enforce_rate_limit(request, f"farm-satellite:{user.id}", limit=12, window_seconds=3600)
    integration = _api_record(db, "nasa_earthdata")
    use_integration(integration, "satellite_snapshot")
    try:
        day = date.fromisoformat(observation_date) if observation_date else utcnow().date() - timedelta(days=1)
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Satellite date must use YYYY-MM-DD.") from error
    points = farm.boundary_points or []
    if points:
        longitudes = [float(point["longitude"]) for point in points]
        latitudes = [float(point["latitude"]) for point in points]
        west, east = min(longitudes), max(longitudes)
        south, north = min(latitudes), max(latitudes)
        if east - west < 0.04:
            west -= 0.02
            east += 0.02
        if north - south < 0.04:
            south -= 0.02
            north += 0.02
    else:
        lat_radius = 0.08
        lon_radius = lat_radius / max(0.25, math.cos(math.radians(farm.latitude)))
        west, east = farm.longitude - lon_radius, farm.longitude + lon_radius
        south, north = farm.latitude - lat_radius, farm.latitude + lat_radius
    west, east = max(-180, west), min(180, east)
    south, north = max(-90, south), min(90, north)
    snapshot_url = integration.endpoint_url or "https://wvs.earthdata.nasa.gov/api/v1/snapshot"
    secret = decrypt_secret(integration.secret_ciphertext)
    snapshot_url, headers, _, auth = request_auth(integration, secret, snapshot_url)
    params = {
        "REQUEST": "GetSnapshot", "TIME": f"{day.isoformat()}T00:00:00Z",
        "BBOX": f"{west:.6f},{south:.6f},{east:.6f},{north:.6f}",
        "CRS": "EPSG:4326", "LAYERS": "VIIRS_SNPP_CorrectedReflectance_TrueColor",
        "WRAP": "none", "FORMAT": "image/jpeg", "WIDTH": "1200", "HEIGHT": "900",
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0), follow_redirects=False) as client:
            headers["Accept"] = "image/jpeg"
            response = await client.get(snapshot_url, params=params, headers=headers, auth=auth)
            if response.status_code == 200 and response.headers.get("content-type", "").startswith("image/") and not _is_nonempty_imagery(response.content):
                capabilities = await client.get(
                    "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi",
                    params={"SERVICE": "WMS", "REQUEST": "GetCapabilities", "VERSION": "1.1.1"},
                    headers={**headers, "Accept": "application/xml"}, auth=auth,
                )
                if capabilities.status_code == 200:
                    try:
                        fallback_day = _latest_gibs_date_on_or_before(capabilities.content, day - timedelta(days=1))
                    except ET.ParseError:
                        fallback_day = None
                    if fallback_day and fallback_day < day:
                        day = fallback_day
                        params["TIME"] = f"{day.isoformat()}T00:00:00Z"
                        response = await client.get(snapshot_url, params=params, headers=headers, auth=auth)
    except httpx.TransportError as error:
        append_log(db, integration, "satellite_snapshot", "failure",
                   detail={"message": "NASA Worldview could not be reached.", "farm_id": farm.id})
        db.commit()
        raise HTTPException(status_code=502, detail="NASA Worldview could not be reached. Try again later.") from error
    if response.status_code != 200 or not response.headers.get("content-type", "").startswith("image/"):
        append_log(db, integration, "satellite_snapshot", "failure", status_code=response.status_code,
                   detail={"message": "NASA did not return a satellite image for the requested area and date.", "farm_id": farm.id})
        db.commit()
        raise HTTPException(status_code=502, detail="NASA has no satellite snapshot for that area and date yet.")
    content = response.content
    if not _is_nonempty_imagery(content):
        raise HTTPException(status_code=502, detail="NASA returned no usable imagery for this area and date. Choose a different date or try again later.")
    if len(content) > 12 * 1024 * 1024:
        raise HTTPException(status_code=502, detail="NASA returned an unexpectedly large satellite image.")
    mime_type = _image_format(content, response.headers.get("content-type", "").split(";", 1)[0])
    if mime_type != "image/jpeg":
        raise HTTPException(status_code=502, detail="NASA returned an unsupported satellite image format.")
    item = FarmMedia(
        farm_id=farm.id, owner_id=user.id, media_type="satellite", mime_type=mime_type,
        file_name=f"nasa-worldview-{day.isoformat()}.jpg", media_data=content,
        source_name=f"NASA GIBS / Worldview · imagery date {day.isoformat()}", source_url=str(response.url),
    )
    db.add(item)
    db.flush()
    append_log(db, integration, "satellite_snapshot", "success", status_code=200,
               detail={"farm_id": farm.id, "imagery_date": day.isoformat()})
    _audit(db, user.id, "farm.satellite_snapshot_captured", "farm_media", item.id,
           {"farm_id": farm.id, "observation_date": day.isoformat(), "source": "NASA GIBS"})
    db.commit()
    db.refresh(item)
    return item


@app.delete("/api/v1/farms/{farm_id}/media/{media_id}", response_model=ApiMessage)
async def delete_farm_media(farm_id: int, media_id: int,
                            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    item = db.scalar(select(FarmMedia).where(
        FarmMedia.id == media_id, FarmMedia.farm_id == farm_id, FarmMedia.owner_id == user.id
    ))
    if not item:
        raise HTTPException(status_code=404, detail="Farm media not found in this account.")
    _audit(db, user.id, "farm.media_deleted", "farm_media", item.id, {"farm_id": farm_id})
    db.delete(item)
    db.commit()
    return ApiMessage(message="Farm media deleted.")


@app.delete("/api/v1/farms/{farm_id}", response_model=ApiMessage)
async def delete_farm(farm_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    farm = db.scalar(select(Farm).where(Farm.id == farm_id, Farm.owner_id == user.id))
    if not farm:
        raise HTTPException(status_code=404, detail="Farm not found.")
    _audit(db, user.id, "farm.deleted", "farm", farm.id)
    db.delete(farm)
    db.commit()
    return ApiMessage(message="Farm profile removed.")


def _owned_location(db: Session, location_id: int, user: User) -> MonitoredLocation:
    query = select(MonitoredLocation).where(MonitoredLocation.id == location_id)
    if user.role not in ADMIN_ROLES + ("MONITORING_OFFICER", "RESEARCHER"):
        query = query.where(MonitoredLocation.owner_id == user.id)
    location = db.scalar(query)
    if not location:
        raise HTTPException(status_code=404, detail="Monitored location not found.")
    return location


@app.delete("/api/v1/locations/{location_id}", response_model=ApiMessage)
async def delete_location(location_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    location = _owned_location(db, location_id, user)
    _audit(db, user.id, "location.deleted", "monitored_location", location.id)
    db.delete(location)
    db.commit()
    return ApiMessage(message="Monitoring location removed.")


@app.get("/api/v1/weather/counties")
async def county_weather_readings(request: Request, user: User = Depends(get_current_user),
                                 db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "county-weather-readings", limit=6, window_seconds=60)
    cached = list(db.scalars(select(CountyWeatherSnapshot)).all())
    warning = "Each reading is a forecast-model estimate at one representative point per county, not a county-wide gauge measurement or flood warning."
    if county_snapshot_is_fresh(cached, len(KENYA_COUNTY_POINTS)):
        return county_weather_response(cached, status="fresh", attribution=ATTRIBUTION, warning=warning)
    integration = _api_record(db, "open_meteo")
    use_integration(integration, "county_weather_readings")
    try:
        rows = await fetch_county_forecasts(KENYA_COUNTY_POINTS, endpoint_url=integration.endpoint_url)
    except ProviderUnavailable as error:
        append_log(db, integration, "county_weather_readings", "failure",
                   detail={"message": "County weather provider request failed."})
        state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
        state.state = "degraded" if cached else "unavailable"
        state.last_failure_at = utcnow()
        state.last_error = "County forecast request failed; error details withheld from API response."
        db.add(state)
        db.commit()
        if cached:
            return county_weather_response(cached, status="stale", attribution=ATTRIBUTION,
                                           warning=f"The latest refresh failed. Showing saved readings. {warning}")
        raise HTTPException(status_code=502, detail="County weather readings are temporarily unavailable.") from error
    records = store_county_weather(db, rows)
    append_log(db, integration, "county_weather_readings", "success", status_code=200,
               detail={"county_count": len(rows)})
    state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
    state.state = "healthy"
    state.last_success_at = utcnow()
    state.last_error = None
    db.add(state)
    db.commit()
    return county_weather_response(records, status="fresh", attribution=ATTRIBUTION, warning=warning)


@app.post("/api/v1/locations/{location_id}/weather/refresh", response_model=WeatherBundle)
async def refresh_weather(location_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    location = _owned_location(db, location_id, user)
    integration = _api_record(db, "open_meteo")
    use_integration(integration, "weather_forecast")
    try:
        data = await fetch_forecast(location.latitude, location.longitude,
                                    endpoint_url=integration.endpoint_url)
    except ProviderUnavailable:
        append_log(db, integration, "weather_forecast", "failure",
                   detail={"message": "Weather provider request failed after retries."})
        state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
        state.state = "unavailable"
        state.last_failure_at = utcnow()
        state.last_error = "Request failed after retries; details withheld from API response."
        db.add(state)
        db.commit()
        raise HTTPException(status_code=502, detail="Weather provider is unavailable. Previously stored data, if any, remains available with its original timestamp.")
    append_log(db, integration, "weather_forecast", "success", status_code=200,
               detail={"location_id": location.id})
    snapshot = WeatherSnapshot(location_id=location.id, provider=PROVIDER_NAME,
                               product_kind="forecast_model", valid_at=data["valid_at"],
                               retrieved_at=data["retrieved_at"], attribution=ATTRIBUTION,
                               payload={"current": data["current"], "metadata": data["model_metadata"]})
    db.add(snapshot)
    for row in data["hourly"]:
        existing = db.scalar(select(WeatherForecast).where(
            WeatherForecast.location_id == location.id,
            WeatherForecast.provider == PROVIDER_NAME,
            WeatherForecast.valid_at == row["valid_at"],
        ))
        if existing:
            existing.retrieved_at = data["retrieved_at"]
            existing.precipitation_mm = row["precipitation_mm"]
            existing.precipitation_probability = row["precipitation_probability"]
            existing.temperature_c = row["temperature_c"]
            existing.relative_humidity_pct = row["relative_humidity_pct"]
            existing.wind_speed_kmh = row["wind_speed_kmh"]
            existing.payload = {"provider_product": "hourly_forecast_model"}
        else:
            db.add(WeatherForecast(location_id=location.id, provider=PROVIDER_NAME,
                                   valid_at=row["valid_at"], retrieved_at=data["retrieved_at"],
                                   precipitation_mm=row["precipitation_mm"],
                                   precipitation_probability=row["precipitation_probability"],
                                   temperature_c=row["temperature_c"],
                                   relative_humidity_pct=row["relative_humidity_pct"],
                                   wind_speed_kmh=row["wind_speed_kmh"],
                                   payload={"provider_product": "hourly_forecast_model"}))
    state = db.get(ProviderState, PROVIDER_NAME) or ProviderState(name=PROVIDER_NAME)
    state.state = "healthy"
    state.last_success_at = data["retrieved_at"]
    state.last_error = None
    db.add(state)
    _audit(db, user.id, "weather.refreshed", "monitored_location", location.id, {"provider": PROVIDER_NAME})
    db.commit()
    return WeatherBundle(location_id=location.id, provider=PROVIDER_NAME,
                         product_kind="forecast_model", retrieved_at=data["retrieved_at"],
                         valid_at=data["valid_at"], attribution=ATTRIBUTION,
                         current=data["current"], hourly=data["hourly"])


@app.get("/api/v1/locations/{location_id}/weather")
async def get_weather(location_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _owned_location(db, location_id, user)
    snapshot = db.scalar(select(WeatherSnapshot).where(
        WeatherSnapshot.location_id == location_id
    ).order_by(WeatherSnapshot.retrieved_at.desc()).limit(1))
    if not snapshot:
        return {"status": "unavailable", "data": None, "message": "No provider response has been stored for this location."}
    retrieved = snapshot.retrieved_at
    if retrieved.tzinfo is None:
        retrieved = retrieved.replace(tzinfo=timezone.utc)
    stale = utcnow() - retrieved > timedelta(minutes=90)
    forecasts = db.scalars(select(WeatherForecast).where(
        WeatherForecast.location_id == location_id,
        WeatherForecast.provider == snapshot.provider,
        WeatherForecast.valid_at >= utcnow(),
    ).order_by(WeatherForecast.valid_at).limit(120)).all()
    return {
        "status": "stale" if stale else "fresh",
        "provider": snapshot.provider,
        "product_kind": snapshot.product_kind,
        "retrieved_at": snapshot.retrieved_at,
        "valid_at": snapshot.valid_at,
        "attribution": snapshot.attribution,
        "current": snapshot.payload.get("current", {}),
        "metadata": snapshot.payload.get("metadata", {}),
        "hourly": [{"valid_at": f.valid_at, "precipitation_mm": f.precipitation_mm,
                    "precipitation_probability": f.precipitation_probability,
                    "temperature_c": f.temperature_c,
                    "relative_humidity_pct": f.relative_humidity_pct,
                    "wind_speed_kmh": f.wind_speed_kmh} for f in forecasts],
        "warning": "Forecast model values are not local gauge observations and do not constitute flood warnings.",
    }


@app.post("/api/v1/locations/{location_id}/river-discharge/refresh")
async def refresh_river_discharge(location_id: int, request: Request,
                                  user: User = Depends(get_current_user),
                                  db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "river-discharge-refresh", limit=6, window_seconds=60)
    location = _owned_location(db, location_id, user)
    integration = _api_record(db, "open_meteo_flood")
    use_integration(integration, "river_discharge_forecast")
    api_key = decrypt_secret(integration.secret_ciphertext)
    try:
        data = await fetch_river_discharge(location.latitude, location.longitude,
                                           endpoint_url=integration.endpoint_url,
                                           api_key=api_key if integration.auth_type == "api_key_query" else None,
                                           auth_field=integration.auth_field)
    except RiverProviderUnavailable as error:
        append_log(db, integration, "river_discharge_forecast", "failure",
                   detail={"message": "Flood API request failed after retries."})
        state = db.get(ProviderState, RIVER_PROVIDER_NAME) or ProviderState(name=RIVER_PROVIDER_NAME)
        state.state = "unavailable"
        state.last_failure_at = utcnow()
        state.last_error = "Request failed after retries; details withheld from API response."
        db.add(state)
        db.commit()
        raise HTTPException(status_code=502, detail="Modelled river discharge provider is unavailable. Previously stored data, if any, remains available with its original timestamp.") from error
    append_log(db, integration, "river_discharge_forecast", "success", status_code=200,
               detail={"location_id": location.id})
    for item in data["series"]:
        row = db.scalar(select(RiverDischargeForecast).where(
            RiverDischargeForecast.location_id == location.id,
            RiverDischargeForecast.provider == RIVER_PROVIDER_NAME,
            RiverDischargeForecast.valid_date == item["valid_date"],
        ))
        values = {
            "product_kind": "modelled_river_discharge",
            "retrieved_at": data["retrieved_at"],
            "discharge_m3s": item["discharge_m3s"],
            "model_latitude": data["model_coordinates"]["latitude"],
            "model_longitude": data["model_coordinates"]["longitude"],
            "payload": {"model": data["model"], "units": data["units"],
                        "attribution": RIVER_ATTRIBUTION},
        }
        if row:
            for key, value in values.items():
                setattr(row, key, value)
        else:
            db.add(RiverDischargeForecast(
                location_id=location.id, provider=RIVER_PROVIDER_NAME,
                valid_date=item["valid_date"], **values))
    state = db.get(ProviderState, RIVER_PROVIDER_NAME) or ProviderState(name=RIVER_PROVIDER_NAME)
    state.state = "healthy"
    state.last_success_at = data["retrieved_at"]
    state.last_error = None
    db.add(state)
    _audit(db, user.id, "river_discharge.refreshed", "monitored_location", location.id,
           {"provider": RIVER_PROVIDER_NAME, "product_kind": "modelled_river_discharge"})
    db.commit()
    return {**data, "status": "fresh", "warning": RIVER_ATTRIBUTION}


@app.get("/api/v1/locations/{location_id}/river-discharge")
async def get_river_discharge(location_id: int, limit: int = Query(default=60, ge=1, le=90),
                              user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _owned_location(db, location_id, user)
    rows = list(db.scalars(select(RiverDischargeForecast).where(
        RiverDischargeForecast.location_id == location_id,
        RiverDischargeForecast.provider == RIVER_PROVIDER_NAME,
    ).order_by(RiverDischargeForecast.valid_date.desc()).limit(limit)).all())
    rows.reverse()
    if not rows:
        return {"status": "unavailable", "provider": RIVER_PROVIDER_NAME,
                "product_kind": "modelled_river_discharge", "series": [],
                "message": "No modelled river-discharge series has been stored for this location.",
                "warning": RIVER_ATTRIBUTION}
    latest_retrieval = max(row.retrieved_at for row in rows)
    if latest_retrieval.tzinfo is None:
        latest_retrieval = latest_retrieval.replace(tzinfo=timezone.utc)
    first = rows[-1]
    return {
        "status": "stale" if utcnow() - latest_retrieval > timedelta(hours=36) else "fresh",
        "provider": RIVER_PROVIDER_NAME,
        "product_kind": "modelled_river_discharge",
        "model": first.payload.get("model", "GloFAS v4 seamless"),
        "retrieved_at": latest_retrieval,
        "model_coordinates": {"latitude": first.model_latitude, "longitude": first.model_longitude},
        "units": first.payload.get("units", "m³/s"),
        "series": [{"valid_date": row.valid_date, "discharge_m3s": row.discharge_m3s}
                   for row in rows],
        "warning": RIVER_ATTRIBUTION,
    }


@app.get("/api/v1/observations")
async def list_observations(limit: int = Query(default=100, ge=1, le=500), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    query = select(Observation).order_by(Observation.observed_at.desc()).limit(limit)
    if user.role == "MONITORING_OFFICER":
        assigned = db.scalars(select(UserCountyAssignment.county).where(
            UserCountyAssignment.user_id == user.id)).all()
        if not assigned:
            return []
        query = query.where(_county_column_key(Observation.county).in_([_county_key(county) for county in assigned]))
    elif user.role not in ADMIN_ROLES + ("RESEARCHER",):
        query = query.where(Observation.user_id == user.id)
    return list(db.scalars(query).all())


@app.post("/api/v1/observations", status_code=status.HTTP_201_CREATED)
async def create_observation(payload: ObservationCreate, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    await enforce_rate_limit(request, "community-observation", limit=10, window_seconds=60)
    item = Observation(user_id=user.id, **payload.model_dump(exclude={"observed_at"}),
                       observed_at=payload.observed_at or utcnow(), source="community_report")
    db.add(item)
    db.flush()
    _audit(db, user.id, "observation.submitted", "observation", item.id)
    db.commit()
    db.refresh(item)
    return {"observation": item, "risk_assessment": None,
            "message": "Community report stored. User-submitted values are not verified measurements or an official risk assessment."}


@app.get("/api/v1/admin/observations")
async def observation_review_queue(
        review_status: str = Query(default="pending", pattern="^(pending|verified|rejected|all)$"),
        limit: int = Query(default=100, ge=1, le=500),
        actor: User = Depends(require_roles(*ADMIN_ROLES)), db: Session = Depends(get_db)):
    query = select(Observation).order_by(Observation.observed_at.desc()).limit(limit)
    if review_status != "all":
        query = query.where(Observation.review_status == review_status)
    rows = db.scalars(query).all()
    result = []
    for item in rows:
        reporter = db.get(User, item.user_id) if item.user_id else None
        reviewer = db.get(User, item.reviewed_by_id) if item.reviewed_by_id else None
        result.append({
            "id": item.id, "location_name": item.location_name, "county": item.county,
            "latitude": item.latitude, "longitude": item.longitude,
            "rainfall_mm": item.rainfall_mm, "river_level_m": item.river_level_m,
            "notes": item.notes, "observed_at": item.observed_at, "source": item.source,
            "review_status": item.review_status, "review_notes": item.review_notes,
            "reviewed_at": item.reviewed_at,
            "reporter": {"id": reporter.id, "username": reporter.username,
                         "full_name": reporter.full_name,
                         "identity_status": reporter.identity_status,
                         "badge_verified": reporter.badge_verified} if reporter else None,
            "reviewer": {"id": reviewer.id, "username": reviewer.username,
                         "full_name": reviewer.full_name,
                         "identity_status": reviewer.identity_status,
                         "badge_verified": reviewer.badge_verified} if reviewer else None,
            "risk_assessment": None,
            "data_notice": "Administrative review records the stated evidence; it does not turn this community report into a gauge measurement or flood forecast.",
        })
    return {"reports": result, "review_status": review_status, "limit": limit}


@app.patch("/api/v1/admin/observations/{observation_id}/review")
async def review_community_observation(observation_id: int, payload: ObservationReview,
                                       actor: User = Depends(require_roles(*ADMIN_ROLES)),
                                       db: Session = Depends(get_db)):
    item = db.get(Observation, observation_id)
    if not item:
        raise HTTPException(status_code=404, detail="Community report not found.")
    item.review_status = payload.status
    item.reviewed_by_id = actor.id
    item.reviewed_at = utcnow()
    item.review_notes = payload.review_notes
    _audit(db, actor.id, f"observation.{payload.status}", "observation", item.id,
           {"county": item.county, "source": item.source,
            "review_notes_present": bool(item.review_notes)})
    db.commit()
    db.refresh(item)
    return {"id": item.id, "review_status": item.review_status,
            "reviewed_at": item.reviewed_at, "reviewed_by_id": item.reviewed_by_id,
            "review_notes": item.review_notes,
            "message": "Review recorded. The report remains user-submitted data and does not create a flood prediction or official warning."}


@app.get("/api/v1/locations/{location_id}/predictions")
async def list_predictions(location_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _owned_location(db, location_id, user)
    rows = db.scalars(select(FloodPrediction).where(FloodPrediction.location_id == location_id)
                      .order_by(FloodPrediction.created_at.desc()).limit(30)).all()
    return {"predictions": rows, "model_status": "no_validated_model_deployed",
            "message": "Research predictions are only returned after a model trained and evaluated on documented real-world labels is deployed.",
            "operational_warning": False}


@app.get("/api/v1/alerts/public")
async def public_alerts(request: Request,
                        credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                        db: Session = Depends(get_db)):
    policy = _guest_policy(db)
    # Public visitors need a short-lived Explore token. Signed-in users can read
    # the same already-public alert fields with their normal bearer session.
    if credentials:
        await get_authenticated_user(credentials, db)
    else:
        _public_module(policy, "alerts")
        _require_guest_session(request)
    await enforce_rate_limit(request, "guest-public", limit=policy.requests_per_minute, window_seconds=60)
    now = utcnow()
    rows = db.scalars(select(Alert).where(Alert.state == "active").order_by(Alert.created_at.desc()).limit(200)).all()
    active = []
    for alert in rows:
        if alert.starts_at:
            starts = alert.starts_at if alert.starts_at.tzinfo else alert.starts_at.replace(tzinfo=timezone.utc)
            if starts > now:
                continue
        if alert.expires_at:
            expires = alert.expires_at if alert.expires_at.tzinfo else alert.expires_at.replace(tzinfo=timezone.utc)
            if expires <= now:
                continue
        active.append(_public_alert_data(alert))
    return {"alerts": active, "source_policy": "Only alerts explicitly approved by an authorized administrator are public."}


@app.get("/api/v1/notifications")
async def list_notifications(limit: int = Query(default=100, ge=1, le=300), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(InAppNotification).where(InAppNotification.user_id == user.id)
                      .order_by(InAppNotification.created_at.desc()).limit(limit)).all()
    return rows


@app.post("/api/v1/notifications/{notification_id}/read", response_model=ApiMessage)
async def mark_notification_read(notification_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    notification = db.scalar(select(InAppNotification).where(
        InAppNotification.id == notification_id, InAppNotification.user_id == user.id))
    if not notification:
        raise HTTPException(status_code=404, detail="Notification not found.")
    notification.read_at = utcnow()
    db.commit()
    return ApiMessage(message="Notification marked as read.")


@app.post("/api/v1/admin/alerts", status_code=status.HTTP_201_CREATED)
async def create_alert(payload: AlertCreate, user: User = Depends(require_roles(*ALERT_AUTHOR_ROLES)), db: Session = Depends(get_db)):
    if payload.location_id and not db.get(MonitoredLocation, payload.location_id):
        raise HTTPException(status_code=404, detail="Monitored location not found.")
    if user.role == "MONITORING_OFFICER":
        assigned = db.scalars(select(UserCountyAssignment.county).where(
            UserCountyAssignment.user_id == user.id)).all()
        if not assigned:
            raise HTTPException(status_code=403, detail="A system administrator must assign your account to one or more counties before you can draft warnings.")
        assigned_folded = {_county_key(county) for county in assigned}
        named_counties = _counties_named_in_text(payload.area_label)
        outside_counties = named_counties - assigned_folded
        if outside_counties:
            raise HTTPException(status_code=403, detail="A warning draft cannot name counties outside your assigned scope.")
        if payload.location_id:
            location = db.get(MonitoredLocation, payload.location_id)
            location_county = _county_key(location.county) if location else ""
            if not location or location_county not in assigned_folded:
                raise HTTPException(status_code=403, detail="Monitoring officers can draft warnings only for an assigned county.")
            if named_counties and location_county not in named_counties:
                raise HTTPException(status_code=403, detail="The warning area does not match the selected monitored location county.")
        else:
            if not (named_counties & assigned_folded):
                raise HTTPException(status_code=403, detail="Include one of your assigned county names in the warning area, or select a monitored location in that county.")
    dedupe_date = (payload.starts_at or utcnow()).date().isoformat()
    dedupe_key = sha256("|".join([
        str(payload.location_id or ""), payload.area_label.strip().casefold(),
        payload.severity, payload.title.strip().casefold(), dedupe_date,
    ]).encode("utf-8")).hexdigest()
    if db.scalar(select(Alert.id).where(Alert.dedupe_key == dedupe_key)):
        raise HTTPException(status_code=409, detail="A warning with the same area, severity, title, and date already exists.")
    alert = Alert(**payload.model_dump(), dedupe_key=dedupe_key,
                  created_by_id=user.id, state="draft")
    db.add(alert)
    db.flush()
    _audit(db, user.id, "alert.drafted", "alert", alert.id, {"severity": alert.severity})
    db.commit()
    db.refresh(alert)
    return alert


@app.post("/api/v1/admin/alerts/{alert_id}/approve")
async def approve_alert(alert_id: int, user: User = Depends(require_roles(*ADMIN_ROLES)), db: Session = Depends(get_db)):
    alert = db.scalar(select(Alert).where(Alert.id == alert_id).with_for_update())
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found.")
    if alert.state != "draft":
        raise HTTPException(status_code=409, detail="Only a draft can be approved.")
    now = utcnow()
    if alert.starts_at:
        starts = alert.starts_at if alert.starts_at.tzinfo else alert.starts_at.replace(tzinfo=timezone.utc)
        if starts > now:
            raise HTTPException(status_code=422, detail="Future-scheduled alert delivery is not enabled; set the warning start time to now or earlier.")
    if alert.expires_at:
        expires = alert.expires_at if alert.expires_at.tzinfo else alert.expires_at.replace(tzinfo=timezone.utc)
        if expires <= now:
            raise HTTPException(status_code=422, detail="An expired warning cannot be approved.")
    alert.state = "active"
    alert.approved_by_id = user.id
    alert.starts_at = alert.starts_at or now
    sms_ready = sms_configured(_api_record(db, "mobilesasa_sms"))
    whatsapp_ready = whatsapp_configured(_api_record(db, "whatsapp_cloud"))
    phone_channel = "sms" if sms_ready else "whatsapp" if whatsapp_ready else None
    target_users: set[int] = set()
    scheduled: dict[str, list[int]] = {"email": [], "sms": [], "whatsapp": []}
    in_app_recipient_count = 0
    if alert.location_id:
        loc = db.get(MonitoredLocation, alert.location_id)
        if loc:
            target_users.add(loc.owner_id)
            if loc.county:
                target_users.update(db.scalars(select(MonitoredLocation.owner_id).where(
                    MonitoredLocation.is_active.is_(True),
                    MonitoredLocation.country_code == loc.country_code,
                    MonitoredLocation.county == loc.county,
                )).all())
    for user_id in target_users:
        recipient = db.get(User, user_id)
        if recipient and recipient.in_app_alerts_enabled:
            notification = InAppNotification(user_id=user_id, alert_id=alert.id,
                                             title=alert.title,
                                             message=f"{alert.area_label}: {alert.message} Safety action: {alert.safety_action}")
            db.add(notification)
            db.flush()
            db.add(NotificationDelivery(alert_id=alert.id, user_id=user_id,
                                        channel="in_app", status="delivered", attempts=1,
                                        provider_reference=f"in-app:{notification.id}"))
            in_app_recipient_count += 1
        if recipient and recipient.is_active and recipient.is_verified and recipient.email_alerts_enabled:
            db.add(NotificationDelivery(alert_id=alert.id, user_id=user_id,
                                        channel="email", status="queued", attempts=0))
            scheduled["email"].append(user_id)
        if (recipient and recipient.is_active and recipient.phone_verified and recipient.phone_number
                and recipient.phone_alerts_enabled and phone_channel):
            db.add(NotificationDelivery(alert_id=alert.id, user_id=user_id,
                                        channel=phone_channel, status="queued", attempts=0))
            scheduled[phone_channel].append(user_id)
    _audit(db, user.id, "alert.approved", "alert", alert.id,
           {"recipient_count": len(target_users), "severity": alert.severity})
    db.commit()
    db.refresh(alert)
    from app.tasks import deliver_alert_email, deliver_alert_sms, deliver_alert_whatsapp
    providers = {"email": smtp_configured(), "sms": sms_ready, "whatsapp": whatsapp_ready}
    tasks = {"email": deliver_alert_email, "sms": deliver_alert_sms,
             "whatsapp": deliver_alert_whatsapp}
    for channel, user_ids in scheduled.items():
        if not providers[channel]:
            continue
        for user_id in user_ids:
            try:
                tasks[channel].delay(alert.id, user_id)
            except Exception:
                delivery = db.scalar(select(NotificationDelivery).where(
                    NotificationDelivery.alert_id == alert.id,
                    NotificationDelivery.user_id == user_id,
                    NotificationDelivery.channel == channel))
                if delivery:
                    delivery.status = "failed"
                    delivery.last_error = f"{channel.title()} delivery task could not be queued."
                db.commit()
    return {"alert": alert, "in_app_recipient_count": in_app_recipient_count,
            "email_eligible_count": len(scheduled["email"]),
            "sms_eligible_count": len(scheduled["sms"]),
            "whatsapp_eligible_count": len(scheduled["whatsapp"]),
            "providers": {channel: "configured" if configured else "not_configured"
                          for channel, configured in providers.items()},
            "model_generated": False}


@app.get("/api/v1/admin/overview")
async def admin_overview(user: User = Depends(require_roles(*ADMIN_ROLES + ("MONITORING_OFFICER",))), db: Session = Depends(get_db)):
    return {
        "users": db.scalar(select(func.count(User.id))) or 0,
        "active_users": db.scalar(select(func.count(User.id)).where(User.is_active.is_(True))) or 0,
        "monitored_locations": db.scalar(select(func.count(MonitoredLocation.id)).where(MonitoredLocation.is_active.is_(True))) or 0,
        "active_warnings": db.scalar(select(func.count(Alert.id)).where(Alert.state == "active")) or 0,
        "provider_states": list(db.scalars(select(ProviderState)).all()),
        "models": [{"id": model.id, "version": model.version, "algorithm": model.algorithm,
                    "validation_status": model.validation_status, "metrics": model.metrics,
                    "dataset_fingerprint": model.dataset_fingerprint, "created_at": model.created_at}
                   for model in db.scalars(select(ModelVersion).options(load_only(
                       ModelVersion.id, ModelVersion.version, ModelVersion.algorithm,
                       ModelVersion.validation_status, ModelVersion.metrics,
                       ModelVersion.dataset_fingerprint, ModelVersion.created_at
                   )).order_by(ModelVersion.created_at.desc()).limit(20)).all()],
        "queued_training_jobs": db.scalar(select(func.count(ModelTrainingJob.id)).where(ModelTrainingJob.status == "queued")) or 0,
        "prediction_engine": "no validated flood-event model deployed",
    }


@app.get("/api/v1/admin/reports/operations.pdf")
async def download_operations_report(actor: User = Depends(require_roles(*ADMIN_ROLES + ("MONITORING_OFFICER",))),
                                     db: Session = Depends(get_db)):
    now = utcnow()
    providers = list(db.scalars(select(ProviderState).order_by(ProviderState.name.asc())).all())
    recent_alerts = list(db.scalars(select(Alert).order_by(Alert.created_at.desc()).limit(8)).all())
    counts = {
        "active users": db.scalar(select(func.count(User.id)).where(User.is_active.is_(True))) or 0,
        "active monitored locations": db.scalar(select(func.count(MonitoredLocation.id)).where(MonitoredLocation.is_active.is_(True))) or 0,
        "stored weather forecast rows": db.scalar(select(func.count(WeatherForecast.id))) or 0,
        "stored GloFAS discharge rows": db.scalar(select(func.count(RiverDischargeForecast.id))) or 0,
        "community reports total": db.scalar(select(func.count(Observation.id))) or 0,
        "community reports pending review": db.scalar(select(func.count(Observation.id)).where(Observation.review_status == "pending")) or 0,
        "community reports verified by admin review": db.scalar(select(func.count(Observation.id)).where(Observation.review_status == "verified")) or 0,
        "community reports rejected by admin review": db.scalar(select(func.count(Observation.id)).where(Observation.review_status == "rejected")) or 0,
        "active warnings": db.scalar(select(func.count(Alert.id)).where(Alert.state == "active")) or 0,
        "draft warnings": db.scalar(select(func.count(Alert.id)).where(Alert.state == "draft")) or 0,
        "registered research datasets": db.scalar(select(func.count(ResearchDataset.id))) or 0,
        "registered model candidates": db.scalar(select(func.count(ModelVersion.id))) or 0,
        "training jobs": db.scalar(select(func.count(ModelTrainingJob.id))) or 0,
    }
    lines = [
        "FLOOD GATE - OPERATIONS AND DATA STATUS",
        f"Generated (UTC): {now.isoformat()}",
        "Scope: Current records stored by this FLOOD GATE deployment.",
        "",
        "SYSTEM COUNTS",
        *[f"{name}: {value}" for name, value in counts.items()],
        "",
        "PROVIDER HEALTH",
    ]
    if providers:
        for provider in providers:
            lines.append(f"{provider.name}: {provider.state}; last success: {provider.last_success_at or 'not recorded'}; last failure: {provider.last_failure_at or 'not recorded'}")
    else:
        lines.append("No provider health records have been stored yet.")
    lines.extend([
        "",
        "MODEL AND WARNING LIMITS",
        "No validated flood-event prediction model is deployed. No flood probability is generated by this report.",
        "Open-Meteo values are weather forecasts. GloFAS values are modelled river discharge, not a local gauge reading.",
        "Community reports remain user-submitted information. Human review status does not make a report a gauge reading or flood prediction.",
        "Draft warning records are not public alerts. Follow official county and national emergency instructions.",
        "",
        "RECENT WARNING RECORDS",
    ])
    if recent_alerts:
        for alert in recent_alerts:
            lines.append(f"{alert.created_at.isoformat()} | {alert.state} | {alert.severity} | {alert.area_label} | {alert.title}")
    else:
        lines.append("No warning records are stored.")
    lines.extend([
        "",
        "INFORMATION SOURCES",
        "Weather forecasts: Open-Meteo. River-discharge forecasts: Copernicus GloFAS via the configured provider adapter.",
        "The source attribution and retrieval timestamps are shown in the Weather and system-status pages.",
        "Potential research sources, not ingested here: Sen1Floods11 satellite extent labels (https://github.com/cloudtostreet/Sen1Floods11),",
        "CHIRPS historical rainfall (https://www.chc.ucsb.edu/data/chirps), and Copernicus GloFAS products (https://global-flood.emergency.copernicus.eu/general-information/data-and-services/).",
        "Rainfall and river forecasts are inputs; they do not independently prove a flood event occurred.",
    ])
    pdf = render_text_pdf(lines)
    _audit(db, actor.id, "admin.operations_report_downloaded", "operations_report", None,
           {"generated_at": now.isoformat(), "stored_counts": len(counts)})
    db.commit()
    return Response(content=pdf, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="flood-gate-operations-{now:%Y%m%d}.pdf"',
        "Cache-Control": "private, no-store", "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
    })


@app.get("/api/v1/admin/users", response_model=list[UserPublic])
async def admin_users(limit: int = Query(default=100, ge=1, le=500), user: User = Depends(require_roles(*ADMIN_ROLES)), db: Session = Depends(get_db)):
    users = list(db.scalars(select(User).order_by(User.created_at.desc()).limit(limit)).all())
    changed = False
    for target in users:
        changed = _apply_super_admin_profile_policy(db, target) or changed
    if changed:
        db.commit()
    return users


@app.get("/api/v1/admin/kenya-counties")
async def admin_kenya_counties(actor: User = Depends(require_roles(*ADMIN_ROLES))):
    return {"counties": sorted(str(item["county"]) for item in KENYA_COUNTY_POINTS)}


@app.get("/api/v1/admin/county-assignments")
async def admin_county_assignments(actor: User = Depends(require_roles(*ADMIN_ROLES)),
                                   db: Session = Depends(get_db)):
    rows = db.scalars(select(UserCountyAssignment).order_by(
        UserCountyAssignment.user_id, UserCountyAssignment.county)).all()
    result: dict[str, list[str]] = {}
    for row in rows:
        result.setdefault(str(row.user_id), []).append(row.county)
    return result


@app.put("/api/v1/admin/users/{user_id}/county-assignments")
async def update_county_assignments(user_id: int, payload: CountyAssignmentsUpdate,
                                    actor: User = Depends(require_roles(*ADMIN_ROLES)),
                                    db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    if target.role != "MONITORING_OFFICER":
        raise HTTPException(status_code=409, detail="County assignments are available only for monitoring officer accounts.")
    available = {str(item["county"]).casefold(): str(item["county"]) for item in KENYA_COUNTY_POINTS}
    if any(county.casefold() not in available for county in payload.counties):
        raise HTTPException(status_code=422, detail="Choose counties from the supported Kenya county list.")
    counties = sorted({available[county.casefold()] for county in payload.counties})
    db.query(UserCountyAssignment).filter(UserCountyAssignment.user_id == target.id).delete()
    db.add_all([UserCountyAssignment(user_id=target.id, county=county, assigned_by_id=actor.id)
                for county in counties])
    _audit(db, actor.id, "user.county_assignments_updated", "user", target.id,
           {"county_count": len(counties), "counties": counties})
    db.commit()
    return {"user_id": target.id, "counties": counties,
            "message": "County scope saved. Monitoring report access and warning drafts are enforced by the API."}


@app.get("/api/v1/admin/users/{user_id}/identity-documents")
async def admin_identity_documents(user_id: int, actor: User = Depends(require_roles(*ADMIN_ROLES)),
                                   db: Session = Depends(get_db)):
    record = db.scalar(select(IdentityVerification).where(IdentityVerification.user_id == user_id))
    if not record:
        raise HTTPException(status_code=404, detail="No identity documents were submitted for this account.")
    try:
        national_id_number = decrypt_secret(record.national_id_ciphertext)
        front_encoded = decrypt_secret(record.front_image_ciphertext)
        back_encoded = decrypt_secret(record.back_image_ciphertext)
        selfie_encoded = decrypt_secret(record.selfie_image_ciphertext or "")
        front_data = base64.b64decode(front_encoded or "", validate=True)
        back_data = base64.b64decode(back_encoded or "", validate=True)
        selfie_data = base64.b64decode(selfie_encoded or "", validate=True)
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=503, detail="Stored identity documents could not be decrypted.") from error
    _audit(db, actor.id, "identity.documents_viewed", "user", user_id)
    db.commit()
    return Response(
        content=json.dumps({
            "national_id_number": national_id_number,
            "front_image": {"mime_type": record.front_image_mime_type, "data_base64": base64.b64encode(front_data).decode("ascii")},
            "back_image": {"mime_type": record.back_image_mime_type, "data_base64": base64.b64encode(back_data).decode("ascii")},
            "selfie_image": ({"mime_type": record.selfie_image_mime_type,
                              "data_base64": base64.b64encode(selfie_data).decode("ascii")}
                             if selfie_data else None),
            "selfie_received_at": record.selfie_received_at.isoformat() if record.selfie_received_at else None,
            "selfie_consent_at": record.selfie_consent_at.isoformat() if record.selfie_consent_at else None,
            "status": record.status,
        }),
        media_type="application/json",
        headers={"Cache-Control": "private, no-store", "Pragma": "no-cache", "X-Content-Type-Options": "nosniff"},
    )


@app.patch("/api/v1/admin/users/{user_id}/identity-review", response_model=UserPublic)
async def review_user_identity(user_id: int, payload: IdentityReviewUpdate,
                               actor: User = Depends(require_roles(*ADMIN_ROLES)),
                               db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    record = db.scalar(select(IdentityVerification).where(IdentityVerification.user_id == user_id))
    if not target or not record:
        raise HTTPException(status_code=404, detail="Identity submission not found.")
    if actor.id == target.id:
        raise HTTPException(status_code=403, detail="You cannot approve or reject your own badge application.")
    if payload.status == "verified" and (not record.selfie_image_ciphertext or not record.selfie_consent_at):
        raise HTTPException(status_code=409, detail="This submission has no consented selfie. Ask the account holder to submit updated identity evidence first.")
    target.identity_status = payload.status
    record.status = payload.status
    record.reviewer_notes = (payload.reviewer_notes or "").strip() or None
    record.reviewed_by_id = actor.id
    record.reviewed_at = utcnow()
    _audit(db, actor.id, f"identity.{payload.status}", "user", target.id,
           {"reviewer_notes_present": bool(record.reviewer_notes)})
    db.commit()
    db.refresh(target)
    sms_integration = _api_record(db, "mobilesasa_sms")
    if target.phone_verified and target.phone_number and sms_configured(sms_integration):
        first_name = target.full_name.split()[0]
        message = (f"Hello {first_name}, your FLOOD GATE identity documents were verified."
                   if payload.status == "verified" else
                   f"Hello {first_name}, your FLOOD GATE identity documents need correction. Sign in to your account or contact support.")
        try:
            use_integration(sms_integration, "identity_review_sms")
            reference = await send_sms(target.phone_number, message, integration=sms_integration)
            append_log(db, sms_integration, "identity_review_sms", "success", status_code=200,
                       detail={"user_id": target.id, "provider_reference": reference[:160]})
        except Exception as error:
            append_log(db, sms_integration, "identity_review_sms", "failure",
                       detail={"user_id": target.id, "message": f"Identity review SMS failed ({type(error).__name__})."})
        db.commit()
    return target


@app.post("/api/v1/admin/sms/send")
async def send_admin_sms(payload: AdminSmsSend,
                         actor: User = Depends(require_roles("SUPER_ADMIN")),
                         db: Session = Depends(get_db)):
    recipients = list(db.scalars(select(User).where(
        User.id.in_(payload.recipient_user_ids)).order_by(User.id)).all())
    if len(recipients) != len(payload.recipient_user_ids) or any(
            not recipient.is_active or not recipient.phone_verified or not recipient.phone_number
            for recipient in recipients):
        raise HTTPException(status_code=409, detail="Every selected recipient must be an active account with a verified phone number.")

    sms_integration = _api_record(db, "mobilesasa_sms")
    if not sms_configured(sms_integration):
        raise HTTPException(status_code=503, detail="Mobile Sasa SMS is not configured. Save the token and sender ID in API Management.")
    use_integration(sms_integration, "admin_sms")
    current_month = utcnow().strftime("%Y-%m")
    used_this_month = sms_integration.requests_this_month if sms_integration.usage_month == current_month else 0
    if sms_integration.monthly_limit is not None and used_this_month + len(recipients) > sms_integration.monthly_limit:
        raise HTTPException(status_code=429, detail="This send would exceed the Mobile Sasa monthly request limit.")

    fixed_messages = {
        "platform_update": "FLOOD GATE update: Please sign in to your account for the latest platform information.",
        "flood_safety": "FLOOD GATE flood safety reminder: Check current alerts for your area and follow local emergency guidance.",
    }
    message = payload.message if payload.message_type == "custom" else fixed_messages[payload.message_type]
    semaphore = asyncio.Semaphore(5)

    async def deliver(recipient: User) -> dict[str, Any]:
        async with semaphore:
            try:
                reference = await send_sms(recipient.phone_number, message, integration=sms_integration)
                append_log(db, sms_integration, "admin_sms", "success", status_code=200,
                           detail={"user_id": recipient.id, "provider_reference": reference[:160]})
                return {"user_id": recipient.id, "full_name": recipient.full_name,
                        "status": "accepted", "provider_reference": reference}
            except Exception as error:
                append_log(db, sms_integration, "admin_sms", "failure",
                           detail={"user_id": recipient.id,
                                   "message": f"SMS send failed ({type(error).__name__})."})
                return {"user_id": recipient.id, "full_name": recipient.full_name,
                        "status": "failed", "message": "Mobile Sasa did not confirm this message."}

    results = await asyncio.gather(*(deliver(recipient) for recipient in recipients))
    accepted = sum(result["status"] == "accepted" for result in results)
    _audit(db, actor.id, "sms.admin_batch_sent", "sms_batch", None,
           {"message_type": payload.message_type, "recipient_count": len(recipients),
            "accepted_count": accepted, "failed_count": len(results) - accepted})
    db.commit()
    return {"requested": len(results), "accepted": accepted,
            "failed": len(results) - accepted, "results": results,
            "delivery_note": "Accepted means queued by Mobile Sasa; it does not confirm handset delivery."}


@app.patch("/api/v1/admin/users/{user_id}", response_model=UserPublic)
async def update_user(user_id: int, payload: RoleUpdate, actor: User = Depends(require_roles(*ADMIN_ROLES)), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    if payload.role == "SUPER_ADMIN" and actor.role != "SUPER_ADMIN":
        raise HTTPException(status_code=403, detail="Only a super administrator can grant the super administrator role.")
    if target.role == "SUPER_ADMIN" and actor.role != "SUPER_ADMIN":
        raise HTTPException(status_code=403, detail="Only a super administrator can change a super administrator account.")
    if actor.id == target.id and target.role == "SUPER_ADMIN" and payload.role != "SUPER_ADMIN":
        raise HTTPException(status_code=409, detail="You cannot remove your own super administrator role.")
    if actor.id == target.id and payload.is_active is False:
        raise HTTPException(status_code=409, detail="You cannot suspend your own active session account.")
    previous_role = target.role
    target.role = payload.role
    if previous_role == "MONITORING_OFFICER" and target.role != "MONITORING_OFFICER":
        db.query(UserCountyAssignment).filter(UserCountyAssignment.user_id == target.id).delete()
    if target.role == "SUPER_ADMIN":
        _apply_super_admin_profile_policy(db, target)
    elif previous_role == "SUPER_ADMIN":
        prior_identity = db.scalar(
            select(IdentityVerification).where(IdentityVerification.user_id == target.id)
        )
        target.identity_status = prior_identity.status if prior_identity else "not_submitted"
        _audit(db, actor.id, "account.super_admin_role_removed", "user", target.id,
               {"identity_documents_required_for_badge": True, "restored_document_status": target.identity_status,
                "reason": "role_changed"})
    if payload.is_active is not None:
        target.is_active = payload.is_active
        if not payload.is_active:
            db.query(RefreshSession).filter(RefreshSession.user_id == target.id,
                                            RefreshSession.revoked_at.is_(None)).update({"revoked_at": utcnow()})
    _audit(db, actor.id, "user.updated", "user", target.id,
           {"role": target.role, "is_active": target.is_active,
            "super_admin_identity_exempt": target.role == "SUPER_ADMIN"})
    db.commit()
    db.refresh(target)
    return target


@app.get("/api/v1/admin/alerts")
async def admin_alerts(limit: int = Query(default=100, ge=1, le=500), user: User = Depends(require_roles(*ADMIN_ROLES + ("MONITORING_OFFICER",))), db: Session = Depends(get_db)):
    query = select(Alert).order_by(Alert.created_at.desc()).limit(limit)
    if user.role == "MONITORING_OFFICER":
        assigned = db.scalars(select(UserCountyAssignment.county).where(
            UserCountyAssignment.user_id == user.id)).all()
        if not assigned:
            return list(db.scalars(query.where(Alert.state != "draft")).all())
        county_values = [county.casefold() for county in assigned]
        assigned_locations = select(MonitoredLocation.id).where(
            _county_column_key(MonitoredLocation.county).in_(county_values))
        area_matches = [func.lower(Alert.area_label).like(f"%{county.casefold()}%")
                        for county in assigned]
        draft_scope = or_(Alert.location_id.in_(assigned_locations),
                          and_(Alert.location_id.is_(None), or_(*area_matches)))
        query = query.where(or_(Alert.state != "draft", draft_scope))
        rows = list(db.scalars(query).all())
        assigned_folded = {_county_key(county) for county in assigned}
        scoped_rows = []
        for alert in rows:
            if alert.state != "draft":
                scoped_rows.append(alert)
                continue
            named_counties = _counties_named_in_text(alert.area_label)
            if named_counties - assigned_folded:
                continue
            if alert.location_id:
                location = db.get(MonitoredLocation, alert.location_id)
                location_county = _county_key(location.county) if location else ""
                if location_county not in assigned_folded or (named_counties and location_county not in named_counties):
                    continue
            elif not (named_counties & assigned_folded):
                continue
            scoped_rows.append(alert)
        return scoped_rows
    return list(db.scalars(query).all())


@app.get("/api/v1/admin/audit-logs")
async def audit_logs(limit: int = Query(default=200, ge=1, le=1000), user: User = Depends(require_roles(*ADMIN_ROLES)), db: Session = Depends(get_db)):
    return list(db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)).all())


def _api_record(db: Session, key: str) -> ApiIntegration:
    ensure_catalog(db)
    record = db.get(ApiIntegration, key)
    if not record:
        raise HTTPException(status_code=404, detail="API integration was not found.")
    return record


def _guest_policy(db: Session) -> GuestAccessPolicy:
    policy = db.get(GuestAccessPolicy, 1)
    if policy is None:
        policy = GuestAccessPolicy(id=1, enabled=True, public_modules=DEFAULT_PUBLIC_MODULES,
                                   requests_per_minute=60, session_minutes=240)
        db.add(policy)
        db.commit()
        db.refresh(policy)
    return policy


def _public_module(policy: GuestAccessPolicy, module: str) -> None:
    if not policy.enabled or module not in (policy.public_modules or []):
        raise HTTPException(status_code=403, detail="Guest access to this public module is disabled by the Super Admin.")


def _public_alert_data(alert: Alert) -> dict[str, Any]:
    # Only approved public-facing fields leave this boundary. In particular, do not
    # disclose the private monitored-location id or internal reviewer/account ids.
    return {
        "id": alert.id, "area_label": alert.area_label, "severity": alert.severity,
        "title": alert.title, "message": alert.message, "safety_action": alert.safety_action,
        "information_source": alert.information_source, "state": "active",
        "starts_at": alert.starts_at, "expires_at": alert.expires_at, "created_at": alert.created_at,
    }


def _guest_access_data(policy: GuestAccessPolicy) -> dict[str, Any]:
    return {"enabled": policy.enabled, "public_modules": policy.public_modules or [],
            "requests_per_minute": policy.requests_per_minute,
            "session_minutes": policy.session_minutes, "administration_always_private": True}


def _require_guest_session(request: Request) -> dict[str, Any]:
    token = request.headers.get("x-fg-guest-session")
    if not token:
        raise HTTPException(status_code=401, detail="Start a public Explore session to continue.")
    try:
        claims = jwt.decode(token, settings.jwt_secret.get_secret_value(), algorithms=["HS256"])
        if claims.get("type") != "guest" or claims.get("scope") != "public-explore":
            raise jwt.InvalidTokenError("wrong token type")
        return claims
    except jwt.InvalidTokenError as error:
        raise HTTPException(status_code=401, detail="The public Explore session is invalid or expired.") from error


@app.post("/api/v1/public/session", status_code=status.HTTP_201_CREATED)
async def create_guest_session(request: Request, db: Session = Depends(get_db)):
    policy = _guest_policy(db)
    await enforce_rate_limit(request, "guest-public", limit=policy.requests_per_minute, window_seconds=60)
    if not policy.enabled:
        raise HTTPException(status_code=403, detail="Public Explore access is currently disabled.")
    now = utcnow()
    expires_at = now + timedelta(minutes=policy.session_minutes)
    token = jwt.encode({
        "type": "guest", "scope": "public-explore", "iat": now,
        "exp": expires_at, "jti": token_urlsafe(18),
    }, settings.jwt_secret.get_secret_value(), algorithm="HS256")
    return {"session_token": token, "expires_at": expires_at, "session_minutes": policy.session_minutes}


@app.get("/api/v1/public/access")
async def public_access_configuration(request: Request, db: Session = Depends(get_db)):
    policy = _guest_policy(db)
    await enforce_rate_limit(request, "guest-public", limit=policy.requests_per_minute, window_seconds=60)
    return _guest_access_data(policy)


@app.get("/api/v1/public/weather")
async def public_weather_forecast(
    request: Request,
    latitude: float = Query(ge=-90, le=90),
    longitude: float = Query(ge=-180, le=180),
    db: Session = Depends(get_db),
):
    policy = _guest_policy(db)
    _public_module(policy, "weather")
    await enforce_rate_limit(request, "guest-public", limit=policy.requests_per_minute, window_seconds=60)
    _require_guest_session(request)
    integration = _api_record(db, "open_meteo")
    use_integration(integration, "guest_weather_forecast")
    try:
        data = await fetch_forecast(latitude, longitude, endpoint_url=integration.endpoint_url)
    except ProviderUnavailable:
        append_log(db, integration, "guest_weather_forecast", "failure",
                   detail={"scope": "anonymous_public_forecast", "message": "Provider request failed."})
        db.commit()
        raise HTTPException(status_code=502, detail="The public weather provider is unavailable.")
    append_log(db, integration, "guest_weather_forecast", "success", status_code=200,
               detail={"scope": "anonymous_public_forecast"})
    db.commit()
    return {"status": "fresh", "provider": data["provider"], "product_kind": data["product_kind"],
            "retrieved_at": data["retrieved_at"], "valid_at": data["valid_at"],
            "attribution": data["attribution"], "current": data["current"],
            "hourly": data["hourly"][:24],
            "warning": "Forecast model output, not a local gauge measurement or official flood warning."}


@app.get("/api/v1/public/predictions/status")
async def public_prediction_status(request: Request, db: Session = Depends(get_db)):
    policy = _guest_policy(db)
    _public_module(policy, "predictions")
    await enforce_rate_limit(request, "guest-public", limit=policy.requests_per_minute, window_seconds=60)
    _require_guest_session(request)
    return {"available": False, "status": "no_validated_public_model",
            "message": "No validated public flood probability model is currently deployed. FLOOD GATE will not display a fabricated prediction."}


@app.get("/api/v1/admin/api-integrations")
async def list_api_integrations(actor: User = Depends(require_roles("SUPER_ADMIN")), db: Session = Depends(get_db)):
    ensure_catalog(db)
    records = list(db.scalars(select(ApiIntegration).order_by(ApiIntegration.category, ApiIntegration.display_name)).all())
    return [integration_public(record) for record in records
            if record.key not in {"africas_talking", "olympus_sms"}]


def _ai_provider_endpoint(payload: AiProviderConnectionRequest) -> tuple[str, str]:
    preset = AI_PROVIDER_PRESETS.get(payload.provider)
    if payload.provider == "custom":
        provider_name = (payload.provider_name or "").strip()
        endpoint_url = payload.endpoint_url
        if not provider_name or not endpoint_url:
            raise HTTPException(status_code=422, detail="Enter a provider name and HTTPS OpenAI-compatible base URL.")
    elif preset:
        provider_name = preset["name"]
        endpoint_url = payload.endpoint_url or preset["endpoint_url"]
    else:
        raise HTTPException(status_code=422, detail="Choose Google Gemini, OpenAI, OpenRouter, Groq, DeepSeek or a custom OpenAI-compatible provider.")
    if not endpoint_url:
        raise HTTPException(status_code=422, detail="An HTTPS model API endpoint is required.")
    validate_endpoint_url(endpoint_url)
    return provider_name[:100], endpoint_url.rstrip("/")


async def _fetch_ai_provider_models(endpoint_url: str, api_key: str, provider: str) -> list[str]:
    headers = {"Accept": "application/json", "User-Agent": "FLOOD-GATE/1.0"}
    if provider == "gemini":
        headers["x-goog-api-key"] = api_key
    else:
        headers["Authorization"] = f"Bearer {api_key}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0), follow_redirects=False) as client:
            response = await client.get(f"{endpoint_url}/models", headers=headers)
    except httpx.TimeoutException as error:
        raise HTTPException(status_code=504, detail="The AI provider model-list request timed out.") from error
    except httpx.HTTPError as error:
        raise HTTPException(status_code=502, detail="Could not reach the AI provider. Check the endpoint and try again.") from error
    if response.status_code in {401, 403}:
        raise HTTPException(status_code=422, detail="The AI provider rejected this key. Check the key and account access.")
    if response.status_code == 429:
        raise HTTPException(status_code=429, detail="The AI provider rate-limited model discovery. Try again shortly.")
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"The AI provider model-list endpoint returned HTTP {response.status_code}.")
    try:
        body = response.json()
        if provider == "gemini":
            candidates = []
            for item in body.get("models", []):
                if not isinstance(item, dict) or "generateContent" not in item.get("supportedGenerationMethods", []):
                    continue
                model_id = str(item.get("baseModelId") or item.get("name", "").removeprefix("models/")).strip()
                if model_id:
                    candidates.append(model_id[:200])
            rank = lambda model: (0 if model == "gemini-4-hydrogen" else
                                  1 if model == "gemini-3.8-flash" else
                                  2 if "flash" in model.casefold() else 3, model)
            models = sorted(set(candidates), key=rank)
        else:
            models = sorted({str(item.get("id", "")).strip()[:200]
                             for item in body.get("data", [])
                             if isinstance(item, dict) and str(item.get("id", "")).strip()})
    except (ValueError, TypeError, AttributeError) as error:
        raise HTTPException(status_code=502, detail="The AI provider returned an unsupported model-list response.") from error
    if not models:
        raise HTTPException(status_code=502, detail="The provider did not return any available models for this key.")
    return models[:250]


def _recommended_ai_model(models: list[str], provider: str) -> str:
    """Prefer a generative, image-capable model for the shared agriculture adapters."""
    excluded = ("embedding", "whisper", "tts", "speech", "moderation", "rerank",
                "dall-e", "davinci", "babbage", "transcribe", "audio")
    usable = [model for model in models if not any(term in model.casefold() for term in excluded)]
    candidates = usable or models
    if provider == "gemini":
        return min(candidates, key=lambda model: (
            0 if "flash" in model.casefold() and "preview" not in model.casefold() else
            1 if "flash" in model.casefold() else 2, model.casefold()))
    def rank(model: str) -> tuple[int, int, str]:
        value = model.casefold()
        vision = any(term in value for term in ("vision", "-vl", "_vl", "gpt-4o", "gpt-4.1", "llama-4", "gemini"))
        chat = any(term in value for term in ("chat", "instruct", "gpt-", "llama", "qwen", "deepseek", "mistral"))
        return (0 if vision else 1, 0 if chat else 1, value)
    return min(candidates, key=rank)


@app.post("/api/v1/admin/api-integrations/ai-provider/models")
async def discover_ai_provider_models(payload: AiProviderConnectionRequest, request: Request,
                                      actor: User = Depends(require_roles("SUPER_ADMIN")),
                                      db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"ai-model-discovery:{actor.id}", limit=10, window_seconds=60)
    provider_name, endpoint_url = _ai_provider_endpoint(payload)
    models = await _fetch_ai_provider_models(endpoint_url, payload.api_key, payload.provider)
    _audit(db, actor.id, "api_integration.ai_models_discovered", "api_integration", payload.provider,
           {"provider": provider_name, "model_count": len(models)})
    db.commit()
    return {"provider": provider_name, "models": models,
            "recommended_model_id": _recommended_ai_model(models, payload.provider),
            "endpoint_url": endpoint_url}


@app.post("/api/v1/admin/api-integrations/ai-provider")
async def save_ai_provider(payload: AiProviderConnectionRequest, request: Request,
                           actor: User = Depends(require_roles("SUPER_ADMIN")),
                           db: Session = Depends(get_db)):
    await enforce_rate_limit(request, f"ai-provider-save:{actor.id}", limit=5, window_seconds=60)
    provider_name, endpoint_url = _ai_provider_endpoint(payload)
    models = await _fetch_ai_provider_models(endpoint_url, payload.api_key, payload.provider)
    model_id = (payload.model_id or "").strip() or _recommended_ai_model(models, payload.provider)
    if model_id not in models:
        raise HTTPException(status_code=422, detail="The selected model was not returned by this provider key. Load models again and choose an available model.")
    ensure_catalog(db)
    model_keys = ("crop_disease_ai", "livestock_triage_ai", "farm_prediction_ai")
    configured = []
    now = utcnow()
    for key in model_keys:
        record = db.get(ApiIntegration, key)
        if not record:
            raise HTTPException(status_code=500, detail="The built-in AI module catalogue is incomplete.")
        record.endpoint_url = endpoint_url
        record.auth_type = "api_key_header" if payload.provider == "gemini" else "bearer"
        record.auth_field = "x-goog-api-key" if payload.provider == "gemini" else "Authorization"
        record.secret_ciphertext = encrypt_secret(payload.api_key)
        record.extra_config = {"provider_mode": "gemini" if payload.provider == "gemini" else "openai_compatible", "provider_name": provider_name,
                              "model_id": model_id}
        record.enabled = True
        # Provider connection does not grant reviewed-model status; consented preliminary calls remain separate.
        record.validated_for_farmers = False
        record.validation_reference = None
        # Model discovery proves that the provider accepted the key and listed models.
        # It does not prove image/text inference quality or local agricultural validation.
        record.health_status = "provider_connected"
        record.last_error = None
        record.last_checked_at = now
        record.last_success_at = None
        record.updated_by_id = actor.id
        record.updated_at = now
        db.add(ApiIntegrationLog(integration_key=record.key, event="ai_provider.quick_setup",
                                 outcome="success", detail={"provider": provider_name,
                                 "model_id": model_id, "credentials_changed": True,
                                 "enabled": True, "validated_for_farmers": False}))
        configured.append({"key": key, "name": record.display_name,
                           "status": "provider_connected"})
    _audit(db, actor.id, "api_integration.ai_provider_configured", "api_provider", payload.provider,
           {"provider": provider_name, "model_id": model_id,
            "modules_configured": list(model_keys), "credential_changed": True,
            "validated_for_farmers": False})
    db.commit()
    return {"provider": provider_name, "model_id": model_id,
            "modules_configured": configured,
            "message": "The provider accepted the key and returned its model catalogue. Consent-based preliminary crop, livestock and farm advisory requests can now run. This does not validate a local disease/yield model or permit yield estimates."}


@app.get("/api/v1/admin/access-settings")
async def get_access_settings(actor: User = Depends(require_roles("SUPER_ADMIN")), db: Session = Depends(get_db)):
    return _guest_access_data(_guest_policy(db))


@app.put("/api/v1/admin/access-settings")
async def update_access_settings(payload: GuestAccessSettingsUpdate,
                                 actor: User = Depends(require_roles("SUPER_ADMIN")),
                                 db: Session = Depends(get_db)):
    policy = _guest_policy(db)
    policy.enabled = payload.enabled
    policy.public_modules = payload.public_modules
    policy.requests_per_minute = payload.requests_per_minute
    policy.session_minutes = payload.session_minutes
    policy.updated_by_id = actor.id
    policy.updated_at = utcnow()
    _audit(db, actor.id, "access.guest_settings_updated", "guest_access_policy", policy.id,
           {"enabled": policy.enabled, "public_modules": policy.public_modules,
            "requests_per_minute": policy.requests_per_minute, "session_minutes": policy.session_minutes})
    db.commit()
    db.refresh(policy)
    return _guest_access_data(policy)


@app.get("/api/v1/admin/agriculture/overview")
async def agriculture_admin_overview(actor: User = Depends(require_roles("SUPER_ADMIN")), db: Session = Depends(get_db)):
    ensure_catalog(db)

    def status_counts(model, field_name: str = "status"):
        state_field = getattr(model, field_name)
        rows = db.execute(select(state_field, func.count(model.id)).group_by(state_field)).all()
        return {str(name): count for name, count in rows}

    models = [db.get(ApiIntegration, key) for key in
              ("crop_disease_ai", "livestock_triage_ai", "farm_prediction_ai")]
    return {
        "crop_scans": {"total": db.scalar(select(func.count(CropScan.id))) or 0,
                       "statuses": status_counts(CropScan)},
        "livestock_assessments": {"total": db.scalar(select(func.count(LivestockHealthAssessment.id))) or 0,
                                   "statuses": status_counts(LivestockHealthAssessment)},
        "farm_predictions": {"total": db.scalar(select(func.count(AgriculturePrediction.id))) or 0,
                             "statuses": status_counts(AgriculturePrediction)},
        "learning_cases": {"total": db.scalar(select(func.count(AgricultureLearningCase.id))) or 0,
                           "statuses": status_counts(AgricultureLearningCase, "review_status")},
        "models": [integration_public(record) for record in models if record],
        "privacy_note": "Counts are platform-wide. This overview does not expose farmer names, photos, symptoms or farm coordinates.",
    }


@app.get("/api/v1/admin/agriculture/knowledge-sources")
async def list_agriculture_knowledge_sources(actor: User = Depends(require_roles("SUPER_ADMIN")),
                                             db: Session = Depends(get_db)):
    rows = db.scalars(select(AgricultureKnowledgeSource).order_by(
        AgricultureKnowledgeSource.created_at.desc(), AgricultureKnowledgeSource.id.desc())).all()
    return [knowledge_source_public(row) for row in rows]


@app.post("/api/v1/admin/agriculture/knowledge-sources", status_code=status.HTTP_201_CREATED)
async def add_agriculture_knowledge_source(payload: AgricultureKnowledgeSourceCreate,
                                           actor: User = Depends(require_roles("SUPER_ADMIN")),
                                           db: Session = Depends(get_db)):
    source_url = validate_endpoint_url(payload.url)
    existing = db.scalar(select(AgricultureKnowledgeSource).where(AgricultureKnowledgeSource.url == source_url))
    if existing:
        raise HTTPException(status_code=409, detail="That URL is already in the agriculture source list.")
    total = db.scalar(select(func.count(AgricultureKnowledgeSource.id))) or 0
    if total >= 100:
        raise HTTPException(status_code=409, detail="The source list is full. Remove an old source before adding another.")
    source = AgricultureKnowledgeSource(title=source_url[:200], url=source_url,
                                        category=payload.category, created_by_id=actor.id)
    db.add(source)
    db.flush()
    await refresh_knowledge_source(db, source)
    _audit(db, actor.id, "agriculture.knowledge_source_added", "agriculture_knowledge_source", source.id,
           {"category": source.category, "status": source.status, "url": source.url})
    db.commit()
    db.refresh(source)
    return knowledge_source_public(source)


@app.post("/api/v1/admin/agriculture/knowledge-sources/{source_id}/refresh")
async def refresh_agriculture_knowledge_source(source_id: int,
                                              actor: User = Depends(require_roles("SUPER_ADMIN")),
                                              db: Session = Depends(get_db)):
    source = db.get(AgricultureKnowledgeSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="Agriculture source not found.")
    refreshed = await refresh_knowledge_source(db, source)
    _audit(db, actor.id, "agriculture.knowledge_source_refreshed", "agriculture_knowledge_source", source.id,
           {"status": source.status, "refreshed": refreshed})
    db.commit()
    db.refresh(source)
    return knowledge_source_public(source)


@app.patch("/api/v1/admin/agriculture/knowledge-sources/{source_id}")
async def update_agriculture_knowledge_source(source_id: int, payload: AgricultureKnowledgeSourceUpdate,
                                              actor: User = Depends(require_roles("SUPER_ADMIN")),
                                              db: Session = Depends(get_db)):
    source = db.get(AgricultureKnowledgeSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="Agriculture source not found.")
    source.enabled = payload.enabled
    source.updated_at = utcnow()
    _audit(db, actor.id, "agriculture.knowledge_source_enabled" if payload.enabled else
           "agriculture.knowledge_source_disabled", "agriculture_knowledge_source", source.id,
           {"category": source.category, "enabled": source.enabled})
    db.commit()
    db.refresh(source)
    return knowledge_source_public(source)


@app.delete("/api/v1/admin/agriculture/knowledge-sources/{source_id}", response_model=ApiMessage)
async def delete_agriculture_knowledge_source(source_id: int,
                                              actor: User = Depends(require_roles("SUPER_ADMIN")),
                                              db: Session = Depends(get_db)):
    source = db.get(AgricultureKnowledgeSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="Agriculture source not found.")
    _audit(db, actor.id, "agriculture.knowledge_source_deleted", "agriculture_knowledge_source", source.id,
           {"category": source.category, "url": source.url})
    db.delete(source)
    db.commit()
    return {"message": "Agriculture source removed."}


def _learning_case_public(case: AgricultureLearningCase, source: Any | None,
                         db: Session) -> dict[str, Any]:
    return {
        "id": case.id,
        "source_kind": case.source_kind,
        "source_id": case.source_id,
        "corrected_label": case.corrected_label,
        "label_source": case.label_source,
        "observed_outcome": case.observed_outcome,
        "farmer_notes": case.farmer_notes,
        "review_status": case.review_status,
        "reviewer_notes": case.reviewer_notes,
        "created_at": case.created_at,
        "reviewed_at": case.reviewed_at,
        "model_provider": getattr(source, "model_provider", None),
        "model_version": getattr(source, "model_version", None),
        "original_result": getattr(source, "result", None),
        "input_summary": _learning_input_summary(case.source_kind, source, db),
    }


def _learning_input_summary(source_kind: str, source: Any | None,
                            db: Session) -> dict[str, Any]:
    if source is None:
        return {"record_available": False}
    if source_kind == "crop_scan":
        return {"crop_type": source.crop_type, "notes": source.notes,
                "image_available": bool(source.image_data)}
    if source_kind == "livestock_assessment":
        return {"species": source.species, "symptoms": source.symptoms,
                "duration": source.duration, "image_available": bool(source.image_data)}
    farm = db.get(Farm, source.farm_id) if source_kind == "farm_prediction" else None
    return {"crop_type": source.crop_type,
            "planting_date": source.planting_date.isoformat() if source.planting_date else None,
            "soil_type": source.soil_type, "irrigation_method": source.irrigation_method,
            "county": getattr(farm, "county", None), "farm_area_hectares": getattr(farm, "area_hectares", None)}


def _learning_source(db: Session, source_kind: str, source_id: int) -> Any | None:
    model = {"crop_scan": CropScan, "livestock_assessment": LivestockHealthAssessment,
             "farm_prediction": AgriculturePrediction}.get(source_kind)
    return db.get(model, source_id) if model else None


def _approved_learning_examples(db: Session, source_kind: str, limit: int = 8) -> list[dict[str, Any]]:
    cases = db.scalars(select(AgricultureLearningCase).where(
        AgricultureLearningCase.source_kind == source_kind,
        AgricultureLearningCase.review_status == "approved",
        AgricultureLearningCase.training_consent.is_(True),
    ).order_by(AgricultureLearningCase.reviewed_at.desc(), AgricultureLearningCase.id.desc()).limit(limit)).all()
    examples: list[dict[str, Any]] = []
    for case in cases:
        source = _learning_source(db, source_kind, case.source_id)
        if not source:
            continue
        owner = db.get(User, case.owner_id)
        if source_kind == "crop_scan":
            inputs = {"crop_type": source.crop_type, "observations": _learning_redact(source.notes, owner)}
        elif source_kind == "livestock_assessment":
            inputs = {"species": source.species, "symptoms": _learning_redact(source.symptoms, owner),
                      "duration": source.duration}
        else:
            farm = db.get(Farm, source.farm_id)
            inputs = {"crop_type": source.crop_type,
                      "planting_date": source.planting_date.isoformat() if source.planting_date else None,
                      "soil_type": source.soil_type, "irrigation_method": source.irrigation_method,
                      "county": farm.county if farm else None,
                      "farm_area_hectares": farm.area_hectares if farm else None}
        examples.append({"inputs": inputs, "prior_model_output": _learning_redact_value(source.result, owner),
                         "reviewed_label": _learning_redact(case.corrected_label, owner),
                         "observed_outcome": _learning_redact(case.observed_outcome, owner),
                         "label_source": _learning_redact(case.label_source, owner)})
    return examples


def _public_agriculture_reference_context(db: Session, category: str) -> tuple[list[dict[str, str]], list[str]]:
    sources = relevant_knowledge_sources(db, category)
    citations = [f"{item['title']} — {item['url']}" for item in sources]
    return sources, citations


def _learning_redact(value: str | None, owner: User | None) -> str | None:
    if not value:
        return value
    cleaned = value
    if owner:
        for private in (owner.full_name, owner.email, owner.phone_number):
            if private:
                cleaned = re.sub(re.escape(private), "[redacted]", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", "[redacted email]", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"(?<!\w)\+?\d[\d\s().-]{7,}\d(?!\w)", "[redacted phone]", cleaned)
    return cleaned[:2000]


def _learning_redact_value(value: Any, owner: User | None, depth: int = 0) -> Any:
    """Apply the same account/contact redaction to nested provider result JSON."""
    if depth > 5:
        return "[nested data omitted]"
    if isinstance(value, str):
        return _learning_redact(value, owner)
    if isinstance(value, dict):
        return {str(_learning_redact(str(key), owner) or "")[:120]:
                _learning_redact_value(item, owner, depth + 1)
                for key, item in list(value.items())[:40]}
    if isinstance(value, list):
        return [_learning_redact_value(item, owner, depth + 1) for item in value[:20]]
    return value


@app.post("/api/v1/agriculture/learning-feedback", status_code=status.HTTP_201_CREATED)
async def submit_agriculture_learning_feedback(payload: AgricultureLearningFeedback,
                                               user: User = Depends(get_current_user),
                                               db: Session = Depends(get_db)):
    source = _learning_source(db, payload.source_kind, payload.source_id)
    if not source or source.owner_id != user.id:
        raise HTTPException(status_code=404, detail="That agriculture record was not found in this account.")
    existing = db.scalar(select(AgricultureLearningCase).where(
        AgricultureLearningCase.owner_id == user.id,
        AgricultureLearningCase.source_kind == payload.source_kind,
        AgricultureLearningCase.source_id == payload.source_id,
    ))
    if existing:
        if existing.review_status != "pending":
            raise HTTPException(status_code=409, detail="This case has already been reviewed and cannot be resubmitted.")
        existing.corrected_label = payload.corrected_label.strip()
        existing.label_source = payload.label_source.strip()
        existing.observed_outcome = payload.observed_outcome.strip() if payload.observed_outcome else None
        existing.farmer_notes = payload.farmer_notes.strip() if payload.farmer_notes else None
        case = existing
    else:
        case = AgricultureLearningCase(
            owner_id=user.id, source_kind=payload.source_kind, source_id=payload.source_id,
            corrected_label=payload.corrected_label.strip(), label_source=payload.label_source.strip(),
            observed_outcome=payload.observed_outcome.strip() if payload.observed_outcome else None,
            farmer_notes=payload.farmer_notes.strip() if payload.farmer_notes else None,
            training_consent=True, review_status="pending",
        )
        db.add(case)
        db.flush()
    _audit(db, user.id, "agriculture.learning_feedback_submitted", "agriculture_learning_case",
           case.id, {"source_kind": payload.source_kind, "source_id": payload.source_id,
                                            "training_consent": True})
    db.commit()
    db.refresh(case)
    return {"id": case.id, "review_status": case.review_status, "created_at": case.created_at,
            "message": "Thank you. This correction is queued for administrator review before it can enter a learning export."}


@app.delete("/api/v1/agriculture/learning-feedback/{case_id}")
async def withdraw_agriculture_learning_feedback(case_id: int,
                                                 user: User = Depends(get_current_user),
                                                 db: Session = Depends(get_db)):
    case = db.scalar(select(AgricultureLearningCase).where(
        AgricultureLearningCase.id == case_id,
        AgricultureLearningCase.owner_id == user.id,
    ))
    if not case:
        raise HTTPException(status_code=404, detail="Learning feedback not found in this account.")
    _audit(db, user.id, "agriculture.learning_feedback_withdrawn", "agriculture_learning_case",
           case.id, {"source_kind": case.source_kind, "source_id": case.source_id,
                     "was_approved": case.review_status == "approved"})
    db.delete(case)
    db.commit()
    return {"message": "Learning feedback withdrawn. It will no longer be used in future examples or exports."}


@app.get("/api/v1/admin/agriculture/learning-cases")
async def list_agriculture_learning_cases(review_status: str = Query(default="pending", pattern="^(pending|approved|rejected|all)$"),
                                          actor: User = Depends(require_roles("SUPER_ADMIN")),
                                          db: Session = Depends(get_db)):
    query = select(AgricultureLearningCase).order_by(AgricultureLearningCase.created_at.desc()).limit(200)
    if review_status != "all":
        query = query.where(AgricultureLearningCase.review_status == review_status)
    cases = db.scalars(query).all()
    return [_learning_case_public(case, _learning_source(db, case.source_kind, case.source_id), db)
            for case in cases]


@app.get("/api/v1/admin/agriculture/learning-cases/{case_id}/source-image")
async def get_agriculture_learning_source_image(case_id: int,
                                                response: Response,
                                                actor: User = Depends(require_roles("SUPER_ADMIN")),
                                                db: Session = Depends(get_db)):
    case = db.get(AgricultureLearningCase, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Learning case not found.")
    source = _learning_source(db, case.source_kind, case.source_id)
    if not source or not getattr(source, "image_data", None):
        raise HTTPException(status_code=404, detail="This case has no source image.")
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    _audit(db, actor.id, "agriculture.learning_source_image_viewed", "agriculture_learning_case",
           case.id, {"source_kind": case.source_kind})
    db.commit()
    return {"image_base64": base64.b64encode(source.image_data).decode("ascii"),
            "image_mime_type": source.image_mime_type}


@app.post("/api/v1/admin/agriculture/learning-cases/{case_id}/review")
async def review_agriculture_learning_case(case_id: int, payload: AgricultureLearningReview,
                                           actor: User = Depends(require_roles("SUPER_ADMIN")),
                                           db: Session = Depends(get_db)):
    case = db.get(AgricultureLearningCase, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Learning case not found.")
    if case.review_status != "pending":
        raise HTTPException(status_code=409, detail="Only pending learning cases can be reviewed.")
    if payload.decision == "approved" and not _learning_source(db, case.source_kind, case.source_id):
        raise HTTPException(status_code=409, detail="The source agriculture record is no longer available.")
    case.review_status = payload.decision
    case.reviewer_notes = payload.reviewer_notes.strip()
    case.reviewed_by_id = actor.id
    case.reviewed_at = utcnow()
    _audit(db, actor.id, f"agriculture.learning_case.{payload.decision}",
           "agriculture_learning_case", case.id,
           {"source_kind": case.source_kind, "source_id": case.source_id,
            "training_consent": case.training_consent})
    db.commit()
    return {"id": case.id, "review_status": case.review_status, "reviewed_at": case.reviewed_at}


@app.get("/api/v1/admin/agriculture/learning-export")
async def export_agriculture_learning_data(actor: User = Depends(require_roles("SUPER_ADMIN")),
                                           db: Session = Depends(get_db)):
    cases = db.scalars(select(AgricultureLearningCase).where(
        AgricultureLearningCase.review_status == "approved",
        AgricultureLearningCase.training_consent.is_(True),
    ).order_by(AgricultureLearningCase.reviewed_at, AgricultureLearningCase.id).limit(100)).all()
    examples: list[dict[str, Any]] = []
    encoded_bytes = 0
    for case in cases:
        source = _learning_source(db, case.source_kind, case.source_id)
        if not source:
            continue
        owner = db.get(User, case.owner_id)
        task = {"crop_scan": "crop_disease_scan", "livestock_assessment": "livestock_health_triage",
                "farm_prediction": "farm_prediction"}[case.source_kind]
        if case.source_kind == "crop_scan":
            fields = {"crop_type": source.crop_type, "notes": _learning_redact(source.notes, owner), "country_code": "KE"}
            image, mime_type = source.image_data, source.image_mime_type
            target = {"corrected_label": _learning_redact(case.corrected_label, owner),
                      "observed_outcome": _learning_redact(case.observed_outcome, owner)}
        elif case.source_kind == "livestock_assessment":
            fields = {"species": source.species, "symptoms": _learning_redact(source.symptoms, owner),
                      "duration": source.duration, "country_code": "KE"}
            image, mime_type = source.image_data, source.image_mime_type
            target = {"corrected_label": _learning_redact(case.corrected_label, owner),
                      "observed_outcome": _learning_redact(case.observed_outcome, owner)}
        else:
            farm = db.get(Farm, source.farm_id)
            fields = {"crop_type": source.crop_type, "planting_date": source.planting_date.isoformat() if source.planting_date else None,
                      "soil_type": source.soil_type, "irrigation_method": source.irrigation_method,
                      "county": farm.county if farm else None,
                      "farm_area_hectares": farm.area_hectares if farm else None}
            image = mime_type = None
            target = {"corrected_label": _learning_redact(case.corrected_label, owner),
                      "observed_outcome": _learning_redact(case.observed_outcome, owner)}
        if image:
            encoded_bytes += len(image)
            if encoded_bytes > 25 * 1024 * 1024:
                raise HTTPException(status_code=413, detail="The reviewed image dataset is too large for one export. Export fewer approved cases first.")
            fields["image_base64"] = base64.b64encode(image).decode("ascii")
            fields["image_mime_type"] = mime_type
        examples.append({"task": task, "input": fields,
                         "prior_model_output": _learning_redact_value(source.result, owner),
                         "target": target,
                         "label_source": _learning_redact(case.label_source, owner),
                         "reviewer_notes": _learning_redact(case.reviewer_notes, owner)})
    _audit(db, actor.id, "agriculture.learning_data_exported", "agriculture_learning_dataset", None,
           {"example_count": len(examples), "image_bytes": encoded_bytes})
    db.commit()
    return {"format": "FLOOD GATE agriculture supervised examples v1",
            "example_count": len(examples),
            "training_note": "Use only with a provider/model training process that accepts these examples. This export does not train or update a model.",
            "examples": examples}


@app.put("/api/v1/admin/api-integrations/{integration_key}")
async def update_api_integration(integration_key: str, payload: ApiIntegrationUpdate,
                                 actor: User = Depends(require_roles("SUPER_ADMIN")),
                                 db: Session = Depends(get_db)):
    record = _api_record(db, integration_key)
    item = CATALOG_BY_KEY.get(integration_key, {})
    if item.get("integration_kind") == "pending_adapter" and payload.enabled:
        raise HTTPException(status_code=409, detail="This provider's adapter cannot be enabled until its official API documentation and sample request are added.")
    if item.get("integration_kind") == "reference_only" and payload.enabled:
        raise HTTPException(status_code=409, detail="This catalogue entry is an information source, not a public API integration. Register a specific licensed endpoint as a custom API.")
    if payload.enabled and integration_key not in SUPPORTED_ADAPTERS:
        raise HTTPException(status_code=409, detail="This provider is registered in the catalogue, but FLOOD GATE does not yet have an active module adapter for it.")
    if integration_key == "mobilesasa_sms":
        if payload.auth_type != "bearer":
            raise HTTPException(status_code=422, detail="Mobile Sasa uses bearer token authentication.")
        if payload.endpoint_url != "https://api.mobilesasa.com/v1/send/message":
            raise HTTPException(status_code=422, detail="Use the official Mobile Sasa endpoint https://api.mobilesasa.com/v1/send/message.")
        sender_id = str(payload.extra_config.get("sender_id", "")).strip()
        if payload.enabled and not re.fullmatch(r"(?:[A-Za-z0-9]{1,11}|[0-9]{8,15})", sender_id):
            raise HTTPException(status_code=422, detail="Enter the Mobile Sasa sender ID registered on your account: up to 11 letters/digits or an 8–15 digit sender number.")
    if integration_key == "youtube_data_api":
        if payload.auth_type != "api_key_header" or (payload.auth_field or "").casefold() != "x-goog-api-key":
            raise HTTPException(status_code=422, detail="YouTube API keys must be sent in the x-goog-api-key request header.")
        if payload.endpoint_url != "https://www.googleapis.com/youtube/v3/videos":
            raise HTTPException(status_code=422, detail="Use the official YouTube videos.list API endpoint.")
        region_code = str(payload.extra_config.get("region_code", "KE")).strip().upper()
        if not re.fullmatch(r"[A-Z]{2}", region_code):
            raise HTTPException(status_code=422, detail="Enter a two-letter ISO country code such as KE.")
        payload.extra_config = {**payload.extra_config, "region_code": region_code}
        payload.extra_config.pop("playlist_id", None)
    if integration_key == "olympus_sms":
        raise HTTPException(status_code=409, detail="Olympus SMS has been retired. Configure Mobile Sasa instead.")
    if payload.auth_type not in AUTH_TYPES:
        raise HTTPException(status_code=422, detail="Unsupported authentication method.")
    secret_keys = {"secret", "token", "password", "api_key", "apikey", "access_token", "client_secret"}
    if any(str(key).lower() in secret_keys for key in payload.extra_config):
        raise HTTPException(status_code=422, detail="Secret values belong in the encrypted credentials field, not general configuration.")
    if len(json.dumps(payload.extra_config, ensure_ascii=True)) > 10_000:
        raise HTTPException(status_code=413, detail="Integration configuration is too large.")
    if payload.endpoint_url:
        validate_endpoint_url(payload.endpoint_url)
    if payload.enabled and not payload.endpoint_url:
        raise HTTPException(status_code=422, detail="Configure a provider endpoint before enabling this integration.")
    if integration_key in {"crop_disease_ai", "livestock_triage_ai", "farm_prediction_ai"}:
        provider_mode = str(payload.extra_config.get("provider_mode", "flood_gate")).strip().lower()
        if provider_mode not in {"flood_gate", "openai_compatible", "gemini"}:
            raise HTTPException(status_code=422, detail="Choose FLOOD GATE inference, OpenAI-compatible, or Gemini API mode.")
        if provider_mode == "openai_compatible":
            if payload.auth_type != "bearer":
                raise HTTPException(status_code=422, detail="OpenAI-compatible providers use a bearer API key.")
            if payload.enabled and len(str(payload.extra_config.get("model_id", "")).strip()) < 2:
                raise HTTPException(status_code=422, detail="Enter the model ID supplied by your AI provider.")
        if provider_mode == "gemini":
            if payload.auth_type != "api_key_header" or str(payload.auth_field or "").casefold() != "x-goog-api-key":
                raise HTTPException(status_code=422, detail="Gemini uses the x-goog-api-key header.")
            if payload.enabled and len(str(payload.extra_config.get("model_id", "")).strip()) < 2:
                raise HTTPException(status_code=422, detail="Choose a Gemini model that supports content generation.")
        model_identity_changed = (
            payload.endpoint_url != record.endpoint_url or
            payload.extra_config.get("provider_mode", "flood_gate") != record.extra_config.get("provider_mode", "flood_gate") or
            payload.extra_config.get("provider_name", "") != record.extra_config.get("provider_name", "") or
            payload.extra_config.get("model_id", "") != record.extra_config.get("model_id", "")
        )
        if (model_identity_changed and record.validated_for_farmers and payload.validated_for_farmers and
                payload.validation_reference == record.validation_reference):
            raise HTTPException(status_code=409, detail="Changing the model endpoint, provider or model ID requires a new review reference before farmer-facing approval can continue.")
    has_secret_after_save = (False if payload.clear_credentials or payload.auth_type == "none"
                             else bool(payload.credentials and payload.credentials.strip()) or bool(record.secret_ciphertext))
    if payload.enabled and payload.auth_type != "none" and not has_secret_after_save:
        raise HTTPException(status_code=409, detail="Save credentials before enabling this integration.")
    if (integration_key in {"crop_disease_ai", "livestock_triage_ai", "farm_prediction_ai"}
            and payload.enabled and payload.validated_for_farmers and not payload.validation_reference):
        raise HTTPException(status_code=422, detail="Add a review or validation reference before approving this model for farmer-facing use.")
    if integration_key == "open_meteo_flood" and payload.auth_type not in {"none", "api_key_query"}:
        raise HTTPException(status_code=422, detail="The Flood API supports no authentication or an API key in the configured query field.")
    if integration_key == "open_meteo" and payload.auth_type != "none":
        raise HTTPException(status_code=422, detail="The Open-Meteo forecast adapter uses its public endpoint and does not accept API credentials.")
    if integration_key == "nasa_earthdata" and payload.auth_type not in {"none", "bearer"}:
        raise HTTPException(status_code=422, detail="NASA Earthdata uses no key for public GIBS imagery or a bearer Earthdata token for protected access.")
    if integration_key == "whatsapp_cloud":
        if payload.auth_type != "bearer":
            raise HTTPException(status_code=422, detail="WhatsApp Cloud API requires bearer token authentication.")
        required_settings = ("phone_number_id", "template_name")
        if payload.enabled and any(not str(payload.extra_config.get(key, "")).strip() for key in required_settings):
            raise HTTPException(status_code=422, detail="Add the WhatsApp phone_number_id and approved template_name in Additional non-secret configuration.")
    connection_settings_changed = (
        payload.enabled != record.enabled or payload.endpoint_url != record.endpoint_url or payload.auth_type != record.auth_type
        or payload.auth_field != record.auth_field or bool(payload.credentials and payload.credentials.strip())
        or payload.clear_credentials or payload.extra_config != record.extra_config
    )
    if payload.clear_credentials:
        record.secret_ciphertext = None
    elif payload.credentials is not None and payload.credentials.strip():
        record.secret_ciphertext = encrypt_secret(payload.credentials.strip())
    elif payload.auth_type == "none":
        record.secret_ciphertext = None
    record.endpoint_url = payload.endpoint_url
    record.auth_type = payload.auth_type
    record.auth_field = payload.auth_field
    record.extra_config = payload.extra_config
    record.enabled = payload.enabled
    record.monthly_limit = payload.monthly_limit
    record.validated_for_farmers = payload.validated_for_farmers
    record.validation_reference = payload.validation_reference.strip() if payload.validation_reference else None
    record.updated_by_id = actor.id
    if record.key in {"crop_disease_ai", "livestock_triage_ai", "farm_prediction_ai"} and record.enabled and not record.validated_for_farmers:
        record.health_status = "configured"
    elif not record.enabled:
        record.health_status = "disabled"
    elif connection_settings_changed:
        record.health_status = "configured"
        record.last_checked_at = None
        record.last_success_at = None
    record.last_error = None
    record.updated_at = utcnow()
    db.add(ApiIntegrationLog(integration_key=record.key, event="configuration.updated",
                             outcome="success", detail={"enabled": record.enabled,
                             "auth_type": record.auth_type,
                             "credentials_changed": bool(payload.credentials or payload.clear_credentials),
                             "validated_for_farmers": record.validated_for_farmers}))
    _audit(db, actor.id, "api_integration.updated", "api_integration", record.key,
           {"enabled": record.enabled, "auth_type": record.auth_type,
            "credentials_changed": bool(payload.credentials or payload.clear_credentials),
            "validated_for_farmers": record.validated_for_farmers})
    db.commit()
    db.refresh(record)
    return integration_public(record)


@app.post("/api/v1/admin/api-integrations/custom", status_code=status.HTTP_201_CREATED)
async def create_custom_api(payload: CustomApiCreate,
                            actor: User = Depends(require_roles("SUPER_ADMIN")),
                            db: Session = Depends(get_db)):
    ensure_catalog(db)
    key = f"custom_{payload.key}"
    if db.get(ApiIntegration, key):
        raise HTTPException(status_code=409, detail="An integration with this key already exists.")
    if not payload.endpoint_url:
        raise HTTPException(status_code=422, detail="A public HTTPS endpoint is required for a custom API.")
    validate_endpoint_url(payload.endpoint_url)
    if payload.auth_type != "none" and not payload.credentials:
        raise HTTPException(status_code=422, detail="Add credentials before creating an authenticated integration.")
    record = ApiIntegration(
        key=key, display_name=payload.name.strip(), category=payload.category.strip(),
        endpoint_url=payload.endpoint_url, auth_type=payload.auth_type,
        auth_field=payload.auth_field,
        secret_ciphertext=encrypt_secret(payload.credentials.strip()) if payload.credentials else None,
        enabled=payload.enabled, validated_for_farmers=payload.validated_for_farmers,
        validation_reference=payload.validation_reference,
        monthly_limit=payload.monthly_limit, updated_by_id=actor.id,
        health_status="configured" if payload.enabled else "disabled",
        extra_config={"description": payload.description.strip(), "docs_url": payload.docs_url,
                      "modules": [name.strip()[:80] for name in payload.modules if name.strip()]},
    )
    db.add(record)
    _audit(db, actor.id, "api_integration.created", "api_integration", key,
           {"enabled": record.enabled, "auth_type": record.auth_type})
    db.commit()
    db.refresh(record)
    return integration_public(record)


@app.post("/api/v1/admin/api-integrations/{integration_key}/test")
async def test_api_integration(integration_key: str,
                               actor: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    record = _api_record(db, integration_key)
    item = CATALOG_BY_KEY.get(integration_key, {"test_url": None, "endpoint_url": record.endpoint_url})
    started = datetime.now(timezone.utc)
    try:
        status_code, duration_ms = await test_connection(record, item)
        append_log(db, record, "connection.test", "success", status_code=status_code,
                   duration_ms=duration_ms, detail={"message": ("Provider model catalogue responded; this does not validate model inference or agricultural accuracy."
                       if item.get("integration_kind") == "model" else "Read-only connection check succeeded.")})
        if item.get("integration_kind") == "model":
            record.health_status = "provider_connected"
        _audit(db, actor.id, "api_integration.tested", "api_integration", record.key,
               {"outcome": "success", "status_code": status_code})
        db.commit()
        return {"key": record.key,
                "status": "provider_connected" if item.get("integration_kind") == "model" else "healthy",
                "health_scope": "model catalogue only; use inference test to verify the actual model" if item.get("integration_kind") == "model" else "provider request",
                "http_status": status_code,
                "duration_ms": duration_ms, "tested_at": record.last_checked_at}
    except HTTPException as error:
        elapsed = int((datetime.now(timezone.utc) - started).total_seconds() * 1000)
        append_log(db, record, "connection.test", "failure", status_code=error.status_code,
                   duration_ms=elapsed, detail={"message": error.detail})
        _audit(db, actor.id, "api_integration.tested", "api_integration", record.key,
               {"outcome": "failure", "status_code": error.status_code})
        db.commit()
        raise
    except Exception as error:
        elapsed = int((datetime.now(timezone.utc) - started).total_seconds() * 1000)
        append_log(db, record, "connection.test", "failure", duration_ms=elapsed,
                   detail={"message": f"Connection failed ({type(error).__name__})."})
        _audit(db, actor.id, "api_integration.tested", "api_integration", record.key,
               {"outcome": "failure", "error_type": type(error).__name__})
        db.commit()
        raise HTTPException(status_code=502, detail="Connection test failed. Check the endpoint and credentials.") from error


@app.post("/api/v1/admin/api-integrations/{integration_key}/inference-test")
async def test_model_inference(integration_key: str, request: Request,
                               actor: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    """Exercise a model's real FLOOD GATE request contract with synthetic, non-user data."""
    tasks = {
        "crop_disease_ai": "crop_disease_scan",
        "livestock_triage_ai": "livestock_health_triage",
        "farm_prediction_ai": "farm_prediction",
    }
    task = tasks.get(integration_key)
    if not task:
        raise HTTPException(status_code=404, detail="Inference tests are available only for FLOOD GATE model integrations.")
    await enforce_rate_limit(request, f"model-inference-test:{actor.id}", limit=5, window_seconds=3600)
    ensure_catalog(db)
    record = db.get(ApiIntegration, integration_key)
    if not record or not _model_is_configured(record):
        raise HTTPException(status_code=409, detail="Configure and enable this model integration before testing inference.")

    image_data = None
    image_type = None
    if task == "crop_disease_scan":
        probe = Image.new("RGB", (256, 192), "#f2f7ef")
        draw = ImageDraw.Draw(probe)
        draw.ellipse((64, 25, 192, 166), fill="#63a66d", outline="#2c7040", width=4)
        draw.line((78, 149, 177, 50), fill="#d7edc8", width=5)
        buffer = io.BytesIO()
        probe.save(buffer, format="PNG")
        image_data = buffer.getvalue()
        image_type = "image/png"
        fields = {"crop_type": "synthetic model contract test", "notes": "Synthetic illustration, not a crop photo.",
                  "country_code": "KE", "probe_only": True}
    elif task == "livestock_health_triage":
        fields = {"species": "cattle", "symptoms": "No animal symptoms supplied; synthetic provider contract test only.",
                  "duration": None, "country_code": "KE", "probe_only": True}
    else:
        fields = {"farm": {"county": "Nairobi", "latitude": -1.286, "longitude": 36.817,
                           "area_hectares": None},
                  "crop_type": "synthetic contract test", "planting_date": None,
                  "soil_type": None, "irrigation_method": None,
                  "weather_provider_forecast": [], "weather_source": "unavailable",
                  "model_validated_for_farmers": False, "probe_only": True}

    started = datetime.now(timezone.utc)
    try:
        _, duration_ms = await run_model(
            record, task, fields, image_data, image_type,
            allow_preliminary_crop_screen=task == "crop_disease_scan",
            allow_preliminary_livestock_triage=task == "livestock_health_triage",
            allow_preliminary_farm_advisory=task == "farm_prediction",
        )
        append_log(db, record, "model.inference_contract_test", "success", status_code=200,
                   duration_ms=duration_ms,
                   detail={"task": task, "synthetic_input": True, "result_content_returned": False})
        _audit(db, actor.id, "api_integration.inference_tested", "api_integration", record.key,
               {"outcome": "success", "task": task, "synthetic_input": True})
        db.commit()
        return {"key": record.key, "task": task, "status": "inference_ready",
                "contract_valid": True, "duration_ms": duration_ms,
                "tested_at": record.last_checked_at,
                "message": "The provider completed a FLOOD GATE inference request with synthetic data. This does not validate agricultural accuracy or authorize a diagnosis or yield estimate."}
    except HTTPException as error:
        elapsed = int((datetime.now(timezone.utc) - started).total_seconds() * 1000)
        append_log(db, record, "model.inference_contract_test", "failure",
                   status_code=error.status_code, duration_ms=elapsed,
                   detail={"task": task, "synthetic_input": True, "message": error.detail})
        _audit(db, actor.id, "api_integration.inference_tested", "api_integration", record.key,
               {"outcome": "failure", "task": task, "status_code": error.status_code})
        db.commit()
        raise
    except Exception as error:
        elapsed = int((datetime.now(timezone.utc) - started).total_seconds() * 1000)
        append_log(db, record, "model.inference_contract_test", "failure",
                   duration_ms=elapsed,
                   detail={"task": task, "synthetic_input": True,
                           "message": f"Inference test failed ({type(error).__name__})."})
        _audit(db, actor.id, "api_integration.inference_tested", "api_integration", record.key,
               {"outcome": "failure", "task": task, "error_type": type(error).__name__})
        db.commit()
        raise HTTPException(status_code=502, detail="The provider did not return valid FLOOD GATE model output. Check its model and inference logs.") from error


@app.get("/api/v1/admin/api-integrations/usage")
async def api_integration_usage(actor: User = Depends(require_roles("SUPER_ADMIN")), db: Session = Depends(get_db)):
    ensure_catalog(db)
    records = list(db.scalars(select(ApiIntegration).order_by(ApiIntegration.display_name)).all())
    return [{"key": record.key, "name": record.display_name, "enabled": record.enabled,
             "health_status": record.health_status, "requests_this_month": record.requests_this_month,
             "monthly_limit": record.monthly_limit, "usage_month": record.usage_month,
             "last_success_at": record.last_success_at, "last_error": record.last_error}
            for record in records if record.key not in {"africas_talking", "olympus_sms"}]


@app.get("/api/v1/admin/api-integrations/logs")
async def api_integration_logs(integration_key: str | None = None,
                               limit: int = Query(default=100, ge=1, le=500),
                               actor: User = Depends(require_roles("SUPER_ADMIN")),
                               db: Session = Depends(get_db)):
    query = select(ApiIntegrationLog).order_by(ApiIntegrationLog.created_at.desc()).limit(limit)
    if integration_key:
        query = query.where(ApiIntegrationLog.integration_key == integration_key)
    rows = db.scalars(query).all()
    return [{"id": row.id, "integration_key": row.integration_key, "event": row.event,
             "outcome": row.outcome, "status_code": row.status_code,
             "duration_ms": row.duration_ms, "detail": row.detail,
             "created_at": row.created_at} for row in rows]


def _model_is_ready(record: ApiIntegration | None) -> bool:
    return bool(record and record.enabled and record.validated_for_farmers and
                record.endpoint_url and (record.auth_type == "none" or record.secret_ciphertext))


def _model_is_configured(record: ApiIntegration | None) -> bool:
    return bool(record and record.enabled and record.endpoint_url and
                (record.auth_type == "none" or record.secret_ciphertext))


def _crop_model_is_configured(record: ApiIntegration | None) -> bool:
    """Configured means usable for a preliminary photo screen, not approved for diagnosis."""
    return bool(record and record.enabled and record.endpoint_url and
                (record.auth_type == "none" or record.secret_ciphertext))


def _safe_model_conditions(response: dict[str, Any]) -> tuple[list[dict[str, Any]], str | None]:
    conditions = []
    for item in response.get("possible_conditions", [])[:3]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "")).strip()[:140]
        if not name:
            continue
        confidence = item.get("confidence")
        try:
            confidence = max(0.0, min(1.0, float(confidence))) if confidence is not None else None
            if confidence is not None and not math.isfinite(confidence):
                confidence = None
        except (TypeError, ValueError):
            confidence = None
        severity = str(item.get("severity", "unknown")).lower()
        if severity not in {"low", "moderate", "high", "unknown"}:
            severity = "unknown"
        conditions.append({"name": name, "confidence": confidence, "severity": severity,
                           "evidence": str(item.get("evidence", ""))[:600]})
    version = str(response.get("model_version", ""))[:120] or None
    return conditions, version


def _safe_prediction_result(raw: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    estimate = raw.get("yield_estimate")
    if isinstance(estimate, (int, float)) and not isinstance(estimate, bool) and math.isfinite(estimate) and 0 <= estimate <= 1_000_000_000:
        result["yield_estimate"] = estimate
    for key, limit in (("yield_unit", 40), ("yield_range", 160), ("drought_risk", 500),
                       ("rainfall_outlook", 500), ("planting_window", 500),
                       ("irrigation_guidance", 500), ("disease_pressure", 500)):
        value = raw.get(key)
        if isinstance(value, str) and value.strip():
            result[key] = value.strip()[:limit]
    for key in ("limitations", "data_sources"):
        value = raw.get(key)
        if isinstance(value, str) and value.strip():
            result[key] = value.strip()[:1000]
        elif isinstance(value, list):
            result[key] = [item.strip()[:240] for item in value[:10]
                           if isinstance(item, str) and item.strip()]
    return result


def _image_format(content: bytes, declared: str | None) -> str:
    detected = None
    if content.startswith(b"\xff\xd8\xff"):
        detected = "image/jpeg"
    elif content.startswith(b"\x89PNG\r\n\x1a\n"):
        detected = "image/png"
    elif len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        detected = "image/webp"
    if not detected or declared not in {detected, "image/jpg" if detected == "image/jpeg" else detected}:
        raise HTTPException(status_code=415, detail="Upload a valid JPEG, PNG or WebP image.")
    return detected


def _urgent_livestock_symptoms(symptoms: str) -> bool:
    text_value = symptoms.casefold()
    red_flags = (
        "difficulty breathing", "trouble breathing", "cannot breathe", "can't breathe",
        "cannot stand", "can't stand", "unable to stand", "severe bleeding", "heavy bleeding",
        "seizure", "convulsion", "bloated", "bloat", "prolapse", "poison", "poisoned",
        "sudden death", "many animals sick", "unable to urinate", "not conscious",
    )
    return any(flag in text_value for flag in red_flags)


def _integration_event(db: Session, record: ApiIntegration, event: str, outcome: str,
                       detail: dict[str, Any], duration_ms: int | None = None,
                       status_code: int | None = None) -> None:
    append_log(db, record, event, outcome, status_code=status_code,
               duration_ms=duration_ms, detail=detail)


@app.post("/api/v1/agriculture/crop-scans", response_model=CropScanPublic,
          status_code=status.HTTP_201_CREATED)
async def submit_crop_scan(
    crop_type: str = Form(..., min_length=2, max_length=80),
    image: UploadFile = File(...),
    farm_id: int | None = Form(default=None),
    notes: str | None = Form(default=None, max_length=2000),
    consent_to_model: bool = Form(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    content = await image.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Crop photos are limited to 5 MB.")
    image_type = _image_format(content, image.content_type)
    if farm_id is not None and not db.scalar(select(Farm.id).where(Farm.id == farm_id, Farm.owner_id == user.id)):
        raise HTTPException(status_code=404, detail="Farm not found in this account.")
    day_ago = utcnow() - timedelta(days=1)
    recent = db.scalar(select(func.count(CropScan.id)).where(CropScan.owner_id == user.id,
                                                             CropScan.created_at >= day_ago)) or 0
    if recent >= 10:
        raise HTTPException(status_code=429, detail="The crop scanner allows up to 10 photos per account each day.")
    scan = CropScan(owner_id=user.id, farm_id=farm_id, crop_type=crop_type.strip(),
                    notes=(notes or "").strip() or None, image_mime_type=image_type,
                    image_data=content, status="consent_not_given")
    db.add(scan)
    db.flush()
    model = db.get(ApiIntegration, "crop_disease_ai")
    if consent_to_model and _crop_model_is_configured(model):
        try:
            references, citations = _public_agriculture_reference_context(db, "crop")
            response, duration = await run_model(model, "crop_disease_scan",
                                                 {"crop_type": scan.crop_type, "notes": scan.notes,
                                                  "country_code": "KE",
                                                  "reviewed_learning_examples": _approved_learning_examples(db, "crop_scan"),
                                                  "public_reference_sources": references},
                                                 content, image_type,
                                                 allow_preliminary_crop_screen=True)
            conditions, version = _safe_model_conditions(response)
            scan.status = "preliminary_model_screen" if conditions else "model_uncertain"
            scan.result = {"possible_conditions": conditions, "review_required": True,
                           "guidance": ["This is an AI-assisted screening result, not a diagnosis.",
                                        "Ask an agricultural extension officer to review uncertain or worsening symptoms.",
                                        "Do not apply an unverified chemical or dosage based on this screen."]}
            if citations:
                scan.result["data_sources"] = citations
            scan.model_provider = str(model.extra_config.get("provider_name") or model.display_name)[:100]
            scan.model_version = version
            _integration_event(db, model, "crop_disease_scan", "success",
                               {"scan_id": scan.id}, duration_ms=duration, status_code=200)
        except HTTPException as error:
            scan.status = "model_unavailable"
            scan.result = {"message": "The configured model could not complete this scan. No diagnosis was produced."}
            _integration_event(db, model, "crop_disease_scan", "failure",
                               {"scan_id": scan.id, "message": error.detail}, status_code=error.status_code)
        except Exception as error:
            scan.status = "model_unavailable"
            scan.result = {"message": "The configured model could not complete this scan. No diagnosis was produced."}
            _integration_event(db, model, "crop_disease_scan", "failure",
                               {"scan_id": scan.id, "message": f"Model request failed ({type(error).__name__})."})
    elif not consent_to_model:
        scan.status = "consent_not_given"
        scan.result = {"message": "Photo saved privately. Choose the re-run action to send it to the configured model."}
    else:
        scan.status = "model_not_configured"
        scan.result = {"message": "No enabled crop image model is configured. Ask an administrator to configure the crop screening service."}
    _audit(db, user.id, "crop_scan.submitted", "crop_scan", scan.id,
           {"crop_type": scan.crop_type, "model_status": scan.status})
    db.commit()
    db.refresh(scan)
    return scan


@app.post("/api/v1/agriculture/crop-scans/{scan_id}/reanalyze", response_model=CropScanPublic)
async def reanalyze_crop_scan(
    scan_id: int,
    payload: CropScanReanalyzeRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not payload.consent_to_model:
        raise HTTPException(status_code=422, detail="Consent is required before sending this crop photo to the model.")
    await enforce_rate_limit(request, f"crop-reanalyze:{user.id}", limit=10, window_seconds=3600)
    scan = db.scalar(select(CropScan).where(CropScan.id == scan_id, CropScan.owner_id == user.id))
    if not scan:
        raise HTTPException(status_code=404, detail="Crop scan not found.")
    model = db.get(ApiIntegration, "crop_disease_ai")
    if not _crop_model_is_configured(model):
        scan.status = "model_not_configured"
        scan.result = {"message": "No enabled crop image model is configured. Ask an administrator to configure the crop screening service."}
        db.commit()
        db.refresh(scan)
        return scan
    try:
        references, citations = _public_agriculture_reference_context(db, "crop")
        response, duration = await run_model(
            model, "crop_disease_scan",
            {"crop_type": scan.crop_type, "notes": scan.notes, "country_code": "KE",
             "reviewed_learning_examples": _approved_learning_examples(db, "crop_scan"),
             "public_reference_sources": references},
            scan.image_data, scan.image_mime_type, allow_preliminary_crop_screen=True)
        conditions, version = _safe_model_conditions(response)
        scan.status = "preliminary_model_screen" if conditions else "model_uncertain"
        scan.result = {"possible_conditions": conditions, "review_required": True,
                       "guidance": [
                           "This is an AI-assisted screening result, not a diagnosis.",
                           "Take clear photos of both sides of the leaf and note when symptoms began.",
                           "Ask a county agricultural extension officer to review uncertain or worsening symptoms.",
                           "Do not apply a pesticide or dosage based on this screen.",
                       ]}
        if citations:
            scan.result["data_sources"] = citations
        scan.model_provider = str(model.extra_config.get("provider_name") or model.display_name)[:100]
        scan.model_version = version
        _integration_event(db, model, "crop_disease_scan", "success", {"scan_id": scan.id},
                           duration_ms=duration, status_code=200)
    except HTTPException as error:
        scan.status = "model_unavailable"
        scan.result = {"message": "The configured model could not complete this scan. No diagnosis was produced."}
        _integration_event(db, model, "crop_disease_scan", "failure",
                           {"scan_id": scan.id, "message": error.detail}, status_code=error.status_code)
    except Exception as error:
        scan.status = "model_unavailable"
        scan.result = {"message": "The configured model could not complete this scan. No diagnosis was produced."}
        _integration_event(db, model, "crop_disease_scan", "failure",
                           {"scan_id": scan.id, "message": f"Model request failed ({type(error).__name__})."})
    _audit(db, user.id, "crop_scan.reanalyzed", "crop_scan", scan.id,
           {"status": scan.status, "consent_to_model": True})
    db.commit()
    db.refresh(scan)
    return scan


@app.get("/api/v1/agriculture/crop-scans")
async def list_crop_scans(limit: int = Query(default=50, ge=1, le=100),
                          user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    records = list(db.scalars(select(CropScan).where(CropScan.owner_id == user.id)
                              .order_by(CropScan.created_at.desc()).limit(limit)).all())
    cases = db.scalars(select(AgricultureLearningCase).where(
        AgricultureLearningCase.owner_id == user.id,
        AgricultureLearningCase.source_kind == "crop_scan",
        AgricultureLearningCase.source_id.in_([row.id for row in records] or [-1]),
    )).all()
    by_source = {case.source_id: case for case in cases}
    return [{**CropScanPublic.model_validate(row).model_dump(),
             "learning_feedback": ({"id": by_source[row.id].id,
                                    "review_status": by_source[row.id].review_status}
                                   if row.id in by_source else None)} for row in records]


@app.delete("/api/v1/agriculture/crop-scans/{scan_id}", response_model=ApiMessage)
async def delete_crop_scan(scan_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    scan = db.scalar(select(CropScan).where(CropScan.id == scan_id, CropScan.owner_id == user.id))
    if not scan:
        raise HTTPException(status_code=404, detail="Crop scan not found.")
    db.delete(scan)
    _audit(db, user.id, "crop_scan.deleted", "crop_scan", scan_id)
    db.commit()
    return ApiMessage(message="Crop scan and stored photo removed.")


@app.get("/api/v1/livestock/animals", response_model=list[LivestockAnimalPublic])
async def list_livestock(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return list(db.scalars(select(LivestockAnimal).where(LivestockAnimal.owner_id == user.id)
                           .order_by(LivestockAnimal.created_at.desc())).all())


@app.post("/api/v1/livestock/animals", response_model=LivestockAnimalPublic,
          status_code=status.HTTP_201_CREATED)
async def create_livestock(payload: LivestockAnimalCreate,
                           user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if payload.farm_id is not None and not db.scalar(select(Farm.id).where(Farm.id == payload.farm_id, Farm.owner_id == user.id)):
        raise HTTPException(status_code=404, detail="Farm not found in this account.")
    animal = LivestockAnimal(owner_id=user.id, **payload.model_dump())
    db.add(animal)
    db.flush()
    _audit(db, user.id, "livestock.created", "livestock_animal", animal.id, {"species": animal.species})
    db.commit()
    db.refresh(animal)
    return animal


@app.delete("/api/v1/livestock/animals/{animal_id}", response_model=ApiMessage)
async def delete_livestock(animal_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    animal = db.scalar(select(LivestockAnimal).where(LivestockAnimal.id == animal_id,
                                                      LivestockAnimal.owner_id == user.id))
    if not animal:
        raise HTTPException(status_code=404, detail="Livestock record not found.")
    _audit(db, user.id, "livestock.deleted", "livestock_animal", animal.id)
    db.delete(animal)
    db.commit()
    return ApiMessage(message="Livestock record removed.")


@app.post("/api/v1/livestock/assessments", response_model=LivestockAssessmentPublic,
          status_code=status.HTTP_201_CREATED)
async def submit_livestock_assessment(
    species: str = Form(..., min_length=2, max_length=40),
    symptoms: str = Form(..., min_length=10, max_length=5000),
    animal_id: int | None = Form(default=None),
    duration: str | None = Form(default=None, max_length=120),
    consent_to_model: bool = Form(default=False),
    image: UploadFile | None = File(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    animal = None
    if animal_id is not None:
        animal = db.scalar(select(LivestockAnimal).where(LivestockAnimal.id == animal_id,
                                                         LivestockAnimal.owner_id == user.id))
        if not animal:
            raise HTTPException(status_code=404, detail="Livestock record not found in this account.")
    image_data = image_type = None
    if image and image.filename:
        image_data = await image.read(5 * 1024 * 1024 + 1)
        if len(image_data) > 5 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Livestock photos are limited to 5 MB.")
        image_type = _image_format(image_data, image.content_type)
    day_ago = utcnow() - timedelta(days=1)
    recent_assessments = db.scalar(select(func.count(LivestockHealthAssessment.id)).where(
        LivestockHealthAssessment.owner_id == user.id,
        LivestockHealthAssessment.created_at >= day_ago,
    )) or 0
    if recent_assessments >= 10:
        raise HTTPException(status_code=429, detail="Livestock health screening is limited to 10 reports per account each day.")
    red_flag = _urgent_livestock_symptoms(symptoms)
    assessment = LivestockHealthAssessment(
        owner_id=user.id, animal_id=animal_id, species=(animal.species if animal else species.strip()),
        symptoms=symptoms.strip(), duration=(duration or "").strip() or None,
        image_mime_type=image_type, image_data=image_data,
        status="triage_only", urgency="urgent" if red_flag else "review",
        result={"possible_conditions": [], "guidance": [
            "This form cannot diagnose an animal or prescribe medicine.",
            "Keep the animal calm and separate it from others if contagious illness is possible.",
            "Do not give human medicine or guess a dose; contact a qualified veterinary professional.",
            "Wash hands and avoid contact with blood, saliva, milk or other discharge until advised.",
        ], "red_flag_detected": red_flag},
    )
    db.add(assessment)
    db.flush()
    model = db.get(ApiIntegration, "livestock_triage_ai")
    if consent_to_model and _model_is_configured(model):
        try:
            references, citations = _public_agriculture_reference_context(db, "livestock")
            response, duration_ms = await run_model(
                model, "livestock_health_triage",
                {"species": assessment.species, "symptoms": assessment.symptoms,
                 "duration": assessment.duration, "country_code": "KE",
                 "preliminary_only": not model.validated_for_farmers,
                 "reviewed_learning_examples": _approved_learning_examples(db, "livestock_assessment"),
                 "public_reference_sources": references},
                image_data, image_type, allow_preliminary_livestock_triage=True,
            )
            conditions, version = _safe_model_conditions(response)
            urgency = str(response.get("urgency", "review")).lower()
            if urgency not in {"urgent", "soon", "routine", "review"}:
                urgency = "review"
            assessment.urgency = "urgent" if red_flag or urgency == "urgent" else urgency
            assessment.status = ("model_uncertain" if not conditions else
                                 "preliminary_model_screen" if not model.validated_for_farmers else
                                 "validated_model_screen")
            assessment.result = {"possible_conditions": conditions, "red_flag_detected": red_flag,
                                 "guidance": assessment.result["guidance"],
                                 "review_required": True,
                                 "model_validation": "preliminary" if not model.validated_for_farmers else "reviewed"}
            if citations:
                assessment.result["data_sources"] = citations
            assessment.model_provider = str(model.extra_config.get("provider_name") or model.display_name)[:100]
            assessment.model_version = version
            _integration_event(db, model, "livestock_health_triage", "success",
                               {"assessment_id": assessment.id}, duration_ms=duration_ms, status_code=200)
        except HTTPException as error:
            assessment.result = {**assessment.result,
                                 "model_message": "The configured model could not complete this screening. No diagnosis was produced."}
            _integration_event(db, model, "livestock_health_triage", "failure",
                               {"assessment_id": assessment.id, "message": error.detail},
                               status_code=error.status_code)
        except Exception as error:
            assessment.result = {**assessment.result,
                                 "model_message": "The configured model could not complete this screening. No diagnosis was produced."}
            _integration_event(db, model, "livestock_health_triage", "failure",
                               {"assessment_id": assessment.id,
                                "message": f"Model request failed ({type(error).__name__})."})
    elif consent_to_model:
        assessment.status = "model_not_configured"
        assessment.result = {**assessment.result,
                             "model_message": "No enabled livestock screening model is configured. The symptom record and urgent-sign check were saved."}
    else:
        assessment.result = {**assessment.result,
                             "model_message": "AI screening was not run because consent was not given. The symptom record and urgent-sign check were saved."}
    _audit(db, user.id, "livestock.assessment_submitted", "livestock_health_assessment",
           assessment.id, {"species": assessment.species, "urgency": assessment.urgency,
                           "model_status": assessment.status})
    db.commit()
    db.refresh(assessment)
    return assessment


@app.get("/api/v1/livestock/assessments")
async def list_livestock_assessments(limit: int = Query(default=50, ge=1, le=100),
                                     user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    records = list(db.scalars(select(LivestockHealthAssessment).where(LivestockHealthAssessment.owner_id == user.id)
                              .order_by(LivestockHealthAssessment.created_at.desc()).limit(limit)).all())
    cases = db.scalars(select(AgricultureLearningCase).where(
        AgricultureLearningCase.owner_id == user.id,
        AgricultureLearningCase.source_kind == "livestock_assessment",
        AgricultureLearningCase.source_id.in_([row.id for row in records] or [-1]),
    )).all()
    by_source = {case.source_id: case for case in cases}
    return [{**LivestockAssessmentPublic.model_validate(row).model_dump(),
             "learning_feedback": ({"id": by_source[row.id].id,
                                    "review_status": by_source[row.id].review_status}
                                   if row.id in by_source else None)} for row in records]


@app.get("/api/v1/livestock/animals/{animal_id}/care-records", response_model=list[LivestockCareRecordPublic])
async def list_livestock_care_records(animal_id: int, user: User = Depends(get_current_user),
                                      db: Session = Depends(get_db)):
    if not db.scalar(select(LivestockAnimal.id).where(LivestockAnimal.id == animal_id,
                                                       LivestockAnimal.owner_id == user.id)):
        raise HTTPException(status_code=404, detail="Livestock record not found.")
    return list(db.scalars(select(LivestockCareRecord).where(
        LivestockCareRecord.animal_id == animal_id, LivestockCareRecord.owner_id == user.id
    ).order_by(LivestockCareRecord.event_date.desc())).all())


@app.post("/api/v1/livestock/animals/{animal_id}/care-records", response_model=LivestockCareRecordPublic,
          status_code=status.HTTP_201_CREATED)
async def create_livestock_care_record(animal_id: int, payload: LivestockCareRecordCreate,
                                       user: User = Depends(get_current_user),
                                       db: Session = Depends(get_db)):
    if not db.scalar(select(LivestockAnimal.id).where(LivestockAnimal.id == animal_id,
                                                       LivestockAnimal.owner_id == user.id)):
        raise HTTPException(status_code=404, detail="Livestock record not found.")
    record = LivestockCareRecord(owner_id=user.id, animal_id=animal_id, **payload.model_dump())
    db.add(record)
    db.flush()
    _audit(db, user.id, "livestock.care_record_created", "livestock_care_record", record.id,
           {"record_type": record.record_type})
    db.commit()
    db.refresh(record)
    return record


@app.get("/api/v1/agriculture/predictions/status")
async def agriculture_prediction_status(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    model = db.get(ApiIntegration, "farm_prediction_ai")
    ready = _model_is_ready(model)
    configured = _model_is_configured(model)
    return {"available": ready, "preliminary_available": configured,
            "model_name": model.display_name if model else "Agricultural Prediction Service",
            "status": "reviewed_model_ready" if ready else "preliminary_advisory_only" if configured else "model_not_configured",
            "message": ("A reviewed model is configured. Quantitative yield estimates still depend on complete local inputs." if ready else
                        "The connected AI provider can return a consented preliminary farm advisory. FLOOD GATE suppresses yield estimates until a locally evaluated model is reviewed." if configured else
                        "No enabled farm AI provider is configured. Save farm records and weather forecasts remain available; model output needs an administrator-configured service.")}


@app.post("/api/v1/agriculture/predictions", response_model=AgriculturePredictionPublic,
          status_code=status.HTTP_201_CREATED)
async def create_agriculture_prediction(payload: AgriculturePredictionCreate,
                                        user: User = Depends(get_current_user),
                                        db: Session = Depends(get_db)):
    farm = db.scalar(select(Farm).where(Farm.id == payload.farm_id, Farm.owner_id == user.id))
    if not farm:
        raise HTTPException(status_code=404, detail="Farm not found in this account.")
    crop_type = (payload.crop_type or farm.crop_type or "").strip()
    if len(crop_type) < 2:
        raise HTTPException(status_code=422, detail="Choose the crop being grown on this farm.")
    day_ago = utcnow() - timedelta(days=1)
    recent_predictions = db.scalar(select(func.count(AgriculturePrediction.id)).where(
        AgriculturePrediction.owner_id == user.id,
        AgriculturePrediction.created_at >= day_ago,
    )) or 0
    if recent_predictions >= 20:
        raise HTTPException(status_code=429, detail="Farm prediction requests are limited to 20 per account each day.")
    prediction = AgriculturePrediction(owner_id=user.id, farm_id=farm.id,
                                       crop_type=crop_type, planting_date=payload.planting_date,
                                       soil_type=payload.soil_type, irrigation_method=payload.irrigation_method,
                                       status="consent_not_given" if not payload.consent_to_model else "model_not_configured",
                                       result={"message": "Farm details were saved. Give consent to send the farm location and inputs to the configured AI provider."} if not payload.consent_to_model else {"message": "No enabled farm AI provider is configured. No estimate was produced."})
    db.add(prediction)
    db.flush()
    model = db.get(ApiIntegration, "farm_prediction_ai")
    if payload.consent_to_model and _model_is_configured(model):
        weather_rows = []
        weather_source = "unavailable"
        weather_integration = db.get(ApiIntegration, "open_meteo")
        try:
            ensure_catalog(db)
            weather_integration = db.get(ApiIntegration, "open_meteo")
            use_integration(weather_integration, "weather_forecast")
            weather = await fetch_forecast(farm.latitude, farm.longitude,
                                           endpoint_url=weather_integration.endpoint_url)
            weather_rows = [{"valid_at": row["valid_at"].isoformat() if hasattr(row["valid_at"], "isoformat") else str(row["valid_at"]),
                             "rainfall_mm": row.get("precipitation_mm"),
                             "rain_probability_pct": row.get("precipitation_probability"),
                             "temperature_c": row.get("temperature_c"),
                             "humidity_pct": row.get("relative_humidity_pct")}
                            for row in weather.get("hourly", [])[:72]]
            weather_source = "Open-Meteo forecast queried at the saved farm coordinates"
            append_log(db, weather_integration, "farm_prediction_weather_context", "success",
                       status_code=200, detail={"prediction_id": prediction.id, "farm_id": farm.id})
        except Exception as error:
            append_log(db, weather_integration, "farm_prediction_weather_context", "failure",
                       detail={"prediction_id": prediction.id,
                               "message": f"Farm-coordinate forecast unavailable ({type(error).__name__})."})
        model_input = {"farm": {"county": farm.county, "latitude": farm.latitude,
                                "longitude": farm.longitude, "area_hectares": farm.area_hectares},
                       "crop_type": crop_type, "planting_date": payload.planting_date.isoformat() if payload.planting_date else None,
                       "soil_type": payload.soil_type, "irrigation_method": payload.irrigation_method,
                       "weather_provider_forecast": weather_rows,
                       "weather_source": weather_source,
                       "model_validated_for_farmers": bool(model.validated_for_farmers)}
        model_input["reviewed_learning_examples"] = _approved_learning_examples(db, "farm_prediction")
        references, citations = _public_agriculture_reference_context(db, "farm")
        model_input["public_reference_sources"] = references
        try:
            response, duration_ms = await run_model(
                model, "farm_prediction", model_input, None, None,
                allow_preliminary_farm_advisory=True)
            raw = response["prediction"]
            prediction.result = _safe_prediction_result(raw)
            if not model.validated_for_farmers:
                prediction.result.pop("yield_estimate", None)
                prediction.result.pop("yield_range", None)
            prediction.status = ("model_uncertain" if not prediction.result else
                                 "preliminary_model_advisory" if not model.validated_for_farmers else
                                 "validated_model_prediction")
            if not prediction.result:
                prediction.result = {"message": "The model response did not include a supported advisory. No estimate was produced."}
            else:
                prediction.result["weather_source"] = weather_source
                prediction.result["model_validation"] = "preliminary; no yield estimate allowed" if not model.validated_for_farmers else "reviewed"
                if citations:
                    prediction.result["data_sources"] = citations
                else:
                    prediction.result.pop("data_sources", None)
            prediction.model_provider = str(model.extra_config.get("provider_name") or model.display_name)[:100]
            prediction.model_version = str(response.get("model_version", ""))[:120] or None
            _integration_event(db, model, "farm_prediction", "success",
                               {"prediction_id": prediction.id}, duration_ms=duration_ms, status_code=200)
        except HTTPException as error:
            prediction.status = "model_unavailable"
            prediction.result = {"message": "The configured model could not return an advisory. No estimate was produced."}
            _integration_event(db, model, "farm_prediction", "failure",
                               {"prediction_id": prediction.id, "message": error.detail},
                               status_code=error.status_code)
        except Exception as error:
            prediction.status = "model_unavailable"
            prediction.result = {"message": "The configured model could not return an advisory. No estimate was produced."}
            _integration_event(db, model, "farm_prediction", "failure",
                               {"prediction_id": prediction.id,
                                "message": f"Model request failed ({type(error).__name__})."})
    _audit(db, user.id, "agriculture.prediction_requested", "agriculture_prediction", prediction.id,
           {"farm_id": farm.id, "crop_type": crop_type, "status": prediction.status})
    db.commit()
    db.refresh(prediction)
    return prediction


@app.get("/api/v1/agriculture/predictions")
async def list_agriculture_predictions(limit: int = Query(default=30, ge=1, le=100),
                                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    records = list(db.scalars(select(AgriculturePrediction).where(AgriculturePrediction.owner_id == user.id)
                              .order_by(AgriculturePrediction.created_at.desc()).limit(limit)).all())
    cases = db.scalars(select(AgricultureLearningCase).where(
        AgricultureLearningCase.owner_id == user.id,
        AgricultureLearningCase.source_kind == "farm_prediction",
        AgricultureLearningCase.source_id.in_([row.id for row in records] or [-1]),
    )).all()
    by_source = {case.source_id: case for case in cases}
    return [{**AgriculturePredictionPublic.model_validate(row).model_dump(),
             "learning_feedback": ({"id": by_source[row.id].id,
                                    "review_status": by_source[row.id].review_status}
                                   if row.id in by_source else None)} for row in records]


@app.get("/api/v1/research/observations.csv")
async def export_observations_csv(user: User = Depends(require_roles(*ADMIN_ROLES + ("RESEARCHER",))), db: Session = Depends(get_db)):
    import csv
    import io
    rows = db.scalars(select(Observation).order_by(Observation.observed_at)).all()
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["id", "location_name", "county", "latitude", "longitude", "rainfall_mm", "river_level_m", "source", "observed_at"])
    for item in rows:
        writer.writerow([item.id, item.location_name, item.county, item.latitude, item.longitude,
                         item.rainfall_mm, item.river_level_m, item.source, item.observed_at.isoformat()])
    return Response(content=buffer.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=flood-gate-observations.csv"})


@app.post("/api/v1/research/datasets", response_model=ResearchDatasetPublic, status_code=status.HTTP_201_CREATED)
async def register_research_dataset(
    file: UploadFile = File(...),
    provenance: str = Form(...),
    user: User = Depends(require_roles(*RESEARCH_ROLES)),
    db: Session = Depends(get_db),
):
    safe_filename = (file.filename or "dataset.csv").replace("\\", "/").split("/")[-1][:180]
    if not safe_filename.lower().endswith(".csv"):
        raise HTTPException(status_code=415, detail="Research datasets must be uploaded as CSV files.")
    if file.content_type not in {"text/csv", "application/csv", "application/vnd.ms-excel", "application/octet-stream", None}:
        raise HTTPException(status_code=415, detail="Unsupported research dataset content type.")
    content = await file.read(settings.max_research_dataset_bytes + 1)
    if not content:
        raise HTTPException(status_code=422, detail="Dataset file is empty.")
    if len(content) > settings.max_research_dataset_bytes:
        raise HTTPException(status_code=413, detail=f"Dataset exceeds the {settings.max_research_dataset_bytes // (1024 * 1024)} MB upload limit.")
    try:
        decoded = content.decode("utf-8-sig")
        header = next(csv.reader(io.StringIO(decoded)), None)
        if not header or len(header) > 256:
            raise ValueError("header")
    except (UnicodeDecodeError, csv.Error, ValueError):
        raise HTTPException(status_code=422, detail="Dataset must be a valid UTF-8 CSV with a header row.")
    try:
        metadata = json.loads(provenance)
    except json.JSONDecodeError:
        raise HTTPException(status_code=422, detail="Dataset provenance must be a JSON object.")
    if not isinstance(metadata, dict):
        raise HTTPException(status_code=422, detail="Dataset provenance must be a JSON object.")
    missing = sorted(RESEARCH_PROVENANCE_FIELDS - metadata.keys())
    invalid = [key for key in RESEARCH_PROVENANCE_FIELDS
               if not isinstance(metadata.get(key), str) or not metadata[key].strip()]
    if missing or invalid:
        raise HTTPException(status_code=422, detail="Dataset provenance requires non-empty string fields: " + ", ".join(sorted(RESEARCH_PROVENANCE_FIELDS)))
    fingerprint = sha256(content).hexdigest()
    if db.scalar(select(ResearchDataset.id).where(ResearchDataset.sha256 == fingerprint)):
        raise HTTPException(status_code=409, detail="An identical research dataset is already registered.")
    dataset = ResearchDataset(uploaded_by_id=user.id, filename=safe_filename,
                              sha256=fingerprint, byte_size=len(content),
                              provenance=metadata, csv_content=content, status="registered")
    db.add(dataset)
    db.flush()
    _audit(db, user.id, "research.dataset_registered", "research_dataset", dataset.id,
           {"sha256": fingerprint, "byte_size": len(content)})
    db.commit()
    db.refresh(dataset)
    return dataset


@app.get("/api/v1/research/datasets", response_model=list[ResearchDatasetPublic])
async def list_research_datasets(limit: int = Query(default=100, ge=1, le=500),
                                 user: User = Depends(require_roles(*RESEARCH_ROLES)),
                                 db: Session = Depends(get_db)):
    return list(db.scalars(select(ResearchDataset).options(load_only(
        ResearchDataset.id, ResearchDataset.filename, ResearchDataset.sha256,
        ResearchDataset.byte_size, ResearchDataset.provenance, ResearchDataset.status,
        ResearchDataset.created_at
    )).order_by(ResearchDataset.created_at.desc()).limit(limit)).all())


@app.post("/api/v1/admin/training-jobs", status_code=status.HTTP_202_ACCEPTED)
async def start_training_job(payload: TrainingJobCreate,
                             user: User = Depends(require_roles(*ADMIN_ROLES)),
                             db: Session = Depends(get_db)):
    dataset = db.get(ResearchDataset, payload.dataset_id)
    if not dataset:
        raise HTTPException(status_code=404, detail="Research dataset not found.")
    running = db.scalar(select(ModelTrainingJob.id).where(
        ModelTrainingJob.dataset_id == dataset.id,
        ModelTrainingJob.status.in_(("queued", "running"))))
    if running:
        raise HTTPException(status_code=409, detail="A training job for this dataset is already queued or running.")
    if db.scalar(select(ModelVersion.id).where(ModelVersion.dataset_fingerprint == dataset.sha256)):
        raise HTTPException(status_code=409, detail="A research model candidate already exists for this dataset fingerprint.")
    job = ModelTrainingJob(requested_by_id=user.id, dataset_id=dataset.id,
                           dataset_uri=f"database://research-datasets/{dataset.id}", status="queued")
    dataset.status = "training"
    db.add(job)
    db.flush()
    _audit(db, user.id, "research.training_queued", "model_training_job", job.id,
           {"dataset_id": dataset.id, "dataset_sha256": dataset.sha256})
    db.commit()
    try:
        from app.tasks import train_research_dataset
        train_research_dataset.delay(job.id)
    except Exception:
        job.status = "failed"
        job.error = "Training worker could not accept the job."
        job.finished_at = utcnow()
        dataset.status = "registered"
        db.commit()
        raise HTTPException(status_code=503, detail="Training worker is unavailable. The dataset remains registered.")
    return {"id": job.id, "dataset_id": dataset.id, "status": job.status,
            "message": "Training job queued. Output will remain a research candidate until separately reviewed."}


@app.get("/api/v1/admin/training-jobs")
async def list_training_jobs(limit: int = Query(default=100, ge=1, le=500),
                             user: User = Depends(require_roles(*ADMIN_ROLES)),
                             db: Session = Depends(get_db)):
    return list(db.scalars(select(ModelTrainingJob).order_by(ModelTrainingJob.created_at.desc()).limit(limit)).all())


@app.get("/api/v1/admin/models")
async def list_models(user: User = Depends(require_roles(*ADMIN_ROLES + ("MONITORING_OFFICER",))),
                      db: Session = Depends(get_db)):
    rows = db.scalars(select(ModelVersion).options(load_only(
        ModelVersion.id, ModelVersion.name, ModelVersion.version, ModelVersion.algorithm,
        ModelVersion.feature_schema, ModelVersion.metrics, ModelVersion.validation_status,
        ModelVersion.dataset_fingerprint, ModelVersion.created_at,
    )).order_by(ModelVersion.created_at.desc()).limit(100)).all()
    return [{"id": row.id, "name": row.name, "version": row.version,
             "algorithm": row.algorithm, "feature_schema": row.feature_schema,
             "metrics": row.metrics, "validation_status": row.validation_status,
             "dataset_fingerprint": row.dataset_fingerprint, "created_at": row.created_at}
            for row in rows]


@app.post("/api/v1/admin/models/{model_id}/review")
async def review_research_model(model_id: int, payload: ModelReview,
                                user: User = Depends(require_roles("SUPER_ADMIN")),
                                db: Session = Depends(get_db)):
    model = db.get(ModelVersion, model_id)
    if not model:
        raise HTTPException(status_code=404, detail="Research model version not found.")
    model.validation_status = "rejected" if payload.decision == "reject" else "accepted_for_external_review"
    db.add(ModelEvaluation(model_version_id=model.id,
                           dataset_fingerprint=model.dataset_fingerprint,
                           metrics={"review_decision": payload.decision, "review_notes": payload.notes,
                                    "operationally_approved": False}))
    _audit(db, user.id, "research.model_reviewed", "model_version", model.id,
           {"decision": payload.decision, "operationally_approved": False})
    db.commit()
    return {"model_id": model.id, "validation_status": model.validation_status,
            "operationally_approved": False,
            "message": "This review action does not enable operational flood warnings."}


@app.get("/api/v1/admin/notification-deliveries")
async def list_notification_deliveries(limit: int = Query(default=200, ge=1, le=1000),
                                       user: User = Depends(require_roles(*ADMIN_ROLES)),
                                       db: Session = Depends(get_db)):
    rows = db.scalars(select(NotificationDelivery).order_by(NotificationDelivery.created_at.desc()).limit(limit)).all()
    return [{"id": row.id, "alert_id": row.alert_id, "user_id": row.user_id,
             "channel": row.channel, "status": row.status, "attempts": row.attempts,
             "provider_reference": row.provider_reference, "last_error": row.last_error,
             "created_at": row.created_at, "updated_at": row.updated_at} for row in rows]


app.include_router(social_router)
app.include_router(videos_router)
