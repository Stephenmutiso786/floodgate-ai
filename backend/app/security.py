from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Callable

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import get_db, settings
from app.models import RefreshSession, User, utcnow

password_hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
bearer = HTTPBearer(auto_error=False)
DUMMY_PASSWORD_HASH = password_hasher.hash("flood-gate-invalid-account-password-sentinel")


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return password_hasher.verify(hashed, password)
    except (InvalidHashError, VerificationError, VerifyMismatchError):
        return False


def opaque_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def create_access_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.id), "role": user.role, "type": "access",
        "iat": now, "exp": now + timedelta(minutes=settings.access_token_minutes),
        "jti": secrets.token_urlsafe(16),
    }
    return jwt.encode(payload, settings.jwt_secret.get_secret_value(), algorithm="HS256")


def create_refresh_session(db: Session, user: User, request: Request) -> str:
    session_id = str(uuid.uuid4())
    secret = secrets.token_urlsafe(48)
    db.add(RefreshSession(
        id=session_id,
        user_id=user.id,
        token_hash=opaque_hash(secret),
        expires_at=utcnow() + timedelta(days=settings.refresh_token_days),
        user_agent=(request.headers.get("user-agent", "")[:512] or None),
        ip_address=request.client.host if request.client else None,
    ))
    return f"{session_id}.{secret}"


def rotate_refresh_session(db: Session, raw: str) -> tuple[User, str] | None:
    try:
        session_id, secret = raw.split(".", 1)
        uuid.UUID(session_id)
    except (ValueError, AttributeError):
        return None
    session = db.get(RefreshSession, session_id)
    expiry = session.expires_at if session else None
    if expiry and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    if not session or session.revoked_at is not None or expiry <= utcnow():
        return None
    if not hmac.compare_digest(session.token_hash, opaque_hash(secret)):
        # Reuse of an already rotated refresh token revokes this session.
        session.revoked_at = utcnow()
        db.commit()
        return None
    user = db.get(User, session.user_id)
    if not user or not user.is_active or (settings.require_email_verification and not user.is_verified):
        session.revoked_at = utcnow()
        db.commit()
        return None
    new_secret = secrets.token_urlsafe(48)
    session.token_hash = opaque_hash(new_secret)
    session.expires_at = utcnow() + timedelta(days=settings.refresh_token_days)
    session.last_used_at = utcnow()
    db.commit()
    return user, f"{session_id}.{new_secret}"


def revoke_refresh_session(db: Session, raw: str | None) -> None:
    if not raw or "." not in raw:
        return
    session_id, _ = raw.split(".", 1)
    session = db.get(RefreshSession, session_id)
    if session and session.revoked_at is None:
        session.revoked_at = utcnow()
        db.commit()


async def get_authenticated_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.", headers={"WWW-Authenticate": "Bearer"})
    try:
        claims = jwt.decode(credentials.credentials, settings.jwt_secret.get_secret_value(), algorithms=["HS256"])
        if claims.get("type") != "access":
            raise jwt.InvalidTokenError("wrong token type")
        if claims.get("scope"):
            raise jwt.InvalidTokenError("scoped token cannot be used outside its feature")
        user_id = int(claims["sub"])
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired access token.", headers={"WWW-Authenticate": "Bearer"})
    user = db.scalar(select(User).where(User.id == user_id))
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account unavailable.")
    if user.account_status == "suspended" and user.suspended_until:
        expiry = user.suspended_until
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=timezone.utc)
        if expiry <= utcnow():
            user.account_status = "active"
            user.suspended_until = None
            db.commit()
    if settings.require_email_verification and not user.is_verified:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Verify your email before using the platform.")
    return user


async def get_current_user(user: User = Depends(get_authenticated_user)) -> User:
    if user.account_status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="This account is restricted. Open Community Home to read the decision or submit an appeal.")
    if not user.profile_complete:
        raise HTTPException(status_code=428, detail="Complete your account profile before using protected platform features.")
    if not user.username:
        raise HTTPException(status_code=428, detail="Choose a unique username before using FLOOD GATE features.")
    return user


def require_roles(*roles: str) -> Callable:
    allowed = set(roles)

    async def dependency(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account does not have permission for this action.")
        return user

    return dependency
