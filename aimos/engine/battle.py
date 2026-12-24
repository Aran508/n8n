"""Who Survives? Four characters fall through a random course while saws chase them. The last one alive wins.

The physics decides everything. Many random courses are simulated and one with a close, well-paced fight is chosen;
the chosen fight is then shown exactly as it happened. Nothing in a fight is moved or edited.
"""

import json
import math
import subprocess
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pymunk

from . import producer, voice
from .voice import RATE

W, H, FPS, R = 1080, 1920, 60, 46
OPEN_AT, OUTRO = 2.4, 3.6
CAST = [("Blaze", 0xFFFF4D4D), ("Drip", 0xFF3DA9FF), ("Moss", 0xFF43D675), ("Volt", 0xFFFFC93C)]
SECTIONS = ["pegs", "spinners", "funnel", "ramps", "gate", "bumpers", "cross"]


@dataclass
class Fight:
    seed: int
    parts: list[dict]                                       # the course: every obstacle and how it moves
    balls: list[list[tuple | None]] = field(default_factory=list)  # per frame, per character: x, y, vx, vy or None
    saw: list[float] = field(default_factory=list)
    outs: list[tuple[float, int]] = field(default_factory=list)
    hits: list[tuple[float, int, float]] = field(default_factory=list)
    winner: int = -1

    @property
    def seconds(self) -> float:
        return len(self.balls) / FPS


