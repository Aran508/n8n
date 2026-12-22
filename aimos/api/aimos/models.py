"""Database schema.

Everything a business owns carries ``business_id``; API handlers load such rows only through
``deps.owned`` so one business can never read or change the other's data.
"""

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    type_annotation_map = {
        dict[str, Any]: JSONB,
        list[Any]: JSONB,
        datetime: DateTime(timezone=True),
        str: Text,
        Decimal: Numeric(14, 6),
    }


def one_of(column: str, *values: str) -> CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return CheckConstraint(f"{column} IN ({allowed})", name=f"{column}_allowed")


Base.metadata.naming_convention = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s",
    "pk": "pk_%(table_name)s",
}


class Row:
    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Owned(Row):
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)


# --- Identity ---------------------------------------------------------------


class User(Row, Base):
    __tablename__ = "users"
    __table_args__ = (one_of("role", "admin", "editor", "viewer"),)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str]
    role: Mapped[str] = mapped_column(server_default="viewer")
    is_active: Mapped[bool] = mapped_column(server_default=text("true"))
    # Bumped on logout-everywhere / password change to invalidate issued sessions.
    token_version: Mapped[int] = mapped_column(server_default="0")


class BusinessMember(Base):
    __tablename__ = "business_members"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), primary_key=True)


class LoginAttempt(Row, Base):
    __tablename__ = "login_attempts"
    key: Mapped[str] = mapped_column(index=True)


class AuditLog(Row, Base):
    __tablename__ = "audit_logs"
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    business_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id", ondelete="SET NULL"), index=True)
    actor: Mapped[str]
    action: Mapped[str] = mapped_column(index=True)
    target: Mapped[str] = mapped_column(server_default="")
    detail: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


# --- Businesses and channels ------------------------------------------------


class Business(Row, Base):
    __tablename__ = "businesses"
    __table_args__ = (one_of("kind", "youtube", "affiliate"),)
    slug: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    kind: Mapped[str]
    description: Mapped[str] = mapped_column(server_default="")
    timezone: Mapped[str] = mapped_column(server_default="Asia/Kolkata")
    currency: Mapped[str] = mapped_column(server_default="INR")
    is_paused: Mapped[bool] = mapped_column(server_default=text("false"))
    autonomous_publishing: Mapped[bool] = mapped_column(server_default=text("false"))
    settings: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


class SocialAccount(Owned, Base):
    __tablename__ = "social_accounts"
    __table_args__ = (
        one_of("provider", "youtube", "instagram"),
        one_of("status", "connected", "expired", "revoked"),
        # One external account belongs to one business: keeps publishing identities separate.
        UniqueConstraint("provider", "external_id"),
    )
    provider: Mapped[str]
    external_id: Mapped[str]
    display_name: Mapped[str]
    scopes: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    access_token_enc: Mapped[str | None]
    refresh_token_enc: Mapped[str | None]
    expires_at: Mapped[datetime | None]
    status: Mapped[str] = mapped_column(server_default="connected")
    detail: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


class OAuthState(Base):
    __tablename__ = "oauth_states"
    state_hash: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"))
    provider: Mapped[str]
    code_verifier: Mapped[str]
    expires_at: Mapped[datetime]


class Channel(Owned, Base):
    __tablename__ = "channels"
    __table_args__ = (UniqueConstraint("business_id", "name"), one_of("platform", "youtube", "instagram"))
    name: Mapped[str]
    platform: Mapped[str]
    category: Mapped[str]
    is_active: Mapped[bool] = mapped_column(server_default=text("true"))
    social_account_id: Mapped[int | None] = mapped_column(ForeignKey("social_accounts.id", ondelete="SET NULL"))
    # {"primary": "#hex", "secondary": "#hex", "tagline": str, "voice": str}
    brand: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    # {"audience": str, "topics": [str], "avoid": [str], "format": "short"|"long", "language": str}
    strategy: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    # {"days": [0-6], "time": "18:00"} in the business timezone
    publishing: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


# --- Agents and execution ---------------------------------------------------


