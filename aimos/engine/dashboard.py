"""The dashboard: one private page served from this PC only. No hosting, no extra packages."""

import json
import re
import secrets
from datetime import timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from sqlalchemy import func, select

from . import analyst, pipeline, publisher, voice, writer
from .accounts import quota_used
from .config import SetupNeeded, config, secret, video_dir
from .db import Account, Event, Product, Sale, Video, get_setting, log, now, session, set_setting
from .evidence import site
from .schema import ScriptDoc

PORT = 8770
PAGE = Path(__file__).parent / "web" / "index.html"
MEDIA = {"final.mp4": "video/mp4", "cover.jpg": "image/jpeg"}
AGENTS = [  # name, what it does, states it works on, history entries it leaves
    ("Niche Scout", "Finds and scores topics", ["idea"], ["idea", "scout"]),
    ("Product Scout", "Ranks product fact sheets", [], ["products"]),
    ("Script Writer", "Turns your note into a script", ["noted"], ["scripted"]),
    ("Fact Checker", "Finds every quote on its source page", ["scripted"], ["fact_checked"]),
    ("Producer", "Voice, animation and sound", ["fact_checked"], ["produced"]),
    ("Quality Gate", "Checks rules, loudness and disclosure", ["produced"], ["gate_passed"]),
    ("Publisher", "Schedules and posts approved videos", ["approved", "scheduled"], ["scheduled", "export", "live", "reschedule"]),
    ("Analyst", "Collects numbers and suggests changes", ["live"], ["measured", "sales"]),
]


def _iso(value) -> str | None:
    return value.astimezone(config().tz).isoformat() if value else None


def _video(v: Video, metric=None) -> dict:
    doc = ScriptDoc.model_validate(v.script) if v.script else None
    folder = video_dir(v.id)
    return {
        "id": v.id, "channel": v.channel, "kind": v.kind, "topic": v.topic, "title": doc.title if doc else v.topic, "state": v.state,
        "score": v.score, "note": v.note, "fix_request": v.fix_request, "error": v.error, "duration": v.duration, "url": v.url,
        "version": v.content_hash, "scheduled_for": _iso(v.scheduled_for), "live_at": _iso(v.live_at), "exported": bool(v.exported_at),
        "has_video": (folder / "final.mp4").exists(), "views": metric.views if metric else None, "retention": metric.retention if metric else None,
    }