def course(rng: np.random.Generator) -> list[dict]:
    parts, y, last = [], 560.0, ""
    while y < 24_000:
        kind = rng.choice([k for k in SECTIONS if k != last])
        last, flip = kind, rng.choice([-1, 1])
        if kind == "pegs":
            for row in range(4):
                for x in range(150 + (row % 2) * 97, 980, 195):
                    parts.append({"k": "peg", "x": x + float(rng.uniform(-14, 14)), "y": y + row * 165, "r": 22})
            y += 760
        elif kind == "spinners":
            for i, x in enumerate((300, 780)):
                parts.append({"k": "bar", "x": x, "y": y + 130 + i * 230, "len": 330, "w": float(flip * rng.uniform(1.6, 2.8)), "arms": 1})
            y += 680
        elif kind == "funnel":
            mid = float(rng.uniform(380, 700))
            parts.append({"k": "ramp", "a": (30, y), "b": (mid - 85, y + 260)})
            parts.append({"k": "ramp", "a": (1050, y), "b": (mid + 85, y + 260)})
            parts.append({"k": "bump", "x": mid, "y": y + 480, "r": 62})
            y += 740
        elif kind == "ramps":
            for i in range(3):
                left = (i % 2 == 0) == (flip > 0)
                parts.append({"k": "ramp", "a": (30 if left else 1050, y + i * 260), "b": (820 if left else 260, y + i * 260 + 150)})
            y += 960
        elif kind == "gate":
            parts.append({"k": "gate", "y": y + 120, "gap": 200, "swing": 270, "w": float(rng.uniform(1.1, 1.7)), "phase": float(rng.uniform(0, 6))})
            y += 440
        elif kind == "bumpers":
            for i in range(5):
                parts.append({"k": "bump", "x": 230 + (i % 3) * 310 if i < 3 else 385 + (i - 3) * 310, "y": y + (i // 3) * 270 + 60, "r": 66})
            y += 640
        else:
            parts.append({"k": "bar", "x": 540, "y": y + 330, "len": 700, "w": float(flip * rng.uniform(0.9, 1.5)), "arms": 2})
            y += 820
    return parts


def gate_x(part: dict, t: float) -> float:
    return 540 + part["swing"] * math.sin(part["w"] * t + part["phase"])


def simulate(seed: int, limit: float = 50) -> Fight:
    rng = np.random.default_rng(seed)
    fight = Fight(seed, course(rng))
    space = pymunk.Space()
    space.gravity = (0, 1150)
    fixed = space.static_body
    for x in (0, W):
        wall = pymunk.Segment(fixed, (x, -3000), (x, 30_000), 30)
        wall.elasticity, wall.friction = 0.6, 0.2
        space.add(wall)
    door = pymunk.Segment(fixed, (30, 330), (1050, 330), 14)
    door.elasticity = 0.5
    space.add(door)
    movers = []
    for p in fight.parts:
        if p["k"] in ("peg", "bump"):
            shapes = [pymunk.Circle(fixed, p["r"], (p["x"], p["y"]))]
            shapes[0].elasticity = 1.25 if p["k"] == "bump" else 0.65
            space.add(*shapes)
        elif p["k"] == "ramp":
            shapes = [pymunk.Segment(fixed, p["a"], p["b"], 13)]
            shapes[0].elasticity = 0.35
            space.add(*shapes)
        else:
            body = pymunk.Body(body_type=pymunk.Body.KINEMATIC)
            if p["k"] == "bar":
                body.position, body.angular_velocity = (p["x"], p["y"]), p["w"]
                half = p["len"] / 2
                ends = [((-half, 0), (half, 0)), ((0, -half), (0, half))][: p["arms"]]
            else:
                body.position, g = (gate_x(p, 0), p["y"]), p["gap"] / 2
                ends = [((-1100, 0), (-g, 0)), ((g, 0), (1100, 0))]
                movers.append((body, p))
            shapes = [pymunk.Segment(body, a, b, 13) for a, b in ends]
            for s in shapes:
                s.elasticity = 0.6
            space.add(body, *shapes)
        for s in shapes:
            s.friction = 0.25
    bodies = []
    for i, x in enumerate(rng.permutation([210, 430, 650, 870])):
        body = pymunk.Body(1, pymunk.moment_for_circle(1, 0, R))
        body.position = (float(x + rng.uniform(-18, 18)), 200)
        shape = pymunk.Circle(body, R)
        shape.elasticity, shape.friction, shape.collision_type = 0.72, 0.25, i + 1
        space.add(body, shape)
        bodies.append(body)
    clock = [0.0]

    def hit(arbiter, _space, _data):
        power = arbiter.total_impulse.length
        if arbiter.is_first_contact and power > 130:
            for s in arbiter.shapes:
                if s.collision_type:
                    fight.hits.append((clock[0], s.collision_type - 1, min(1.0, power / 1100)))

    for i in range(4):
        space.on_collision(i + 1, None, post_solve=hit)
    alive, saw, opened = [0, 1, 2, 3], -900.0, False
    step = 1 / 240
    while clock[0] < limit:
        for _ in range(240 // FPS):
            t = clock[0]
            if not opened and t >= OPEN_AT:
                space.remove(door)
                opened = True
            for body, p in movers:
                body.velocity = ((gate_x(p, t + step) - body.position.x) / step, 0)
            if opened:
                saw += (215 + 9.5 * (t - OPEN_AT)) * step
            space.step(step)
            clock[0] += step
            for b in bodies:
                if b.velocity.length > 1500:
                    b.velocity = b.velocity.normalized() * 1500
        for i in list(alive):
            if bodies[i].position.y - R * 0.4 < saw:
                alive.remove(i)
                fight.outs.append((clock[0], i))
                space.remove(bodies[i], *bodies[i].shapes)
        fight.balls.append([(*bodies[i].position, *bodies[i].velocity) if i in alive else None for i in range(4)])
        fight.saw.append(saw)
        if len(alive) <= 1:
            fight.winner = alive[0] if alive else -1
            break
    return fight


def excitement(f: Fight) -> float:
    """Higher is better: a good length, evenly spread exits, changing leaders and a close finish."""
    if f.winner < 0 or not 22 <= f.seconds <= 40:
        return -1
    times = [OPEN_AT, *(t for t, _ in f.outs)]
    gaps = np.diff(times)
    if gaps.min() < 2.5 or gaps[0] < 4:
        return -1
    leaders = [max((b[1], i) for i, b in enumerate(row) if b)[1] for row in f.balls[int(OPEN_AT * FPS) :: 15]]
    changes = sum(a != b for a, b in zip(leaders, leaders[1:], strict=False))
    tail = [row for row in f.balls[-6 * FPS : -1] if sum(b is not None for b in row) == 2]
    apart = np.mean([abs(np.diff([b[1] for b in row if b])[0]) for row in tail]) if tail else 2000
    was_last = sum(min((b[1], i) for i, b in enumerate(row) if b)[1] == f.winner for row in f.balls[int(OPEN_AT * FPS) :: 15]) / len(leaders)
    return 5 * min(changes, 14) / 14 + 4 * was_last + 3 * max(0, 1 - apart / 1200) + 2 * (1 - gaps.std() / gaps.mean())


def _score(seed: int) -> tuple[float, int]:
    return excitement(simulate(seed)), seed


def pick(start: int, count: int = 160) -> Fight:
    with ProcessPoolExecutor() as pool:
        best = max(pool.map(_score, range(start, start + count), chunksize=8))
    if best[0] < 0:
        raise RuntimeError("No good fight in this batch. Try another --seed.")
    return simulate(best[1])


# --- pictures ---------------------------------------------------------------


def camera(f: Fight) -> list[tuple[float, float]]:
    """Centre and zoom per frame: keeps the leader and, when possible, the last one in view."""
    out, cy, zoom = [], 420.0, 1.0
    for row in f.balls:
        ys = [b[1] for b in row if b]
        top, low = min(ys) - 430, max(ys) + 520
        want_zoom = min(1.0, max(0.6, H / (low - top)))
        want = (top + low) / 2 if low - top <= H / 0.6 else low - H / 1.2
        zoom += (want_zoom - zoom) * 0.05
        cy += (want - cy) * 0.09
        out.append((cy, zoom))
    return out


def lines(f: Fight) -> list[tuple[float, str]]:
    """Commentary, built only from what really happened."""
    said = [(0.1, "Pick one! Only one survives.")]
    left = ["Three left!", "Only two left!"]
    events = [(t, f"{CAST[i][0]} is out! {left[n]}") for n, (t, i) in enumerate(f.outs[:2])]
    end = f.outs[-1][0]
    events.append((end + 0.15, f"{CAST[f.winner][0]} survives! Who wins next time?"))
    busy = [(t - 2.6, t + 2.6) for t, _ in events] + [(0, OPEN_AT + 1.6)]
    leader, since = None, 0.0
    for n in range(0, len(f.balls), 6):
        t, row = n / FPS, f.balls[n]
        first = max((b[1], i) for i, b in enumerate(row) if b)[1]
        low = min((b[1] - f.saw[n], i) for i, b in enumerate(row) if b)
        if first != leader:
            leader, since = first, t
        text = None
        if low[0] < 190:
            text = f"{CAST[low[1]][0]} is in trouble!"
        elif 0.5 < t - since < 0.65:
            text = f"{CAST[first][0]} takes the lead!"
        if text and all(not a < t < b for a, b in busy) and text not in [x for _, x in events]:
            events.append((t, text))
            busy.append((t - 2.4, t + 2.4))
    return said + sorted(events)


class Painter:
    def __init__(self, f: Fight):
        import skia

        self.sk, self.f, self.cam = skia, f, camera(f)
        family = "Inter" if skia.FontMgr().matchFamily("Inter").count() else None
        self.face = skia.Typeface(family, skia.FontStyle.Bold())
        self.surface = skia.Surface(W, H)
        self.order = [i for _, i in f.outs]
        self.caps = [(t, s) for t, s in lines(f)]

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
        x -= font.measureText(s) / 2
        if edge:
            c.drawString(s, x, y, font, self.paint(0xFF0B0E1A, edge))
        c.drawString(s, x, y, font, self.paint(color))

    def character(self, c, i, x, y, r, vx=0.0, vy=0.0, mood="calm", t=0.0):
        dark, color = 0xFF0B0E1A, CAST[i][1]
        speed = min(1.0, math.hypot(vx, vy) / 1500)
        c.save()
        c.translate(x, y)
        angle = math.degrees(math.atan2(vy, vx)) if speed > 0.05 else 0
        c.rotate(angle)
        c.scale(1 + 0.16 * speed, 1 - 0.13 * speed)
        c.rotate(-angle)
        c.scale(r / 46, r / 46)
        # each one has its own silhouette, so they are recognisable without colour
        p, sk = sk_path(self.sk, i, t), self.sk
        c.drawPath(p, self.paint(dark, 14))
        c.drawPath(p, self.paint(color))
        c.drawCircle(0, 0, 46, self.paint(dark, 12))
        c.drawCircle(0, 0, 46, self.paint(color))
        c.drawOval(sk.Rect.MakeXYWH(-30, -40, 34, 18), self.paint(0xFFFFFFFF, alpha=0.35))
        lx, ly = 7 * vx / 900, 7 * max(-1, min(1, vy / 900))
        big = 17 if mood == "scared" else 14
        for ex in (-17, 17):
            c.drawCircle(ex, -6, big, self.paint(0xFFFFFFFF))
            c.drawCircle(ex, -6, big, self.paint(dark, 3))
            c.drawCircle(ex + max(-6, min(6, lx)), -6 + ly, 5 if mood == "scared" else 7.5, self.paint(dark))
        if mood == "scared":
            c.drawOval(sk.Rect.MakeXYWH(-10, 14, 20, 21), self.paint(dark))
        elif mood == "happy":
            c.drawArc(sk.Rect.MakeXYWH(-19, 1, 38, 32), 0, 180, True, self.paint(dark))
        else:
            c.drawLine(-10, 22, 10, 20, self.paint(dark, 5))
            c.drawLine(-31, -26, -8, -19, self.paint(dark, 6))
            c.drawLine(31, -26, 8, -19, self.paint(dark, 6))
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
            near = [h for h in self.f.hits if 0 <= t - h[0] < 0.14]
            glow = any((b := self.f.balls[min(len(self.f.balls) - 1, int(h[0] * FPS))][h[1]]) and math.hypot(b[0] - p["x"], b[1] - p["y"]) < 160 for h in near)
            r = p["r"] * (1.12 if glow else 1)
            c.drawCircle(p["x"], p["y"], r, self.paint(dark, 12))
            c.drawCircle(p["x"], p["y"], r, self.paint(0xFFFF6FC8 if not glow else 0xFFFFFFFF))
            c.drawCircle(p["x"], p["y"], r * 0.55, self.paint(0xFFFFFFFF, 9, 0.8))
        elif p["k"] == "ramp":
            beam(p["a"], p["b"], 0xFF7C5CFF)
        elif p["k"] == "bar":
            for arm in range(p["arms"]):
                a = p["w"] * t + arm * math.pi / 2
                dx, dy = math.cos(a) * p["len"] / 2, math.sin(a) * p["len"] / 2
                beam((p["x"] - dx, p["y"] - dy), (p["x"] + dx, p["y"] + dy), 0xFFFF9F43)
            c.drawCircle(p["x"], p["y"], 15, self.paint(dark))
        else:
            x, g = gate_x(p, t), p["gap"] / 2
            beam((48, p["y"]), (x - g, p["y"]), 0xFF2ED3C6)
            beam((x + g, p["y"]), (1032, p["y"]), 0xFF2ED3C6)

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

    def frame(self, n: int) -> bytes:
        f, sk, c = self.f, self.sk, self.surface.getCanvas()
        last = len(f.balls) - 1
        k, t = min(n, last), n / FPS
        world_t = k / FPS
        cy, zoom = self.cam[k]
        row, over = f.balls[k], n - last
        if over > 0:  # the end: move in on the survivor
            e = min(1, over / 35)
            e = e * e * (3 - 2 * e)
            win = row[f.winner]
            cx, cy, zoom = 540 + (win[0] - 540) * e, cy + (win[1] - cy) * e, zoom + (1.7 - zoom) * e
        else:
            cx = 540
        shake = sum(18 * math.exp(-(t - o) * 7) for o, _ in f.outs if 0 <= t - o < 0.8)
        sx, sy = shake * math.sin(t * 91), shake * math.cos(t * 77)
        c.clear(0xFF151A33)
        c.save()
        c.translate(W / 2 + sx, H / 2 + sy)
        c.scale(zoom, zoom)
        c.translate(-cx, -cy)
        top, low = cy - H / 2 / zoom - 100, cy + H / 2 / zoom + 100
        for y in range(int(top // 240) * 240, int(low), 240):  # moving stripes make the speed visible
            path = sk.Path()
            path.addPoly([sk.Point(30, y), sk.Point(540, y + 110), sk.Point(1050, y), sk.Point(1050, y + 100), sk.Point(540, y + 210), sk.Point(30, y + 100)], True)
            c.drawPath(path, self.paint(0xFF1C2344))
        for x in (-600, 1050):
            c.drawRect(sk.Rect.MakeXYWH(x, top, 630, low - top), self.paint(0xFF2B3463))
        c.drawLine(30, top, 30, low, self.paint(0xFF5B6BC7, 8))
        c.drawLine(1050, top, 1050, low, self.paint(0xFF5B6BC7, 8))
        if world_t < OPEN_AT:
            c.drawLine(30, 330, 1050, 330, self.paint(0xFFFFFFFF, 26))
        for p in f.parts:
            y = p.get("y", p.get("a", (0, 0))[1])
            if top - 500 < y < low + 500:
                self.obstacle(c, p, world_t)
        for i in range(4):
            for back in range(14, 0, -2):
                b = f.balls[max(0, k - back)][i]
                if b and row[i] and over <= 0:
                    c.drawCircle(b[0], b[1], R * (1 - back / 17), self.paint(CAST[i][1], alpha=0.16))
        saw = f.saw[k] - max(0, over) * 9
        self.saws(c, saw, t)
        leader = max((b[1], i) for i, b in enumerate(row) if b)[1]
        for i, b in enumerate(row):
            if b:
                mood = "happy" if over > 0 else "scared" if b[1] - saw < 420 else "happy" if i == leader and world_t > OPEN_AT else "calm"
                hop = -abs(math.sin(over / 9)) * 46 if over > 0 else 0
                self.character(c, i, b[0], b[1] + hop, R, *((0, 0) if over > 0 else b[2:]), mood, t)
        for o, i in f.outs:
            age = t - o
            if 0 <= age < 1.2:
                b = f.balls[max(0, int(o * FPS) - 2)][i]
                if b:
                    rng = np.random.default_rng(i + 5)
                    for a, v, s in zip(rng.uniform(0, 6.28, 46), rng.uniform(250, 1000, 46), rng.uniform(7, 22, 46), strict=True):
                        c.drawCircle(b[0] + math.cos(a) * v * age, b[1] + math.sin(a) * v * age + 900 * age * age, s * (1 - age / 1.2), self.paint(CAST[i][1]))
        c.restore()
        if over > 0:
            rng = np.random.default_rng(3)
            for x, y, v, w in zip(rng.uniform(0, W, 90), rng.uniform(-1500, 0, 90), rng.uniform(500, 900, 90), rng.integers(0, 4, 90), strict=True):
                c.save()
                c.translate(x + 30 * math.sin(t * 4 + x), (y + v * over / FPS))
                c.rotate(t * 200 + x)
                c.drawRect(sk.Rect.MakeXYWH(-9, -14, 18, 28), self.paint(CAST[w][1]))
                c.restore()
        self.scoreboard(c, t, leader, over)
        return self.surface.makeImageSnapshot().toarray(colorType=self.sk.kRGBA_8888_ColorType).tobytes()

    def scoreboard(self, c, t, leader, over):
        sk = self.sk
        c.drawRoundRect(sk.Rect.MakeXYWH(60, 130, 960, 210), 44, 44, self.paint(0xFF0B0E1A, alpha=0.88))
        dead = {i: o for o, i in self.f.outs if o <= t}
        for i in range(4):
            x = 180 + i * 240
            if i in dead:
                c.saveLayerAlpha(None, 75)
            self.character(c, i, x, 222, 50, mood="scared" if i in dead else "happy" if i == leader and t > OPEN_AT else "calm", t=t)
            self.text(c, CAST[i][0], x, 316, 34, CAST[i][1])
            if i in dead:
                c.restore()
                for a in (-1, 1):
                    c.drawLine(x - 40, 222 - 40 * a, x + 40, 222 + 40 * a, self.paint(0xFFFF3B4E, 15))
        now = [(at, s) for at, s in self.caps if at <= t]
        if now and t - now[-1][0] < (OUTRO if over > 0 else 2.2):
            at, said = now[-1]
            first, _, rest = said.partition("! ")
            pop = 1 + 0.35 * math.exp(-(t - at) * 13)
            color = next((col for name, col in CAST if first.startswith(name)), 0xFFFFFFFF)
            c.save()
            c.translate(W / 2, 470)
            c.scale(pop, pop)
            self.text(c, first.upper().rstrip("!") + "!", 0, 0, 78 if len(first) < 21 else 64, color, 22)
            if rest:
                self.text(c, rest.upper(), 0, 82, 56, edge=18)
            c.restore()
        if 0.9 < t < OPEN_AT + 0.35:
            number = math.ceil((OPEN_AT - t) * 2)
            self.text(c, str(number) if number > 0 else "GO!", W / 2, 1010, 260, edge=40)


def sk_path(skia, i: int, t: float):
    """The part that makes each silhouette different: flame, drop, leaf, lightning."""
    p, w = skia.Path(), 5 * math.sin(t * 11 + i)
    points = [
        [(-34, -28), (-30 + w, -78), (-10, -54), (4 + w, -96), (14, -54), (34 + w, -74), (34, -28)],
        [(-30, -32), (-8, -62), (6 + w, -98), (14, -60), (30, -32)],
        [(-4, -40), (-34 + w, -88), (-2, -72), (2, -58), (30 - w, -92), (8, -40)],
        [(-14, -38), (-30 + w, -72), (-6, -68), (-10 + w, -102), (26, -62), (6, -62), (16, -38)],
    ][i]
    p.addPoly([skia.Point(*q) for q in points], True)
    return p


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
    beat, root = 60 / float(rng.integers(132, 148)), 55 * 2 ** (rng.integers(0, 6) / 12)
    riff = rng.choice([0, 0, 3, 5, 7, 10, 12], 16)
    kick, hat = tone(120, 0.2, 18, -350), noise(0.05, 90)
    end = f.outs[-1][0]
    for i in range(int(seconds / (beat / 4))):
        at = i * beat / 4
        level = sum(at > o for o, _ in f.outs[:2])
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
        _add(effects, 0.9 + i * 0.5, 0.25 * tone(880 if i == 3 else 440, 0.16, 16))
    heard = -1.0
    for at, who, power in f.hits:
        if at - heard > 0.045:
            _add(effects, at, (0.06 + 0.2 * power) * tone([523, 392, 330, 659][who], 0.18, 22, 200))
            heard = at
    near = np.repeat([max(0.05, 1 - min(b[1] for b in row if b) / 900 + s / 900) for row, s in zip(f.balls, f.saw, strict=True)], RATE // FPS)[:n]
    buzz_t = np.arange(len(near)) / RATE
    effects[: len(near)] += (0.07 * np.clip(near, 0, 1) * np.sign(np.sin(2 * np.pi * 96 * buzz_t)) * (0.7 + 0.3 * np.sin(2 * np.pi * 23 * buzz_t))).astype(np.float32)
    for at, _ in f.outs:
        _add(effects, at, 0.45 * noise(0.45, 9))
        _add(effects, at, 0.45 * tone(620, 0.55, 5, -1000))
    for k, step in enumerate((0, 4, 7, 12, 16)):
        _add(effects, end + 0.1 + k * 0.09, 0.2 * tone(523 * 2 ** (step / 12), 0.7, 5))
    speech = np.zeros(n, np.float32)
    free = 0.0
    for at, text in lines(f):
        said = voice.speak(text)
        at = max(at, free)
        _add(speech, at, 0.95 * said / (np.abs(said).max() + 1e-6))
        free = at + len(said) / RATE + 0.05
    level = np.convolve(np.abs(speech[:: RATE // 100]), np.ones(18) / 18, mode="same")
    duck = np.interp(np.arange(n), np.arange(len(level)) * (RATE // 100), 1 - 0.6 * np.clip(level * 14, 0, 1))
    return np.tanh(speech + (music * 0.8 + effects) * duck)


def details(f: Fight, number: int) -> dict:
    """Never gives the winner away."""
    return {"title": f"Pick one: who survives? Round {number}",
            "description": f"Blaze, Drip, Moss or Volt? Comment your pick before the saws catch up.\n\nReal physics simulation. We simulate many random courses and show one exactly as it happened.\n"
                           f"Course code: {f.seed}\n\n#shorts #whosurvives #simulation #satisfying #marblerace",
            "winner": CAST[f.winner][0], "seconds": round(f.seconds + OUTRO, 1), "seed": f.seed}


def build(seed: int, number: int, out: Path) -> dict:
    import wave

    out.mkdir(parents=True, exist_ok=True)
    f = pick(seed)
    total = len(f.balls) + int(OUTRO * FPS)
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