class Agent(Row, Base):
    __tablename__ = "agents"
    __table_args__ = (one_of("tier", "reasoning", "routine"),)
    key: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    group: Mapped[str]
    role: Mapped[str]
    instructions: Mapped[str]
    task_kinds: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    tools: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    tier: Mapped[str] = mapped_column(server_default="routine")
    # Optional pin; null means "route by tier".
    provider: Mapped[str | None]
    model: Mapped[str | None]
    is_enabled: Mapped[bool] = mapped_column(server_default=text("true"))
    is_builtin: Mapped[bool] = mapped_column(server_default=text("false"))
    max_concurrency: Mapped[int] = mapped_column(server_default="1")
    daily_task_limit: Mapped[int] = mapped_column(server_default="200")
    daily_budget_usd: Mapped[Decimal] = mapped_column(server_default="2")


class Skill(Row, Base):
    __tablename__ = "skills"
    __table_args__ = (one_of("status", "enabled", "disabled", "testing", "rejected"),)
    key: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    category: Mapped[str]
    repo_url: Mapped[str] = mapped_column(server_default="")
    license: Mapped[str] = mapped_column(server_default="unknown")
    status: Mapped[str] = mapped_column(server_default="disabled")
    summary: Mapped[str] = mapped_column(server_default="")
    hardware: Mapped[str] = mapped_column(server_default="")
    install: Mapped[str] = mapped_column(server_default="")
    recommendation: Mapped[str] = mapped_column(server_default="")
    evaluation: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    evaluated_at: Mapped[datetime | None]


class AgentSkill(Base):
    __tablename__ = "agent_skills"
    agent_id: Mapped[int] = mapped_column(ForeignKey("agents.id", ondelete="CASCADE"), primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)


class AgentMemory(Owned, Base):
    """What an agent remembers, visible only to that agent inside that business."""

    __tablename__ = "agent_memories"
    __table_args__ = (UniqueConstraint("agent_id", "business_id", "key"),)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agents.id", ondelete="CASCADE"))
    key: Mapped[str]
    content: Mapped[str]
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class WorkflowRun(Owned, Base):
    __tablename__ = "workflow_runs"
    __table_args__ = (
        one_of("status", "running", "paused", "awaiting_approval", "completed", "failed", "cancelled"),
    )
    kind: Mapped[str]
    title: Mapped[str]
    status: Mapped[str] = mapped_column(server_default="running", index=True)
    step: Mapped[str] = mapped_column(server_default="")
    context: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class AgentTask(Owned, Base):
    __tablename__ = "agent_tasks"
    __table_args__ = (
        one_of("status", "queued", "running", "succeeded", "failed", "cancelled"),
        Index("ix_agent_tasks_claim", "status", "priority", "run_after"),
        # At most one live task per dedupe key.
        Index(
            "uq_agent_tasks_live_dedupe",
            "dedupe_key",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
    )
    agent_id: Mapped[int] = mapped_column(ForeignKey("agents.id", ondelete="RESTRICT"), index=True)
    run_id: Mapped[int | None] = mapped_column(ForeignKey("workflow_runs.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str]
    title: Mapped[str]
    payload: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    result: Mapped[dict[str, Any] | None]
    status: Mapped[str] = mapped_column(server_default="queued")
    priority: Mapped[int] = mapped_column(server_default="100")
    attempts: Mapped[int] = mapped_column(server_default="0")
    max_attempts: Mapped[int] = mapped_column(server_default="3")
    dedupe_key: Mapped[str | None]
    run_after: Mapped[datetime] = mapped_column(server_default=func.now())
    lease_until: Mapped[datetime | None]
    error: Mapped[str | None]
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None] = mapped_column(index=True)


class TaskLog(Row, Base):
    __tablename__ = "task_logs"
    task_id: Mapped[int] = mapped_column(ForeignKey("agent_tasks.id", ondelete="CASCADE"), index=True)
    level: Mapped[str] = mapped_column(server_default="info")
    message: Mapped[str]


class ApiUsage(Row, Base):
    """One row per external call, including free ones, so quota and spend are both auditable."""

    __tablename__ = "api_usage"
    __table_args__ = (Index("ix_api_usage_created_provider", "created_at", "provider"),)
    business_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id", ondelete="SET NULL"), index=True)
    agent_id: Mapped[int | None] = mapped_column(ForeignKey("agents.id", ondelete="SET NULL"), index=True)
    task_id: Mapped[int | None] = mapped_column(ForeignKey("agent_tasks.id", ondelete="SET NULL"), index=True)
    provider: Mapped[str]
    operation: Mapped[str]
    input_tokens: Mapped[int] = mapped_column(server_default="0")
    output_tokens: Mapped[int] = mapped_column(server_default="0")
    quota_units: Mapped[int] = mapped_column(server_default="0")
    cost_usd: Mapped[Decimal] = mapped_column(server_default="0")
    latency_ms: Mapped[int] = mapped_column(server_default="0")
    ok: Mapped[bool] = mapped_column(server_default=text("true"))
    error: Mapped[str | None]


class Budget(Row, Base):
    """Spending limits in USD. ``business_id`` null is the platform-wide limit."""

    __tablename__ = "budgets"
    business_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), unique=True)
    daily_usd: Mapped[Decimal]
    monthly_usd: Mapped[Decimal]


