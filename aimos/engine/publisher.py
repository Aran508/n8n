"""Publisher: posting slots, manual export, and official-API uploads that can never post the same video twice."""

import re
import shutil
from datetime import datetime, time, timedelta
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .accounts import ApiError, account, call, graph, token
from .config import ROOT, SetupNeeded, config, video_dir
from .db import Video, get_setting, log, move, now, session
from .producer import content_hash
from .schema import ScriptDoc
from .vault import decrypt, encrypt
from .writer import NotReady

LEAD = timedelta(minutes=90)
MISSED = timedelta(hours=1)
CHUNK = 8 * 1024 * 1024
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def slots(s: Session, video: Video, days: int = 60):
    cfg = config()
    today = now().astimezone(cfg.tz).date()
    if video.kind == "long":
        day, clock = cfg.youtube.long_video.split()
        times, weekday = [clock], DAYS.index(day.lower())
    else:
        times = cfg.stages[int(get_setting(s, "stage", "1"))] if video.channel == "youtube" else cfg.instagram.slots
        weekday = None
    for offset in range(days):
        date = today + timedelta(days=offset)
        if weekday is None or date.weekday() == weekday:
            for clock in sorted(times):
                yield datetime.combine(date, time.fromisoformat(clock), cfg.tz)


def next_slot(s: Session, video: Video) -> datetime:
    taken = set(s.scalars(select(Video.scheduled_for).where(Video.channel == video.channel, Video.scheduled_for.is_not(None))))
    return next(t for t in slots(s, video) if t > now() + LEAD and t not in taken)


def schedule(s: Session, video: Video) -> None:
    """approved -> scheduled"""
    at = next_slot(s, video)
    move(s, video, "approved", "scheduled", f"scheduled for {at:%a %d %b %H:%M}", scheduled_for=at, exported_at=None)


def needs_manual_posting(video: Video) -> bool:
    cfg = config()
    return cfg.dry_run or (video.channel == "youtube" and not cfg.youtube.audit_passed)


def verified(video: Video) -> tuple[ScriptDoc, Path]:
    """Refuse to post anything that differs from what was approved."""
    doc = ScriptDoc.model_validate(video.script)
    folder = video_dir(video.id)
    if not video.approved_hash or content_hash(folder, doc) != video.approved_hash:
        raise RuntimeError("The video changed after it was approved, so it was not posted. Run: aimos fix ID to redo it.")
    return doc, folder


def caption(doc: ScriptDoc) -> str:
    return f"{doc.description}\n\n{' '.join('#' + re.sub(r'[^0-9A-Za-z_]', '', h) for h in doc.hashtags)}"


def export(video: Video) -> Path:
    """Everything needed to post by hand, in one folder."""
    doc, folder = verified(video)
    at = video.scheduled_for.astimezone(config().tz)
    slug = re.sub(r"[^a-z0-9]+", "-", doc.title.lower()).strip("-")[:50]
    out = ROOT / "export" / f"{at:%Y-%m-%d}" / f"{at:%H%M}-{video.id}-{slug}"
    out.mkdir(parents=True, exist_ok=True)
    for name in ("final.mp4", "cover.jpg", "captions.srt"):
        shutil.copyfile(folder / name, out / name)
    disclosure = "Turn ON Instagram's AI label" if video.channel == "instagram" else "Altered content: Yes (AI voice)"
    (out / "details.txt").write_text(
        f"POST AT: {at:%A %d %B %Y, %H:%M} ({config().timezone})\n\nTITLE\n{doc.title}\n\nDESCRIPTION\n{caption(doc)}\n\n"
        f"DISCLOSURE\n{disclosure}\nMade for kids: No\n\nWHEN IT IS LIVE\naimos live {video.id} <link>\n", encoding="utf-8")
    with session() as s:
        row = s.get(Video, video.id)
        row.exported_at = now()
        log(s, "export", str(out), video.id)
    return out


def _remember(video_id: int, **values) -> None:
    """Saved immediately in its own transaction, so a crash one line later cannot lose it."""
    with session() as s:
        row = s.get(Video, video_id)
        for key, value in values.items():
            setattr(row, key, value)


