"""Settings from config.yaml, secrets from the environment. No paid provider exists in this codebase."""

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

import yaml
from dotenv import load_dotenv
from pydantic import BaseModel, ConfigDict, field_validator

ROOT = Path(__file__).resolve().parent.parent


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Ollama(Strict):
    url: str
    model: str


class Voice(Strict):
    engine: Literal["auto", "kokoro", "espeak"] = "auto"
    kokoro_voice: str
    presenter_voice: str
    speed: float = 1.0


class Brand(Strict):
    background: str
    surface: str
    accent: str
    ink: str


class PresenterLook(Strict):
    name: str
    skin: str
    hair: str
    shirt: str


class YouTube(Strict):
    audit_passed: bool = False
    approval_mode: Literal["required", "exceptions_only"] = "required"
    long_video: str = "sun 10:00"
    daily_quota_units: int = 10_000
    upload_units: int = 1_600


class Instagram(Strict):
    graph_version: str
    slots: list[str]


class Config(Strict):
    timezone: str
    dry_run: bool = True
    writer: Literal["ollama", "claude_code"]
    ollama: Ollama
    voice: Voice
    brand: Brand
    presenter: PresenterLook
    youtube: YouTube
    instagram: Instagram
    stages: dict[int, list[str]]
    topic_queue_size: int = 40

    @field_validator("timezone")
    @classmethod
    def _known_zone(cls, v: str) -> str:
        ZoneInfo(v)
        return v

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)


@lru_cache
def config() -> Config:
    path = Path(os.environ.get("AIMOS_CONFIG", ROOT / "config.yaml"))
    return Config.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


def secret(name: str) -> str | None:
    load_dotenv(ROOT / ".env")
    return os.environ.get(name) or None


class SetupNeeded(RuntimeError):
    """Something only the owner can provide is missing. The message says exactly what to do."""


def require(name: str, how: str) -> str:
    value = secret(name)
    if not value:
        raise SetupNeeded(f"{name} is not set. {how}")
    return value


def data_dir() -> Path:
    path = Path(os.environ.get("AIMOS_DATA", ROOT / "data"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def video_dir(video_id: int) -> Path:
    path = data_dir() / "videos" / str(video_id)
    path.mkdir(parents=True, exist_ok=True)
    return path
