"""Analyst: daily numbers, sales import, and a weekly one-page report. All arithmetic, no guessing."""

import csv
import re
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .accounts import account, call, graph, token
from .config import config
from .db import Metric, Product, Sale, Video, get_setting, log, move, now, session
from .schema import ScriptDoc


def _save(video_id: int, **values) -> None:
    with session() as s:
        s.merge(Metric(video_id=video_id, day=now().astimezone(config().tz).date(), **values))
        video = s.get(Video, video_id)
        if video.live_at < now() - timedelta(days=2):
            move(s, video, "live", "measured", "first numbers saved")


def collect_youtube(videos: list[Video]) -> int:
    auth = {"Authorization": f"Bearer {token('youtube')}"}
    by_id = {v.external_id: v for v in videos if v.external_id}
    ids = list(by_id)
    for i in range(0, len(ids), 50):
        part = ids[i : i + 50]
        stats = call("youtube", "videos.list", "GET", "https://www.googleapis.com/youtube/v3/videos", 1, params={"part": "statistics", "id": ",".join(part)}, headers=auth).json()["items"]
        first = min(by_id[x].live_at for x in part).date()
        deep = call("youtube", "analytics", "GET", "https://youtubeanalytics.googleapis.com/v2/reports", headers=auth, params={
            "ids": "channel==MINE", "startDate": first.isoformat(), "endDate": now().date().isoformat(), "dimensions": "video",
            "metrics": "averageViewPercentage,subscribersGained", "filters": f"video=={','.join(part)}"}).json()
        detail = {row[0]: row[1:] for row in deep.get("rows", [])}
        for item in stats:
            st = item["statistics"]
            retention, follows = detail.get(item["id"], (None, 0))
            _save(by_id[item["id"]].id, views=int(st.get("viewCount", 0)), likes=int(st.get("likeCount", 0)), comments=int(st.get("commentCount", 0)),
                  retention=retention, follows=int(follows))
    return len(ids)


def collect_instagram(videos: list[Video]) -> int:
    account("instagram")
    auth = {"Authorization": f"Bearer {token('instagram')}"}
    done = 0
    for v in videos:
        if not v.external_id:
            continue
        data = call("instagram", "insights", "GET", f"{graph()}/{v.external_id}/insights", headers=auth,
                    params={"metric": "views,likes,comments,ig_reels_avg_watch_time"}).json()["data"]
        m = {x["name"]: x["values"][0]["value"] for x in data}
        watched = m.get("ig_reels_avg_watch_time")
        _save(v.id, views=m.get("views", 0), likes=m.get("likes", 0), comments=m.get("comments", 0),
              retention=round(watched / 10 / v.duration, 1) if watched and v.duration else None)
        done += 1
    return done


def collect() -> dict[str, int | str]:
    out: dict[str, int | str] = {}
    with session() as s:
        live = list(s.scalars(select(Video).where(Video.state.in_(["live", "measured"]))))
    for channel, collector in (("youtube", collect_youtube), ("instagram", collect_instagram)):
        mine = [v for v in live if v.channel == channel and v.external_id]
        if not mine:
            continue
        try:
            out[channel] = collector(mine)
        except Exception as e:  # one platform being down must not hide the other
            out[channel] = str(e)
            with session() as s:
                log(s, "problem", f"{channel} numbers: {e}")
    return out


COLUMNS = {
    "tracking_id": ("tracking id", "tracking", "tag"), "day": ("date", "date shipped", "day"), "clicks": ("clicks",),
    "items": ("items shipped", "items ordered", "items", "shipped items"), "revenue": ("revenue", "items shipped revenue", "price"),
    "commission": ("total earnings", "earnings", "ad fees", "advertising fees", "commission", "bounties"),
}


def _number(text: str) -> float:
    return float(re.sub(r"[^\d.-]", "", text or "") or 0)


def _day(text: str) -> date:
    for form in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y", "%B %d, %Y"):
        try:
            return datetime.strptime(text.strip()[:18], form).date()
        except ValueError:
            continue
    raise ValueError(f"I cannot read the date {text!r}. Use YYYY-MM-DD.")


