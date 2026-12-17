"""Valve 220 brush source for a compact glacier landing. Z up, 48 units per step."""

from math import cos, sin, tau
from random import Random

rng = Random(47)
print('''{
"classname" "worldspawn"
"wad" "drift.wad"
"mapversion" "220"
"_minlight" "57"
"_minlight_color" "153 182 255"
"_dirt" "1"
"_dirtscale" "1.7"
"_sunlight" "134"
"_sun_mangle" "235 -52 0"
"_sunlight_color" "190 221 255"''')


def face(a, b, c, texture, axis):
    def point(v):
        return "( " + " ".join(f"{i:.4f}" for i in v) + " )"

    print(point(a), point(b), point(c), texture, axis, "0 1 1")


def prism(points, z, top, side, lid=None, scale=1, shift=(0, 0)):
    # Counterclockwise footprint, homothetic top keeps the side planes planar.
    cx, cy = (sum(p) / len(points) for p in zip(*points))
    low = [(x, y, z) for x, y in points]
    high = [
        (cx + (x - cx) * scale + shift[0], cy + (y - cy) * scale + shift[1], top)
        for x, y in points
    ]
    print("{")
    flat = "[ 1 0 0 0 ] [ 0 -1 0 0 ]"
    face(*low[:3], side, flat)
    face(*high[:3][::-1], lid or side, flat)
    for i, a in enumerate(low):
        b = low[(i + 1) % len(low)]
        axis = "1 0" if abs(a[0] - b[0]) > abs(a[1] - b[1]) else "0 1"
        face(a, high[i], b, side, f"[ {axis} 0 0 ] [ 0 0 -1 0 ]")
    print("}")


def box(x, y, w, d, z, t, mat, lid=None):
    prism(
        [(x - w, y - d), (x + w, y - d), (x + w, y + d), (x - w, y + d)], z, t, mat, lid
    )


def rock(x, y, r, z, t, mat, cap=True):
    phase = rng.random()
    shape = [
        (x + r * cos(phase + i * tau / 6), y + r * sin(phase + i * tau / 6))
        for i in range(6)
    ]
    size, dx = rng.uniform(0.46, 0.84), rng.uniform(-6, 6)
    prism(shape, z, t, mat, "snow" if cap else mat, size, (dx, 0))
    if t > 53 and cap:
        crown = [
            (x + dx + (px - x) * size * 1.05, y + (py - y) * size * 1.05)
            for px, py in shape
        ]
        prism(crown, t - 1, t + 5, "snow", scale=0.89)
        if t > 45:
            for px, py in crown:
                if py < y - 4:
                    prism(
                        [
                            (px - 1, py - 1),
                            (px + 1, py - 1),
                            (px + 1, py + 1),
                            (px - 1, py + 1),
                        ],
                        t - 12 - int(abs(px) % 17),
                        t,
                        "snow",
                        scale=3,
                    )


rim = [
    (-198, -32),
    (-144, -126),
    (144, -126),
    (198, -32),
    (198, 40),
    (130, 172),
    (-130, 172),
    (-198, 40),
]
prism(rim, -56, -12, "old", scale=1.02)
prism(rim, -12, 0, "ice", "snow", scale=0.985)
for sign in (-1, 1):
    for i in range(6):
        x, y = sign * (99 + i * 18), 155 - i * i * 4.65
        rock(x, y, 34, -22, rng.randrange(54, 125), "ice")
        rock(x - sign * 4, y - 6, 26, -16, rng.randrange(16, 53), "old")
    for i in range(13):
        rock(
            sign * (191 - i * 4),
            -32 - i * 7 + (3 if i == 6 else 0),
            rng.randrange(9, 20),
            -21,
            rng.randrange(2, 14),
            "ice",
        )
    for i in range(8):
        rock(
            sign * (17 + i * 16),
            -122,
            rng.randrange(7, 15),
            -32,
            rng.randrange(-11, 3),
            "old",
        )
# Recessed timber floodgate, stepped crown and battered jambs.
box(0, 167, 78, 14, -5, 86, "stone", "snow")
box(0, 150, 36, 4, 9, 79, "timber")
for i in range(3):
    box(0, 123 + i * 9, 48 - i * 4, 6, 0, 4 + i * 4, "stone", "snow")
for s in (-1, 1):
    box(45 * s, 146, 11, 12, 0, 84, "stone")
    for z in (0, 65, 78):
        box(45 * s, 146, 14, 14, z, z + 7, "brass" if z == 65 else "stone", "snow")
    for z in (21, 60):
        box(s * 21, 145, 13, 1, z, z + 3, "brass")
    box(s * 2, 144, 1, 1, 12, 76, "brass")
    for x, y, z in [(s * 61, 121, 8), (s * 158, -51, 0)]:
        box(x, y, 9, 9, 0, z + 8, "stone", "snow")
        box(x, y, 4, 4, z + 8, z + 30, "timber")
        box(x, y, 7, 7, z + 30, z + 33, "brass")
        box(x, y, 5, 5, z + 33, z + 46, "lamp")
        for a in (-5, 5):
            for b in (-5, 5):
                box(x + a, y + b, 1, 1, z + 33, z + 46, "timber")
        box(x, y, 8, 8, z + 46, z + 50, "brass", "snow")
for i in range(3):
    box(
        0,
        150,
        64 - i * 12,
        19 - i * 2,
        84 + i * 6,
        90 + i * 6,
        "brass" if i == 0 else "stone",
        "snow",
    )
# A ring of bronze around a small illuminated sill marker.
for layer, radius, mat in [(0, 12, "brass"), (1, 9, "stone"), (2, 4, "lamp")]:
    # Convex cross section in the XZ plane, extruded along Y.
    ring = [
        (
            round(radius * cos(i * tau / 8), 3),
            139 - layer * 2,
            52 + round(radius * sin(i * tau / 8), 3),
        )
        for i in range(8)
    ]
    print("{")
    front = "[ 1 0 0 0 ] [ 0 0 -1 0 ]"

    def back(a):
        return (a[0], a[1] + 6, a[2])

    face(*ring[:3][::-1], mat, front)
    face(*map(back, ring[:3]), mat, front)
    for i, a in enumerate(ring):
        b = ring[(i + 1) % 8]
        axis = (
            "[ 0 1 0 0 ] [ 0 0 -1 0 ]"
            if abs(a[0] - b[0]) < abs(a[2] - b[2])
            else "[ 1 0 0 0 ] [ 0 -1 0 0 ]"
        )
        face(a, b, back(a), mat, axis)
    print("}")
print("}")
for x, y, z, power, color in [
    (0, -176, 158, 245, "125 170 255"),
    (0, 119, 60, 100, "255 168 74"),
    (-222, 28, 168, 180, "158 195 255"),
    (222, 28, 168, 180, "158 195 255"),
    (0, 0, 240, 370, "176 209 255"),
    (-112, 90, 184, 191, "110 185 255"),
    (115, 104, 189, 186, "140 202 255"),
] + [
    (s * x, y, z, 173, "255 142 66")
    for s in (-1, 1)
    for x, y, z in ((61, 110, 51), (144, -52, 43))
]:
    print(f'''{{
"classname" "light"
"origin" "{x} {y} {z}"
"light" "{power}"
"_color" "{color}"
}}''')