def state() -> dict:
    with session() as s:
        numbers = analyst.latest_metrics(s)
        working = s.scalars(select(Video).where(Video.state.in_([*pipeline.ACTIVE, "failed"])).order_by(Video.id)).all()
        ideas = s.scalars(select(Video).where(Video.state == "idea").order_by(Video.score.desc(), Video.id).limit(60)).all()
        done = s.scalars(select(Video).where(Video.state.in_(["live", "measured"])).order_by(Video.live_at.desc()).limit(200)).all()
        counts = dict(s.execute(select(Video.state, func.count()).group_by(Video.state)).all())
        money = s.execute(select(func.sum(Sale.clicks), func.sum(Sale.items), func.sum(Sale.commission))).one()
        by_tag = {r[0]: r[1:] for r in s.execute(select(Sale.tracking_id, func.sum(Sale.clicks), func.sum(Sale.items), func.sum(Sale.commission)).group_by(Sale.tracking_id))}
        last = dict(s.execute(select(Event.kind, func.max(Event.at)).group_by(Event.kind)).all())
        week = dict(s.execute(select(Event.kind, func.count()).where(Event.at > now() - timedelta(days=7)).group_by(Event.kind)).all())
        problems = {x.state for x in working if x.error}
        agents = []
        for name, job, states, kinds in AGENTS:
            seen = [last[k] for k in kinds if last.get(k)]
            agents.append({"name": name, "job": job, "queue": sum(counts.get(x, 0) for x in states if x != "live"), "done_week": sum(week.get(k, 0) for k in kinds),
                           "last": _iso(max(seen)) if seen else None, "problem": bool(problems & set(states))})
        try:
            voice_name = voice.engine_name()
        except SetupNeeded:
            voice_name = None
        accounts = {a.provider: a.name for a in s.scalars(select(Account))}
        rate, decisions = pipeline.rejection_rate(s, "youtube")
        return {
            "now": _iso(now()), "timezone": config().timezone, "counts": counts,
            "working": [_video(v) for v in working], "ideas": [_video(v) for v in ideas], "done": [_video(v, numbers.get(v.id)) for v in done],
            "agents": agents, "report": analyst.report(s),
            "totals": {"views": sum(m.views for m in numbers.values()), "follows": sum(m.follows for m in numbers.values()),
                       "clicks": money[0] or 0, "items": money[1] or 0, "commission": round(money[2] or 0, 2), "rejected": rate, "decisions": decisions},
            "products": [{"name": p.name, "score": p.score, "link": p.link, "tracking_id": p.tracking_id, "footage": bool(p.footage and Path(p.footage).exists()),
                          "clicks": (by_tag.get(p.tracking_id) or (0, 0, 0))[0], "items": (by_tag.get(p.tracking_id) or (0, 0, 0))[1],
                          "commission": round((by_tag.get(p.tracking_id) or (0, 0, 0))[2], 2)} for p in s.scalars(select(Product).order_by(Product.score.desc()))],
            "events": [{"at": _iso(e.at), "kind": e.kind, "message": e.message[:300], "video": e.video_id} for e in s.scalars(select(Event).order_by(Event.id.desc()).limit(60))],
            "settings": {
                "paused": get_setting(s, "paused") == "1", "dry_run": config().dry_run, "stage": int(get_setting(s, "stage", "1")),
                "stages": {str(k): v for k, v in config().stages.items()}, "writer": config().writer, "model": config().ollama.model if config().writer == "ollama" else None,
                "voice": voice_name, "telegram": bool(secret("TELEGRAM_BOT_TOKEN") and secret("TELEGRAM_CHAT_ID")), "accounts": accounts,
                "label_on": get_setting(s, "ig_label_confirmed") == "1", "audit_passed": config().youtube.audit_passed,
                "quota_used": quota_used(), "quota": config().youtube.daily_quota_units,
            },
        }


def detail(video_id: int) -> dict:
    with session() as s:
        v = _find(s, video_id)
        doc = ScriptDoc.model_validate(v.script) if v.script else None
        return {**_video(v), "narration": doc.narration if doc else "", "caption": publisher.caption(doc) if doc else "", "original_point": doc.original_point if doc else "",
                "sources": [{**x, "site": site(x["url"])} for x in v.sources], "gate": v.gate,
                "history": [{"at": _iso(e.at), "kind": e.kind, "message": e.message[:300]} for e in pipeline.history(s, v.id, 40)]}


def _find(s, video_id) -> Video:
    video = s.get(Video, int(video_id))
    if not video:
        raise ValueError("That video does not exist.")
    return video


def act(name: str, data: dict) -> str:
    """Every change the page can make. The same functions as Telegram and the command line."""
    text = str(data.get("text", "")).strip()[:1800]
    if name == "live":
        if not publisher.mark_live(int(data["id"]), text):
            raise ValueError("That video is not waiting to be posted.")
        return "Marked as live"
    with session() as s:
        if name == "pause":
            pipeline.pause(s, bool(data["on"]), "from the dashboard")
            return "All posting has stopped" if data["on"] else "Posting is on again"
        if name == "stage":
            if int(data["stage"]) not in config().stages:
                raise ValueError("There is no such stage.")
            set_setting(s, "stage", str(int(data["stage"])))
            log(s, "setting", f"owner chose stage {int(data['stage'])}")
            return f"Stage {int(data['stage'])} chosen"
        if name == "label_on":
            set_setting(s, "ig_label_confirmed", "1")
            log(s, "setting", "owner confirmed Instagram AI profile label")
            return "Confirmed"
        if name == "topic":
            if len(text) < 8:
                raise ValueError("Write the topic as a full question.")
            if not pipeline.add_topic(s, text):
                raise ValueError("That topic is already queued or made.")
            return "Topic added"
        video = _find(s, data["id"])
        if name == "note":
            ok, said = writer.save_note(s, video, text), "Note saved. The script comes next"
        elif name == "approve":
            if not video.content_hash or data.get("version") != video.content_hash:
                raise ValueError("This video changed while the page was open. Watch the new version first.")
            ok, said = pipeline.approve(s, video), "Approved"
        elif name == "reject":
            ok, said = pipeline.reject(s, video, text), "Rejected"
        elif name == "fix":
            if not text:
                raise ValueError("Say what should change.")
            ok, said = pipeline.fix(s, video, text), "Sent back to be redone"
        elif name == "retry":
            ok, said = pipeline.retry(s, video), "Trying again"
        else:
            raise ValueError("Unknown action.")
        if not ok:
            raise ValueError(f"Nothing changed: this video is now {video.state.replace('_', ' ')}.")
        return said


