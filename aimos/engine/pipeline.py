"""The orchestrator: ordinary code that moves each video one state at a time. No AI makes these decisions."""

import re
from datetime import timedelta
from pathlib import Path

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import checker, gate, producer, publisher, writer
from .accounts import QuotaReached
from .config import SetupNeeded, config, video_dir
from .db import Event, Product, Video, get_setting, log, move, now, session, set_setting
from .schema import ScriptDoc
from .writer import NotReady

ACTIVE = ["noted", "scripted", "fact_checked", "produced", "gate_passed", "approved", "scheduled"]
MAX_TRIES = 4
AUTO_AFTER = timedelta(days=60)
AUTO_MIN_DECISIONS = 30


def topic_key(topic: str) -> str:
    small = {"a", "an", "the", "why", "how", "do", "does", "is", "are", "have", "has", "of", "in", "on", "to", "for", "your"}
    return " ".join(sorted({w.rstrip("s") for w in re.findall(r"[a-z0-9]+", topic.lower()) if w not in small}))


def add_topic(s: Session, topic: str, channel: str = "youtube", kind: str = "short", product_id: int | None = None,
              score: float = 0.0, evidence: dict | None = None) -> Video | None:
    """None means this topic was already queued or made."""
    key = f"{kind if kind == 'long' else ''}{topic_key(topic)}"
    if not key or s.scalar(select(Video.id).where(Video.channel == channel, Video.topic_key == key)):
        return None
    video = Video(channel=channel, kind=kind, topic=topic.strip(), topic_key=key, product_id=product_id, score=score, evidence=evidence or {})
    s.add(video)
    s.flush()
    log(s, "idea", topic, video.id)
    return video


def rejection_rate(s: Session, channel: str, days: int = 60) -> tuple[float, int]:
    since = now() - timedelta(days=days)
    done = select(func.count()).select_from(Video).where(Video.channel == channel, Video.decided_at >= since, Video.approved_by.is_distinct_from("auto"))
    total = s.scalar(done)
    rejected = s.scalar(done.where(Video.state == "rejected"))
    return (rejected / total if total else 0.0), total


def may_auto_approve(s: Session, video: Video) -> bool:
    """YouTube only, only if you switched it on, and only after 60 days live with under 5% rejections."""
    if video.channel != "youtube" or config().youtube.approval_mode != "exceptions_only":
        return False
    first = s.scalar(select(func.min(Video.live_at)).where(Video.channel == "youtube"))
    rate, decisions = rejection_rate(s, "youtube")
    return bool(first and first <= now() - AUTO_AFTER and decisions >= AUTO_MIN_DECISIONS and rate < 0.05)


def approve(s: Session, video: Video, by: str = "owner") -> bool:
    return move(s, video, "gate_passed", "approved", f"approved by {by}", approved_hash=video.content_hash, approved_by=by, decided_at=now())


def reject(s: Session, video: Video, reason: str = "") -> bool:
    return move(s, video, ["idea", "noted", "scripted", "fact_checked", "produced", "gate_passed", "approved"], "rejected",
                f"rejected by owner. {reason}".strip(), decided_at=now())


def fix(s: Session, video: Video, text: str) -> bool:
    """Your own change request: starts a new version and needs a new approval."""
    if video.external_id or video.upload_handle:
        raise ValueError("This video is already uploading or uploaded. Change it on the platform instead.")
    return move(s, video, ["scripted", "fact_checked", "produced", "gate_passed", "approved", "scheduled", "failed"], "noted", f"fix: {text}",
                fix_request=text[:1800], rewrites=0, approved_hash=None, scheduled_for=None, exported_at=None, review_sent_at=None)


def retry(s: Session, video: Video, fresh: bool = False) -> bool:
    changes = {"upload_handle": None} if fresh else {}
    return move(s, video, "failed", video.failed_from or "noted", "retrying", rewrites=0, **changes)


