"""Who Survives? Four characters fall past hammers, crushers, lasers and bombs while saws chase them.

The physics decides everything. Many random courses are simulated and one with a close, well-paced fight is chosen.
Its result is never changed; the exits are only played in slow motion.
"""

import bisect
import json
import math
import subprocess
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path

import httpx
import numpy as np
import pymunk

from . import faces, producer, seasons, voice
from .voice import RATE

W, H, FPS, HZ, R = 1080, 1920, 60, 240, 54
OPEN_AT, OUTRO = 1.6, 3.0
CAST = [("Blaze", 0xFFFF4D4D), ("Drip", 0xFF3DA9FF), ("Moss", 0xFF43D675), ("Volt", 0xFFFFC93C),
        ("Kicko", 0xFFFF8A2B), ("Glitz", 0xFFFF6FC8), ("Sensei", 0xFFE4E9FA), ("Dusty", 0xFFCB8A4E),
        ("Rusto", 0xFF9FABD6), ("Hexa", 0xFFA874FF), ("Goop", 0xFFB4F000), ("Nibbles", 0xFFFF3355),
        ("Boo", 0xFFCDB8FF), ("Zorp", 0xFF35D9C2), ("Sneak", 0xFF6F82FF), ("Wrappy", 0xFFEFE2BF)]
GROUPS = ["heroes", "superstars", "villains", "weirdos"]  # four fighters each, in the order above
JOKES = {
    "saw": ["{} got shredded!", "{} is confetti!", "Bye bye, {}!"],
    "crush": ["{} is a pancake!", "{} got flattened!", "{} went flat!"],
    "zap": ["{} is toast!", "Extra crispy {}!", "{} got fried!"],
}


@dataclass
class Fight:
    seed: int
    parts: list[dict]                                              # the course: every obstacle and how it moves
    balls: list[list[tuple | None]] = field(default_factory=list)  # per step, per character: x, y, vx, vy or None
    saw: list[float] = field(default_factory=list)
    outs: list[tuple[float, int, str]] = field(default_factory=list)     # when, who, how
    hits: list[tuple[float, int, float]] = field(default_factory=list)
    booms: list[tuple[float, float, float]] = field(default_factory=list)
    winner: int = -1
    shown: list[int] = field(default_factory=list)                 # which step each video frame shows
    team: list[int] = field(default_factory=lambda: [0, 1, 2, 3])  # who is fighting (numbers in CAST)
    season: int = 0                                                # picks the arena
    episode: int = 0                                               # 1-4 semi-finals, 5 the final, 0 a single round
    finalists: list[int] = field(default_factory=list)             # winners of the earlier episodes

    @property
    def cast(self) -> list[tuple[str, int]]:
        return [CAST[i] for i in self.team]

    @property
    def outro(self) -> float:
        return 4.4 if self.episode else OUTRO

    @property
    def seconds(self) -> float:
        return len(self.balls) / HZ

    def plan(self) -> None:
        """Normal speed, and quarter speed around each exit."""
        i = 0
        while i < len(self.balls):
            self.shown.append(i)
            t = i / HZ
            i += 1 if any(o - 0.17 <= t <= o + 0.05 for o, *_ in self.outs) else HZ // FPS
        if self.shown[-1] != len(self.balls) - 1:
            self.shown.append(len(self.balls) - 1)

    def at(self, t: float) -> float:
        """Time in the fight -> time in the video."""
        return bisect.bisect_left(self.shown, round(t * HZ) - 1) / FPS


