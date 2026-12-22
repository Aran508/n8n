"""State storage. SQLite by default (nothing to install); set DATABASE_URL for PostgreSQL."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime
from functools import lru_cache
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    Engine,
    ForeignKey,
    TypeDecorator,
    UniqueConstraint,
    create_engine,
    event,
    update,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from .config import data_dir, secret

# The order a video moves through. "rejected" and "failed" are exits.
STATES = ["idea", "noted", "scripted", "fact_checked", "produced", "gate_passed", "approved", "scheduled", "live", "measured"]
EXITS = ["rejected", "failed"]


def now() -> datetime:
    return datetime.now(UTC)


class UtcDateTime(TypeDecorator):
    """Always timezone-aware UTC, including on SQLite, which drops the zone."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is None:
            raise ValueError("naive datetime")
        return value.astimezone(UTC) if value else None

    def process_result_value(self, value, dialect):
        return value.replace(tzinfo=UTC) if value and value.tzinfo is None else value


class Base(DeclarativeBase):
    type_annotation_map = {datetime: UtcDateTime, dict[str, Any]: JSON, list[Any]: JSON}


class Video(Base):
    __tablename__ = "videos"
    __table_args__ = (
        CheckConstraint("state IN ({})".format(", ".join(f"'{s}'" for s in STATES + EXITS)), name="state_known"),
        CheckConstraint("kind IN ('short', 'long', 'reel')", name="kind_known"),
        UniqueConstraint("channel", "topic_key"),  # the same topic is never queued twice
        UniqueConstraint("channel", "scheduled_for"),  # one video per posting slot
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    channel: Mapped[str]  # youtube | instagram
    kind: Mapped[str]
    topic: Mapped[str]
    topic_key: Mapped[str]
    score: Mapped[float] = mapped_column(default=0.0)
    evidence: Mapped[dict[str, Any]] = mapped_column(default=dict)
    state: Mapped[str] = mapped_column(default="idea", index=True)
    note: Mapped[str] = mapped_column(default="")  # the engineer's note, only ever written by the owner
    note_asked_at: Mapped[datetime | None]
    fix_request: Mapped[str] = mapped_column(default="")
    script: Mapped[dict[str, Any] | None]
    sources: Mapped[list[Any]] = mapped_column(default=list)
    gate: Mapped[dict[str, Any]] = mapped_column(default=dict)
    duration: Mapped[float | None]
    review_sent_at: Mapped[datetime | None]
    content_hash: Mapped[str | None]
    approved_hash: Mapped[str | None]
    approved_by: Mapped[str | None]  # owner | auto
    scheduled_for: Mapped[datetime | None]
    exported_at: Mapped[datetime | None]
    upload_handle: Mapped[str | None]  # encrypted; lets an interrupted upload resume instead of duplicating
    external_id: Mapped[str | None]
    url: Mapped[str | None]
    live_at: Mapped[datetime | None]
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"))
    rewrites: Mapped[int] = mapped_column(default=0)  # automatic rewrites since the owner last touched it
    failed_from: Mapped[str | None]
    tries: Mapped[int] = mapped_column(default=0)
    retry_after: Mapped[datetime | None]
    error: Mapped[str] = mapped_column(default="")
    created_at: Mapped[datetime] = mapped_column(default=now)
    decided_at: Mapped[datetime | None]


class Event(Base):
    """Audit log: every state change, decision, failure and publish."""

    __tablename__ = "events"
    id: Mapped[int] = mapped_column(primary_key=True)
    video_id: Mapped[int | None] = mapped_column(ForeignKey("videos.id"), index=True)
    kind: Mapped[str] = mapped_column(index=True)
    message: Mapped[str]
    at: Mapped[datetime] = mapped_column(default=now, index=True)


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)
    maker: Mapped[str]
    facts: Mapped[list[Any]]  # [{"text", "url"}] from the maker's own specification
    link: Mapped[str]
    tracking_id: Mapped[str] = mapped_column(unique=True)
    category: Mapped[str] = mapped_column(default="")
    commission_percent: Mapped[float] = mapped_column(default=0.0)
    price_band: Mapped[str] = mapped_column(default="")  # low | mid | high, never an exact price
    usefulness: Mapped[int] = mapped_column(default=3)
    reviews_checked: Mapped[bool] = mapped_column(default=False)
    complaints: Mapped[list[Any]] = mapped_column(default=list)
    can_film: Mapped[bool] = mapped_column(default=False)
    footage: Mapped[str] = mapped_column(default="")
    score: Mapped[float] = mapped_column(default=0.0)


