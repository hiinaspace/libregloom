"""Small brush assemblies for the campaign art study. One cell spans 48 units."""

from math import cos, sin, tau

from brushes import box, prism
from rooms import light, pillar


def chest(x, y):
    box(x, y, 15, 10, 0, 3, "iron")
    box(x, y, 14, 9, 3, 14, "hull")
    box(x, y, 15, 10, 14, 16, "brass")
    for a, b, d in [(16, 19, 10), (19, 22, 8), (22, 24, 5)]:
        box(x, y, 15, d, a, b, "deck")
    for s in (-1, 1):
        for a, b, d in [(0, 19, 11), (19, 22, 9), (22, 25, 6)]:
            box(x + s * 10, y, 2, d, a, b, "iron")
        for i in (-10, 10):
            box(x + i, y + s * 11, 1, 1, 12, 15, "brass")
        box(x, y + s * 10, 4, 2, 10, 18, "brass")
        box(x, y + s * 12, 1, 1, 12, 15, "dark")
    light(x, y - 8, 35, 95, "255 176 78")


def coins(x, y):
    for i, j, h in [
        (-9, 3, 5),
        (-2, 7, 7),
        (6, 4, 4),
        (-3, -3, 9),
        (6, -5, 6),
        (12, 0, 2),
        (-12, -6, 2),
        (2, -11, 2),
    ]:
        pillar(x + i, y + j, 4, 0, h, "brass", "coin", n=8)


def trap(x, y, jaw=False):
    pillar(x, y, 20, 0, 2, "iron", "dark", n=12)
    pillar(x, y, 9, 2, 4, "brass", "cloth")
    for i in range(12):
        a = tau * i / 12
        u, v = cos(a), sin(a)
        if jaw and i in (0, 6):
            box(x + u * 17, y, 4, 3, 2, 7, "brass")
            continue
        r = 15
        pillar(
            x + r * u,
            y + r * v,
            3.8,
            2,
            13 if jaw else 9,
            "steel",
            "steel",
            0.25,
            4,
            (-6 * u, -6 * v) if jaw else (0, 0),
            a,
        )
    for i in range(6):
        a = tau * i / 6

        def p(d, w, a=a):
            return (x + d * cos(a) - w * sin(a), y + d * sin(a) + w * cos(a))

        prism([p(18.5, -5), p(22, -5), p(22, 5), p(18.5, 5)], 2, 3, "cloth")
    light(x, y, 25, 113, "255 129 84")


def plate(x, y):
    for r, z, t, m in [(20, 0, 2, "iron"), (17, 2, 3, "carving"), (14, 3, 4, "ashlar")]:
        box(x, y, r, r, z, t, m)
    pillar(x, y, 10, 4, 5, "brass", n=4)
    pillar(x, y, 6, 5, 6, "dark", n=4)
    for i in (-1, 1):
        for j in (-1, 1):
            pillar(x + i * 11, y + j * 11, 2, 4, 6, "brass", n=5)


def bench(x, y):
    # A two-cell apothecary bench, with a lower stretcher and reagent jars.
    for u in (-33, 33):
        for v in (-10, 10):
            box(x + u, y + v, 3, 3, 0, 19, "timber")
            box(x + u, y + v, 4, 4, 2, 5, "iron")
    box(x, y, 33, 3, 6, 10, "hull")
    box(x, y, 42, 15, 18, 22, "hull", "deck")
    box(x - 16, y, 10, 16, 22, 23, "cloth")
    for i, j, r, h, m in [
        (-30, 6, 6, 13, "moss"),
        (-17, 3, 4, 10, "ice"),
        (-8, -6, 4, 8, "moss"),
        (24, 4, 7, 12, "pool"),
        (14, -5, 4, 7, "brass"),
    ]:
        pillar(x + i, y + j, r, 23, 23 + h, m, taper=0.78)
        pillar(x + i, y + j, r * 0.5, 23 + h, 27 + h, m, "cord")
    for i in (2, 6, 10):
        pillar(x + i, y + 8, 2, 22, 29 + i // 2, "cord", "lamp")
    light(x + 8, y + 8, 42, 130, "255 164 68")
