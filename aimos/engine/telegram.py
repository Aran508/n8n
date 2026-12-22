"""Approval from your phone. The bot obeys one chat only: yours."""

import json
import time

import httpx

from . import analyst, pipeline, publisher, writer
from .config import require, secret, video_dir
from .db import Video, get_setting, log, session, set_setting
from .evidence import site
from .schema import ScriptDoc
from .vault import redact

HELP = """What I understand:
/status  what is in progress
/note ID text  your engineer's note
/live ID link  I posted it by hand
/fix ID text  redo a video
/report  this week's numbers
/pause  stop all posting now
/resume  start posting again
/label_on  Instagram's AI profile label is on
Or just reply to one of my questions."""


class Bot:
    def __init__(self, token: str, chat_id: str, http: httpx.Client | None = None):
        self.base = f"https://api.telegram.org/bot{token}"
        self.chat = str(chat_id)
        self.http = http or httpx.Client()

    @classmethod
    def from_env(cls) -> "Bot":
        return cls(require("TELEGRAM_BOT_TOKEN", "Talk to @BotFather in Telegram and send /newbot (free)."),
                   require("TELEGRAM_CHAT_ID", "Send your bot any message, then run: aimos telegram-id"))

    def api(self, method: str, wait: float = 60, files=None, **data):
        kw = {"data": data, "files": files} if files else {"json": data}
        try:
            r = self.http.post(f"{self.base}/{method}", timeout=wait, **kw)
            body = r.json()
        except (httpx.HTTPError, ValueError) as e:
            raise RuntimeError(redact(f"Telegram {method}: {type(e).__name__} {e}")) from None
        if not body.get("ok"):
            raise RuntimeError(f"Telegram {method}: {body.get('description')}")
        return body["result"]

    def say(self, text: str, **extra):
        for i in range(0, len(text), 4000):
            sent = self.api("sendMessage", chat_id=self.chat, text=text[i : i + 4000], **extra)
        return sent

    def ask_note(self, video: Video) -> None:
        self.say(f"Topic #{video.id}: {video.topic}\n\nReply with one sentence: what would an engineer notice here that most people miss?",
                 reply_markup={"force_reply": True, "input_field_placeholder": "Your engineering point"})

    def send_review(self, video: Video) -> bool:
        doc = ScriptDoc.model_validate(video.script)
        facts = "\n".join(f"• {c.text}\n   " + ", ".join(sorted({site(x["url"]) for x in video.sources if x["claim"] == c.text})) for c in doc.claims)
        head = f"#{video.id} {doc.title}\n{video.kind}, {video.duration:.0f} s\n\n{publisher.caption(doc)}"[:1000]
        self.say(f"Sources for #{video.id}\n{facts}\n\nYour note: {video.note}", link_preview_options={"is_disabled": True})
        buttons = [[{"text": label, "callback_data": f"{action}:{video.id}:{video.content_hash[:12]}"} for label, action in
                    (("Approve", "approve"), ("Fix", "fix"), ("Reject", "reject"))]]
        path = video_dir(video.id) / "final.mp4"
        if path.stat().st_size > 49_000_000:  # Telegram's limit for bots
            self.say(f"{head}\n\nToo big for Telegram. Watch it on your PC:\n{path}", reply_markup={"inline_keyboard": buttons})
            return True
        with path.open("rb") as f:
            self.api("sendVideo", wait=600, files={"video": f}, chat_id=self.chat, caption=head, supports_streaming="true",
                     reply_markup=json.dumps({"inline_keyboard": buttons}))
        return True

    # --- incoming -----------------------------------------------------------

    def handle(self, update: dict) -> None:
        query = update.get("callback_query")
        message = (query or {}).get("message") or update.get("message") or {}
        if str((message.get("chat") or {}).get("id")) != self.chat:
            return
        try:
            reply = self._button(query["data"]) if query else self._text(message)
        except (ValueError, LookupError) as e:
            reply = str(e).strip("'\"")
        if query:
            self.api("answerCallbackQuery", callback_query_id=query["id"])
        if reply:
            self.say(reply)

    def _button(self, data: str) -> str | None:
        action, video_id, version = data.split(":")
        with session() as s:
            video = _find(s, video_id)
            if (video.content_hash or "")[:12] != version:
                return f"That was an older version of #{video.id}. Use the newest message."
            if action == "approve":
                return f"Approved #{video.id}." if pipeline.approve(s, video) else f"#{video.id} is already {video.state}."
            if action == "reject":
                return f"Rejected #{video.id}." if pipeline.reject(s, video) else f"#{video.id} is already {video.state}."
        self.say(f"Fix #{video_id}: what should change?", reply_markup={"force_reply": True})
        return None

    def _text(self, message: dict) -> str:
        text = (message.get("text") or "").strip()
        asked = ((message.get("reply_to_message") or {}).get("text") or "").split(":")[0]
        if asked.startswith("Topic #"):
            text = f"/note {asked[7:]} {text}"
        elif asked.startswith("Fix #"):
            text = f"/fix {asked[5:]} {text}"
        command, _, rest = text.partition(" ")
        with session() as s:
            match command:
                case "/status":
                    return pipeline_status(s)
                case "/report":
                    return analyst.report(s)
                case "/pause" | "/resume":
                    pipeline.pause(s, command == "/pause", "from Telegram")
                    return "All posting has stopped. Videos already scheduled inside YouTube must be stopped in YouTube Studio." if command == "/pause" else "Posting is on again."
                case "/label_on":
                    set_setting(s, "ig_label_confirmed", "1")
                    log(s, "setting", "owner confirmed Instagram AI profile label")
                    return "Thank you. Reels can be posted now."
                case "/note" | "/fix":
                    video_id, _, words = rest.partition(" ")
                    video = _find(s, video_id)
                    if not words.strip():
                        return f"Please add the text after {command} {video.id}."
                    done = writer.save_note(s, video, words) if command == "/note" else pipeline.fix(s, video, words)
                    return f"Got it. #{video.id} is being {'written' if command == '/note' else 'redone'}." if done else f"#{video.id} is already {video.state}."
        if command == "/live":
            video_id, _, url = rest.partition(" ")
            return "Marked as live." if publisher.mark_live(int(video_id) if video_id.isdigit() else 0, url.strip()) else "I could not find that scheduled video."
        return HELP

    def listen(self, stop) -> None:
        while not stop.is_set():
            try:
                with session() as s:
                    offset = int(get_setting(s, "telegram_offset", "0"))
                for update in self.api("getUpdates", wait=40, offset=offset, timeout=25, allowed_updates=["message", "callback_query"]):
                    # Saved first: a message that crashes the bot must not be read again forever.
                    with session() as s:
                        set_setting(s, "telegram_offset", str(update["update_id"] + 1))
                    self.handle(update)
            except Exception as e:
                print(f"Telegram: {e}")
                stop.wait(15)


