"""Niche Scout: measures demand with the free YouTube Data API. It learns from numbers, never copies videos."""

from datetime import timedelta
from statistics import median

import yaml
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .accounts import call
from .config import ROOT, config, require
from .db import Video, log, now
from .pipeline import add_topic

NICHES = {
    "why machines are built that way": "why machines are designed this way engineering",
    "how car parts work": "how car parts work explained",
    "engineering failures": "engineering failure explained",
    "manufacturing processes": "how it is made manufacturing process",
    "physics of everyday objects": "physics of everyday objects explained",
    "tools and workshop tips": "mechanical engineering workshop tools",
}
API = "https://www.googleapis.com/youtube/v3"
SMALL_CHANNEL = 10_000


def measure(query: str) -> dict:
    """Views and channel sizes of popular recent Shorts for one search. Costs 102 of 10,000 free units a day."""
    key = require("YOUTUBE_API_KEY", "It is free; see docs/SETUP.md, step 3.")
    after = (now() - timedelta(days=90)).strftime("%Y-%m-%dT%H:%M:%SZ")
    head = {"X-Goog-Api-Key": key}
    found = call("youtube", "search.list", "GET", f"{API}/search", 100, headers=head, params={
        "part": "snippet", "q": query, "type": "video", "videoDuration": "short", "order": "viewCount", "publishedAfter": after, "maxResults": 50, "relevanceLanguage": "en"}).json()["items"]
    if not found:
        return {"query": query, "videos": 0, "score": 0.0, "checked_at": now().isoformat()}
    ids = [i["id"]["videoId"] for i in found]
    owners = {i["id"]["videoId"]: i["snippet"]["channelId"] for i in found}
    views = {i["id"]: int(i["statistics"].get("viewCount", 0)) for i in call("youtube", "videos.list", "GET", f"{API}/videos", 1, headers=head, params={"part": "statistics", "id": ",".join(ids)}).json()["items"]}
    sizes = {i["id"]: int(i["statistics"].get("subscriberCount", 0)) for i in call("youtube", "channels.list", "GET", f"{API}/channels", 1, headers=head, params={"part": "statistics", "id": ",".join(sorted(set(owners.values())))}).json()["items"]}
    small = [v for v in views if sizes.get(owners[v], 0) < SMALL_CHANNEL]
    middle = median(views.values()) if views else 0
    small_share = len(small) / len(views) if views else 0
    crowding = 1 - len(set(owners.values())) / len(owners)  # a few channels taking every result is a bad sign
    demand = min(middle / 500_000, 1)
    return {"query": query, "videos": len(views), "median_views": int(middle), "small_channel_share": round(small_share, 2),
            "crowding": round(crowding, 2), "score": round(100 * (0.5 * demand + 0.35 * small_share + 0.15 * (1 - crowding)), 1),
            "examples": [f"https://youtu.be/{v}" for v in sorted(views, key=views.get, reverse=True)[:3]], "checked_at": now().isoformat()}


def compare_niches() -> list[dict]:
    return sorted(({"niche": name, **measure(query)} for name, query in NICHES.items()), key=lambda r: -r["score"])


def fill_queue(s: Session) -> int:
    """Top the topic queue up from topics.yaml."""
    waiting = s.scalar(select(func.count()).select_from(Video).where(Video.channel == "youtube", Video.state == "idea"))
    added = 0
    for topic in yaml.safe_load((ROOT / "topics.yaml").read_text(encoding="utf-8")):
        if waiting + added >= config().topic_queue_size:
            break
        added += add_topic(s, topic) is not None
    return added


def score_topics(s: Session, limit: int = 10) -> list[Video]:
    """Give the next unscored topics a demand score. The evidence is saved with each topic."""
    rows = list(s.scalars(select(Video).where(Video.channel == "youtube", Video.state == "idea", Video.score == 0).order_by(Video.id).limit(limit)))
    for v in rows:
        v.evidence = measure(v.topic)
        v.score = v.evidence["score"]
        log(s, "scout", f"demand score {v.score}", v.id)
    return rows