class ErrorEvent(Row, Base):
    __tablename__ = "error_events"
    business_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[int | None] = mapped_column(ForeignKey("agent_tasks.id", ondelete="CASCADE"))
    source: Mapped[str]
    message: Mapped[str]
    detail: Mapped[str] = mapped_column(server_default="")
    resolved: Mapped[bool] = mapped_column(server_default=text("false"))


class Notification(Row, Base):
    __tablename__ = "notifications"
    business_id: Mapped[int | None] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    level: Mapped[str] = mapped_column(server_default="info")
    title: Mapped[str]
    body: Mapped[str] = mapped_column(server_default="")
    is_read: Mapped[bool] = mapped_column(server_default=text("false"))


class Schedule(Owned, Base):
    __tablename__ = "schedules"
    __table_args__ = (UniqueConstraint("business_id", "name"),)
    name: Mapped[str]
    task_kind: Mapped[str]
    cron: Mapped[str]
    payload: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    is_enabled: Mapped[bool] = mapped_column(server_default=text("false"))
    next_run_at: Mapped[datetime | None]
    last_run_at: Mapped[datetime | None]


class SystemSetting(Base):
    __tablename__ = "system_settings"
    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[dict[str, Any]]


# --- Research ---------------------------------------------------------------


class ResearchReport(Owned, Base):
    __tablename__ = "research_reports"
    task_id: Mapped[int | None] = mapped_column(ForeignKey("agent_tasks.id", ondelete="SET NULL"))
    kind: Mapped[str]
    title: Mapped[str]
    summary: Mapped[str] = mapped_column(server_default="")
    data: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


class ResearchSource(Row, Base):
    __tablename__ = "research_sources"
    report_id: Mapped[int] = mapped_column(ForeignKey("research_reports.id", ondelete="CASCADE"), index=True)
    provider: Mapped[str]
    url: Mapped[str]
    title: Mapped[str]
    evidence: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    retrieved_at: Mapped[datetime]


class Trend(Owned, Base):
    __tablename__ = "trends"
    __table_args__ = (UniqueConstraint("business_id", "fingerprint"),)
    report_id: Mapped[int | None] = mapped_column(ForeignKey("research_reports.id", ondelete="SET NULL"))
    topic: Mapped[str]
    fingerprint: Mapped[str]
    score: Mapped[float]
    components: Mapped[dict[str, Any]]
    source_url: Mapped[str]
    retrieved_at: Mapped[datetime]


# --- Content ----------------------------------------------------------------


class Character(Owned, Base):
    __tablename__ = "characters"
    __table_args__ = (UniqueConstraint("business_id", "name"), one_of("kind", "character", "presenter"))
    kind: Mapped[str]
    name: Mapped[str]
    persona: Mapped[str] = mapped_column(server_default="")
    # Everything a renderer needs to draw the character identically each time.
    design: Mapped[dict[str, Any]]
    voice: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


class ContentIdea(Owned, Base):
    __tablename__ = "content_ideas"
    __table_args__ = (
        UniqueConstraint("business_id", "fingerprint"),
        one_of("status", "new", "used", "rejected"),
        one_of("format", "short", "long"),
    )
    channel_id: Mapped[int | None] = mapped_column(ForeignKey("channels.id", ondelete="CASCADE"))
    trend_id: Mapped[int | None] = mapped_column(ForeignKey("trends.id", ondelete="SET NULL"))
    product_id: Mapped[int | None] = mapped_column(ForeignKey("affiliate_products.id", ondelete="SET NULL"))
    title: Mapped[str]
    concept: Mapped[str]
    category: Mapped[str]
    format: Mapped[str] = mapped_column(server_default="short")
    fingerprint: Mapped[str]
    status: Mapped[str] = mapped_column(server_default="new")


