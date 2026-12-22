"""Quality Gate. Plain rules, no AI, so it gives the same answer every time and cannot be talked round."""

import re
from collections import Counter
from math import sqrt
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .checker import send_back
from .db import Product, Video, move
from .producer import AFFILIATE_LABELS, content_hash, ffmpeg, loudness, run
from .schema import ScriptDoc, weak_drawings

LENGTH = {"short": (30, 60), "reel": (30, 60), "long": (480, 600)}
MAX_SIMILARITY = 0.55

ADVICE = {
    "health": r"\b(cures?|heals?|diagnos\w+|symptoms?|dosage|medicines?|supplements?|weight loss|treats? (?:your|the) (?:pain|disease))\b",
    "legal": r"\b(sue|lawsuit|legal advice|lawyer|your rights under)\b",
    "finance": r"\b(invest(?:ing|ment)?s?|stocks?|crypto|bitcoin|mutual funds?|trading|returns? on|get rich|passive income)\b",
    "political": r"\b(vote|election|politician|prime minister|president|political party|bjp|congress party)\b",
}
OWNED_CHARACTERS = r"\b(roblox|minecraft|pokemon|pikachu|marvel|avengers|spider-?man|batman|superman|iron man|hulk|naruto|goku|vegeta|dragon ball|mickey|disney|pixar|transformers|optimus|lightning mcqueen|harry potter|star wars|mario|sonic)\b"
USED_IT = r"\b(?:i|i've|i have|we|we've)\s+(?:\w+\s+){0,2}?(?:used?|using|tried|bought|tested|own|owned|felt|wear|worn|love|loved|recommend)\b|\bmy (?:favou?rite|own|personal|experience)\b|\bworks for me\b"
PRICE = r"(?:₹|\brs\.?|\binr|\$|€|£|\busd)\s?\d|\b\d[\d,]*\s?(?:rupees|dollars|euros)\b|\bpercent off\b|% off"
FAKE_PROOF = r"\b(?:customers? (?:say|love)|five[- ]stars?|\d(?:\.\d)? stars?|guaranteed|100 ?%|number one|best (?:in|on) the)\b"


def _vector(text: str) -> Counter:
    words = re.findall(r"[a-z']+", text.lower())
    return Counter(zip(words, words[1:], strict=False))


def similarity(a: str, b: str) -> float:
    """Cosine similarity of word pairs: 0 is unrelated, 1 is identical."""
    va, vb = _vector(a), _vector(b)
    dot = sum(n * vb[k] for k, n in va.items())
    size = sqrt(sum(n * n for n in va.values())) * sqrt(sum(n * n for n in vb.values()))
    return dot / size if size else 0.0


def check_script(doc: ScriptDoc, kind: str, note: str, earlier: list[dict], product: Product | None = None) -> list[str]:
    """Everything that can be judged before spending time on a render."""
    fails = []
    everything = " ".join([doc.title, doc.narration, doc.on_screen_text, doc.description, " ".join(doc.hashtags)])
    if not note.strip():
        fails.append("no engineer's note")
    shape = [s.visual.type for s in doc.scenes]
    for i, old in enumerate(earlier):
        other = ScriptDoc.model_validate(old)
        score = similarity(doc.narration, other.narration)
        if score > MAX_SIMILARITY:
            fails.append(f"script is {score:.0%} similar to “{other.title}”")
        if i < 5 and other.structure == doc.structure and [s.visual.type for s in other.scenes] == shape:
            fails.append(f"same story structure and scene order as “{other.title}”")
    for topic, pattern in ADVICE.items():
        if hit := re.search(pattern, everything, re.I):
            fails.append(f"{topic} advice is not allowed: “{hit[0]}”")
    if hit := re.search(OWNED_CHARACTERS, everything, re.I):
        fails.append(f"mentions someone else's character or brand world: “{hit[0]}”")
    if kind != "long" and not 60 <= doc.word_count <= 160:
        fails.append(f"{doc.word_count} words; aim for 75 to 140")
    if long_word := next((w for w in doc.narration.split() if len(w) > 22), None):
        fails.append(f"caption word too long for the safe area: “{long_word}”")
    fails += weak_drawings(doc)
    presenter_scenes = shape.count("presenter")
    if kind != "reel" and (presenter_scenes or "footage" in shape):
        fails.append("presenter and footage scenes belong in Reels only")
    if kind == "reel":
        if hit := re.search(USED_IT, everything, re.I):
            fails.append(f"the AI presenter implies personal experience: “{hit[0]}”")
        if hit := re.search(PRICE, everything, re.I):
            fails.append(f"shows a fixed price: “{hit[0]}”")
        if hit := re.search(FAKE_PROOF, everything, re.I):
            fails.append(f"unsupported praise or review: “{hit[0]}”")
        if not doc.description.lower().startswith("affiliate | ai presenter"):
            fails.append("caption must start with “Affiliate | AI presenter”")
        if shape[0] != "presenter" or shape[-1] != "presenter" or "footage" not in shape:
            fails.append("a Reel opens and closes with the presenter and shows real footage in the middle")
        if product is None:
            fails.append("no product fact sheet")
        else:
            if not product.footage or not Path(product.footage).exists():
                fails.append("no footage of the real product, filmed by you")
            if not product.reviews_checked:
                fails.append("you have not checked this product's reviews")
    return fails


