"""Encryption for saved sign-in tokens, and removal of secrets from anything that gets logged."""

import re

from cryptography.fernet import Fernet, InvalidToken

from .config import SetupNeeded, require


def _box() -> Fernet:
    return Fernet(require("AIMOS_SECRET_KEY", "Run: aimos init"))


def encrypt(value: str) -> str:
    return _box().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    try:
        return _box().decrypt(value.encode()).decode()
    except InvalidToken:
        raise SetupNeeded("Saved sign-in cannot be read because AIMOS_SECRET_KEY changed. Connect the account again.") from None


_SECRETS = [
    re.compile(r"(?i)((?:access_token|refresh_token|client_secret|fb_exchange_token|upload_id|key|code)[\"']?\s*[=:]\s*[\"']?)[^\s&\"',}]+"),
    re.compile(r"(?i)((?:bearer|oauth) )[A-Za-z0-9._~+/=-]{12,}"),
    re.compile(r"(/bot)\d+:[A-Za-z0-9_-]+"),
]


def redact(text: str) -> str:
    for pattern in _SECRETS:
        text = pattern.sub(r"\1[hidden]", text)
    return text
