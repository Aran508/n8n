"""The 30-day 3D plan: three knockout cups with all 16 fighters, and a friendly country battle in every group of four videos."""

import json
from datetime import UTC, datetime
from pathlib import Path

import httpx
import numpy as np

from . import duel, producer, story
from .config import ROOT

LOG = ROOT / "published" / "log.json"
VIDEOS, HOURS_APART = 60, 3
LAST_DUEL = 4  # stories replace the duels after this one
UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos"
WEAPONS = {
    "Blaze": "Fire Sword", "Drip": "Ice Spear", "Moss": "Mushroom Club", "Volt": "Lightning Bolt", "Kicko": "Football Flail", "Glitz": "Star Wand",
    "Sensei": "Golden Staff", "Dusty": "Lasso", "Rusto": "Saw Arm", "Hexa": "Magic Orb", "Goop": "Acid Flask", "Nibbles": "Blood Scythe",
    "Boo": "Fish Bone", "Zorp": "Alien Claw", "Sneak": "Ninja Blade", "Wrappy": "Golden Sickle",
}
ARENAS = {"lava": ("Lava Pit", "🌋"), "ice": ("Ice Cave", "🧊"), "swamp": ("Toxic Swamp", "☣️"), "neon": ("Neon City", "🌃")}
ROUNDS = ["Round 1"] * 8 + ["Quarter-final"] * 4 + ["Semi-final"] * 2 + ["Grand Final"]
FLAGS = {
    "India": "🇮🇳", "USA": "🇺🇸", "Brazil": "🇧🇷", "Argentina": "🇦🇷", "Japan": "🇯🇵", "France": "🇫🇷", "Italy": "🇮🇹", "Ireland": "🇮🇪", "Spain": "🇪🇸",
    "Netherlands": "🇳🇱", "Sweden": "🇸🇪", "Denmark": "🇩🇰", "Nigeria": "🇳🇬", "Jamaica": "🇯🇲", "Germany": "🇩🇪", "Indonesia": "🇮🇩", "Colombia": "🇨🇴", "Finland": "🇫🇮",
}
# friendly match-ups only: no pairs that are in a conflict
COUNTRY_PAIRS = [
    ("India", "USA"), ("Brazil", "Argentina"), ("France", "Italy"), ("India", "Japan"), ("USA", "Ireland"), ("Spain", "Netherlands"), ("Sweden", "Denmark"), ("Nigeria", "Jamaica"),
    ("Germany", "Brazil"), ("India", "Indonesia"), ("Argentina", "France"), ("USA", "Nigeria"), ("Colombia", "Argentina"), ("Finland", "Sweden"), ("India", "Brazil"),
]


def everything() -> list[dict]:
    """The posting log: duels and stories, oldest first."""
    return json.loads(LOG.read_text(encoding="utf-8")) if LOG.exists() else []


def posted() -> list[dict]:
    """Only the duels."""
    return [d for d in everything() if d.get("kind") != "story"]


def _pair(cup: int, match: int, done: list[dict]) -> list[str] | None:
    """Who meets in a cup match: the shuffled line-up first, then the real winners in order."""
    order = [list(WEAPONS)[i] for i in np.random.default_rng(100 + cup).permutation(16)]
    players = order + [d["winner"] for d in done if d.get("cup") == cup]
    pair = players[2 * match : 2 * match + 2]
    return pair if len(pair) == 2 else None


