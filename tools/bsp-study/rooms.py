"""Four cutaway room studies. One unit per texel and 48 units between hex centers."""

import sys
from math import cos, sin, tau
from random import Random

from brushes import box, prism

rng = Random(913)
lights = []


def light(x, y, z, power, color):
    lights.append((x, y, z, power, color))


def pillar(x, y, r, z, t, mat, cap=None, taper=1, n=8, offset=(0, 0), phase=0):
    prism(
        [
            (x + r * cos(i * tau / n + phase), y + r * sin(i * tau / n + phase))
            for i in range(n)
        ],
        z,
        t,
        mat,
        cap,
        taper,
        offset,
    )


def base(side, floor):
    prism(
        [
            (-197, -48),
            (-145, -130),
            (145, -130),
            (197, -48),
            (197, 70),
            (140, 168),
            (-140, 168),
            (-197, 70),
        ],
        -52,
        0,
        side,
        floor,
    )


def tomb():
    base("ashlar", "dust")
    box(0, 159, 144, 11, -7, 99, "ashlar")
    # A row of stepped burial recesses with a broken central pediment.
    for x in [-110, -55, 0, 55, 110]:
        box(x, 147, 20, 3, 5, 72, "dark")
        for i in range(3):
            box(x, 138, 22, 9, 10 + i * 22, 14 + i * 22, "ashlar")
            box(x, 135, 15, 6, 14 + i * 22, 22 + i * 22, "iron")
            box(x, 128, 3, 1, 15 + i * 22, 21 + i * 22, "brass")
        for i in range(3):
            box(x, 138, 24 - i * 5, 10, 72 + i * 6, 78 + i * 6, "ashlar")
    for x in range(-135, 136, 54):
        box(x, 136, 7, 14, 0, 94, "ashlar")
        for z in [0, 68, 82]:
            box(x, 136, 10, 17, z, z + 8, "carving")
    box(0, 141, 144, 18, 90, 99, "carving")
    box(0, 141, 148, 19, 99, 104, "ashlar")
    for i in range(4):
        box(0, 140, 47 - i * 11, 15, 104 + i * 6, 110 + i * 6, "ashlar")
    for s in [-1, 1]:
        for i in range(4):
            x, y = s * (185 - 11 * i), i * 37
            box(x, y, 13, 18, -4, 36 + i * 12, "ashlar")
            box(x, y, 15, 18, 36 + i * 12, 41 + i * 12, "carving")
        for x, y in [(s * 84, 112), (s * 151, -69)]:
            pillar(x, y, 13, 0, 8, "ashlar")
            pillar(x, y, 9, 8, 26, "ashlar")
            pillar(x, y, 8, 26, 34, "brass", taper=1.63)
            for i in [-5, 0, 5]:
                pillar(
                    x + i,
                    y,
                    4,
                    34,
                    53 - abs(i) * 2,
                    "lamp",
                    taper=0.15,
                    n=5,
                    offset=(2, 1),
                )
            light(x, y - 6, 50, 188, "255 125 42")
        for x in range(12, 145, 25):
            box(s * x, -125, 11, 5, -39, -8, "carving")
    light(0, -23, 198, 318, "190 181 169")


def cave():
    base("basalt", "shale")
    box(0, 142, 131, 26, 0, 2, "pool")
    for s in (-1, 1):
        for i in range(7):
            x = s * (44 + 25 * i)
            y = 166 - i * i * 3.55
            h = rng.randrange(62, 135)
            # Broken shelves lean in different directions rather than forming a colonnade.
            x += (i * 17 + s * 13) % 11 - 5
            y += (i * 3 + s * 7) % 15 - 5
            pillar(
                x,
                y,
                34 + (i * 7 + s) % 11 - 4,
                -10,
                h,
                "basalt",
                "moss",
                rng.uniform(0.58, 0.98),
                5 + i % 3,
                (s * (i * 5 % 20 - 8), 9 - i * 2),
            )
            pillar(
                x,
                y - 14,
                23,
                0,
                18 + (i * 29 + s * 17) % 43,
                "basalt",
                "moss",
                0.76,
                5,
                (-s * 6, 4),
            )
            if i in (1, 4, 5):
                pillar(
                    x + s * 12,
                    y - 18,
                    11,
                    0,
                    h * 0.73,
                    "shale",
                    "basalt",
                    0.25,
                    5,
                    (s * 17, 6),
                )
        for i in range(7):
            x, y = s * (185 - i * 6), -27 - i * 14
            pillar(x, y, 14, -20, 7 + i % 3 * 4, "basalt", "moss", 0.68, 6)
        for x, y in [(s * 50, 127), (s * 165, 72), (s * 182, -15)]:
            for j in range(3):
                pillar(
                    x + j * 8 * s,
                    y + j,
                    7,
                    0,
                    rng.randint(22, 69),
                    "shale",
                    taper=0.12,
                    n=5,
                    offset=(j * 2, 0),
                )
        light(128 * s, 62, 68, 152, "58 182 162")
    box(0, 165, 37, 10, 0, 103, "basalt", "moss")
    for i in range(-4, 5):
        box(i * 6, 150 + i % 3, 3, 4, 2, 104 - abs(i), "falls", "pool")
        pillar(i * 7, 141, 6, 1, 5 + i % 3, "falls", n=5)
    light(0, 113, 58, 209, "79 211 229")
    light(0, -39, 195, 352, "157 193 211")
    light(-133, -77, 47, 143, "255 157 71")
    # A survey lamp and timber braces.
    for x in [-141, -68]:
        box(x, 112, 6, 6, 0, 80, "timber")
    box(-105, 112, 49, 8, 76, 85, "timber")
    box(-108, 111, 1, 1, 58, 76, "iron")
    box(-108, 111, 6, 6, 44, 58, "lamp")
    for z in [42, 57]:
        box(-108, 111, 8, 8, z, z + 3, "iron")
    light(-108, 94, 50, 171, "255 159 62")


