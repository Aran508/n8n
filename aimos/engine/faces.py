"""Sixteen original anime-style fighters, drawn in code. The head is a circle of radius 46 around (0, 0).

They are our own designs. Do not turn them into existing characters or real people.
"""

import math

DARK, WHITE = 0xFF0B0E1A, 0xFFFFFFFF
# skin, skin shade, iris, front hair, back hair, light streak
LOOKS = [
    (0xFFFFD9B8, 0xFFF0B088, 0xFFFF7A00, 0xFFFF4D4D, 0xFFB81E33, 0xFFFFA24D),  # Blaze: fire hair
    (0xFFF3E4F2, 0xFFD3BFE0, 0xFF8A5CFF, 0xFF3DA9FF, 0xFF1C5FC4, 0xFFBDEBFF),  # Drip: ice girl
    (0xFFC98F63, 0xFFA56E47, 0xFF2FBF5B, 0xFF43D675, 0xFF1C8A4B, 0xFFC5F76B),  # Moss: forest girl
    (0xFFFFCFA3, 0xFFE8A676, 0xFF00B8D9, 0xFFFFC93C, 0xFFFFC93C, 0xFFFFF3B0),  # Volt: racer
    (0xFF9C6240, 0xFF7C4A2E, 0xFFB5651D, 0xFFFF8A2B, 0xFFD9601A, 0xFFFFC27A),  # Kicko: football star
    (0xFFFFE0D0, 0xFFF2B8B0, 0xFFE0339A, 0xFFFF6FC8, 0xFFD13E9C, 0xFFFFC4EA),  # Glitz: pop star
    (0xFFEFC08E, 0xFFD49C66, 0xFF4B3621, 0xFFF4F6FF, 0xFFC9D2EC, 0xFFFFFFFF),  # Sensei: old master
    (0xFFFFCFA3, 0xFFDB9A6A, 0xFF3F8F4F, 0xFFB9783F, 0xFF8A5426, 0xFFE0A768),  # Dusty: cowboy
    (0xFFAEB8D6, 0xFF7F8BB0, 0xFFFF2040, 0xFF66719A, 0xFF454F78, 0xFFE4E9FA),  # Rusto: robot tyrant
    (0xFFBFE5A8, 0xFF93C17C, 0xFFB14CFF, 0xFF9B5CFF, 0xFF5B2BB5, 0xFFD2B2FF),  # Hexa: witch
    (0xFFFFE2C6, 0xFFE3B48F, 0xFF58A300, 0xFFB4F000, 0xFF7CB300, 0xFFEFFF9E),  # Goop: mad scientist
    (0xFFE9E6F5, 0xFFBDB6D6, 0xFFD6002F, 0xFF2A2440, 0xFFC4122F, 0xFF6A5E94),  # Nibbles: vampire
    (0xFFD9C9FF, 0xFFB29BEA, 0xFF3D7BFF, 0xFFD9C9FF, 0xFFB29BEA, 0xFFFFFFFF),  # Boo: ghost cat
    (0xFF35D9C2, 0xFF1FA895, 0xFF6A1FBF, 0xFF35D9C2, 0xFF1FA895, 0xFFB5FFF3),  # Zorp: alien
    (0xFFFFD9B8, 0xFFDFAA80, 0xFF2F55FF, 0xFF4A5BD6, 0xFFFF3B4E, 0xFF8FA0FF),  # Sneak: ninja
    (0xFFEFE2BF, 0xFFCDBB8E, 0xFFE07B00, 0xFFEFE2BF, 0xFFCDBB8E, 0xFFFFF8E0),  # Wrappy: mummy
]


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

    skin, shade, iris, front, back, light = LOOKS[i]

    def ball(x, y, size, color, edge=8.0):
        c.drawCircle(x, y, size, paint(DARK, edge))
        c.drawCircle(x, y, size, paint(color))

    def poly(points, color, edge=8.0):
        p = sk.Path()
        p.addPoly([sk.Point(*q) for q in points], True)
        c.drawPath(p, paint(DARK, edge))
        c.drawPath(p, paint(color))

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
    elif i == 3:
        for s in (-1, 1):  # springy antennas with a spark on each end
            tip = (s * 46 + 2 * w, -92)
            for width, color in ((15, DARK), (7, 0xFF8D9BE8)):
                line([(s * 24, -36), (s * 20, -74), tip], width, color)
            c.drawCircle(*tip, 21 + w, paint(0xFFFFF27A, alpha=0.35))
            c.drawCircle(*tip, 13, paint(DARK, 7))
            c.drawCircle(*tip, 13, paint(0xFFFFF27A))
    elif i == 4:  # big curly hair
        for k in range(9):
            a = math.pi * (1.02 + k * 0.12)
            ball(50 * math.cos(a), 52 * math.sin(a) - 6, 23, back)
    elif i == 5:  # long pigtails
        for s in (-1, 1):
            shape((s * 34, -40), [(s * 100, -74, s * 88 + w, 0), (s * 92, 46, s * 62 + w, 60), (s * 74, 6, s * 40, -10)], front)
            ball(s * 42, -36, 9, 0xFFFFE14D, 6)
    elif i == 6:  # topknot
        ball(0, -66, 17, front)
        line([(-14, -52), (0, -48), (14, -52)], 9, 0xFFFF3B4E)
    elif i == 8:  # crown of pipes
        for x, tall in ((-32, 74), (-11, 92), (11, 92), (32, 74)):
            c.drawLine(x, -30, x * 1.25, -tall, paint(DARK, 19))
            c.drawLine(x, -30, x * 1.25, -tall, paint(back, 11))
            ball(x * 1.25, -tall, 7, 0xFFFF7A1A, 5)
    elif i == 9:
        shape((-42, -24), [(-70, 24, -56 + w, 62), (-34, 50, -26, 36), (26, 36, 26, 36), (36, 52, 58 + w, 62), (68, 20, 42, -24), (0, -60, -42, -24)], back)
    elif i == 10:  # exploding hair
        poly([(x * (1 if k % 2 else 1), y) for k, (x, y) in enumerate(((-44, 14), (-84 + w, 2), (-54, -18), (-80 + w, -48), (-42, -44), (-44 + w, -88), (-14, -58), (4 + w, -102), (18, -58), (50 + w, -86), (44, -42), (82 + w, -44), (54, -16), (84 + w, 6), (44, 14)))], front)
    elif i == 11:  # high collar
        for s in (-1, 1):
            poly([(s * 12, 44), (s * 74, -28), (s * 58, 52)], back)
    elif i == 12:  # ears and a wispy tail
        shape((-24, 34), [(-34, 86, 6 + w, 82), (50, 78, 46 + w, 50), (28, 64, 28, 32)], front)
        for s in (-1, 1):
            poly([(s * 44, -10), (s * 52, -78), (s * 8, -42)], front)
            poly([(s * 38, -26), (s * 45, -62), (s * 20, -42)], 0xFFFF9EC4, 2)
    elif i == 13:  # eye stalks
        for s in (-1, 1):
            tip = (s * 40 + 2 * w, -82)
            for width, color in ((19, DARK), (11, front)):
                line([(s * 20, -36), (s * 18, -66), tip], width, color)
            ball(*tip, 15, WHITE, 7)
            c.drawCircle(tip[0] + lx, tip[1] + ly, 6, paint(DARK))
    elif i == 14:  # scarf in the wind
        shape((30, 24), [(70, 12 + w, 100, 26 - w), (84, 34, 92, 48 - w), (60, 40, 26, 44)], back)
    c.drawCircle(0, 0, 46, paint(DARK, 9))
    c.drawCircle(0, 0, 46, paint(skin))
    c.save()
    clip = sk.Path()
    clip.addCircle(0, 0, 46)
    c.clipPath(clip, True)
    c.drawCircle(0, -34, 46, paint(shade, alpha=0.75))
    for x in (-31, 31) if i not in (8, 13, 15) else ():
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
            c.drawCircle(px, py, 6, paint(iris))
            c.drawCircle(px, py, 3, paint(DARK))
        else:
            c.drawOval(sk.Rect.MakeXYWH(px - 10, py - 14, 20, 28), paint(DARK))
            c.drawOval(sk.Rect.MakeXYWH(px - 8, py - 6, 16, 19), paint(iris))
            c.drawOval(sk.Rect.MakeXYWH(px - 4, py - 6, 8, 11), paint(DARK))
            c.drawCircle(px - 4, py - 7, 4.6, paint(WHITE))
            c.drawCircle(px + 4, py + 6, 2.4, paint(WHITE))
        c.restore()
        c.drawOval(eye, paint(DARK, 2.5))
        line([(x - 14, -8), (x, -12 - tall * 0.65), (x + 14, -8)], 6)
        if i in (1, 2, 5, 9, 12):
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
    elif i == 4:  # headband
        shape((-49, -14), [(-40, -54, 0, -55), (40, -54, 49, -14), (0, -36, -49, -14)], front)
        line([(-46, -14), (0, -34), (46, -14)], 17)
        line([(-46, -14), (0, -34), (46, -14)], 10, WHITE)
    elif i == 5:  # fringe and star glasses
        shape((-48, 0), [(-56, -54, 0, -54), (56, -54, 48, 0), (42, -22, 26, -26), (0, -14, -26, -26), (-42, -22, -48, 0)], front)
        for s in (-1, 1):
            poly([(s * 20 + (17 if k % 2 == 0 else 8) * math.sin(k * math.pi / 5), -42 - (17 if k % 2 == 0 else 8) * math.cos(k * math.pi / 5)) for k in range(10)], 0xFFFFE14D, 6)
    elif i == 6:  # eyebrows, moustache and beard
        for s in (-1, 1):
            shape((s * 6, -20), [(s * 22, -38, s * 46 + w, -22), (s * 26, -24, s * 6, -20)], front, 5)
            shape((0, 19), [(s * 24, 12, s * 50 + w, 44), (s * 22, 30, 0, 24)], front, 6)
        shape((-14, 41), [(0, 46, 14, 41), (12, 76, w, 92), (-12, 76, -14, 41)], front, 7)
    elif i == 7:  # cowboy hat
        shape((-32, -28), [(-36, -84, -14, -82), (0, -70, 14, -82), (36, -84, 32, -28), (0, -36, -32, -28)], front)
        line([(-32, -36), (0, -44), (32, -36)], 10, 0xFFFF3B4E)
        shape((-82, -34), [(-50, -44, 0, -36), (50, -44, 82, -34), (60, -10, 0, -20), (-60, -10, -82, -34)], front)
        line([(12, 30), (24, 34), (40, 28 + w)], 5, 0xFFE6C34A)
    elif i == 8:  # steel jaw and rivets
        shape((-48, -4), [(-54, -54, 0, -54), (54, -54, 48, -4), (30, -16, 0, -14), (-30, -16, -48, -4)], front)
        poly([(-8, -52), (8, -52), (4, -18), (-4, -18)], 0xFFFF7A1A, 5)
        for x, y in ((-38, 18), (38, 18), (-28, 34), (28, 34)):
            ball(x, y, 3.5, light, 4)
    elif i == 9:  # witch hat
        shape((-34, -28), [(-24, -80, 26 + w, -108), (18, -76, 36, -28), (0, -36, -34, -28)], back)
        line([(-33, -36), (0, -44), (34, -36)], 11, 0xFFB4F000)
        shape((-78, -24), [(-40, -44, 0, -36), (40, -44, 78, -24), (40, -14, 0, -24), (-40, -14, -78, -24)], back)
    elif i == 10:  # one giant lens
        c.drawCircle(19, 0, 25, paint(DARK, 11))
        c.drawCircle(19, 0, 25, paint(0xFFE6B93A, 6))
        c.drawCircle(19, 0, 24, paint(0xFFB5FFF3, alpha=0.25))
        line([(-44, -4), (-40, -6), (-34, -6)], 5)
    elif i == 11:  # widow's peak and fangs
        shape((-49, 4), [(-56, -55, 0, -55), (56, -55, 49, 4), (44, -28, 22, -32), (8, -30, 0, -14), (-8, -30, -22, -32), (-44, -28, -49, 4)], front)
        line([(-30, -40), (-16, -48), (4, -46)], 5, light)
        for s in (-1, 1):
            poly([(s * 5, 27), (s * 13, 26), (s * 9, 38)], WHITE, 3)
    elif i == 12:  # whiskers
        for s in (-1, 1):
            for y in (12, 20):
                line([(s * 36, y), (s * 50, y - 2), (s * 64, y - 6 + (y - 12) * 1.6 + w / 2)], 4)
        poly([(-5, 13), (5, 13), (0, 19)], 0xFFFF6FA8, 3)
    elif i == 13:  # spots
        for x, y, z in ((-12, -34, 6), (4, -39, 4), (18, -33, 7), (-34, 22, 4), (34, 24, 5)):
            c.drawCircle(x, y, z, paint(back))
    elif i == 14:  # hood; only the eyes show unless there is something to scream about
        shape((-50, 2), [(-56, -56, 0, -56), (56, -56, 50, 2), (30, -22, 0, -20), (-30, -22, -50, 2)], front)
        if not scared:
            shape((-49, 10), [(0, 26, 49, 10), (46, 52, 0, 52), (-46, 52, -49, 10)], front)
        poly([(-20, -50), (20, -50), (16, -30), (-16, -30)], light, 5)
    elif i == 15:  # bandages
        for a, b, d in (((-45, -14), (0, -36), (45, -20)), ((-38, -30), (0, -48), (36, -32)), ((-44, 18), (-34, 26), (-24, 40)), ((44, 16), (36, 26), (24, 40))):
            line([a, b, d], 4, shade)
        line([(40, -28), (62, -40), (74 + w, -18)], 14)
        line([(40, -28), (62, -40), (74 + w, -18)], 8, skin)
    else:  # racing helmet with an open face
        shape((-50, 12), [(-58, -56, 0, -55), (58, -56, 50, 12), (44, 20, 38, 12), (42, -26, 14, -26), (0, -10, -14, -26), (-42, -26, -38, 12), (-44, 20, -50, 12)], back)
        c.drawLine(-46, -30, 46, -30, paint(DARK, 13))
        for s in (-1, 1):  # goggles, pushed up
            c.drawCircle(s * 17, -36, 14, paint(DARK, 8))
            c.drawCircle(s * 17, -36, 14, paint(0xFF35D6F2))
            c.drawCircle(s * 17 - 4, -41, 4.5, paint(WHITE))
        line([(-44, -8), (-46, -2), (-45, 5)], 4, light)
