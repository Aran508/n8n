"""Runtime configuration. Every secret comes from the environment, never from the database or code."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

PLACEHOLDER = "change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    aimos_env: str = "development"
    database_url: str = "postgresql+psycopg://aimos:aimos@localhost:5432/aimos"
    # Signs session tokens and derives the key that encrypts stored OAuth tokens.
    aimos_secret_key: SecretStr = SecretStr(PLACEHOLDER)
    public_url: str = "http://localhost:3000"
    data_dir: Path = Path("./data")
    session_hours: int = 12
    max_upload_mb: int = 200

    # Models. All optional: with none configured the offline template engine is used.
    # An empty value in .env must mean "not configured", hence the validator below.
    anthropic_api_key: SecretStr | None = None
    claude_model: str = "claude-opus-5-6"
    ollama_url: str | None = None
    ollama_model: str = "qwen3:8b"
    openai_compat_url: str | None = None
    openai_compat_api_key: SecretStr | None = None
    openai_compat_model: str | None = None
    llm_requests_per_minute: int = 30

    # Social platforms
    youtube_api_key: SecretStr | None = None
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    youtube_daily_quota: int = 10_000
    youtube_upload_units: int = 1_600
    meta_app_id: str | None = None
    meta_app_secret: SecretStr | None = None
    meta_graph_version: str = "v25.0"

    # Production
    comfyui_url: str | None = None
    comfyui_workflow: Path | None = None
    piper_model: Path | None = None
    render_scale: float = Field(default=1.0, gt=0, le=1.0)

    # Integrations
    notify_webhook_url: str | None = None
    webhook_secret: SecretStr | None = None
    service_token: SecretStr | None = None
    github_token: SecretStr | None = None

    worker_concurrency: int = Field(default=3, ge=1, le=32)

    @model_validator(mode="before")
    @classmethod
    def _drop_blank(cls, values: dict) -> dict:
        return {k: v for k, v in values.items() if v != ""}

    @model_validator(mode="after")
    def _require_real_secret(self) -> "Settings":
        secret = self.aimos_secret_key.get_secret_value()
        if self.aimos_env == "production" and (secret.startswith(PLACEHOLDER) or len(secret) < 32):
            raise ValueError("AIMOS_SECRET_KEY must be a random value of at least 32 characters in production")
        return self

    @property
    def media_dir(self) -> Path:
        path = self.data_dir.resolve() / "media"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def secure_cookies(self) -> bool:
        return self.public_url.startswith("https://")


@lru_cache
def get_settings() -> Settings:
    return Settings()