def woods():
    base("bark", "loam")
    for x, y, r, h in [
        (-154, 91, 24, 118),
        (-94, 148, 22, 133),
        (-31, 145, 15, 40),
        (57, 149, 22, 116),
        (125, 126, 24, 145),
        (184, 42, 16, 54),
        (-157, -65, 14, 26),
        (153, -67, 17, 29),
    ]:
        pillar(x, y, r, 0, h, "bark", "heart", 0.72, 9)
        for i in range(6):
            a = i * tau / 6
            pillar(
                x + r * cos(a),
                y + r * sin(a),
                r * 0.47,
                0,
                h * 0.4,
                "bark",
                taper=0.57,
                n=5,
                offset=(-r * cos(a) * 0.55, -r * sin(a) * 0.55),
            )
        if h < 60:
            continue
        for j in [-1, 1]:
            pillar(
                x + j * 12, y, 9, h - 45, h, "bark", taper=0.61, n=6, offset=(j * 26, 5)
            )
            for k in range(2):
                xx = x + j * (25 + k * 11)
                crown = (x + j * 19 + k * 31) % 23
                yy = y + 8 - k * 17
                z = h - 15 * k + crown - 10
                radius = 26 + crown * 0.65
                foliage = "fern" if (x + j + k) % 3 == 0 else "moss"
                pillar(
                    xx, yy, radius * 0.73, z - 18, z + 4, foliage, taper=1 / 0.73, n=7
                )
                pillar(
                    xx,
                    yy,
                    radius,
                    z + 4,
                    z + 19 + crown,
                    foliage,
                    taper=0.41,
                    n=7,
                    offset=(6 * j, 3),
                )
                if k:
                    pillar(
                        xx + 6 * j, yy - 14, 18, z - 26, z + 1, "fern", "moss", 0.69, 6
                    )
    for s in [-1, 1]:
        for i in range(11):
            x, y = s * (188 - i * 5), -21 - i * 10
            pillar(x, y, 11, -16, rng.randint(3, 12), "bark", "moss", 0.88, 6)
        for x, y in [(s * 60, 123), (s * 175, 49), (s * 141, -86)]:
            for i in range(3):
                xx = x + i * s * 8
                pillar(xx, y, 2, 0, 10 + i * 3, "heart", n=5)
                pillar(xx, y, 5, 9 + i * 3, 14 + i * 3, "red", taper=0.5, n=6)
        light(137 * s, 44, 97, 168, "171 204 100")
    light(-43, 50, 218, 385, "255 222 149")
    light(82, -81, 150, 226, "227 202 150")


def deck():
    base("hull", "deck")
    for z in [-44, -13]:
        box(0, -130, 145, 2, z, z + 5, "brass")
    for x in range(-121, 122, 40):
        box(x, -130, 10, 3, -36, -17, "iron")
        box(x, -134, 8, 1, -34, -19, "timber")
    for s in [-1, 1]:
        box(187 * s, 12, 6, 70, 0, 24, "hull")
        box(187 * s, 12, 8, 71, 24, 28, "deck")
        for y in [-50, 10, 70]:
            box(187 * s, y, 6, 6, 0, 36, "timber")
            box(187 * s, y, 7, 7, 36, 39, "brass")
        for i in range(4):
            box(s * (179 - 13 * i), 91 + 20 * i, 9, 11, 0, 32, "hull", "deck")
        for x in [53, 106]:
            box(x * s, 148, 6, 8, 0, 44, "timber", "brass")
        box(74 * s, 149, 71, 6, 0, 23, "hull")
        box(74 * s, 149, 71, 7, 36, 41, "deck")
        # Tackle running from the yard to the rail.
        for j in range(2):
            pillar(
                s * (125 - 17 * j), 145, 2, 28, 128, "cord", n=4, offset=(-s * 91, 0)
            )
        for x, y in [(s * 106, 144), (s * 185, -48)]:
            box(x, y, 5, 5, 37, 51, "lamp")
            box(x, y, 7, 7, 51, 55, "brass")
            light(x, y - 17, 55, 135, "255 158 79")
        light(s * 152, -16, 157, 211, "134 184 237")
    pillar(0, 140, 15, 0, 158, "timber", taper=0.71, n=12)
    for z in (0, 12, 29, 91, 131):
        pillar(0, 140, 17, z, z + 6, "iron" if z == 0 else "cord", n=12)
    box(0, 135, 93, 5, 122, 130, "timber")
    for i in range(-5, 6):
        box(15 * i, 130 + i * i * 0.25, 7.5, 3, 87 + abs(i) * 4, 123, "cloth")
    for i in range(3):
        box(-63 + 4 * i, 133, 18 - i * 3, 13, 12 * i, 12 + 12 * i, "timber", "deck")
    for x in (52, 83):
        pillar(x, 130, 14, 0, 32, "timber", "deck", n=10)
        for z in [3, 23]:
            pillar(x, 130, 15, z, z + 4, "iron", n=10)
    light(0, -50, 209, 338, "255 222 185")


if __name__ == "__main__":
    name = sys.argv[1]
    print(
        '{\n"classname" "worldspawn"\n"mapversion" "220"\n"_dirt" "1"\n"_dirtscale" "1.55"\n"_minlight" "48"'
    )
    print(f'"wad" "{name}.wad"')
    {"tomb": tomb, "cave": cave, "woods": woods, "deck": deck}[name]()
    print("}")
    for x, y, z, p, c in lights:
        print('{\n"classname" "light"')
        print(f'"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}')