class Script(Owned, Base):
    __tablename__ = "scripts"
    idea_id: Mapped[int | None] = mapped_column(ForeignKey("content_ideas.id", ondelete="SET NULL"))
    title: Mapped[str]
    category: Mapped[str]
    format: Mapped[str]
    # production.schema.ScriptDoc
    body: Mapped[dict[str, Any]]
    generated_by: Mapped[str]
    version: Mapped[int] = mapped_column(server_default="1")


class Video(Owned, Base):
    __tablename__ = "videos"
    __table_args__ = (
        one_of(
            "status",
            "in_production",
            "pending_approval",
            "changes_requested",
            "approved",
            "scheduled",
            "published",
            "rejected",
            "failed",
        ),
    )
    channel_id: Mapped[int] = mapped_column(ForeignKey("channels.id", ondelete="CASCADE"), index=True)
    idea_id: Mapped[int | None] = mapped_column(ForeignKey("content_ideas.id", ondelete="SET NULL"))
    script_id: Mapped[int | None] = mapped_column(ForeignKey("scripts.id", ondelete="SET NULL"))
    product_id: Mapped[int | None] = mapped_column(ForeignKey("affiliate_products.id", ondelete="SET NULL"))
    presenter_id: Mapped[int | None] = mapped_column(ForeignKey("characters.id", ondelete="SET NULL"))
    title: Mapped[str]
    description: Mapped[str] = mapped_column(server_default="")
    tags: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    category: Mapped[str]
    format: Mapped[str]
    status: Mapped[str] = mapped_column(server_default="in_production", index=True)
    storyboard: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    quality: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    duration_s: Mapped[float | None]
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class MediaAsset(Owned, Base):
    __tablename__ = "media_assets"
    video_id: Mapped[int | None] = mapped_column(ForeignKey("videos.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str]
    path: Mapped[str]  # relative to the media directory
    mime: Mapped[str]
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    source: Mapped[str]  # which tool made it, or where it came from
    license: Mapped[str]
    meta: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))


