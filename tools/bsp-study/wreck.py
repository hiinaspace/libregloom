"""Roadside wreck and small open iron jaws. All dimensions in BSP units."""

from math import sin, cos, tau
from brushes import prism, box, Frame, face
from rooms import pillar


def ring(point, inner, outer, start, end):
    return [
        point(r * cos(a), r * sin(a))
        for r, a in [(inner, start), (outer, start), (outer, end), (inner, end)]
    ]


def jaws(x, y):
    f = Frame(x, y, 1, 0)
    # Daylight between the footplate and two independent toothed arcs.
    for i in range(20):
        a = tau * i / 20
        p = ring(f.at, 12, 14, a, a + tau / 20)
        prism(p, 0.35, 2.65, "iron", "steel")
        if i % 10 not in (0, 9):
            prism(p, 2.65, 7.1, "steel", scale=0.17)
    f.block(0, 0, 14, 1.15, 0.2, 1.5, "iron")
    for s in (-1, 1):
        f.block(13 * s, 0, 2, 2, 0.1, 3.35, "iron")
        pillar(*f.at(13 * s, 0), 1.15, 3.35, 4, "steel", n=6)
        for u in range(7, 12, 2):
            f.block(s * u, 0, 0.56, 1.43, 0.15, 1.95, "steel")
    prism(
        [
            f.at(i, j)
            for i, j in [
                (-4, -4),
                (4, -4),
                (6, -2),
                (6, 2),
                (4, 4),
                (-4, 4),
                (-6, 2),
                (-6, -2),
            ]
        ],
        1.5,
        2.75,
        "iron",
        "pan",
    )
    for u in [16.6, 20.4]:
        for j in (-1, 1):
            f.block(-u, j * 1.2, 1.8, 0.45, 0.18, 1.18, "iron")
            f.block(-u + j * 1.58, 0, 0.39, 0.83, 0.22, 1.44, "steel")


def wreck(x, y):
    # A cart rolled onto its far side, with the undercarriage facing the viewer.
    # Tilt around its long axis. Use local planar texture axes on all planks.
    def timber(points, lo, hi, mat, rotate=False):
        def p(u, v, w):
            if rotate:
                v, w = w, 10 - v
            return (x + u, y - v * 0.6 - w * 0.8, 20.8 + v * 0.8 - w * 0.6)

        bottom = [p(u, v, lo) for u, v in points]
        top = [p(u, v, hi) for u, v in points]
        print("{")
        flat = "[ 1 0 0 0 ] [ 0 .6 -.8 0 ]"
        if rotate:
            flat = "[ 1 0 0 0 ] [ 0 -.8 -.6 0 ]"
        face(*bottom[:3], mat, flat)
        face(*top[:3][::-1], mat, flat)
        for i, a in enumerate(bottom):
            b = bottom[(i + 1) % len(bottom)]
            axis = "1 0 0" if abs(b[0] - a[0]) > abs(b[2] - a[2]) else "0 -.6 .8"
            if rotate:
                axis = "1 0 0" if abs(b[0] - a[0]) > abs(b[1] - a[1]) else "0 .8 .6"
                face(a, top[i], b, mat, f"[ {axis} 0 ] [ 0 .6 -.8 0 ]")
            else:
                face(a, top[i], b, mat, f"[ {axis} 0 ] [ 0 .8 .6 0 ]")
        print("}")

    def plank(l, r, d, t, z, h, m):
        timber([(l, d), (r, d), (r, t), (l, t)], z, h, m)

    # Split bed slats, two broken shafts and a protruding axle.
    for i, end in enumerate([22, 18, 24, 15, 12]):
        plank(-26, end, i * 6 - 15, i * 6 - 9.35, -2, 1, "deck")
    for u in [-23, 5]:
        plank(u - 2, u + 2, -15, 15, 1, 4, "post")
    for v, end in [(-10, 43), (8, 31)]:
        plank(6, end, v, v + 3, 1, 4, "beam")
    for i in range(3):
        plank(-26, 20 - i * 3, -14, -12, -16 + i * 4, -12.6 + i * 4, "beam")
        plank(-26, 15 - i * 4, 12, 14, -16 + i * 4, -12.6 + i * 4, "deck")
    plank(-13, -9, -15, 22, 3, 7, "iron")

    # Local wheel coordinates lie along the length and depth of the wagon.
    def wheel(points, lo, hi, mat):
        timber(points, lo, hi, mat, True)

    def wheelpoint(u, v):
        return -11 + u, 5 + v

    for i in range(12):
        a = tau * i / 12
        for r, t, mat in [(11.5, 14, "deck"), (14, 15, "iron")]:
            q = ring(wheelpoint, r, t, a, a + tau / 12)
            wheel(q, 17, 20, mat)
        if i % 2 == 0:
            f = Frame(-11, 5, cos(a), sin(a))
            wheel(
                [
                    f.at(u, v)
                    for u, v in [(0, -0.84), (12, -0.84), (12, 0.84), (0, 0.84)]
                ],
                17.4,
                19.6,
                "beam",
            )
    wheel([(-14, 2), (-8, 2), (-8, 8), (-14, 8)], 16, 21, "brass")
    # The other wheel has torn free.
    for i in range(12):
        a = tau * i / 12
        f = Frame(x + 28, y - 9, cos(a), sin(a))
        prism(
            ring(Frame(x + 28, y - 9).at, 10, 13, a, a + tau / 12), 0, 3, "iron", "deck"
        )
        if i % 2 == 0:
            f.block(5, 0, 5.5, 0.84, 0.4, 2.6, "beam")
    pillar(x + 28, y - 9, 2.5, 0, 4, "brass", "iron")
    box(x - 33, y - 2, 6, 8, 0, 9, "silk")
    box(x - 33, y - 15, 6, 5, 0, 1, "silk")
    prism(
        [(x - 33 + u, y - 11 + v) for u, v in [(-6, -1), (6, -1), (6, 1), (-6, 1)]],
        1,
        9,
        "silk",
        shift=(0, 2),
    )