class Metric(Base):
    __tablename__ = "metrics"
    video_id: Mapped[int] = mapped_column(ForeignKey("videos.id"), primary_key=True)
    day: Mapped[date] = mapped_column(primary_key=True)
    views: Mapped[int] = mapped_column(default=0)
    likes: Mapped[int] = mapped_column(default=0)
    comments: Mapped[int] = mapped_column(default=0)
    follows: Mapped[int] = mapped_column(default=0)
    retention: Mapped[float | None]  # average percentage viewed


class Sale(Base):
    __tablename__ = "sales"
    key: Mapped[str] = mapped_column(primary_key=True)
    tracking_id: Mapped[str] = mapped_column(index=True)
    day: Mapped[date]
    clicks: Mapped[int] = mapped_column(default=0)
    items: Mapped[int] = mapped_column(default=0)
    revenue: Mapped[float] = mapped_column(default=0.0)
    commission: Mapped[float] = mapped_column(default=0.0)


class Account(Base):
    __tablename__ = "accounts"
    provider: Mapped[str] = mapped_column(primary_key=True)
    external_id: Mapped[str]
    name: Mapped[str]
    access_token: Mapped[str]  # encrypted
    refresh_token: Mapped[str | None]  # encrypted
    expires_at: Mapped[datetime | None]


class ApiCall(Base):
    __tablename__ = "api_calls"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider: Mapped[str] = mapped_column(index=True)
    operation: Mapped[str]
    units: Mapped[int] = mapped_column(default=0)
    status: Mapped[int] = mapped_column(default=0)
    at: Mapped[datetime] = mapped_column(default=now, index=True)


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[str]


@lru_cache
def engine() -> Engine:
    url = secret("DATABASE_URL")
    if url:
        eng = create_engine(url, pool_pre_ping=True)
    else:
        eng = create_engine(f"sqlite:///{(data_dir() / 'aimos.db').as_posix()}", connect_args={"timeout": 30})

        @event.listens_for(eng, "connect")
        def _pragmas(conn, _):
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(eng)
    return eng


@contextmanager
def session() -> Iterator[Session]:
    with Session(engine(), expire_on_commit=False) as s, s.begin():
        yield s


def log(s: Session, kind: str, message: str, video_id: int | None = None) -> None:
    from .vault import redact

    s.add(Event(kind=kind, message=redact(message)[:2000], video_id=video_id))


def get_setting(s: Session, key: str, default: str = "") -> str:
    row = s.get(Setting, key)
    return row.value if row else default


def set_setting(s: Session, key: str, value: str) -> None:
    s.merge(Setting(key=key, value=value))


def move(s: Session, video: Video, expected: str | list[str], to: str, message: str = "", **changes: Any) -> bool:
    """Change state only if nobody else already did. This is what makes every step safe to run twice."""
    allowed = [expected] if isinstance(expected, str) else expected
    values = {"state": to, "tries": 0, "retry_after": None, "error": "", **changes}
    result = s.execute(update(Video).where(Video.id == video.id, Video.state.in_(allowed)).values(**values))
    if result.rowcount != 1:
        return False
    s.expire(video)
    log(s, to, message or f"moved to {to}", video.id)
    return True
