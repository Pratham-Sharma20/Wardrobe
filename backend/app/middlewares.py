from __future__ import annotations
import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.middleware.base import BaseHTTPMiddleware
from .config import get_settings
from .store import WardrobeStore, get_store

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    user_id: str
    email: Optional[str] = None


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Adds standard security headers to every API response."""

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        return response


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
    ).hex()
    return f"{salt}${derived}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt, expected_hex = stored_hash.split("$", 1)
    except ValueError:
        return False
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
    ).hex()
    return hmac.compare_digest(derived, expected_hex)


def create_access_token(user_id: str, email: str) -> str:
    settings = get_settings()
    secret = settings.jwt_secret or os.getenv("JWT_SECRET", "")
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="JWT_SECRET is not configured on the server.",
        )

    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "email": email,
        "aud": "ai-wardrobe-user",
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_expires_minutes),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_access_token(token: str) -> AuthenticatedUser:
    secret = get_settings().jwt_secret or os.getenv("JWT_SECRET", "")
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="JWT_SECRET is not configured on the server.",
        )

    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience="ai-wardrobe-user",
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        ) from exc

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token missing user subject.",
        )

    return AuthenticatedUser(user_id=user_id, email=payload.get("email"))


def get_session_subject(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> AuthenticatedUser:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return decode_access_token(credentials.credentials)


def get_current_user(
    subject: AuthenticatedUser = Depends(get_session_subject),
    store: WardrobeStore = Depends(get_store),
) -> AuthenticatedUser:
    if store.account_status(subject.user_id) != "active":
        raise HTTPException(status_code=401, detail="Account is no longer active.")
    return subject


def get_deletion_user(
    subject: AuthenticatedUser = Depends(get_session_subject),
    store: WardrobeStore = Depends(get_store),
) -> AuthenticatedUser:
    if store.account_status(subject.user_id) not in ("active", "deleting"):
        raise HTTPException(status_code=401, detail="Account is no longer active.")
    return subject


def get_writing_user(
    user: AuthenticatedUser = Depends(get_current_user),
    store: WardrobeStore = Depends(get_store),
):
    try:
        yield user
    finally:
        # A concurrent deletion may have passed this request after authentication.
        if store.account_status(user.user_id) != "active":
            store.delete_account_data(user.user_id)
            raise HTTPException(status_code=401, detail="Account is no longer active.")
