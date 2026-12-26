"""Weapon Duel: two fighters, two spinning weapons, one survivor. Every hit makes the attacker's weapon longer.

The simulation decides the result. Many duels are simulated and a close one is shown, unchanged; only the big hits are slowed down.
"""

import json
import math
import wave
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from . import producer, voice
from .config import ROOT

RATE = voice.RATE

RADIUS, BODY, HZ, FPS, START, AFTER = 4.0, 0.72, 240, 60, 1.7, 5.0


def _gap(p, q, a, b):
    """Shortest distance between the point p and the line from a to b."""
    d = b - a
    k = min(1.0, max(0.0, float((p - a) @ d / (d @ d))))
    return float(np.linalg.norm(p - (a + k * d)))


def simulate(seed: int, limit: float = 34) -> dict:
    rng = np.random.default_rng(seed)
    pos = np.array([[-2.3, 0.4], [2.3, -0.4]])
    way = rng.uniform(0, 6.283, 2)
    vel = np.stack([np.cos(way), np.sin(way)], 1) * 4.2
    ang, spin, size, hp, wait = np.array([2.6, 0.5]), np.array([5.2, -5.2]), np.array([0.8, 0.8]), np.array([100.0, 100.0]), np.zeros(2)
    rows, events, clash, step = [], [], 0.0, 1 / HZ
    for n in range(int(limit * HZ)):
        t = n * step
        if t >= START:
            pos = pos + vel * step
            ang = ang + spin * step
            spin += (np.sign(spin) * (5.2 + 0.05 * (t - START)) - spin) * 2.2 * step
            pull = pos[::-1] - pos  # a gentle pull keeps the fight going
            vel += pull / (np.linalg.norm(pull, axis=1)[:, None] + 0.1) * 3.6 * step
            speed = np.linalg.norm(vel, axis=1)
            vel *= (1 + (4.4 / np.maximum(speed, 0.1) - 1) * 2.5 * step)[:, None]
            for i in range(2):
                out = np.linalg.norm(pos[i])
                if out > RADIUS - BODY * 0.55:
                    normal = pos[i] / out
                    pos[i] = normal * (RADIUS - BODY * 0.55)
                    if vel[i] @ normal > 0:
                        vel[i] -= 2 * (vel[i] @ normal) * normal
                        vel[i] += rng.normal(0, 0.7, 2)
                        events.append({"t": t, "kind": "wall", "who": i, "x": pos[i][0], "z": pos[i][1]})
            apart = pos[1] - pos[0]
            d = np.linalg.norm(apart)
            if d < BODY * 2:
                normal = apart / d
                pos += np.array([-normal, normal]) * (BODY * 2 - d) / 2
                push = max(0.0, float((vel[0] - vel[1]) @ normal))
                vel += np.array([-normal, normal]) * push
            facing = np.stack([np.cos(ang), -np.sin(ang)], 1)
            inner, tip = pos + facing * 0.9, pos + facing * (0.94 + size)[:, None]
            wait -= step
            clash -= step
            a, b = inner[0], tip[0]
            c, e = inner[1], tip[1]
            cross = lambda u, v: u[0] * v[1] - u[1] * v[0]  # noqa: E731
            if clash <= 0 and cross(b - a, c - a) * cross(b - a, e - a) < 0 and cross(e - c, a - c) * cross(e - c, b - c) < 0:
                clash = 0.32
                spin = -np.sign(spin) * 9.5
                away = apart / max(d, 0.1)
                vel += np.array([-away, away]) * 3.2
                middle = (a + b + c + e) / 4
                events.append({"t": t, "kind": "clash", "who": 0, "x": middle[0], "z": middle[1]})
            else:
                for i in rng.permutation(2):
                    o = 1 - i
                    if wait[i] <= 0 and hp.min() > 0 and _gap(pos[o], None, inner[i], tip[i]) < BODY * 0.85:
                        damage = int(rng.integers(8, 14) + 5 * (size[i] - 0.8))
                        hp[o] = max(0, hp[o] - damage)
                        size[i] = min(2.3, size[i] + 0.14)
                        wait[i] = 0.62
                        away = pos[o] - pos[i]
                        away = away / np.linalg.norm(away)
                        vel[o] = away * 8.5
                        vel[i] -= away * 1.5
                        spot = pos[o] - away * 0.4
                        events.append({"t": t, "kind": "hit", "who": int(i), "dmg": damage, "x": spot[0], "z": spot[1]})
        rows.append([[*pos[i], *vel[i], ang[i], size[i], hp[i], spin[i]] for i in range(2)])
        if hp.min() <= 0:
            break
    alive = hp.min() > 0
    loser = -1 if alive else int(np.argmin(hp))
    launch = [0, 0] if alive else list(vel[loser] / np.linalg.norm(vel[loser]))
    return {"seed": seed, "rows": rows, "events": events, "loser": loser, "ko": (len(rows) - 1) * step, "launch": launch, "koAt": list(pos[loser])}