def server(port: int = PORT) -> tuple[ThreadingHTTPServer, str]:
    """Returns the server and the private link that signs this browser in."""
    key = secrets.token_urlsafe(24)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_):
            pass

        def _send(self, status: int, body: bytes = b"", kind: str = "application/json", **headers) -> None:
            self.send_response(status)
            for k, v in {"Content-Type": kind, "Content-Length": str(len(body)), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                         "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", **{k.replace("_", "-"): v for k, v in headers.items()}}.items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, status: int, value) -> None:
            self._send(status, json.dumps(value).encode())

        def _allowed(self) -> bool:
            # The host check stops a web page elsewhere from reaching this server under its own name.
            if self.headers.get("Host") not in (f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"):
                return False
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get("aimos")
            return bool(cookie) and secrets.compare_digest(cookie.value, key)

        def do_GET(self):
            url = urlsplit(self.path)
            given = parse_qs(url.query).get("key", [""])[0]
            if url.path == "/" and given and secrets.compare_digest(given.encode(), key.encode()):
                return self._send(303, Location="/", Set_Cookie=f"aimos={key}; HttpOnly; SameSite=Strict; Path=/")
            if not self._allowed():
                return self._send(403, b"Open the dashboard with the link shown in the AIMOS window.", "text/plain")
            try:
                if url.path == "/":
                    return self._send(200, PAGE.read_bytes(), "text/html; charset=utf-8", Content_Security_Policy=
                                      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
                if url.path == "/api/state":
                    return self._json(200, state())
                if m := re.fullmatch(r"/api/video/(\d+)", url.path):
                    return self._json(200, detail(int(m[1])))
                if (m := re.fullmatch(r"/media/(\d+)/([a-z.0-9]+)", url.path)) and m[2] in MEDIA:
                    return self._media(video_dir(int(m[1])) / m[2], MEDIA[m[2]])
            except ValueError as e:
                return self._json(404, {"error": str(e)})
            except (BrokenPipeError, ConnectionResetError):
                return None
            self._json(404, {"error": "Not found"})

        def _media(self, path: Path, kind: str) -> None:
            if not path.exists():
                return self._json(404, {"error": "Not rendered yet"})
            size = path.stat().st_size
            start, end, status, extra = 0, size - 1, 200, {}
            if m := re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", "")):
                start, end = int(m[1]), min(int(m[2] or size - 1), size - 1)
                if start > end:
                    return self._send(416, Content_Range=f"bytes */{size}")
                end = min(end, start + 4 * 1024 * 1024 - 1)  # the browser asks again for the rest
                status, extra = 206, {"Content_Range": f"bytes {start}-{end}/{size}"}
            with path.open("rb") as f:
                f.seek(start)
                self._send(status, f.read(end - start + 1), kind, Accept_Ranges="bytes", **extra)

        def do_POST(self):
            try:
                size = int(self.headers.get("Content-Length", 0))
            except ValueError:
                size = -1
            # The custom header cannot be sent by another website without permission this server never gives.
            if not self._allowed() or self.headers.get("X-Aimos") != "1" or not 0 <= size <= 20_000:
                self.close_connection = True
                return self._json(403, {"error": "Not allowed. Reopen the dashboard from the AIMOS window."})
            body = self.rfile.read(size)
            try:
                self._json(200, {"message": act(self.path.removeprefix("/api/"), json.loads(body or b"{}"))})
            except (ValueError, KeyError, TypeError, AttributeError) as e:
                self._json(400, {"error": str(e) if type(e) is ValueError else "That request was incomplete."})

    http = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    http.daemon_threads = True
    return http, f"http://127.0.0.1:{http.server_port}/?key={key}"