def course(rng: np.random.Generator, sections: tuple[str, ...] = seasons.CLASSIC.sections) -> list[dict]:
    parts, y, last = [], 520.0, ""
    while y < 34_000:
        kind = str(rng.choice([k for k in sections if k != last]))
        last, flip = kind, int(rng.choice([-1, 1]))
        if kind == "pegs":
            for row in range(3):
                for x in range(150 + (row % 2) * 105, 980, 210):
                    parts.append({"k": "peg", "x": x + float(rng.uniform(-14, 14)), "y": y + row * 175, "r": 22})
            y += 600
        elif kind == "spinners":
            for i, x in enumerate((300, 780)):
                parts.append({"k": "bar", "x": x, "y": y + 130 + i * 230, "len": 330, "w": float(flip * rng.uniform(4, 7)), "arms": 1})
            y += 660
        elif kind == "funnel":
            mid = float(rng.uniform(380, 700))
            parts.append({"k": "ramp", "a": (30, y), "b": (mid - 95, y + 300)})
            parts.append({"k": "ramp", "a": (1050, y), "b": (mid + 95, y + 300)})
            parts.append({"k": "bomb", "x": mid, "y": y + 520, "r": 44})
            y += 760
        elif kind == "bumpers":
            for i in range(5):
                parts.append({"k": "bump", "x": 230 + i * 310 if i < 3 else 385 + (i - 3) * 310, "y": y + (i // 3) * 280 + 60, "r": 66})
            y += 640
        elif kind == "hammers":
            for i in range(2):
                parts.append({"k": "hammer", "x": 540 + (i * 2 - 1) * flip * 200, "y": y + i * 420, "len": 310, "r": 80, "w": float(rng.uniform(3.2, 4.4)), "phase": float(rng.uniform(0, 6))})
            y += 980
        elif kind == "crusher":
            parts.append({"k": "crush", "y": y + 260, "phase": float(rng.uniform(0, 2))})
            y += 560
        elif kind == "laser":
            for x in range(200, 1000, 225):
                parts.append({"k": "peg", "x": x + float(rng.uniform(-14, 14)), "y": y, "r": 22})
            for i in range(2):
                parts.append({"k": "laser", "y": y + 210 + i * 330, "phase": float(rng.uniform(0, 2))})
            y += 760
        else:
            for i in range(4):
                parts.append({"k": "bomb", "x": 220 + i * 213 + float(rng.uniform(-40, 40)), "y": y + (i % 2) * 260 + 60, "r": 44})
            y += 560
    return parts


def crush_gap(p: dict, t: float) -> float:
    """Half the space between the two blocks: open, slam, hold, reopen."""
    u = (t + p["phase"]) % 1.9
    return float(np.interp(u, [0, 0.85, 0.97, 1.2, 1.7, 1.9], [290, 290, 0, 0, 290, 290]))


def laser_state(p: dict, t: float) -> str:
    u = (t + p["phase"]) % 1.8
    return "on" if u > 1.15 else "warn" if u > 0.75 else "off"


def hammer_angle(p: dict, t: float) -> float:
    return 1.15 * math.sin(p["w"] * t + p["phase"])


def simulate(seed: int, limit: float = 40, season: int = 0) -> Fight:
    rng = np.random.default_rng(seed)
    arena = seasons.arena(season)
    fight = Fight(seed, course(rng, arena.sections), season=season)
    space = pymunk.Space()
    space.gravity = (0, arena.gravity)
    fixed = space.static_body
    for x in (0, W):
        wall = pymunk.Segment(fixed, (x, -3000), (x, 40_000), 30)
        wall.elasticity, wall.friction = 0.6, 0.1
        space.add(wall)
    door = pymunk.Segment(fixed, (30, 330), (1050, 330), 14)
    door.elasticity = 0.5
    space.add(door)
    swings, blocks, bombs, blown = [], [], {}, []
    for p in fight.parts:
        if p["k"] in ("peg", "bump", "bomb"):
            shapes = [pymunk.Circle(fixed, p["r"], (p["x"], p["y"]))]
            shapes[0].elasticity = 1.25 if p["k"] == "bump" else 0.65
            if p["k"] == "bomb":
                shapes[0].collision_type = 9
                bombs[shapes[0]] = p
            space.add(*shapes)
        elif p["k"] == "ramp":
            shapes = [pymunk.Segment(fixed, p["a"], p["b"], 13)]
            shapes[0].elasticity = 0.3
            space.add(*shapes)
        elif p["k"] == "laser":
            continue
        else:
            body = pymunk.Body(body_type=pymunk.Body.KINEMATIC)
            if p["k"] == "bar":
                body.position, body.angular_velocity = (p["x"], p["y"]), p["w"]
                shapes = [pymunk.Segment(body, (-p["len"] / 2, 0), (p["len"] / 2, 0), 13)]
            elif p["k"] == "hammer":
                body.position, body.angle = (p["x"], p["y"]), hammer_angle(p, 0)
                shapes = [pymunk.Circle(body, p["r"], (0, p["len"]))]
                swings.append((body, p))
            else:
                for side in (-1, 1):
                    body = pymunk.Body(body_type=pymunk.Body.KINEMATIC)
                    body.position = (540 + side * crush_gap(p, 0), p["y"])
                    shapes = [pymunk.Poly(body, [(0, -70), (0, 70), (side * 700, 70), (side * 700, -300)])]
                    shapes[0].elasticity, shapes[0].friction = 0.3, 0.02
                    space.add(body, *shapes)
                    blocks.append((body, p, side))
                continue
            shapes[0].elasticity = 1.1 if p["k"] == "hammer" else 0.7
            space.add(body, *shapes)
        for s in shapes:
            s.friction = 0.2
    bodies = []
    for i, x in enumerate(rng.permutation([200, 425, 655, 880])):
        body = pymunk.Body(1, pymunk.moment_for_circle(1, 0, R))
        body.position = (float(x + rng.uniform(-18, 18)), 200)
        shape = pymunk.Circle(body, R)
        shape.elasticity, shape.friction, shape.collision_type = 0.72, 0.2, i + 1
        space.add(body, shape)
        bodies.append(body)
    clock = [0.0]

    def hit(arbiter, _space, _data):
        power = arbiter.total_impulse.length
        for s in arbiter.shapes:
            if s in bombs and s not in blown:
                blown.append(s)
            elif 0 < s.collision_type < 5 and arbiter.is_first_contact and power > 160:
                fight.hits.append((clock[0], s.collision_type - 1, min(1.0, power / 1500)))

    for i in range(4):
        space.on_collision(i + 1, None, post_solve=hit)
    alive, saw, opened = [0, 1, 2, 3], -900.0, False
    lasers = [p for p in fight.parts if p["k"] == "laser"]
    crushers = [p for p in fight.parts if p["k"] == "crush"]
    step = 1 / HZ
    for n in range(int(limit * HZ)):
        t = n * step
        if not opened and t >= OPEN_AT:
            space.remove(door)
            opened = True
        for body, p in swings:
            body.angular_velocity = (hammer_angle(p, t + step) - body.angle) / step
        for body, p, side in blocks:
            body.velocity = ((540 + side * crush_gap(p, t + step) - body.position.x) / step, 0)
        if opened:  # the same rule for everyone: the further behind the saws are, the faster they come
            saw += (arena.saws + 8 * (t - OPEN_AT) + 0.45 * max(0, min(bodies[i].position.y for i in alive) - saw - 800)) * step
        space.step(step)
        clock[0] = t = t + step
        for s in blown:
            p = bombs.pop(s)
            space.remove(s)
            fight.booms.append((t, p["x"], p["y"]))
            p["boom"] = t
            for i in alive:
                away = bodies[i].position - (p["x"], p["y"])
                if away.length < 460:
                    bodies[i].velocity += away.normalized() * 1900 * (1 - away.length / 520)
        blown.clear()
        for i in list(alive):
            b = bodies[i]
            if b.velocity.length > 2100:
                b.velocity = b.velocity.normalized() * 2100
            y, how = b.position.y, ""
            if y - R * 0.4 < saw:
                how = "saw"
            elif any(abs(y - p["y"]) < 85 and crush_gap(p, t) < R * 0.85 for p in crushers):
                how = "crush"
            elif any(abs(y - p["y"]) < R * 0.8 and laser_state(p, t) == "on" for p in lasers):
                how = "zap"
            if how:
                alive.remove(i)
                fight.outs.append((t, i, how))
                space.remove(b, *b.shapes)
        fight.balls.append([(*bodies[i].position, *bodies[i].velocity) if i in alive else None for i in range(4)])
        fight.saw.append(saw)
        if len(alive) <= 1:
            fight.winner = alive[0] if alive else -1
            break
    fight.plan()
    return fight


def excitement(f: Fight) -> float:
    """Higher is better: short, varied exits, changing leaders, explosions and a close finish."""
    if f.winner < 0 or not 13 <= f.seconds <= 26:
        return -1
    gaps = np.diff([OPEN_AT, *(t for t, *_ in f.outs)])
    if gaps.min() < 2.4:
        return -1
    rows = f.balls[int(OPEN_AT * HZ) :: 60]
    order = [sorted((b[1], i) for i, b in enumerate(row) if b) for row in rows]
    changes = sum(a[-1][1] != b[-1][1] for a, b in zip(order, order[1:], strict=False))
    apart = np.mean([o[-1][0] - o[0][0] for o in order])  # close together means bigger on screen
    comeback = sum(o[0][1] == f.winner for o in order) / len(order)
    kinds = len({how for *_, how in f.outs})
    return 4 * min(changes, 12) / 12 + 3 * comeback + 4 * max(0, 1 - apart / 1400) + 1.6 * kinds + 0.25 * min(len(f.booms), 8) + 2 * (1 - gaps.std() / gaps.mean())


def _score(seed: int, season: int = 0) -> tuple[float, int]:
    return excitement(simulate(seed, season=season)), seed


def pick(start: int, count: int = 400, season: int = 0) -> Fight:
    with ProcessPoolExecutor() as pool:
        for first in (start, start + count):
            best = max(pool.map(partial(_score, season=season), range(first, first + count), chunksize=8))
            if best[0] > 0:
                return simulate(best[1], season=season)
    raise RuntimeError("No good fight in these two batches.")


# --- pictures ---------------------------------------------------------------


def camera(f: Fight) -> list[tuple[float, float]]:
    """Centre and zoom per frame: keeps the pack in view, and the saws when they are close."""
    out, cy, zoom = [], 420.0, 1.0
    for k in f.shown:
        ys = [b[1] for b in f.balls[k] if b]
        top, low = min(ys) - 480, max(ys) + 460
        want_zoom = min(1.0, max(0.68, H / (low - top)))
        room = H / want_zoom
        want = (top + low) / 2 if low - top <= room else top + room / 2 + min(260, low - top - room)
        for o, i, _ in f.outs:  # nobody leaves off screen: the camera swings to the victim
            if o - 0.5 <= k / HZ <= o + 0.12:
                victim = f.balls[min(k, round(o * HZ) - 2)][i]
                want_zoom, want = 1.0, victim[1] + 180
        zoom += (want_zoom - zoom) * 0.06
        cy += (want - cy) * 0.13
        out.append((cy, zoom))
    return out


def lines(f: Fight) -> list[tuple[float, str]]:
    """Commentary in video time, built only from what really happened."""
    rng = np.random.default_rng(f.seed)
    names, left = [n for n, _ in f.cast], ["Three left!", "Only two left!"]
    opening, ending = "Pick one! Three get destroyed.", f"{names[f.winner]} survives! Who gets wrecked next?"
    if f.episode:
        before = CAST[f.finalists[-1]][0] if f.finalists else ""
        opening = ["Only one reaches the final! Pick your hero.", f"{before} waits in the final! Who is next?",
                   f"{before} is through! Now the villains.", "Last ticket to the final! Pick one.", "The grand final! Four enter, one wins."][f.episode - 1]
        ending = names[f.winner] + [" is in the final! Next: the superstars.", " is in the final! Next: the villains.", " is in the final! Next: the weirdos.",
                                    " takes the last ticket! Next: the grand final.", " is the champion! Who can beat them?"][f.episode - 1]
    if f.episode and f.season >= seasons.FIRST_SEASON:
        place = seasons.arena(f.season).name
        opening = [f"Welcome to the {place}! Only one gets out.", f"{before} waits in the final! Who joins?", f"{before} is through! Who is next?",
                   "Last ticket to the final! Pick one.", f"{place} final! Only one champion."][f.episode - 1]
        if f.episode < 4:
            rivals = [CAST[i][0] for i in seasons.team(f.season, f.episode + 1)]
            ending = f"{names[f.winner]} is in the final! Next: {rivals[0]} meets {rivals[1]}."
    said = [(0.05, opening)]
    events = []
    for n, (t, i, how) in enumerate(f.outs[:2]):
        events.append((f.at(t) + 0.1, f"{str(rng.choice(JOKES[how])).format(names[i])} {left[n]}"))
    events.append((f.at(f.outs[-1][0]) + 0.25, ending))
    busy = [(t - 1.9, t + 2.3) for t, _ in events] + [(0, OPEN_AT + 1.0)]
    leader, since = None, 0.0
    for n in range(0, len(f.shown), 6):
        t, k = n / FPS, f.shown[n]
        order = sorted((b[1], i) for i, b in enumerate(f.balls[k]) if b)
        if order[-1][1] != leader:
            leader, since = order[-1][1], t
        text = None
        if order[0][0] - f.saw[k] < 260:
            text = f"Run, {names[order[0][1]]}! Run!"
        elif any(0 <= k / HZ - b[0] < 0.1 for b in f.booms):
            text = "Kaboom!"
        elif 0.4 < t - since < 0.55:
            text = f"{names[leader]} takes the lead!"
        if text and all(not a < t < b for a, b in busy) and text not in [x for _, x in events]:
            events.append((t, text))
            busy.append((t - 1.7, t + 1.7))
    return said + sorted(events)


class Painter:
    def __init__(self, f: Fight):
        import skia

        self.arena = seasons.arena(f.season)
        self.sk, self.f, self.cam = skia, f, camera(f)
        family = "Inter" if skia.FontMgr().matchFamily("Inter").count() else None
        self.face = skia.Typeface(family, skia.FontStyle.Bold())
        self.surface = skia.Surface(W, H)
        self.caps = lines(f)

    def paint(self, color, stroke=0.0, alpha=1.0, **kw):
        p = self.sk.Paint(AntiAlias=True, Color=color, **kw)
        p.setAlphaf(alpha)
        if stroke:
            p.setStyle(self.sk.Paint.kStroke_Style)
            p.setStrokeWidth(stroke)
            p.setStrokeCap(self.sk.Paint.kRound_Cap)
            p.setStrokeJoin(self.sk.Paint.kRound_Join)
        return p

    def text(self, c, s, x, y, size, color=0xFFFFFFFF, edge=0.0):
        font = self.sk.Font(self.face, size)
        font.setSize(size * min(1, 930 / max(1, font.measureText(s))))
        x -= font.measureText(s) / 2
        if edge:
            c.drawString(s, x, y, font, self.paint(0xFF0B0E1A, edge))
        c.drawString(s, x, y, font, self.paint(color))

    def character(self, c, i, x, y, r, vx=0.0, vy=0.0, mood="calm", t=0.0):
        speed = min(1.0, math.hypot(vx, vy) / 1700)
        c.save()
        c.translate(x, y)
        angle = math.degrees(math.atan2(vy, vx)) if speed > 0.05 else 0
        c.rotate(angle)
        c.scale(1 + 0.3 * speed, 1 - 0.22 * speed)
        c.rotate(-angle)
        c.scale(r / 46, r / 46)
        faces.draw(self.sk, c, self.f.team[i], mood, t, 6 * vx / 900, 6 * max(-1, min(1, vy / 900)))
        c.restore()

    def obstacle(self, c, p, t):
        dark = 0xFF0B0E1A
        def beam(a, b, color):
            c.drawLine(*a, *b, self.paint(dark, 36))
            c.drawLine(*a, *b, self.paint(color, 25))
        if p["k"] == "peg":
            c.drawCircle(p["x"], p["y"], p["r"], self.paint(dark, 10))
            c.drawCircle(p["x"], p["y"], p["r"], self.paint(0xFF8D9BE8))
        elif p["k"] == "bump":
            near = [h for h in self.f.hits if 0 <= t - h[0] < 0.12]
            glow = any((b := self.f.balls[min(len(self.f.balls) - 1, int(h[0] * HZ))][h[1]]) and math.hypot(b[0] - p["x"], b[1] - p["y"]) < 170 for h in near)
            r = p["r"] * (1.12 if glow else 1)
            c.drawCircle(p["x"], p["y"], r, self.paint(dark, 12))
            c.drawCircle(p["x"], p["y"], r, self.paint(0xFFFF6FC8 if not glow else 0xFFFFFFFF))
            c.drawCircle(p["x"], p["y"], r * 0.55, self.paint(0xFFFFFFFF, 9, 0.8))
        elif p["k"] == "ramp":
            beam(p["a"], p["b"], 0xFF7C5CFF)
        elif p["k"] == "bar":
            a = p["w"] * t
            dx, dy = math.cos(a) * p["len"] / 2, math.sin(a) * p["len"] / 2
            beam((p["x"] - dx, p["y"] - dy), (p["x"] + dx, p["y"] + dy), 0xFFFF9F43)
            c.drawCircle(p["x"], p["y"], 15, self.paint(dark))
        elif p["k"] == "bomb":
            if t < p.get("boom", 1e9):
                c.drawLine(p["x"], p["y"] - 40, p["x"] + 22, p["y"] - 72, self.paint(0xFFC9A26B, 9))
                c.drawCircle(p["x"] + 22, p["y"] - 72, 10 + 5 * math.sin(t * 50), self.paint(0xFFFFB020))
                c.drawCircle(p["x"], p["y"], p["r"], self.paint(0xFFFF3B4E, 8))
                c.drawCircle(p["x"], p["y"], p["r"] - 3, self.paint(dark))
                c.drawCircle(p["x"] - 14, p["y"] - 15, 9, self.paint(0xFFFFFFFF, alpha=0.6))
        elif p["k"] == "hammer":
            c.save()
            c.translate(p["x"], p["y"])
            c.rotate(math.degrees(hammer_angle(p, t)))
            c.drawLine(0, 0, 0, p["len"], self.paint(dark, 34))
            c.drawLine(0, 0, 0, p["len"], self.paint(0xFFB98552, 22))
            box = self.sk.Rect.MakeXYWH(-92, p["len"] - 66, 184, 132)
            c.drawRoundRect(box, 24, 24, self.paint(dark, 14))
            c.drawRoundRect(box, 24, 24, self.paint(0xFFAEB8D6))
            for x in (-92, 62):
                c.drawRoundRect(self.sk.Rect.MakeXYWH(x, p["len"] - 66, 30, 132), 12, 12, self.paint(0xFFFF5C5C))
            c.drawCircle(0, 0, 20, self.paint(0xFFFFFFFF))
            c.restore()
        elif p["k"] == "crush":
            g = crush_gap(p, t)
            shut = g < 40
            for side in (-1, 1):
                x = 540 + side * g
                path = self.sk.Path()
                path.addPoly([self.sk.Point(x, p["y"] - 70), self.sk.Point(x, p["y"] + 70), self.sk.Point(x + side * 700, p["y"] + 70), self.sk.Point(x + side * 700, p["y"] - 300)], True)
                c.save()
                c.clipRect(self.sk.Rect.MakeLTRB(34, p["y"] - 400, 1046, p["y"] + 100))
                c.drawPath(path, self.paint(0xFF9AA5C8))
                c.drawPath(path, self.paint(dark, 14))
                for k in range(4):
                    a = p["y"] - 62 + k * 35
                    c.drawLine(x + side * 12, a, x + side * 52, a + 20, self.paint(0xFFFFC93C if not shut else 0xFFFF3B4E, 13))
                c.restore()
        else:
            state = laser_state(p, t)
            for x in (30, 1050):
                c.drawCircle(x, p["y"], 34, self.paint(dark))
                c.drawCircle(x, p["y"], 24, self.paint(0xFFFF3B4E if state != "off" else 0xFF6B7499))
            if state == "warn":
                c.drawLine(60, p["y"], 1020, p["y"], self.paint(0xFFFF3B4E, 4, 0.35 + 0.35 * math.sin(t * 60)))
            elif state == "on":
                wide = 6 * math.sin(t * 90)
                for w, col, al in ((74 + wide, 0xFFFF2040, 0.28), (38 + wide, 0xFFFF2040, 0.85), (15, 0xFFFFFFFF, 1)):
                    c.drawLine(50, p["y"], 1030, p["y"], self.paint(col, w, al))

    def saws(self, c, y, t):
        dark = 0xFF0B0E1A
        c.drawRect(self.sk.Rect.MakeLTRB(-200, y - 3000, W + 200, y - 95), self.paint(0xFF3A0F1C))
        for n in range(-1, 8):
            c.save()
            c.translate(60 + n * 172, y - 95)
            c.rotate(t * 420 * (1 if n % 2 else -1))
            path = self.sk.Path()
            for k in range(28):
                a, r = k * math.pi / 14, 98 if k % 2 == 0 else 74
                (path.lineTo if k else path.moveTo)(r * math.cos(a), r * math.sin(a))
            path.close()
            c.drawPath(path, self.paint(dark, 10))
            c.drawPath(path, self.paint(0xFFDDE3F0))
            c.drawCircle(0, 0, 42, self.paint(0xFFFF3B4E))
            c.drawCircle(0, 0, 12, self.paint(dark))
            c.restore()

    def screen(self, x, y, view):
        cx, cy, zoom = view
        return W / 2 + (x - cx) * zoom, H / 2 + (y - cy) * zoom

    def last_seen(self, t, i):
        k = min(len(self.f.balls) - 1, round(t * HZ) - 1)
        while not self.f.balls[k][i]:
            k -= 1
        return self.f.balls[k][i]

    def exit(self, c, t, o, i, how):
        """A cartoon exit: goo, bouncing eyeballs, a pancake or a pile of ash."""
        b, age, rng, color = self.last_seen(o, i), t - o, np.random.default_rng(i + 5), self.f.cast[i][1]
        if how != "zap":
            for a, d, s in zip(rng.uniform(0, 6.28, 13), rng.uniform(0, 130, 13), rng.uniform(12, 44, 13), strict=True):
                c.drawCircle(b[0] + d * 1.6 * math.cos(a), b[1] + d * math.sin(a), s * min(1, age * 14), self.paint(color, alpha=0.75))
        if age > 1.6:
            return
        if how == "crush":
            c.save()
            c.translate(b[0], b[1] + 260 * age * age)
            c.rotate(18 * math.sin(age * 9))
            c.scale(2.1, 0.3)
            self.character(c, i, 0, 0, R, mood="scared", t=t)
            c.restore()
        elif how == "zap" and age < 0.45:
            c.drawCircle(b[0], b[1], R * 1.5, self.paint(0xFFFFF27A, alpha=0.6 + 0.4 * math.sin(age * 90)))
            c.drawCircle(b[0], b[1], R, self.paint(0xFF1A1A1A))
            for x in (-20, 20):
                c.drawCircle(b[0] + x, b[1] - 6, 17, self.paint(0xFFFFFFFF))
                c.drawCircle(b[0] + x, b[1] - 6, 4, self.paint(0xFF0B0E1A))
            return
        shade = 0xFF4A4A55 if how == "zap" else color
        for a, v, s in zip(rng.uniform(0, 6.28, 70), rng.uniform(250, 1400, 70), rng.uniform(8, 27, 70), strict=True):
            c.drawCircle(b[0] + math.cos(a) * v * age, b[1] + math.sin(a) * v * age + 1300 * age * age, s * max(0, 1 - age / 1.6), self.paint(shade))
        if how != "crush":
            for x, v in ((-1, 330), (1, 450)):  # the eyes always leave last
                ex, ey = b[0] + x * v * age, b[1] - 950 * age + 1400 * age * age
                c.drawCircle(ex, ey, 23, self.paint(0xFF0B0E1A))
                c.drawCircle(ex, ey, 19, self.paint(0xFFFFFFFF))
                c.drawCircle(ex + 7 * math.cos(age * 20), ey + 7 * math.sin(age * 20), 8, self.paint(0xFF0B0E1A))

    def frame(self, n: int) -> bytes:
        f, sk, c = self.f, self.sk, self.surface.getCanvas()
        last, t = len(f.shown) - 1, n / FPS
        over = n - last
        k = f.shown[min(n, last)]
        world_t = (k + 1) / HZ  # row k is the state after step k
        w = world_t + max(0, over) / FPS  # keeps the debris moving after the end
        cy, zoom = self.cam[min(n, last)]
        row, cx = f.balls[k], 540
        if over > 0:  # the end: move in on the survivor
            e = min(1, over / 30)
            e = e * e * (3 - 2 * e)
            win = row[f.winner]
            cx, cy, zoom = 540 + (win[0] - 540) * e, cy + (win[1] - cy) * e, zoom + (1.7 - zoom) * e
        shake = sum(30 * math.exp(-(w - o) * 8) for o, *_ in f.outs if 0 <= w - o < 0.8) + sum(20 * math.exp(-(w - o) * 9) for o, *_ in f.booms if 0 <= w - o < 0.6)
        sx, sy = shake * math.sin(t * 91), shake * math.cos(t * 77)
        c.clear(self.arena.back)
        c.save()
        c.translate(W / 2 + sx, H / 2 + sy)
        c.scale(zoom, zoom)
        c.translate(-cx, -cy)
        top, low = cy - H / 2 / zoom - 100, cy + H / 2 / zoom + 100
        for y in range(int(top // 240) * 240, int(low), 240):  # moving stripes make the speed visible
            path = sk.Path()
            path.addPoly([sk.Point(30, y), sk.Point(540, y + 110), sk.Point(1050, y), sk.Point(1050, y + 100), sk.Point(540, y + 210), sk.Point(30, y + 100)], True)
            c.drawPath(path, self.paint(self.arena.stripe))
        for x in (-600, 1050):
            c.drawRect(sk.Rect.MakeXYWH(x, top, 630, low - top), self.paint(self.arena.side))
        c.drawLine(30, top, 30, low, self.paint(self.arena.edge, 8))
        c.drawLine(1050, top, 1050, low, self.paint(self.arena.edge, 8))
        if world_t < OPEN_AT:
            c.drawLine(30, 330, 1050, 330, self.paint(0xFFFFFFFF, 26))
        for p in f.parts:
            y = p.get("y", p.get("a", (0, 0))[1])
            if top - 500 < y < low + 500:
                self.obstacle(c, p, world_t)
        for o, x, y in f.booms:
            age = w - o
            if 0 <= age < 0.45:
                g = 1 - age / 0.45
                for size, col in ((330, 0xFFFF7A1A), (230, 0xFFFFD23C), (120, 0xFFFFFFFF)):
                    c.drawCircle(x, y, size * (0.4 + 0.8 * age / 0.45), self.paint(col, alpha=g))
        saw = f.saw[k] - max(0, over) * 9
        self.saws(c, saw, t)
        for o, i, how in f.outs:
            if o <= w:
                self.exit(c, w, o, i, how)
        for i in range(4):
            for back in range(14, 0, -2):
                b = f.balls[max(0, k - back * 4)][i]
                if b and row[i] and over <= 0:
                    c.drawCircle(b[0], b[1], R * (1 - back / 17), self.paint(self.f.cast[i][1], alpha=0.16))
        leader = max((b[1], i) for i, b in enumerate(row) if b)[1]
        danger = [p["y"] for p in f.parts if p["k"] in ("laser", "crush")]
        for i, b in enumerate(row):
            if b:
                afraid = b[1] - saw < 480 or any(-60 < y - b[1] < 260 for y in danger) or any(0 <= world_t - o < 0.5 and abs(y - b[1]) < 500 for o, _, y in f.booms)
                mood = "happy" if over > 0 else "scared" if afraid else "happy" if i == leader and world_t > OPEN_AT else "calm"
                hop = -abs(math.sin(over / 8)) * 60 if over > 0 else 0
                self.character(c, i, b[0], b[1] + hop, R, *((0, 0) if over > 0 else b[2:]), mood, t)
        c.restore()
        flash = max([0.55 * math.exp(-(w - o) * 16) for o, *_ in f.outs if w >= o], default=0)
        if flash > 0.01:
            c.drawRect(sk.Rect.MakeWH(W, H), self.paint(0xFFFFFFFF, alpha=flash))
        if over > 0:
            rng = np.random.default_rng(3)
            for x, y, v, who in zip(rng.uniform(0, W, 90), rng.uniform(-1500, 0, 90), rng.uniform(600, 1100, 90), rng.integers(0, 4, 90), strict=True):
                c.save()
                c.translate(x + 30 * math.sin(t * 4 + x), (y + v * over / FPS))
                c.rotate(t * 200 + x)
                c.drawRect(sk.Rect.MakeXYWH(-9, -14, 18, 28), self.paint(self.f.cast[who][1]))
                c.restore()
        self.scoreboard(c, t, leader, over)
        if f.episode and over > 50:
            self.bracket(c, t, min(1, (over - 50) / 14))
        for o, i, _ in f.outs:  # a little ghost flies home to its place on the board
            age = t - f.at(o) - 0.35
            if 0 <= age < 1.2:
                b = self.last_seen(o, i)
                x, y = self.screen(b[0], b[1], (cx, cy, zoom))
                e = (age / 1.2) ** 2
                x, y = x + (180 + i * 240 - x) * e + 50 * math.sin(age * 9) * (1 - e), max(420, y) + (222 - max(420, y)) * e
                c.saveLayerAlpha(None, 170)
                self.character(c, i, x, y, 60, mood="calm", t=t)
                c.drawOval(sk.Rect.MakeXYWH(x - 36, y - 145, 72, 22), self.paint(0xFFFFF27A, 9))
                c.restore()
        return self.surface.makeImageSnapshot().toarray(colorType=self.sk.kRGBA_8888_ColorType).tobytes()

    def bracket(self, c, t, e):
        """The cliffhanger: who is already in the final and which places are still a mystery."""
        f, sk = self.f, self.sk
        y = 1230 + 500 * (1 - e) ** 2
        c.drawRoundRect(sk.Rect.MakeXYWH(60, y, 960, 300), 44, 44, self.paint(0xFF0B0E1A, alpha=0.92))
        c.drawRoundRect(sk.Rect.MakeXYWH(60, y, 960, 300), 44, 44, self.paint(0xFFFFC93C, 6))
        final = f.episode == 5
        self.text(c, "CHAMPION" if final else "GRAND FINAL", W / 2, y + 66, 50, 0xFFFFC93C)
        places = [f.team[f.winner]] if final else [*f.finalists, f.team[f.winner]]
        for k in range(1 if final else 4):
            x = W / 2 if final else 180 + k * 240
            if k < len(places):
                c.save()
                c.translate(x, y + 178 - (abs(math.sin(t * 7)) * 14 if k == len(places) - 1 else 0))
                c.scale(1.05, 1.05)
                faces.draw(sk, c, places[k], "happy", t)
                c.restore()
                self.text(c, CAST[places[k]][0], x, y + 278, 36, CAST[places[k]][1])
            else:
                c.drawCircle(x, y + 172, 52, self.paint(0xFF2B3463))
                self.text(c, "?", x, y + 200, 80 + 8 * math.sin(t * 8 + k), 0xFFFFFFFF)

    def scoreboard(self, c, t, leader, over):
        sk = self.sk
        c.drawRoundRect(sk.Rect.MakeXYWH(60, 130, 960, 210), 44, 44, self.paint(0xFF0B0E1A, alpha=0.88))
        dead = {i: o for o, i, _ in self.f.outs if self.f.at(o) <= t}
        for i in range(4):
            x = 180 + i * 240
            if i in dead:
                c.saveLayerAlpha(None, 75)
            self.character(c, i, x, 226, 43, mood="scared" if i in dead else "happy" if i == leader and t > OPEN_AT else "calm", t=t)
            self.text(c, self.f.cast[i][0], x, 316, 34, self.f.cast[i][1])
            if i in dead:
                c.restore()
                for a in (-1, 1):
                    c.drawLine(x - 40, 222 - 40 * a, x + 40, 222 + 40 * a, self.paint(0xFFFF3B4E, 15))
        now = [(at, s) for at, s in self.caps if at <= t]
        if now and t - now[-1][0] < (self.f.outro if over > 0 else 1.7):
            at, said = now[-1]
            first, _, rest = said.partition("! ")
            pop = 1 + 0.15 * math.exp(-(t - at) * 13)
            color = next((col for name, col in self.f.cast if name in first), 0xFFFFFFFF)
            c.save()
            c.translate(W / 2, 470)
            c.scale(pop, pop)
            self.text(c, first.upper().rstrip("!") + "!", 0, 0, 84, color, 22)
            if rest:
                self.text(c, rest.upper(), 0, 82, 56, edge=18)
            c.restore()
        if OPEN_AT - 1.2 < t < OPEN_AT + 0.35:
            number = math.ceil((OPEN_AT - t) / 0.4)
            self.text(c, str(number) if number > 0 else "GO!", W / 2, 1010, 260, edge=40)


def _segment(args) -> str:
    fight, start, stop, out = args
    painter = Painter(fight)
    cmd = [producer.ffmpeg(), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-threads", "1", "-pix_fmt", "yuv420p", out]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as p:
        for n in range(start, stop):
            p.stdin.write(painter.frame(n))
        p.stdin.close()
        if p.wait():
            raise RuntimeError("FFmpeg could not encode the video.")
    return out


# --- sound ------------------------------------------------------------------


def _add(track: np.ndarray, at: float, sound: np.ndarray) -> None:
    i = max(0, int(at * RATE))
    part = sound[: max(0, len(track) - i)]
    track[i : i + len(part)] += part


def soundtrack(f: Fight, seconds: float, seed: int) -> np.ndarray:
    n = int(seconds * RATE)
    rng, effects, music = np.random.default_rng(seed), np.zeros(n, np.float32), np.zeros(n, np.float32)
    def tone(freq, length, decay, bend=0.0):
        t = np.arange(int(length * RATE)) / RATE
        return (np.sin(2 * np.pi * (freq * t + bend * t * t / 2)) * np.exp(-t * decay)).astype(np.float32)
    def noise(length, decay):
        t = np.arange(int(length * RATE)) / RATE
        return (rng.standard_normal(len(t)) * np.exp(-t * decay)).astype(np.float32)
    # original beat: it gains a layer each time somebody goes out
    exits = [(f.at(t), i, how) for t, i, how in f.outs]
    beat, root = 60 / float(rng.integers(156, 172)), 55 * 2 ** (rng.integers(0, 6) / 12)
    riff = rng.choice([0, 0, 3, 5, 7, 10, 12], 16)
    kick, hat = tone(120, 0.2, 18, -350), noise(0.05, 90)
    end = exits[-1][0]
    for i in range(int(seconds / (beat / 4))):
        at = i * beat / 4
        level = sum(at > o for o, *_ in exits[:2])
        if at < OPEN_AT:
            continue
        if i % 4 == 0:
            _add(music, at, 0.55 * kick)
        if i % 2 == 0:
            _add(music, at, 0.10 * hat)
        _add(music, at, 0.16 * np.tanh(2 * tone(root * 2 ** (riff[i % 16] / 12), 0.16, 14)))
        if level > 0 and i % 2 == 0:
            _add(music, at, 0.09 * tone(root * 8 * 2 ** (riff[(i * 3) % 16] / 12), 0.2, 16))
        if level > 1 and i % 8 == 4:
            _add(music, at, 0.22 * noise(0.14, 26))
    music[int(end * RATE) :] *= 0.35
    for i in range(4):
        _add(effects, OPEN_AT - 1.2 + i * 0.4, 0.25 * tone(880 if i == 3 else 440, 0.16, 16))
    heard = -1.0
    for at, who, power in f.hits:
        at = f.at(at)
        if at - heard > 0.045:
            _add(effects, at, (0.06 + 0.2 * power) * tone([523, 392, 330, 659][who], 0.2, 16, 1500 * power))
            heard = at
    near = np.repeat([max(0.05, 1 - (min(b[1] for b in f.balls[k] if b) - f.saw[k]) / 900) for k in f.shown], RATE // FPS)[:n]
    buzz_t = np.arange(len(near)) / RATE
    effects[: len(near)] += (0.07 * np.clip(near, 0, 1) * np.sign(np.sin(2 * np.pi * 96 * buzz_t)) * (0.7 + 0.3 * np.sin(2 * np.pi * 23 * buzz_t))).astype(np.float32)

    def scream(pitch, length=0.75):
        """A cartoon "aaah": a wobbling, falling voice made of harmonics shaped like an open mouth."""
        t = np.arange(int(length * RATE)) / RATE
        base = pitch * (1.25 - 0.7 * t / length) * (1 + 0.05 * np.sin(2 * np.pi * 13 * t))
        phase, out = 2 * np.pi * np.cumsum(base) / RATE, 0
        for h in range(1, 14):
            out = out + np.sin(h * phase) * (np.exp(-(((h * base - 900) / 320) ** 2)) + 0.7 * np.exp(-(((h * base - 1500) / 380) ** 2)) + 0.12 / h)
        return (0.3 * out * np.minimum(1, t / 0.02) * np.minimum(1, (length - t) / 0.2)).astype(np.float32)

    def low(length, decay):
        return np.convolve(noise(length, decay), np.ones(60) / 8, mode="same").astype(np.float32)

    for at, *_ in f.booms:
        _add(effects, f.at(at), 0.5 * low(0.7, 6) + 0.5 * tone(95, 0.7, 6, -60))
    for at, who, how in exits:
        _add(effects, at - 0.55, scream([430, 520, 340, 610][who]))
        if how == "zap":
            z = np.arange(int(0.5 * RATE)) / RATE
            _add(effects, at, (0.35 * np.sign(np.sin(2 * np.pi * 120 * z)) * rng.uniform(0.2, 1, len(z)) * np.exp(-z * 5)).astype(np.float32))
        else:
            _add(effects, at, 0.6 * low(0.5, 9))
            _add(effects, at, 0.5 * tone(180, 0.35, 9, -350))
        _add(effects, at + 0.35, 0.18 * tone(300, 0.9, 2.5, 900))  # the ghost leaves
    for k, step in enumerate((0, 4, 7, 12, 16)):
        _add(effects, end + 0.1 + k * 0.09, 0.2 * tone(523 * 2 ** (step / 12), 0.7, 5))
    speech = np.zeros(n, np.float32)
    free = 0.0
    for at, text in lines(f):
        said = voice.speak(text)
        said = np.interp(np.arange(0, len(said), 1.12), np.arange(len(said)), said).astype(np.float32)  # faster and sillier
        at = max(at, free)
        _add(speech, at, 0.95 * said / (np.abs(said).max() + 1e-6))
        free = at + len(said) / RATE + 0.05
    level = np.convolve(np.abs(speech[:: RATE // 100]), np.ones(18) / 18, mode="same")
    duck = np.interp(np.arange(n), np.arange(len(level)) * (RATE // 100), 1 - 0.6 * np.clip(level * 14, 0, 1))
    return np.tanh(speech + (music * 0.8 + effects) * duck)


def details(f: Fight, number: int) -> dict:
    """Never gives the winner away."""
    names = [n for n, _ in f.cast]
    title = f"Pick one: who survives? Round {number}"
    if f.episode:
        title = ["Only 1 of these heroes reaches the final 😱", "The superstars fight for the final 😳", "4 villains, 1 ticket to the final 😈",
                 "Last ticket to the grand final 👀", "GRAND FINAL: only one champion 🏆"][f.episode - 1] + f" | Who Survives? Ep {f.episode}"
    if f.episode and f.season >= seasons.FIRST_SEASON:
        a = seasons.arena(f.season)
        title = [f"{' vs '.join(names)} in the {a.name} {a.emoji}", f"{names[0]} or {names[1]}? Only one can reach the final {a.emoji}", f"Can {names[2]} survive the {a.name}? {a.emoji}",
                 f"Last ticket to the {a.name} final {a.emoji}", f"{a.name} GRAND FINAL: {' vs '.join(names)} {a.emoji}"][f.episode - 1] + " | Who Survives?"
    return {"title": title, "season": f.season, "episode": f.episode,
            "description": f"{', '.join(names[:3])} or {names[3]}? Comment your pick before the saws, hammers, lasers and bombs do their job.\n\nReal physics simulation. We simulate many random courses and show one with its real result; only the exits are slowed down.\n"
                           f"Course code: {f.seed}\n\n#shorts #whosurvives #simulation #animation #marblerace",
            "winner": names[f.winner], "winner_id": f.team[f.winner], "seconds": round(len(f.shown) / FPS + f.outro, 1), "seed": f.seed}


def build(seed: int, number: int, out: Path, episode: int = 0, finalists: list[int] | None = None, season: int = 0) -> dict:
    import wave

    out.mkdir(parents=True, exist_ok=True)
    f = pick(seed, season=season)
    if episode:
        f.episode, f.finalists = episode, finalists or []
        f.team = list(f.finalists) if episode == 5 else seasons.team(season, episode)
    total = len(f.shown) + int(f.outro * FPS)
    cuts = np.linspace(0, total, 9).astype(int)
    with ProcessPoolExecutor() as pool:
        names = list(pool.map(_segment, [(f, int(a), int(b), str(out / f"part{i}.mp4")) for i, (a, b) in enumerate(zip(cuts, cuts[1:], strict=False))]))
    audio = soundtrack(f, total / FPS, f.seed)
    with wave.open(str(out / "mix.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((audio / np.abs(audio).max() * 32000).astype("<i2").tobytes())
    (out / "parts.txt").write_text("".join(f"file '{Path(x).name}'\n" for x in names))
    squeezed = out / "level.wav"
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-i", str(out / "mix.wav"), "-af", "acompressor=threshold=-18dB:ratio=4:attack=5:release=80", str(squeezed)])
    gain = -14 - producer.loudness(squeezed)["lufs"]
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-f", "concat", "-i", str(out / "parts.txt"), "-i", str(out / "mix.wav"), "-c:v", "copy",
                  "-af", f"acompressor=threshold=-18dB:ratio=4:attack=5:release=80,volume={gain:.2f}dB,alimiter=limit=0.84:level=false", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-movflags", "+faststart", "-shortest", str(out / "final.mp4")])
    for x in (*names, out / "parts.txt", out / "mix.wav", squeezed):
        Path(x).unlink()
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-ss", "0.7", "-i", str(out / "final.mp4"), "-frames:v", "1", "-update", "1", "-q:v", "2", str(out / "cover.jpg")])
    facts = {**details(f, number), **producer.loudness(out / "final.mp4"), "voice": voice.engine_name()}
    (out / "details.json").write_text(json.dumps(facts, indent=1), encoding="utf-8")
    return facts


def tournament(season: int, out: Path) -> list[dict]:
    """Five linked videos: four semi-finals, then a final between their real winners."""
    made, winners = [], []
    for episode in range(1, 6):
        made.append(build(season * 100_000 + episode * 1000, episode, out / f"ep{episode}", episode, winners, season))
        winners = [*winners, made[-1]["winner_id"]]
        print(f"Episode {episode} is ready.", flush=True)
    return made


def prepare_next(out: Path) -> dict | None:
    """Make the next video of the 30-day plan, with a picture sheet to check and the upload request to send."""
    plan = seasons.upcoming()
    if plan is None:
        return None
    season, episode, finalists = plan
    facts = build(season * 100_000 + episode * 1000, episode, out, episode, finalists, season)
    video = out / "final.mp4"
    producer.run([producer.ffmpeg(), "-v", "error", "-y", "-i", str(video), "-vf", "fps=1/2.6,scale=270:-1,tile=6x2", "-frames:v", "1", "-update", "1", str(out / "sheet.png")])
    request = {
        "method": "POST", "url": "https://www.googleapis.com/upload/youtube/v3/videos",
        "querystring": {"uploadType": "resumable", "part": "snippet,status"},
        "headers": {"Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(video.stat().st_size)},
        "body": json.dumps({"snippet": {"title": facts["title"], "description": facts["description"], "tags": ["who survives", "simulation", "marble race", "animation", "tournament"],
                                        "categoryId": "24", "defaultLanguage": "en", "defaultAudioLanguage": "en"}, "status": {"privacyStatus": "public"}}, ensure_ascii=False),
    }
    (out / "request.json").write_text(json.dumps(request, indent=1, ensure_ascii=False), encoding="utf-8")
    return facts


def send(out: Path, url: str) -> dict:
    """Send the video to an upload address that YouTube opened, then write it in the posting log."""
    if not url.startswith("https://www.googleapis.com/upload/youtube/v3/videos?"):
        raise ValueError("That is not a YouTube upload address.")
    facts = json.loads((out / "details.json").read_text(encoding="utf-8"))
    plan = seasons.upcoming()
    if plan is None or plan[:2] != (facts["season"], facts["episode"]) or seasons.too_soon():
        raise ValueError("This episode is not due: it was already posted, or the last post was too recent.")
    reply = httpx.put(url, content=(out / "final.mp4").read_bytes(), headers={"Content-Type": "video/mp4"}, timeout=300)
    reply.raise_for_status()
    video = reply.json()
    seasons.record(facts, video["id"])
    return {"link": f"https://www.youtube.com/shorts/{video['id']}", "title": video["snippet"]["title"], **video["status"]}