def check_file(path: Path, kind: str, labels: list[str]) -> tuple[list[str], dict]:
    fails = []
    done = run([ffmpeg(), "-hide_banner", "-i", str(path), "-vf", "blackdetect=d=0.7:pix_th=0.02,freezedetect=n=0.0003:d=6",
                "-an", "-f", "null", "-"]).stderr
    h, m, sec = re.search(r"Duration: (\d+):(\d+):([\d.]+)", done).groups()
    seconds = int(h) * 3600 + int(m) * 60 + float(sec)
    size = re.search(r"Video: h264.*?(\d{3,4})x(\d{3,4})", done)
    low, high = LENGTH[kind]
    if not low <= seconds <= high:
        fails.append(f"{seconds:.0f} seconds long; must be {low} to {high}")
    want = ("1920", "1080") if kind == "long" else ("1080", "1920")
    if not size or size.groups() != want:
        fails.append("wrong picture size")
    if "black_start" in done:
        fails.append("contains a black gap")
    if "freeze_start" in done:
        fails.append("the picture freezes for more than 6 seconds")
    sound = loudness(path)
    if not -16 <= sound["lufs"] <= -12:
        fails.append(f"loudness {sound['lufs']} LUFS; should be near -14")
    if sound["peak_db"] > -0.5:
        fails.append("audio clips")
    if kind == "reel" and labels != AFFILIATE_LABELS:
        fails.append("on-screen “AI presenter” and “Affiliate” labels are missing")
    return fails, {"seconds": round(seconds, 1), **sound}


def earlier_scripts(s: Session, video: Video) -> list[dict]:
    rows = select(Video.script).where(Video.id != video.id, Video.script.is_not(None), Video.state.not_in(["rejected", "failed"]))
    return list(s.scalars(rows.order_by(Video.id.desc()).limit(60)))


def run_gate(s: Session, video: Video, folder: Path, labels: list[str]) -> list[str]:
    """produced -> gate_passed, or back to the writer with reasons."""
    doc = ScriptDoc.model_validate(video.script)
    product = s.get(Product, video.product_id) if video.product_id else None
    fails = check_script(doc, video.kind, video.note, earlier_scripts(s, video), product)
    if not video.sources:
        fails.append("no saved sources")
    if video.kind == "reel" and len(video.sources) and product and not product.facts:
        fails.append("product fact sheet is empty")
    file_fails, facts = check_file(folder / "final.mp4", video.kind, labels)
    fails += file_fails
    report = {"passed": not fails, "reasons": fails, **facts}
    if fails:
        send_back(s, video, "Quality gate failed: " + "; ".join(fails), gate=report)
    else:
        move(s, video, "produced", "gate_passed", "passed every check", gate=report, content_hash=content_hash(folder, doc),
             review_sent_at=None)
    return fails
