"""Four original anime-style heroes, drawn in code. The head is a circle of radius 46 around (0, 0).

They are our own designs. Do not turn them into existing characters or real people.
"""

import math

DARK, WHITE = 0xFF0B0E1A, 0xFFFFFFFF
SKIN = [0xFFFFD9B8, 0xFFF3E4F2, 0xFFC98F63, 0xFFFFCFA3]
SHADE = [0xFFF0B088, 0xFFD3BFE0, 0xFFA56E47, 0xFFE8A676]
IRIS = [0xFFFF7A00, 0xFF8A5CFF, 0xFF2FBF5B, 0xFF00B8D9]
# front hair, back hair, light streak
HAIR = [(0xFFFF4D4D, 0xFFB81E33, 0xFFFFA24D), (0xFF3DA9FF, 0xFF1C5FC4, 0xFFBDEBFF), (0xFF43D675, 0xFF1C8A4B, 0xFFC5F76B), (0xFFFFC93C, 0xFFFFC93C, 0xFFFFF3B0)]


def draw(sk, c, i: int, mood: str, t: float, lx: float = 0, ly: float = 0) -> None:
    w = 4 * math.sin(t * 11 + i)

    def paint(color, stroke=0.0, alpha=1.0):
        p = sk.Paint(AntiAlias=True, Color=color)
        p.setAlphaf(alpha)
        if stroke:
            p.setStyle(sk.Paint.kStroke_Style)
            p.setStrokeWidth(stroke)
            p.setStrokeCap(sk.Paint.kRound_Cap)
            p.setStrokeJoin(sk.Paint.kRound_Join)
        return p

    def shape(start, curves, color, edge=8.0):
        """A closed shape from quadratic curves: each one is (control x, control y, end x, end y)."""
        p = sk.Path()
        p.moveTo(*start)
        for q in curves:
            p.quadTo(*q)
        p.close()
        if edge:
            c.drawPath(p, paint(DARK, edge))
        c.drawPath(p, paint(color))

    def line(points, width, color=DARK):
        p = sk.Path()
        p.moveTo(*points[0])
        p.quadTo(*points[1], *points[2])
        c.drawPath(p, paint(color, width))

    front, back, light = HAIR[i]
    # behind the head
    if i == 0:
        shape((-46, 22), [(-74, 14, -80 + w, -14), (-62, -12, -56, -22), (-78, -44, -70 + w, -66), (-50, -52, -40, -48), (-42, -82, -18 + w, -104), (-14, -76, -4, -64),
                          (14, -86, 38 + w, -98), (30, -70, 36, -56), (58, -62, 76 + w, -54), (60, -38, 56, -22), (74, -12, 80 + w, 4), (60, 12, 46, 24)], back)
    elif i == 1:
        shape((-44, -26), [(-74, 20, -62 + w, 70), (-44, 62, -30, 40), (0, 54, 30, 40), (48, 66, 72 + w, 74), (64, 20, 44, -26), (0, -74, -44, -26)], back)
    elif i == 2:
        for s in (-1, 1):
            c.drawCircle(s * 46, -40, 27, paint(DARK, 8))
            c.drawCircle(s * 46, -40, 27, paint(back))
            c.drawCircle(s * 44, -44, 15, paint(front))
            shape((s * 50, -60), [(s * 52, -92, s * 82 + w, -92), (s * 80, -64, s * 50, -60)], light, 7)
    else:
        for s in (-1, 1):  # springy antennas with a spark on each end
            tip = (s * 46 + 2 * w, -92)
            for width, color in ((15, DARK), (7, 0xFF8D9BE8)):
                line([(s * 24, -36), (s * 20, -74), tip], width, color)
            c.drawCircle(*tip, 21 + w, paint(0xFFFFF27A, alpha=0.35))
            c.drawCircle(*tip, 13, paint(DARK, 7))
            c.drawCircle(*tip, 13, paint(0xFFFFF27A))
    c.drawCircle(0, 0, 46, paint(DARK, 9))
    c.drawCircle(0, 0, 46, paint(SKIN[i]))
    c.save()
    clip = sk.Path()
    clip.addCircle(0, 0, 46)
    c.clipPath(clip, True)
    c.drawCircle(0, -34, 46, paint(SHADE[i], alpha=0.75))
    for x in (-31, 31):
        c.drawOval(sk.Rect.MakeXYWH(x - 9, 15, 18, 9), paint(0xFFFF5C7A, alpha=0.5))
    c.restore()

    # eyes
    scared, happy = mood == "scared", mood == "happy"
    tall = 21 if scared else 17
    for s in (-1, 1):
        x = s * 19
        eye = sk.Rect.MakeXYWH(x - 13, 1 - tall, 26, 2 * tall)
        c.drawOval(eye, paint(WHITE))
        c.save()
        path = sk.Path()
        path.addOval(eye)
        c.clipPath(path, True)
        px, py = x + max(-5, min(5, lx)), 2 + max(-5, min(5, ly))
        if scared:
            c.drawCircle(px, py, 6, paint(IRIS[i]))
            c.drawCircle(px, py, 3, paint(DARK))
        else:
            c.drawOval(sk.Rect.MakeXYWH(px - 10, py - 14, 20, 28), paint(DARK))
            c.drawOval(sk.Rect.MakeXYWH(px - 8, py - 6, 16, 19), paint(IRIS[i]))
            c.drawOval(sk.Rect.MakeXYWH(px - 4, py - 6, 8, 11), paint(DARK))
            c.drawCircle(px - 4, py - 7, 4.6, paint(WHITE))
            c.drawCircle(px + 4, py + 6, 2.4, paint(WHITE))
        c.restore()
        c.drawOval(eye, paint(DARK, 2.5))
        line([(x - 14, -8), (x, -12 - tall * 0.65), (x + 14, -8)], 6)
        if i in (1, 2):
            line([(x + s * 13, -9), (x + s * 18, -10), (x + s * 20, -15)], 4)
        # brows carry the feeling
        if scared:
            line([(x - s * 11, -31), (x, -31), (x + s * 12, -23)], 5)
        elif not happy:
            line([(x - s * 12, -17), (x, -22), (x + s * 14, -28)], 6)

    # mouth
    if scared:
        jaw = 4 * math.sin(t * 40)
        c.drawOval(sk.Rect.MakeXYWH(-13, 17, 26, 25 + jaw), paint(DARK))
        c.drawOval(sk.Rect.MakeXYWH(-8, 31 + jaw, 16, 9), paint(0xFFFF6B7A))
        for s in (-1, 1):  # fountains of tears
            line([(s * 30, 14), (s * 50, 10 + w), (s * 60 + w, 34)], 9, 0xFF7FD8FF)
    elif happy:
        shape((-17, 20), [(0, 25, 17, 20), (13, 41, 0, 41), (-13, 41, -17, 20)], 0xFF7A1230, 5)
        c.drawRect(sk.Rect.MakeXYWH(-12, 22, 24, 6), paint(WHITE))
    else:
        line([(-8, 30), (2, 33), (12, 26)], 5)
    if i == 0:  # a fang and a plaster on the cheek
        if not scared:
            shape((7, 27), [(10, 27, 14, 25), (12, 32, 11, 35), (9, 32, 7, 27)], WHITE, 2)
        c.save()
        c.rotate(-20)
        c.drawRoundRect(sk.Rect.MakeXYWH(-44, 7, 20, 9), 4, 4, paint(DARK, 3))
        c.drawRoundRect(sk.Rect.MakeXYWH(-44, 7, 20, 9), 4, 4, paint(0xFFFFF1D6))
        c.restore()
    elif i == 2:
        for x, y in ((-34, 13), (-28, 17), (34, 13), (28, 17)):
            c.drawCircle(x, y, 1.9, paint(0xFF6E4225))

    # in front of the head
    if i == 0:
        shape((-48, -6), [(-54, -52, 0, -52), (54, -52, 48, -6), (42, -20, 34, -28), (30, -18, 24 + w / 2, -12), (18, -26, 10, -31), (4, -20, -4 + w / 2, -10), (-10, -24, -16, -31), (-24, -20, -30 + w / 2, -12), (-34, -22, -38, -26), (-44, -16, -48, -6)], front)
        line([(-28, -38), (-10, -46), (8, -44)], 6, light)
    elif i == 1:
        shape((-48, 6), [(-60, -56, 4, -54), (60, -52, 49, 10), (44, -12, 30, -28), (4, -22, -10, -34), (-8, 6, -34 + w / 2, 26), (-26, -2, -36, -14), (-42, -4, -48, 6)], front)
        line([(-30, -34), (-14, -46), (14, -42)], 6, light)
        shape((50, 20), [(60, 36, 50, 40), (40, 36, 50, 20)], light, 5)  # drop earring
    elif i == 2:
        shape((-49, 2), [(-56, -54, 0, -53), (56, -54, 49, 2), (46, -18, 36, -25), (18, -18, 0, -29), (-18, -18, -36, -25), (-46, -18, -49, 2)], front)
        shape((0, -50), [(-26 + w, -66, -14 + w, -92), (8, -78, 0, -50)], light, 7)
        shape((2, -50), [(30 + w, -58, 36 + w, -80), (10, -78, 2, -50)], back, 7)
    else:  # racing helmet with an open face
        shape((-50, 12), [(-58, -56, 0, -55), (58, -56, 50, 12), (44, 20, 38, 12), (42, -26, 14, -26), (0, -10, -14, -26), (-42, -26, -38, 12), (-44, 20, -50, 12)], back)
        c.drawLine(-46, -30, 46, -30, paint(DARK, 13))
        for s in (-1, 1):  # goggles, pushed up
            c.drawCircle(s * 17, -36, 14, paint(DARK, 8))
            c.drawCircle(s * 17, -36, 14, paint(0xFF35D6F2))
            c.drawCircle(s * 17 - 4, -41, 4.5, paint(WHITE))
        line([(-44, -8), (-46, -2), (-45, 5)], 4, light)
