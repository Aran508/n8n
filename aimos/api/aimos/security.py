"""Password hashing, session tokens, and encryption of stored credentials."""

import base64
import hashlib
import hmac
import re
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .config import get_settings

_hasher = PasswordHasher()
# Verified when the account does not exist, so response time does not reveal which emails are registered.
_DUMMY_HASH = _hasher.hash("aimos-timing-equaliser")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, stored: str | None) -> bool:
    try:
        ok = _hasher.verify(stored or _DUMMY_HASH, password)
    except (VerificationError, InvalidHashError):
        return False
    return ok and stored is not None


def _derive(purpose: str) -> bytes:
    secret = get_settings().aimos_secret_key.get_secret_value().encode()
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=f"aimos:{purpose}".encode()).derive(secret)


def issue_session(user_id: int, token_version: int) -> str:
    now = datetime.now(UTC)
    claims = {"sub": str(user_id), "ver": token_version, "iat": now}
    claims["exp"] = now + timedelta(hours=get_settings().session_hours)
    return jwt.encode(claims, _derive("session"), algorithm="HS256")


def read_session(token: str) -> tuple[int, int] | None:
    try:
        claims = jwt.decode(token, _derive("session"), algorithms=["HS256"], options={"require": ["exp", "sub"]})
        return int(claims["sub"]), int(claims["ver"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None


def _fernet() -> Fernet:
    return Fernet(base64.urlsafe_b64encode(_derive("credentials")))


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    return _fernet().decrypt(value.encode()).decode()


def keyed_hash(purpose: str, value: str) -> str:
    return hmac.new(_derive(purpose), value.encode(), hashlib.sha256).hexdigest()


_SECRET_PATTERNS = [
    re.compile(r"(?i)((?:access_token|refresh_token|client_secret|api_key|key|code|authorization|x-api-key)[\"']?\s*[=:]\s*[\"']?(?:bearer |oauth )?)[^\s&\"',}]+"),
    re.compile(r"(?i)\b(bearer |oauth )[A-Za-z0-9._~+/=-]{12,}"),
    re.compile(r"\b(sk-ant-|ya29\.|AIza|EAA|ghp_|github_pat_)[A-Za-z0-9_\-.]{8,}"),
]


def redact(text: str) -> str:
    """Strip anything that looks like a credential before it reaches a log or the database."""
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub(lambda m: f"{m.group(1)}[redacted]", text)
    return text