def import_sales(s: Session, path: Path) -> int:
    """Import a sales report. Importing the same report again replaces its days instead of double counting."""
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        return 0
    headers = {h.strip().lower(): h for h in rows[0] if h}
    use = {field: next((headers[n] for n in names if n in headers), None) for field, names in COLUMNS.items()}
    if missing := [k for k in ("tracking_id", "day") if not use[k]]:
        raise ValueError(f"The file needs these columns: {', '.join(missing)}. It has: {', '.join(headers)}")
    totals: dict[tuple[str, date], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for row in rows:
        key = (row[use["tracking_id"]].strip(), _day(row[use["day"]]))
        for field in ("clicks", "items", "revenue", "commission"):
            totals[key][field] += _number(row[use[field]]) if use[field] else 0
    for (tracking, day), t in totals.items():
        s.merge(Sale(key=f"{tracking}|{day}", tracking_id=tracking, day=day, clicks=int(t["clicks"]), items=int(t["items"]),
                     revenue=round(t["revenue"], 2), commission=round(t["commission"], 2)))
    log(s, "sales", f"imported {len(totals)} daily totals from {path.name}")
    return len(totals)


def latest_metrics(s: Session) -> dict[int, Metric]:
    newest = select(Metric.video_id, func.max(Metric.day).label("day")).group_by(Metric.video_id).subquery()
    return {m.video_id: m for m in s.scalars(select(Metric).join(newest, (Metric.video_id == newest.c.video_id) & (Metric.day == newest.c.day)))}


def _mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def best_times(s: Session, channel: str = "youtube") -> list[tuple[str, float, int]]:
    """Average views by posting time. Only times with at least three videos count."""
    numbers = latest_metrics(s)
    by_time = defaultdict(list)
    for v in s.scalars(select(Video).where(Video.channel == channel, Video.kind != "long", Video.scheduled_for.is_not(None), Video.live_at < now() - timedelta(days=2))):
        if v.id in numbers:
            by_time[f"{v.scheduled_for.astimezone(config().tz):%H:%M}"].append(numbers[v.id].views)
    return sorted(((t, _mean(x), len(x)) for t, x in by_time.items() if len(x) >= 3), key=lambda r: -r[1])


def report(s: Session) -> str:
    from .pipeline import rejection_rate

    week = now() - timedelta(days=7)
    numbers = latest_metrics(s)
    videos = list(s.scalars(select(Video).where(Video.live_at.is_not(None))))
    shorts = [v for v in videos if v.channel == "youtube" and v.kind == "short"]
    measured = [v for v in shorts if v.id in numbers]
    new = [v for v in videos if v.live_at >= week]
    retention = _mean([numbers[v.id].retention for v in measured if numbers[v.id].retention is not None])
    rate, decisions = rejection_rate(s, "youtube")
    lines = [f"Week to {now().astimezone(config().tz):%d %b %Y}", f"New videos live: {len(new)}",
             f"Total views on all videos: {sum(m.views for m in numbers.values()):,}"]
    lines.append(f"Average YouTube retention: {retention:.0f}%" if retention is not None else "Retention: no data yet")
    lines.append(f"Rejected by you: {rate:.0%} of {decisions}")
    sold = s.execute(select(Product.name, func.sum(Sale.clicks), func.sum(Sale.items), func.sum(Sale.commission)).join(Product, Product.tracking_id == Sale.tracking_id)
                     .where(Sale.day >= week.date()).group_by(Product.name).order_by(func.sum(Sale.commission).desc())).all()
    lines += [f"Sales: {name}: {clicks} clicks, {items} items, ₹{money:,.0f}" for name, clicks, items, money in sold]
    ranked = sorted(measured, key=lambda v: -numbers[v.id].views)
    if ranked:
        lines.append(f"Best Short: {ScriptDoc.model_validate(ranked[0].script).title} ({numbers[ranked[0].id].views:,} views)")

    ideas = []
    if len(shorts) >= 90 and measured and max(numbers[v.id].views for v in measured) < 10_000:
        ideas.append("STOP AND RETHINK: 90 Shorts are live and none has passed 10,000 views. Change the niche or format, not the volume.")
    by_structure = defaultdict(list)
    for v in measured:
        if numbers[v.id].retention is not None:
            by_structure[v.script["structure"]].append(numbers[v.id].retention)
    ready = sorted(((k, _mean(x)) for k, x in by_structure.items() if len(x) >= 3), key=lambda r: -r[1])
    if len(ready) >= 2:
        ideas.append(f"Use “{ready[0][0].replace('_', ' ')}” stories more ({ready[0][1]:.0f}% retention) and “{ready[-1][0].replace('_', ' ')}” less ({ready[-1][1]:.0f}%).")
    first = min((v.live_at for v in shorts), default=None)
    times = best_times(s)
    if first and first < now() - timedelta(days=30) and len(times) >= 2:
        ideas.append(f"Post more at {times[0][0]} ({times[0][1]:,.0f} average views) and drop {times[-1][0]} ({times[-1][1]:,.0f}).")
    stage = int(get_setting(s, "stage", "1"))
    if retention is not None and len(measured) >= 20 and stage < max(config().stages):
        if retention > 70 and rate < 0.2:
            ideas.append(f"You qualify for stage {stage + 1} ({len(config().stages[stage + 1])} a day). You decide: aimos stage {stage + 1}")
        elif retention < 50:
            ideas.append("Retention is under 50%. Shorten scene 1 and get to the wrong guess faster.")
    if ranked and len(ranked) >= 5:
        ideas.append(f"Turn the best Short into this week's long video: aimos long {ranked[0].id}")
    lines.append("\nChanges to try:" if ideas else "\nNot enough data yet to suggest changes. Keep posting.")
    lines += [f"{i}. {x}" for i, x in enumerate(ideas[:3], 1)]
    return "\n".join(lines)