class Approval(Owned, Base):
    __tablename__ = "approvals"
    __table_args__ = (
        one_of("status", "pending", "approved", "rejected", "superseded"),
        Index(
            "uq_approvals_one_pending", "video_id", unique=True, postgresql_where=text("status = 'pending'")
        ),
    )
    video_id: Mapped[int] = mapped_column(ForeignKey("videos.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(server_default="pending", index=True)
    # Hash of exactly what was reviewed. Publishing refuses anything that no longer matches.
    content_hash: Mapped[str] = mapped_column(String(64))
    decided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    is_autonomous: Mapped[bool] = mapped_column(server_default=text("false"))
    decided_at: Mapped[datetime | None]
    notes: Mapped[str] = mapped_column(server_default="")


class Publication(Owned, Base):
    """The content calendar: one row per video per destination account."""

    __tablename__ = "publications"
    __table_args__ = (
        UniqueConstraint("video_id", "platform"),
        one_of("status", "scheduled", "uploading", "published", "failed", "cancelled"),
    )
    video_id: Mapped[int] = mapped_column(ForeignKey("videos.id", ondelete="CASCADE"))
    channel_id: Mapped[int] = mapped_column(ForeignKey("channels.id", ondelete="CASCADE"))
    social_account_id: Mapped[int | None] = mapped_column(ForeignKey("social_accounts.id", ondelete="SET NULL"))
    platform: Mapped[str]
    privacy: Mapped[str] = mapped_column(server_default="public")
    scheduled_for: Mapped[datetime] = mapped_column(index=True)
    status: Mapped[str] = mapped_column(server_default="scheduled", index=True)
    # Encrypted resumable-upload handle; lets a crashed upload continue instead of duplicating.
    upload_handle_enc: Mapped[str | None]
    external_id: Mapped[str | None]
    external_url: Mapped[str | None]
    published_at: Mapped[datetime | None]
    error: Mapped[str | None]


class VideoMetric(Owned, Base):
    __tablename__ = "video_metrics"
    publication_id: Mapped[int] = mapped_column(ForeignKey("publications.id", ondelete="CASCADE"), index=True)
    views: Mapped[int] = mapped_column(BigInteger, server_default="0")
    likes: Mapped[int] = mapped_column(server_default="0")
    comments: Mapped[int] = mapped_column(server_default="0")
    shares: Mapped[int] = mapped_column(server_default="0")
    watch_minutes: Mapped[float | None]
    average_view_percent: Mapped[float | None]
    source: Mapped[str]


class ChannelMetric(Owned, Base):
    __tablename__ = "channel_metrics"
    social_account_id: Mapped[int] = mapped_column(ForeignKey("social_accounts.id", ondelete="CASCADE"), index=True)
    followers: Mapped[int]
    total_views: Mapped[int] = mapped_column(BigInteger, server_default="0")
    source: Mapped[str]


# --- Affiliate --------------------------------------------------------------


class AffiliateProgram(Owned, Base):
    __tablename__ = "affiliate_programs"
    __table_args__ = (UniqueConstraint("business_id", "name"),)
    name: Mapped[str]
    market: Mapped[str]  # ISO country, or "GLOBAL"
    network: Mapped[str]
    is_connected: Mapped[bool] = mapped_column(server_default=text("false"))
    allowed_domains: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    # {"tag": "mytag-21"}: added to every link of this programme
    link_params: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    # Query parameter the network echoes back in conversion reports, if it has one.
    sub_id_param: Mapped[str | None]
    # Some programmes forbid redirect links; those get the direct tagged URL and no click tracking.
    allows_redirect: Mapped[bool] = mapped_column(server_default=text("true"))
    disclosure: Mapped[str]
    notes: Mapped[str] = mapped_column(server_default="")


class AffiliateProduct(Owned, Base):
    __tablename__ = "affiliate_products"
    __table_args__ = (UniqueConstraint("business_id", "source_url"),)
    program_id: Mapped[int] = mapped_column(ForeignKey("affiliate_programs.id", ondelete="RESTRICT"))
    name: Mapped[str]
    brand: Mapped[str] = mapped_column(server_default="")
    category: Mapped[str] = mapped_column(server_default="")
    source_url: Mapped[str]
    price: Mapped[Decimal | None]
    currency: Mapped[str] = mapped_column(server_default="INR")
    commission_percent: Mapped[Decimal | None]
    rating: Mapped[float | None]
    review_count: Mapped[int | None]
    # Facts copied from the listing: the only claims a script may make.
    specs: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    # [{"merchant", "price", "currency", "url", "retrieved_at"}]
    offers: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    # Themes from real reviews, summarised in the operator's words.
    negative_feedback: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    flags: Mapped[list[Any]] = mapped_column(server_default=text("'[]'"))
    score: Mapped[float | None]
    score_components: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'"))
    facts_checked_at: Mapped[datetime] = mapped_column(server_default=func.now())


class AffiliateLink(Owned, Base):
    __tablename__ = "affiliate_links"
    product_id: Mapped[int] = mapped_column(ForeignKey("affiliate_products.id", ondelete="CASCADE"), index=True)
    video_id: Mapped[int | None] = mapped_column(ForeignKey("videos.id", ondelete="SET NULL"))
    code: Mapped[str] = mapped_column(unique=True)
    target_url: Mapped[str]
    is_tracked: Mapped[bool]
    label: Mapped[str] = mapped_column(server_default="")


class Click(Owned, Base):
    __tablename__ = "clicks"
    link_id: Mapped[int] = mapped_column(ForeignKey("affiliate_links.id", ondelete="CASCADE"), index=True)
    visitor_hash: Mapped[str]  # salted per day; the IP address itself is never stored
    is_bot: Mapped[bool] = mapped_column(server_default=text("false"))
    referrer: Mapped[str] = mapped_column(server_default="")


class Conversion(Owned, Base):
    __tablename__ = "conversions"
    __table_args__ = (
        UniqueConstraint("program_id", "external_id"),
        one_of("status", "pending", "approved", "reversed"),
    )
    program_id: Mapped[int] = mapped_column(ForeignKey("affiliate_programs.id", ondelete="RESTRICT"))
    link_id: Mapped[int | None] = mapped_column(ForeignKey("affiliate_links.id", ondelete="SET NULL"), index=True)
    external_id: Mapped[str]
    status: Mapped[str] = mapped_column(server_default="pending")
    sale_amount: Mapped[Decimal]
    commission: Mapped[Decimal]
    currency: Mapped[str]
    occurred_at: Mapped[datetime]


class LedgerEntry(Owned, Base):
    """Money in and out that is entered or imported. API spend lives in ``api_usage``,
    affiliate commission in ``conversions``; reports combine the three."""

    __tablename__ = "ledger_entries"
    __table_args__ = (one_of("kind", "revenue", "expense"),)
    kind: Mapped[str]
    category: Mapped[str]
    description: Mapped[str] = mapped_column(server_default="")
    amount: Mapped[Decimal]
    currency: Mapped[str]
    occurred_at: Mapped[datetime]