def excitement(d: dict) -> float:
    """Close duels with swings, clashes and a comeback score highest."""
    if d["loser"] < 0 or not 14 <= d["ko"] <= 24:
        return -1
    hp = np.array([[r[0][6], r[1][6]] for r in d["rows"][:: HZ // 8]])
    lead = np.sign(hp[:, 0] - hp[:, 1])
    lead = lead[lead != 0]
    swings = int((np.diff(lead) != 0).sum())
    winner = 1 - d["loser"]
    behind = float((hp[:, d["loser"]] - hp[:, winner]).max())
    hits = [e["t"] for e in d["events"] if e["kind"] == "hit"]
    quiet = max(np.diff([START, *hits]))
    return 1.2 * min(swings, 5) + behind / 9 + (100 - d["rows"][-1][winner][6]) / 14 + min(8, sum(e["kind"] == "clash" for e in d["events"])) / 4 - max(0, quiet - 2.6) * 3


def _score(seed: int) -> tuple[float, int]:
    return excitement(simulate(seed)), seed


def pick(start: int, count: int = 120) -> dict:
    with ProcessPoolExecutor() as pool:
        best = max(pool.map(_score, range(start, start + count), chunksize=4))
    if best[0] < 0:
        raise RuntimeError("No good duel in this batch.")
    return simulate(best[1])


def direct(d: dict, names: list[str], arena: str = "lava", opening: str = "", teaser=None) -> dict:
    """Turn a simulated duel into video frames: slow motion, camera and captions."""
    frames, i, last = [], 0.0, len(d["rows"]) - 1
    hits = [e for e in d["events"] if e["kind"] == "hit"]
    big = {e["t"] for e in hits if e["dmg"] >= 16} | {d["ko"]}
    cam = np.array([0.0, 0.2, 15.5, -0.5, 0.3])
    pace = 30 / FPS
    late = np.array([100.0, 100.0])
    while True:
        k = min(int(i), last)
        t = i / HZ
        row = d["rows"][k]
        a, b = np.array(row[0][:2]), np.array(row[1][:2])
        if t < START:
            want = np.array([0, 0.2, 15.5 + 1.0 * t / START, -0.5 + 0.5 * t / START, 0.42 + 0.4 * t / START])
        elif t <= d["ko"]:
            middle = (a + b) / 2
            wide = abs(a[0] - b[0]) / 2 + 1.75  # both fighters and their weapons stay in the picture
            want = np.array([middle[0], middle[1] + 0.2, max(11.0, wide / 0.236), 0.12 * math.sin(t * 0.45), 0.78])
            if any(0 <= t - x < 0.16 for x in big):
                want[2] -= 2.2
        else:
            w = [a, b][1 - d["loser"]]
            want = np.array([w[0], w[1] + 0.2, 9.2, 0.15, 0.3])
            if t < d["ko"] + 1.75:  # follow the loser into the lava
                fall = np.array(d["koAt"]) + np.array(d["launch"]) * 6.5 * min(t - d["ko"], 1.5) * 0.8
                want = np.array([fall[0], fall[1], 15.0, 0.1, 0.62])
        cam += (want - cam) * pace * (0.16 if t < d["ko"] + 1.75 else 0.1)
        hp = np.array([row[0][6], row[1][6]])
        late += np.where(late > hp, np.maximum(hp - late, -1.1 * pace), 0)
        frames.append({"t": round(t, 4), "st": [[round(float(v), 4) for v in (*row[q], late[q])] for q in range(2)], "cam": [round(float(v), 4) for v in cam]})
        if t > d["ko"] + AFTER:
            break
        slow = any(-0.03 <= t - x < 0.11 for x in big)
        stop = any(0 <= t - e["t"] < 0.03 for e in hits)
        i += (HZ / FPS) * (0.22 if slow else 0.35 if stop else 1)
    shown = [f["t"] for f in frames]

    def at(t: float) -> float:
        return float(np.searchsorted(shown, t)) / FPS

    captions = [[0.0, opening or f"{names[0]} or {names[1]}?", 1.6]]
    busy, leader = at(START) + 0.8, None
    for n, e in enumerate(hits[:-1]):
        t = at(e["t"])
        row = d["rows"][round(e["t"] * HZ)]
        o = 1 - e["who"]
        ahead = e["who"] if row[e["who"]][6] > row[o][6] else o if row[o][6] > row[e["who"]][6] else leader
        text = None
        if row[o][6] <= 22:
            text = f"One more hit on {names[o]}!"
        elif leader is not None and ahead != leader:
            text = f"{names[ahead]} takes the lead!"
        elif e["dmg"] >= 16:
            text = "Huge hit!"
        elif n == 0:
            text = "First hit!"
        leader = ahead
        if text and t > busy and at(d["ko"]) - t > 1.4:
            captions.append([round(t + 0.05, 3), text, 1.3])
            busy = t + 1.9
    end = at(d["ko"])
    captions += [[round(end + 0.05, 3), "K.O.!", 1.3], [round(at(d["ko"] + 1.5) + 0.1, 3), f"{names[1 - d['loser']]} wins!", 1.6]]
    if teaser:
        captions.append([round(at(d["ko"] + 3.3), 3), teaser(names[1 - d["loser"]]), 3])
    return {**{k: d[k] for k in ("seed", "events", "loser", "ko", "launch", "koAt")}, "names": names, "arena": arena, "fps": FPS, "radius": RADIUS, "start": START, "frames": frames,
            "captions": captions, "video_times": [{"t": at(e["t"]), "kind": e["kind"], "who": e["who"], "dmg": e.get("dmg", 0)} for e in d["events"]], "end": end}


def write(seed: int, names: list[str], out: Path, arena: str = "lava", opening: str = "", teaser=None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    scene = direct(pick(seed), names, arena, opening, teaser)
    (out / "duel.json").write_text(json.dumps(scene, default=float), encoding="utf-8")
    return scene


def soundtrack(scene: dict, seconds: float) -> np.ndarray:
    """An original beat, metal clashes, hits and the announcer, all made here."""
    n, rng = int(seconds * RATE), np.random.default_rng(scene["seed"])
    music, effects, speech = (np.zeros(n, np.float32) for _ in range(3))

    def add(track, at, sound):
        i = int(max(0, at) * RATE)
        sound = sound[: max(0, n - i)]
        track[i : i + len(sound)] += sound

    def tone(freq, length, decay, bend=0.0):
        t = np.arange(int(length * RATE)) / RATE
        return np.sin(2 * np.pi * (freq * t + bend * t * t / 2)) * np.exp(-t * decay)

    def noise(length, decay, smooth=1):
        t = np.arange(int(length * RATE)) / RATE
        return np.convolve(rng.standard_normal(len(t)), np.ones(smooth) / smooth**0.5, mode="same") * np.exp(-t * decay)

    end, first = scene["end"], float(np.searchsorted([f["t"] for f in scene["frames"]], START)) / FPS
    beat, root = 60 / 150, 49 * 2 ** (rng.integers(0, 6) / 12)
    riff = [0, 0, 12, 0, 3, 0, 10, 7, 0, 0, 12, 0, 5, 3, 7, 10]
    for i in range(int((end - first) / (beat / 4))):
        at, late = first + i * beat / 4, i * beat / 4 > (end - first) / 2
        if i % 4 == 0:
            add(music, at, 0.6 * tone(125, 0.22, 16, -380))
        if i % 8 == 4:
            add(music, at, 0.16 * noise(0.16, 24))
        if i % 2 == 0 or late:
            add(music, at, 0.05 * noise(0.04, 95))
        add(music, at, 0.2 * np.tanh(2.5 * tone(root * 2 ** (riff[i % 16] / 12), 0.17, 13)))
        if late and i % 2 == 0:
            add(music, at, 0.08 * tone(root * 8 * 2 ** (riff[(i * 3) % 16] / 12), 0.2, 15))
    for k in range(4):
        add(effects, first - 1.2 + k * 0.4, 0.28 * tone(880 if k == 3 else 440, 0.3 if k == 3 else 0.15, 10))
    for e in scene["video_times"]:
        if e["kind"] == "clash":
            for f in (1900, 2870, 4130, 5210):
                add(effects, e["t"], 0.11 * tone(f * rng.uniform(0.96, 1.04), 0.5, 9))
        elif e["kind"] == "hit":
            power = min(1.0, e["dmg"] / 18)
            add(effects, e["t"], 0.5 * power * noise(0.22, 20, 12) + 0.7 * power * tone(170, 0.22, 14, -420))
            add(effects, e["t"], 0.12 * tone(2400, 0.25, 18, -3000))
        else:
            add(effects, e["t"], 0.12 * tone(140, 0.1, 30))
    add(effects, end, 0.8 * noise(0.9, 5, 60) + 0.6 * tone(80, 0.9, 5, -40))
    splash = float(np.searchsorted([f["t"] for f in scene["frames"]], scene["ko"] + 1.42)) / FPS
    add(effects, splash, 0.45 * noise(0.9, 5, 8))
    for k, step in enumerate((0, 4, 7, 12, 16)):
        add(effects, splash + 0.15 + k * 0.09, 0.2 * tone(523 * 2 ** (step / 12), 0.8, 4.5))
    free = 0.0
    for at, text, _ in scene["captions"]:
        said = voice.speak("Knock out!" if text == "K.O.!" else text)
        said = np.interp(np.arange(0, len(said), 1.1), np.arange(len(said)), said)
        at = max(at, free)
        add(speech, at, 0.95 * said / (np.abs(said).max() + 1e-6))
        free = at + len(said) / RATE + 0.05
    level = np.convolve(np.abs(speech[:: RATE // 100]), np.ones(18) / 18, mode="same")
    duck = np.interp(np.arange(n), np.arange(len(level)) * (RATE // 100), 1 - 0.55 * np.clip(level * 14, 0, 1))
    return np.tanh(speech + (music * 0.75 + effects) * duck)


def build(seed: int, names: list[str], out: Path, arena: str = "lava", opening: str = "", teaser=None) -> dict:
    """Make one finished duel video."""
    scene = write(seed, names, out, arena, opening, teaser)
    seconds = len(scene["frames"]) / FPS
    producer.run([producer.tool("node", "Install Node.js."), str(ROOT / "stage" / "render.cjs"), str(out / "duel.json"), str(out)], timeout=1500)
    audio = soundtrack(scene, seconds)
    with wave.open(str(out / "mix.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((audio / np.abs(audio).max() * 32000).astype("<i2").tobytes())
    squeeze = "acompressor=threshold=-18dB:ratio=4:attack=5:release=80"
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-i", str(out / "mix.wav"), "-af", squeeze, str(out / "level.wav")])
    gain = -14 - producer.loudness(out / "level.wav")["lufs"]
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-f", "concat", "-i", str(out / "pieces.txt"), "-i", str(out / "mix.wav"), "-c:v", "copy", "-af", f"{squeeze},volume={gain:.2f}dB,alimiter=limit=0.84:level=false",
                  "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-movflags", "+faststart", "-shortest", str(out / "final.mp4")])
    for x in (*out.glob("piece*"), out / "mix.wav", out / "level.wav"):
        x.unlink()
    facts = {"seed": scene["seed"], "winner": names[1 - scene["loser"]], "seconds": round(seconds, 1), **producer.loudness(out / "final.mp4")}
    (out / "details.json").write_text(json.dumps(facts, indent=1), encoding="utf-8")
    return facts