def _find(s, video_id: str) -> Video:
    video = s.get(Video, int(video_id)) if video_id.strip().isdigit() else None
    if not video:
        raise LookupError(f"I do not know video {video_id or '(no number)'}.")
    return video


def pipeline_status(s) -> str:
    from sqlalchemy import func, select

    counts = dict(s.execute(select(Video.state, func.count()).group_by(Video.state)).all())
    lines = [f"{state.replace('_', ' ')}: {counts[state]}" for state in ["idea", *pipeline.ACTIVE, "live", "measured", "rejected", "failed"] if state in counts]
    waiting = s.scalars(select(Video).where(Video.error != "").order_by(Video.id).limit(8)).all()
    lines += [f"\n#{v.id} ({v.state}): {v.error[:200]}" for v in waiting]
    if get_setting(s, "paused") == "1":
        lines.insert(0, "POSTING IS PAUSED\n")
    return "\n".join(lines) or "Nothing queued yet. Add a topic with: aimos add-topic"


def show_chat_ids() -> None:
    token = require("TELEGRAM_BOT_TOKEN", "Talk to @BotFather in Telegram and send /newbot (free).")
    print("Send your bot any message now. Waiting up to one minute...")
    bot = Bot(token, secret("TELEGRAM_CHAT_ID") or "0")
    end = time.monotonic() + 60
    while time.monotonic() < end:
        chats = {(m["chat"]["id"], m["chat"].get("first_name", "")) for u in bot.api("getUpdates", wait=30, timeout=10) if (m := u.get("message"))}
        if chats:
            for chat_id, name in chats:
                print(f"TELEGRAM_CHAT_ID={chat_id}   ({name})")
            return
    print("No message arrived.")