def upcoming() -> dict | None:
    """The next video, or None when all 60 are posted."""
    done = posted()
    number = len(done)
    if number >= VIDEOS:
        return None
    arena = list(ARENAS)[number % 4 if number % 8 < 4 else 3 - number % 4]
    if number % 4 == 1:
        return {"number": number + 1, "round": "Countries", "names": list(COUNTRY_PAIRS[number // 4]), "arena": arena}
    cup, match = divmod(number - (number + 2) // 4, 15)
    return {"number": number + 1, "round": ROUNDS[match], "cup": cup + 1, "match": match, "names": _pair(cup + 1, match, done), "arena": arena}


def words(plan: dict) -> dict:
    """Title, description, opening line and tags. Nothing here gives away the winner."""
    (a, b), (place, sign), stage = plan["names"], ARENAS[plan["arena"]], plan["round"]
    if stage == "Countries":
        title = f"{a} vs {b} {FLAGS[a]}{FLAGS[b]} Pick your side! | 3D Weapon Duel"
        text, opening = f"{a} or {b}? Comment your country and it could fight next! A friendly battle, just for fun.", f"{a} or {b}?"
    else:
        title = {"Round 1": f"{WEAPONS[a]} vs {WEAPONS[b]}! {a} or {b}? {sign}", "Quarter-final": f"{a} vs {b}: only one reaches the semi-final {sign}",
                 "Semi-final": f"{a} vs {b}: one hit from the GRAND FINAL {sign}", "Grand Final": f"GRAND FINAL: {a} vs {b} for the cup 🏆"}[stage] + f" | Cup {plan['cup']}"
        text = f"{stage} of Cup {plan['cup']} in the {place}: {a} with the {WEAPONS[a]} against {b} with the {WEAPONS[b]}. Who did you pick?"
        opening = f"{a} or {b}?" if stage == "Round 1" else f"{stage}! {a} or {b}?"
    text += "\n\nReal physics simulation. We simulate many duels and show one with its real result; only the big hits are slowed down."
    return {"title": title, "description": f"{text}\nDuel {plan['number']}\n\n#shorts #weaponduel #simulation #3danimation #battle", "opening": opening}


def teaser(plan: dict, winner: str) -> str:
    """The last line of the video: a reason to come back."""
    if plan["number"] >= LAST_DUEL:
        return "New scary stories next!"
    if plan["round"] == "Countries":
        return "Which country is next?"
    if plan["round"] == "Grand Final":
        return f"{winner} takes the cup!"
    following = _pair(plan["cup"], plan["match"] + 1, [*posted(), {"cup": plan["cup"], "winner": winner}])
    return f"Next: {following[0]} vs {following[1]}!" if following else "Who is next?"


def too_soon() -> bool:
    done = everything()
    return bool(done) and (datetime.now(UTC) - datetime.fromisoformat(done[-1]["posted_at"])).total_seconds() < HOURS_APART * 3600


def record(facts: dict, video_id: str) -> None:
    done = posted()
    if facts["number"] != len(done) + 1:
        raise ValueError("This video is already in the posting log, or it is not the next one.")
    keep = {k: facts[k] for k in ("number", "round", "cup", "match", "names", "arena", "title", "winner", "seed") if k in facts}
    _log({**keep, "video_id": video_id})


def _log(entry: dict) -> None:
    done = [*everything(), {**entry, "posted_at": datetime.now(UTC).isoformat(timespec="seconds")}]
    LOG.write_text(json.dumps(done, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def upload_request(video: Path, title: str, description: str, tags: list[str]) -> dict:
    snippet = {"title": title, "description": description, "tags": tags, "categoryId": "24", "defaultLanguage": "en", "defaultAudioLanguage": "en"}
    return {
        "method": "POST", "url": UPLOAD, "querystring": {"uploadType": "resumable", "part": "snippet,status"},
        "headers": {"Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(video.stat().st_size)},
        "body": json.dumps({"snippet": snippet, "status": {"privacyStatus": "public"}}, ensure_ascii=False),
    }


def told(slug: str, title: str) -> bool:
    return any(d.get("slug") == slug or d["title"] == title for d in everything())


def prepare_story(script: Path, out: Path) -> dict:
    """Make a story video, a picture sheet to check, and the upload request to send."""
    data = json.loads(script.read_text(encoding="utf-8"))
    if told(script.stem, data["title"]):
        raise ValueError("This story was already posted.")
    if len(data["title"]) > 100:
        raise ValueError("The title is longer than 100 characters.")
    facts = {"kind": "story", "slug": script.stem, **story.build(script, out)}
    (out / "details.json").write_text(json.dumps(facts, indent=1, ensure_ascii=False), encoding="utf-8")
    video = out / "final.mp4"
    step = facts["seconds"] / 24
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-i", str(video), "-vf", f"fps=1/{step:.3f},scale=240:-1,tile=8x3", "-frames:v", "1", "-update", "1", str(out / "sheet.png")])
    (out / "request.json").write_text(json.dumps(upload_request(video, data["title"], data["description"], data["tags"]), indent=1, ensure_ascii=False), encoding="utf-8")
    return facts


def prepare(out: Path) -> dict | None:
    """Make the next video, a picture sheet to check, and the upload request to send."""
    plan = upcoming()
    if plan is None:
        return None
    text = words(plan)
    made = duel.build(1_000_000 + plan["number"] * 1000, plan["names"], out, plan["arena"], text["opening"], lambda winner: teaser(plan, winner))
    facts = {**plan, **text, **made}
    (out / "details.json").write_text(json.dumps(facts, indent=1, ensure_ascii=False), encoding="utf-8")
    video = out / "final.mp4"
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-i", str(video), "-vf", "fps=1/1.9,scale=270:-1,tile=8x2", "-frames:v", "1", "-update", "1", str(out / "sheet.png")])
    request = upload_request(video, facts["title"], facts["description"], ["weapon duel", "3d animation", "simulation", "battle", *plan["names"]])
    (out / "request.json").write_text(json.dumps(request, indent=1, ensure_ascii=False), encoding="utf-8")
    return facts


def send(out: Path, url: str) -> dict:
    """Send the video to an upload address that YouTube opened, then write it in the posting log."""
    if not url.startswith(UPLOAD + "?"):
        raise ValueError("That is not a YouTube upload address.")
    facts = json.loads((out / "details.json").read_text(encoding="utf-8"))
    is_story = facts.get("kind") == "story"
    plan = None if is_story else upcoming()
    due = not told(facts["slug"], facts["title"]) if is_story else plan is not None and plan["number"] == facts["number"]
    if not due or too_soon():
        raise ValueError("This video is not due: it was already posted, or the last post was too recent.")
    reply = httpx.put(url, content=(out / "final.mp4").read_bytes(), headers={"Content-Type": "video/mp4"}, timeout=300)
    reply.raise_for_status()
    video = reply.json()
    if is_story:
        _log({k: facts[k] for k in ("kind", "slug", "title", "seconds")} | {"video_id": video["id"]})
    else:
        record(facts, video["id"])
    return {"link": f"https://www.youtube.com/shorts/{video['id']}", "title": video["snippet"]["title"], **video["status"]}
