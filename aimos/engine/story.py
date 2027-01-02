"""'In this town' stories: a JSON script with shots becomes a narrated 3D Short with original music and sound effects."""

import json
import re
import subprocess
import wave
from itertools import pairwise
from pathlib import Path

import numpy as np

from . import listen, producer, voice
from .config import ROOT

FPS, RATE = 30, voice.RATE
NARRATOR, SPEED, GAP = "am_fenrir", 1.07, 0.1
DUCK = 0.62  # how far music and effects step back while somebody speaks


MONSTER = {"speed": 1.0, "pitch": 0.82, "breath": 0.12, "echo": 0.3}


DIGITS = "zero one two three four five six seven eight nine".split()


def _say(text: str, monster: bool) -> tuple[np.ndarray, list[float]]:
    """One spoken sentence and the second each word starts. The monster is the same free voice, much lower, with an echo."""
    plain = re.sub(r"\b[A-Z]{2,}\b", lambda m: m[0].lower(), text)
    plain = re.sub(r"\b([1-9])0([1-9])\b", lambda m: f"{DIGITS[int(m[1])]} oh {DIGITS[int(m[2])]}", plain)  # room 404 is "four oh four"
    if voice.engine_name() == "kokoro":
        samples, rate = voice._kokoro().create(plain, voice="am_onyx" if monster else NARRATOR, speed=MONSTER["speed"] if monster else SPEED, lang="en-us")
        said = voice._trim(voice._resample(np.asarray(samples, dtype=np.float32), rate))
    else:
        said = voice._trim(voice.speak(plain))
    said = said / (np.abs(said).max() + 1e-6)
    words = text.split()
    heard = listen.hear(voice._resample(np.pad(said, (0, RATE // 4)), RATE, listen.HEARING)) if listen.ready() else []
    times = listen.starts(words, [voice._word_weight(w) for w in words], heard, len(said) / RATE)
    return (_monster(said), [t / MONSTER["pitch"] for t in times]) if monster else (said.astype(np.float32), times)


def _monster(said: np.ndarray) -> np.ndarray:
    """Deep and strange, but every word must stay easy to understand."""
    said = np.interp(np.arange(0, len(said), MONSTER["pitch"]), np.arange(len(said)), said).astype(np.float32)
    spectrum, f = np.fft.rfft(said), np.fft.rfftfreq(len(said), 1 / RATE)
    said = np.fft.irfft(spectrum * (1 + 1.4 / (1 + ((f - 2600) / 1300) ** 2)), len(said))  # lift the consonants
    level = np.convolve(np.abs(said), np.ones(1200) / 1200, mode="same")
    breath = np.random.default_rng(3).standard_normal(len(said)) * level * MONSTER["breath"]
    dry = np.concatenate([said + np.diff(breath, prepend=0), np.zeros(RATE // 2)])
    said = dry.copy()
    for delay, amount in ((0.09, 0.5), (0.19, 0.4), (0.31, 0.25)):
        k = int(delay * RATE)
        said[k:] += MONSTER["echo"] * amount * dry[:-k]
    return (said / np.abs(said).max()).astype(np.float32)


def plan(story: dict) -> tuple[dict, np.ndarray]:
    """Speak the story, then give every shot its start and end from the real voice."""
    shots, parts, at, words = [dict(s) for s in story["shots"]], [], 0.0, []

    def quiet(seconds):
        nonlocal at
        parts.append(np.zeros(int(seconds * RATE), np.float32))
        at += int(seconds * RATE) / RATE

    i = 0
    while i < len(shots):
        shot = shots[i]
        quiet(shot.get("pause", 0))
        shot["start"] = at
        if not shot.get("say"):
            quiet(shot["hold"])
            i += 1
            continue
        group = [i]  # shots that share a sentence are spoken in one breath
        while not re.search(r"[.!?]$", shots[group[-1]]["say"]):
            group.append(group[-1] + 1)
        tokens = [(w, n) for n in group for w in shots[n]["say"].split()]
        for sentence in voice.sentences(" ".join(w for w, _ in tokens)):
            count, (said, times) = len(sentence.split()), _say(sentence, bool(shot.get("monster")))
            spoken = len(said) / RATE - (0.5 if shot.get("monster") else 0)
            mine, tokens = tokens[:count], tokens[count:]
            for (w, n), a, b in zip(mine, times, [*times[1:], spoken], strict=True):
                t = at + a
                if "start" not in shots[n]:
                    shots[n]["start"] = t - 0.05
                words.append({"text": w, "start": t, "end": at + b, "monster": bool(shot.get("monster")), "shot": n})
            parts.append(said)
            at += len(said) / RATE
            quiet(GAP)
        quiet(shots[group[-1]].get("hold", 0))
        i = group[-1] + 1
    shots[0]["start"] = 0.0
    for a, b in pairwise(shots):
        a["end"] = b["start"]
    shots[-1]["end"] = at
    return {**story, "fps": FPS, "total": int(at * FPS), "shots": shots, "captions": captions(words)}, np.concatenate(parts)


def captions(words: list[dict]) -> list[dict]:
    """Two or three words at a time, never across a sentence or a shot."""
    out, group = [], []

    def close():
        if group:
            shown = [{"text": re.sub(r"[.,\"]", "", w["text"]).upper(), "start": w["start"], "end": w["end"], "hot": w["text"].isupper() and len(w["text"]) > 2} for w in group]
            out.append({"start": group[0]["start"], "end": group[-1]["end"] + 0.12, "words": shown, **({"color": "#ff4040"} if group[0]["monster"] else {})})
            group.clear()

    for w in words:
        if group and (len(group) == 3 or w["shot"] != group[0]["shot"] or len(" ".join(x["text"] for x in group)) + len(w["text"]) > 15):
            close()
        group.append(w)
        if re.search(r"[.!?,]$", w["text"]):
            close()
    close()
    for a, b in pairwise(out):
        a["end"] = min(a["end"], b["start"])
    return out


class Sounds:
    """Every effect is calculated here, so there is nothing to license."""

    def __init__(self, seed: int = 7):
        self.rng = np.random.default_rng(seed)

    def t(self, length):
        return np.arange(int(length * RATE)) / RATE

    def tone(self, freq, length, decay, bend=0.0):
        t = self.t(length)
        return np.sin(2 * np.pi * (freq * t + bend * t * t / 2)) * np.exp(-t * decay)

    def noise(self, length, low=20, high=16000):
        n = int(length * RATE)
        spectrum, f = np.fft.rfft(self.rng.standard_normal(n)), np.fft.rfftfreq(n, 1 / RATE)
        x = np.fft.irfft(spectrum / (1 + (f / high) ** 4) * (f / low) ** 2 / (1 + (f / low) ** 2), n)
        return x / (np.abs(x).max() + 1e-9)

    def make(self, name: str) -> np.ndarray:
        t, tone, noise = self.t, self.tone, self.noise
        if name == "boom":
            return 1.0 * tone(62, 2.2, 1.9, -14) + 0.45 * noise(2.2, 20, 240) * np.exp(-t(2.2) * 2.6) + 0.3 * noise(2.2, 100, 3000) * np.exp(-t(2.2) * 18)
        if name == "hit":
            return 0.8 * tone(95, 0.7, 6, -60) + 0.4 * noise(0.7, 60, 2500) * np.exp(-t(0.7) * 14)
        if name == "heart":
            out = np.zeros(int(2.4 * RATE))
            for at in (0, 0.2, 0.8, 1.0, 1.6, 1.8):
                b = 0.7 * tone(58, 0.25, 15, -60)
                out[int(at * RATE) : int(at * RATE) + len(b)] += b
            return out
        if name in ("growl", "roar"):
            long = 2.4 if name == "roar" else 1.5
            x = t(long)
            f = (52 if name == "roar" else 40) * (1 + 0.25 * np.sin(np.pi * x / long)) + 5 * self.noise(long, 1, 12)
            raw = np.tanh(4 * np.sin(2 * np.pi * np.cumsum(f) / RATE)) * (0.6 + 0.4 * np.sign(np.sin(2 * np.pi * 27 * x)))
            return (0.45 * raw + 0.6 * noise(long, 80, 900) * (0.6 + 0.4 * np.sin(2 * np.pi * 31 * x))) * np.sin(np.pi * x / long) ** 0.6 * (1 if name == "roar" else 0.7)
        if name == "ticks":
            out = np.zeros(int(1.9 * RATE))
            for i in range(15):
                k = int(i * 0.12 * RATE)
                b = 0.4 * tone(2100 if i % 2 else 1500, 0.05, 90) + 0.2 * noise(0.05, 1500) * np.exp(-t(0.05) * 120)
                out[k : k + len(b)] += b
            return out
        if name == "gong":
            return sum(a * tone(f, 2.6, d) for f, a, d in ((110, 0.5, 1.4), (220, 0.3, 1.7), (277, 0.22, 2), (440, 0.15, 2.8), (663, 0.1, 3.6)))
        if name == "glass":
            return sum(0.12 * tone(f, 0.7, 7 + i) for i, f in enumerate((2637, 3951, 5274, 6271, 7902))) + 0.25 * noise(0.7, 3000) * np.exp(-t(0.7) * 14)
        if name == "gulp":
            return 0.5 * np.concatenate([tone(190, 0.14, 12, 1500), np.zeros(RATE // 12), tone(170, 0.14, 12, 1300)])
        if name == "knock":
            return 1.0 * tone(150, 0.22, 26, -200) + 0.6 * tone(430, 0.22, 42) + 0.5 * noise(0.22, 200, 4000) * np.exp(-t(0.22) * 70)
        if name == "breath":
            x = t(2.6)
            return 0.5 * noise(2.6, 250, 1600) * np.sin(np.pi * x / 1.3) ** 2 * (0.75 + 0.25 * np.sin(2 * np.pi * 23 * x))
        if name == "whisper":
            x = t(1.6)
            return 0.35 * noise(1.6, 1500, 6500) * np.abs(np.sin(2 * np.pi * 2.6 * x)) * np.sin(np.pi * x / 1.6)
        if name == "riser":
            x = t(1.6)
            return (x / 1.6) ** 2 * (0.4 * noise(1.6, 400, 7000) + 0.25 * np.sin(2 * np.pi * (110 * x + 170 * x * x)))
        if name == "morph":
            x = t(2.2)
            return 0.55 * np.sin(np.pi * x / 2.2) * np.sin(2 * np.pi * 48 * x + 6 * np.sin(2 * np.pi * 7 * x)) + 0.3 * noise(2.2, 200, 1200) * np.sin(np.pi * x / 2.2) * np.abs(np.sin(2 * np.pi * 9 * x))
        if name == "step":
            return 0.55 * tone(120, 0.1, 40, -400) + 0.35 * noise(0.1, 300, 5000) * np.exp(-t(0.1) * 60)
        if name == "chain":
            out = np.zeros(int(0.8 * RATE))
            for i in range(9):
                k = int((i * 0.06 + 0.02 * self.rng.random()) * RATE)
                b = 0.22 * tone(2300 + 1900 * self.rng.random(), 0.16, 32)
                out[k : k + len(b)] += b
            return out
        if name == "bell":
            return sum(a * tone(f, 4, d) for f, a, d in ((262, 0.5, 0.8), (524, 0.4, 1), (628, 0.3, 1.2), (786, 0.25, 1.5), (1048, 0.2, 2), (1414, 0.12, 3)))
        if name == "blast":
            x = t(2.8)
            return 0.9 * tone(48, 2.8, 1.5) + 0.7 * noise(2.8, 40, 5000) * np.exp(-x * 2.2) + sum(0.12 * tone(f, 2.8, 1.4) for f in (523, 659, 784, 1046))
        if name == "poof":
            return 0.6 * noise(0.8, 300, 6000) * np.exp(-t(0.8) * 6) + 0.25 * tone(900, 0.8, 7, -900)
        if name == "whoosh":
            x = t(0.42)
            return 0.5 * noise(0.42, 500, 5000) * np.sin(np.pi * x / 0.42) ** 2
        if name == "birds":
            out = np.zeros(int(3 * RATE))
            for _ in range(11):
                k = int(self.rng.uniform(0, 2.7) * RATE)
                b = 0.1 * tone(self.rng.uniform(2600, 4200), 0.12, 16, self.rng.uniform(-9000, 9000))
                out[k : k + len(b)] += b
            return out
        if name == "creak":  # wood that bends: slow clicks that turn into a groan
            x = t(1.3)
            f = 38 + 60 * np.sin(np.pi * x / 1.3) ** 2 + 14 * self.noise(1.3, 1, 9)
            clicks = np.maximum(0, np.sin(2 * np.pi * np.cumsum(f) / RATE)) ** 14
            return 0.9 * np.convolve(clicks, 0.05 * tone(620, 0.03, 90) + 0.04 * tone(1150, 0.03, 110), mode="same") * np.sin(np.pi * x / 1.3) ** 0.5
        if name == "sneeze":
            a, b = t(0.3), t(0.4)
            return np.concatenate([0.18 * noise(0.3, 900, 4000) * a / 0.3, 0.9 * noise(0.4, 700, 7000) * np.exp(-b * 13)])
        if name == "rumble":
            x = t(3)
            return (0.8 * noise(3, 22, 120) + 0.4 * noise(3, 100, 700) * np.abs(np.sin(2 * np.pi * 5 * x))) * np.sin(np.pi * x / 3) ** 0.7
        if name == "wave":  # one wave that rolls in, breaks and runs back
            x = t(2.4)
            return 0.75 * noise(2.4, 90, 2600) * np.clip(x / 1.0, 0, 1) ** 2 * np.exp(-np.clip(x - 1.0, 0, None) * 2.2)
        if name == "laugh":  # slow metal laughter
            out = np.zeros(int(1.9 * RATE))
            for i in range(6):
                k, x = int(i * 0.24 * RATE), t(0.2)
                b = np.tanh(3 * np.sin(2 * np.pi * (150 - 9 * i) * x)) * np.sin(np.pi * x / 0.2) + 0.5 * noise(0.2, 400, 2500) * np.sin(np.pi * x / 0.2)
                out[k : k + len(b)] += 0.45 * b
            return out
        if name == "ding":  # the lift has arrived
            return 0.4 * tone(1319, 1.4, 4) + 0.15 * tone(2638, 1.4, 6)
        if name == "sting":
            return sum(0.17 * np.tanh(3 * tone(f, 1.8, 1.8)) for f in (233, 247, 466, 494, 988))
        raise ValueError(f"Unknown sound: {name}")


def score(shots: list[dict], n: int, s: Sounds) -> np.ndarray:
    """The music follows the mood written on each shot: dread, chase, magic, calm or none."""
    out, t = np.zeros(n, np.float32), np.arange(n) / RATE
    levels = {}
    for mood in ("dread", "chase", "magic", "calm"):
        gate = np.zeros(int(n / 480) + 2)
        for q in shots:
            if q.get("music", "dread") == mood:
                gate[int(q["start"] * 100) : int(q["end"] * 100) + 1] = 1
        levels[mood] = np.interp(np.arange(n), np.arange(len(gate)) * 480, np.convolve(gate, np.ones(9) / 9, mode="same"))
    saw = lambda f: sum(np.sin(2 * np.pi * f * k * t + k) / k for k in range(1, 7))  # noqa: E731
    drone = 0.13 * (saw(36.7) + saw(36.95) + 0.6 * saw(55.1)) * (0.75 + 0.25 * np.sin(2 * np.pi * 0.23 * t)) + 0.035 * (np.sin(2 * np.pi * 587 * t) + np.sin(2 * np.pi * 622 * t)) * np.sin(2 * np.pi * 0.17 * t) ** 2
    out += drone * np.clip(levels["dread"] + 0.6 * levels["chase"], 0, 1)
    out += sum(0.05 * np.sin(2 * np.pi * f * t + i) for i, f in enumerate((146.8, 220, 293.7, 370, 440, 587.3))) * (0.8 + 0.2 * np.sin(2 * np.pi * 0.4 * t)) * np.clip(levels["calm"] + levels["magic"], 0, 1)
    step, riff = 60 / 144 / 4, [0, 0, 3, 0, 7, 0, 3, 8, 0, 0, 3, 0, 10, 8, 7, 3]
    for i in range(int(n / RATE / step)):
        k = int(i * step * RATE)
        chase, dread, calm, magic = (float(levels[m][min(k, n - 1)]) for m in ("chase", "dread", "calm", "magic"))
        hits = []
        if chase > 0.1:
            hits.append(chase * 0.2 * np.tanh(3 * s.tone(73.4 * 2 ** (riff[i % 16] / 12), 0.16, 12)))
            if i % 4 == 0:
                hits.append(chase * 0.55 * s.tone(115, 0.24, 15, -330))
            if i % 8 == 4:
                hits.append(chase * 0.3 * s.noise(0.2, 150, 6000) * np.exp(-s.t(0.2) * 20))
        if dread > 0.1 and i % 8 == 0:
            hits.append(dread * 0.3 * s.tone(55, 0.4, 9, -40))
        if calm + magic > 0.1 and i % 4 == 0:
            hits.append((calm + magic) * 0.12 * s.tone(587.3 * 2 ** ([0, 4, 7, 12, 7, 4, 9, 7][i // 4 % 8] / 12), 1.0, 4))
        for h in hits:
            end = min(n, k + len(h))
            out[k:end] += h[: end - k]
    return out


def moment(story: dict, shot: int, word: str) -> float:
    """The second a word of this shot is spoken, so that a sound can land exactly on it."""
    q = story["shots"][shot]
    for c in story["captions"]:
        for w in c["words"]:
            if w["text"] == word.upper() and q["start"] <= w["start"] + 0.05 < q["end"]:
                return w["start"]
    raise ValueError(f"Shot {shot} does not say {word!r}.")


def _speech_power(x: np.ndarray) -> float:
    """Strength in the range where words are understood, 300 to 4000 Hz."""
    spectrum, f = np.fft.rfft(x), np.fft.rfftfreq(len(x), 1 / RATE)
    return float(np.sqrt((np.abs(spectrum[(f > 300) & (f < 4000)]) ** 2).sum()) / len(x))


def room(story: dict, speech: np.ndarray, bed: np.ndarray, clear_db: float = 7) -> np.ndarray:
    """Turn the background down under any caption where it would come closer to the voice than `clear_db`."""
    gain = np.ones(len(bed))
    for c in story["captions"]:
        a, b = int(c["start"] * RATE), min(len(bed), int(c["end"] * RATE))
        if b - a > RATE // 50:
            ratio = _speech_power(speech[a:b]) / (_speech_power(bed[a:b]) + 1e-9)
            gain[a:b] = min(1, max(0.2, ratio / 10 ** (clear_db / 20)))
    points = np.convolve(np.pad(gain[:: RATE // 200], 6, mode="edge"), np.ones(13) / 13, mode="valid")
    return np.interp(np.arange(len(bed)), np.arange(len(points)) * (RATE // 200), points)


def soundtrack(story: dict, speech: np.ndarray) -> np.ndarray:
    n, s = int(story["total"] / FPS * RATE), Sounds()
    effects = np.zeros(n, np.float32)

    def add(at, sound, gain=1.0):
        i = max(0, int(at * RATE))
        sound = sound[: max(0, n - i)]
        effects[i : i + len(sound)] += gain * sound

    for i, q in enumerate(story["shots"]):
        long = q["end"] - q["start"]
        if i and not q.get("quiet"):
            add(q["start"] - 0.2, s.make("whoosh"), 0.35)
        for k, name, *gain in q.get("sounds", []):
            add(moment(story, i, k) if isinstance(k, str) else q["start"] + k * long, s.make(name), gain[0] if gain else 1.0)
        for a in q.get("actors", []):
            if a.get("act") == "run":  # one step for every half stride of the run cycle
                for m in range(int(np.ceil(q["start"] * 15 / np.pi - 0.5)), int(q["end"] * 15 / np.pi - 0.5) + 1):
                    add((m + 0.5) * np.pi / 15, s.make("step"), 0.6)
    speech = np.pad(speech, (0, max(0, n - len(speech))))[:n]
    level = np.convolve(np.abs(speech[:: RATE // 100]), np.ones(20) / 20, mode="same")
    duck = np.interp(np.arange(n), np.arange(len(level)) * (RATE // 100), 1 - DUCK * np.clip(level * 8, 0, 1))
    bed = (0.75 * score(story["shots"], n, s) + 0.62 * effects) * duck
    return np.tanh(0.95 * speech + bed * room(story, 0.95 * speech, bed))


def build(script: Path, out: Path) -> dict:
    """Make the finished video."""
    out.mkdir(parents=True, exist_ok=True)
    story, speech = plan(json.loads(script.read_text(encoding="utf-8")))
    (out / "story.json").write_text(json.dumps(story, ensure_ascii=False), encoding="utf-8")
    render = [producer.tool("node", "Install Node.js."), str(ROOT / "stage" / "render.cjs"), str(out / "story.json"), str(out)]
    producer.run(render, timeout=2400)
    audio = soundtrack(story, speech)
    with wave.open(str(out / "mix.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((audio / np.abs(audio).max() * 32000).astype("<i2").tobytes())
    return {"title": story["title"], "seconds": round(story["total"] / FPS, 1), **finish(out), **({"listened": listen.report(out / "final.mp4", story["captions"])} if listen.ready() else {})}


def check(script: Path, out: Path, moments: tuple[float, ...] = (0.1, 0.5, 0.9)) -> Path:
    """Draw a few moments of every shot on one sheet, before spending time on the whole video."""
    out.mkdir(parents=True, exist_ok=True)
    data, _ = plan(json.loads(script.read_text(encoding="utf-8")))
    (out / "story.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    frames = [int((q["start"] + k * (q["end"] - q["start"])) * FPS) + 1 for q in data["shots"] for k in moments]
    frames = [min(f, data["total"] - 1) for f in frames]
    node = producer.tool("node", "Install Node.js.")
    jobs = [subprocess.Popen([node, str(ROOT / "stage" / "render.cjs"), str(out / "story.json"), str(out), *map(str, frames[j::3])]) for j in range(3)]
    if any([j.wait(timeout=600) for j in jobs]):
        raise RuntimeError("Drawing the check pictures failed.")
    listing = "".join(f"file 'still{f}.jpg'\n" for f in frames)
    (out / "stills.txt").write_text(listing, encoding="utf-8")
    across = 4 * len(moments)
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-f", "concat", "-i", str(out / "stills.txt"), "-vf", f"scale={1960 // across // 2 * 2}:-2,tile={across}x{-(-len(frames) // across)}",
                  "-frames:v", "1", "-update", "1", str(out / "check.png")])
    for i, q in enumerate(data["shots"]):
        print(f"{i:2} {q['start']:5.1f}s +{q['end'] - q['start']:.2f}  {q['set']:6} {q.get('say', '-')}")
    return out / "check.png"


def finish(out: Path) -> dict:
    """Join the picture and the sound at YouTube's loudness."""
    squeeze = "acompressor=threshold=-18dB:ratio=3:attack=8:release=120"
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-i", str(out / "mix.wav"), "-af", squeeze, str(out / "level.wav")])
    gain = -14 - producer.loudness(out / "level.wav")["lufs"]
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-f", "concat", "-i", str(out / "pieces.txt"), "-i", str(out / "mix.wav"), "-c:v", "copy", "-af", f"{squeeze},volume={gain:.2f}dB,alimiter=limit=0.84:level=false",
                  "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-movflags", "+faststart", "-shortest", str(out / "final.mp4")])
    for x in (*out.glob("piece*"), out / "mix.wav", out / "level.wav"):
        x.unlink()
    return producer.loudness(out / "final.mp4")