def _produce(video: Video) -> None:
    doc = ScriptDoc.model_validate(video.script)
    with session() as s:
        row = s.get(Video, video.id)
        product = s.get(Product, row.product_id) if row.product_id else None
        # Cheap checks first: no point rendering for minutes what the gate would refuse anyway.
        if fails := gate.check_script(doc, row.kind, row.note, gate.earlier_scripts(s, row), product):
            checker.send_back(s, row, "Script refused before rendering: " + "; ".join(fails))
            return
    footage = Path(product.footage) if product else None
    facts = producer.build(doc, video.kind, video_dir(video.id), footage)
    with session() as s:
        row = s.get(Video, video.id)
        # If the script was changed during the render, this output belongs to an old version: drop it.
        if row.script == video.script:
            move(s, row, "fact_checked", "produced", f"rendered with {facts['voice']} voice", duration=facts["duration"])


def advance(video_id: int, say, send_review) -> None:
    """Do the one next step for one video."""
    with session() as s:
        video = s.get(Video, video_id)
        state = video.state
        if state == "noted":
            return writer.write(s, video)
        if state == "scripted":
            return checker.run(s, video)
        if state == "produced":
            labels = producer.AFFILIATE_LABELS if video.kind == "reel" else []
            gate.run_gate(s, video, video_dir(video.id), labels)
            return None
        if state == "gate_passed" and may_auto_approve(s, video):
            approve(s, video, "auto")
            return None
        if state == "approved":
            return publisher.schedule(s, video)
    if state == "fact_checked":
        _produce(video)
    elif state == "gate_passed":
        if video.review_sent_at:
            raise NotReady("waiting for your decision")
        if send_review(video):
            with session() as s:
                s.get(Video, video_id).review_sent_at = now()
    elif state == "scheduled":
        publisher.step(video, say)


def _note_problem(video_id: int, state: str, error: Exception, say) -> None:
    setup = isinstance(error, SetupNeeded | QuotaReached)
    gave_up = False
    with session() as s:
        video = s.get(Video, video_id)
        if video.state != state:
            return
        first_time = video.error != str(error)[:1000]
        video.error = str(error)[:1000]
        if setup:  # only the owner can solve it, so keep waiting instead of giving up
            video.retry_after = now() + timedelta(minutes=30)
        else:
            video.tries += 1
            video.retry_after = now() + timedelta(minutes=2 * 4**video.tries)
            if gave_up := video.tries >= MAX_TRIES:
                if state == "scripted":  # sources stayed unreachable: ask for better ones
                    checker.send_back(s, video, str(error))
                else:
                    move(s, video, state, "failed", str(error), failed_from=state, error=str(error)[:1000])
        log(s, "problem", str(error), video_id)
    if gave_up or (setup and first_time):
        say(f"Video {video_id} needs attention ({state}):\n{error}")


def tick(say, send_review) -> int:
    """One pass over everything that can move. Returns how many steps succeeded."""
    done = 0
    with session() as s:
        ready = select(Video.id, Video.state).where(Video.state.in_(ACTIVE), or_(Video.retry_after.is_(None), Video.retry_after <= now()))
        # Finish what is furthest along first.
        rows = sorted(s.execute(ready).all(), key=lambda r: (-ACTIVE.index(r.state), r.id))
    for video_id, state in rows:
        try:
            advance(video_id, say, send_review)
            done += 1
        except NotReady:
            pass
        except Exception as e:  # one broken video must never stop the others
            _note_problem(video_id, state, e, say)
    return done


def per_day(s: Session) -> int:
    return len(config().stages[int(get_setting(s, "stage", "1"))])


def topics_needing_notes(s: Session) -> list[Video]:
    """Ask for just enough notes to keep two days of videos in progress."""
    out = []
    for channel, daily in (("youtube", per_day(s)), ("instagram", len(config().instagram.slots))):
        busy = s.scalar(select(func.count()).select_from(Video).where(Video.channel == channel, Video.state.in_(ACTIVE)))
        ideas = s.scalars(select(Video).where(Video.channel == channel, Video.state == "idea").order_by(Video.score.desc(), Video.id).limit(max(0, daily * 2 - busy)))
        out += [v for v in ideas if writer.ask_for_note(v)]
    return out


def pause(s: Session, on: bool, why: str = "") -> None:
    set_setting(s, "paused", "1" if on else "0")
    log(s, "pause" if on else "resume", why or ("posting paused" if on else "posting resumed"))


def history(s: Session, video_id: int, limit: int = 20) -> list[Event]:
    return list(s.scalars(select(Event).where(Event.video_id == video_id).order_by(Event.id.desc()).limit(limit)))