def upload_youtube(video: Video) -> str:
    """Resumable upload. Private until its slot, when YouTube itself publishes it, even if this PC is off."""
    doc, folder = verified(video)
    path = folder / "final.mp4"
    size = path.stat().st_size
    auth = {"Authorization": f"Bearer {token('youtube')}"}
    if video.upload_handle:
        target = decrypt(video.upload_handle)
        try:
            r = call("youtube", "upload status", "PUT", target, ok=(200, 201, 308), headers={**auth, "Content-Range": f"bytes */{size}"})
        except ApiError as e:
            if e.status in (404, 410):
                raise SetupNeeded("An earlier upload was interrupted and YouTube no longer remembers it. Look in YouTube Studio: if the "
                                  f"video is there, run: aimos live {video.id} LINK. If not, run: aimos retry {video.id} --fresh") from None
            raise
    else:
        status = {"selfDeclaredMadeForKids": False, "containsSyntheticMedia": True, "privacyStatus": "private",
                  "publishAt": video.scheduled_for.strftime("%Y-%m-%dT%H:%M:%SZ")}
        r = call("youtube", "videos.insert", "POST", "https://www.googleapis.com/upload/youtube/v3/videos", config().youtube.upload_units,
                 params={"uploadType": "resumable", "part": "snippet,status"},
                 headers={**auth, "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(size)},
                 json={"snippet": {"title": doc.title, "description": caption(doc), "tags": doc.hashtags, "categoryId": "28"}, "status": status})
        target = r.headers["location"]
        _remember(video.id, upload_handle=encrypt(target))
        r = None
    with path.open("rb") as f:
        while r is None or r.status_code == 308:
            start = int(r.headers["range"].rsplit("-", 1)[1]) + 1 if r is not None and "range" in r.headers else 0
            f.seek(start)
            part = f.read(CHUNK)
            r = call("youtube", "upload part", "PUT", target, ok=(200, 201, 308), timeout=600, content=part,
                     headers={**auth, "Content-Range": f"bytes {start}-{start + len(part) - 1}/{size}"})
    external = r.json()["id"]
    _remember(video.id, external_id=external, url=f"https://youtu.be/{external}")
    return external


def youtube_is_live(video: Video) -> bool:
    items = call("youtube", "videos.list", "GET", "https://www.googleapis.com/youtube/v3/videos", 1, params={"part": "status", "id": video.external_id},
                 headers={"Authorization": f"Bearer {token('youtube')}"}).json()["items"]
    if not items:
        raise SetupNeeded(f"YouTube no longer has video {video.external_id}. Check YouTube Studio for a removal notice.")
    return items[0]["status"]["privacyStatus"] == "public"


def publish_instagram(video: Video) -> tuple[str, str]:
    doc, folder = verified(video)
    path = folder / "final.mp4"
    me = account("instagram").external_id
    auth = {"Authorization": f"Bearer {token('instagram')}"}
    text = caption(doc)

    def newest(limit: int = 15) -> list[dict]:
        return call("instagram", "media list", "GET", f"{graph()}/{me}/media", params={"fields": "id,caption,permalink", "limit": limit}, headers=auth).json()["data"]

    container = decrypt(video.upload_handle) if video.upload_handle else None
    state = None
    if container:
        state = call("instagram", "container status", "GET", f"{graph()}/{container}", params={"fields": "status_code"}, headers=auth).json()["status_code"]
        if state == "PUBLISHED":  # posted, but the reply was lost
            match = next((m for m in newest() if m.get("caption") == text), None)
            if not match:
                raise SetupNeeded(f"Instagram says this Reel is posted. Find it in the app, then run: aimos live {video.id} LINK")
            return match["id"], match["permalink"]
        if state in ("ERROR", "EXPIRED"):
            _remember(video.id, upload_handle=None)
            container = None
    if not container:
        limit = call("instagram", "posting limit", "GET", f"{graph()}/{me}/content_publishing_limit", params={"fields": "quota_usage,config"}, headers=auth).json()["data"][0]
        if limit["quota_usage"] >= limit["config"]["quota_total"]:
            raise RuntimeError("Instagram's daily posting limit is reached")
        made = call("instagram", "create container", "POST", f"{graph()}/{me}/media", headers=auth, data={
            "media_type": "REELS", "upload_type": "resumable", "caption": text, "is_ai_generated": "true", "share_to_feed": "true"}).json()
        container = made["id"]
        target = made.get("uri") or f"https://rupload.facebook.com/ig-api-upload/{config().instagram.graph_version}/{container}"
        call("instagram", "upload", "POST", target, timeout=900, content=path.read_bytes(),
             headers={"Authorization": f"OAuth {token('instagram')}", "offset": "0", "file_size": str(path.stat().st_size)})
        # Saved only after the upload finished: a half-sent container is simply abandoned, never published.
        _remember(video.id, upload_handle=encrypt(container))
        state = call("instagram", "container status", "GET", f"{graph()}/{container}", params={"fields": "status_code"}, headers=auth).json()["status_code"]
    if state != "FINISHED":
        raise NotReady("Instagram is still processing the video")
    post = call("instagram", "publish", "POST", f"{graph()}/{me}/media_publish", data={"creation_id": container}, headers=auth).json()["id"]
    link = call("instagram", "permalink", "GET", f"{graph()}/{post}", params={"fields": "permalink"}, headers=auth).json()["permalink"]
    return post, link


def mark_live(video_id: int, url: str, external_id: str | None = None) -> bool:
    if not re.match(r"https://(www\.)?(youtu\.be|youtube\.com|instagram\.com)/\S+$", url):
        raise ValueError("That does not look like a YouTube or Instagram link.")
    if not external_id and (found := re.search(r"(?:youtu\.be/|shorts/|v=)([\w-]{11})", url)):
        external_id = found[1]
    with session() as s:
        video = s.get(Video, video_id)
        return bool(video) and move(s, video, ["scheduled", "approved"], "live", f"live at {url}", url=url,
                                    external_id=external_id or video.external_id, live_at=now(), upload_handle=None)


def step(video: Video, say) -> None:
    """scheduled -> live. ``say`` sends a message to the owner."""
    with session() as s:
        if get_setting(s, "paused") == "1":
            raise NotReady("posting is paused")
        ig_ready = get_setting(s, "ig_label_confirmed") == "1"
        if not video.external_id and not video.upload_handle and not video.exported_at and video.scheduled_for < now() - MISSED:
            # The PC was off at posting time: take the next free slot instead of posting at a random hour.
            fresh = s.get(Video, video.id)
            fresh.scheduled_for = next_slot(s, fresh)
            log(s, "reschedule", "missed its slot; moved to the next one", video.id)
            return  # returning, not raising: raising here would undo the change
    if needs_manual_posting(video):
        if not video.exported_at:
            folder = export(video)
            say(f"Ready to post by hand at {video.scheduled_for.astimezone(config().tz):%a %H:%M}:\n{folder}\nThen send: /live {video.id} LINK")
        raise NotReady("waiting for you to post it")
    if video.exported_at:
        # You were already asked to post this one by hand. Uploading it now could put it online twice.
        raise NotReady(f"waiting for: aimos live {video.id} LINK")
    if video.channel == "youtube":
        if not video.external_id:
            upload_youtube(video)
            say(f"Uploaded and scheduled on YouTube: {ScriptDoc.model_validate(video.script).title}")
            return
        if now() < video.scheduled_for + timedelta(minutes=5):
            raise NotReady("waiting for its slot")
        if youtube_is_live(video):
            mark_live(video.id, video.url, video.external_id)
            say(f"Live: {video.url}")
        elif now() > video.scheduled_for + MISSED:
            raise SetupNeeded("YouTube kept this video private. That is what happens until Google approves the API project (audit). "
                              "Set youtube.audit_passed to false in config.yaml and make it public in YouTube Studio.")
        else:
            raise NotReady("not public yet")
        return
    if not ig_ready:
        raise SetupNeeded("Turn on the AI-generated label on your Instagram profile, then send /label_on")
    if now() < video.scheduled_for:
        raise NotReady("waiting for its slot")
    post, link = publish_instagram(video)
    mark_live(video.id, link, post)
    say(f"Live: {link}")
