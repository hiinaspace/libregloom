"""The tidal works, twilight temple and wreck. Dimensions are in Quake units."""

from math import cos, sin, tau
from random import Random

from brushes import Frame, prism
from rooms import light, pillar
from warehouse import cask

stone = {"crypt": "ashlar", "eclipse": "marble", "vessel": "hull", "cove": "basalt"}


def wall(name, room, run, length, landmark):
    if name == "crypt":
        return burial_bays(room, run, length)
    a, b = run.a, run.b
    cx, cy = run.x, run.y
    depth = 22
    n = max(1, round(length / 68))
    half = length / (2 * n)
    for j in range(n):
        shift = (2 * j + 1 - n) * half
        frame = Frame(cx + a * shift, cy + b * shift, a, b)
        block = frame.block
        i = int(abs(cx + cy) // 24) + room + j
        focal = landmark and j == n // 2
        if half < 20:
            h = {"eclipse": 58, "cove": 46}[name]
            block(0, 0, half, depth / 2, 7.25, h, stone[name])
            block(
                0,
                0,
                half,
                depth / 2,
                h,
                h + 4,
                {"eclipse": "inlay", "cove": "bronze"}[name],
            )
            continue
        if name == "cove":
            block(0, 0, half, 7, 7.25, 52, "basalt")
            for side in (-1, 1):
                height = 56 + (i * 13 + side * 5) % 19
                block(side * (half - 4), 0, 4, 10, 7.25, height, "crag", lean=-side * 2)
            if i % 3 == 0:
                for z in [16, 36]:
                    block(0, 8, half, 2, z, z + 5, "bronze")
                    for u in [-half * 0.6, half * 0.6]:
                        block(u, 9, 2, 2, z - 1, z + 6, "brass")
                block(0, 9, 4, 2, 12, 49, "iron")
                block(0, 11, 2, 0.8, 23, 31, "lamp")
                light(*frame.at(0, 30), 33, 149, "245 139 53")
            elif i % 3 == 1:
                for k in range(-2, 3):
                    block(k * 6, 8, 1, 2, 9, 51, "iron")
                for z in [15, 41]:
                    block(0, 9, half, 2, z, z + 4, "bronze")
                light(*frame.at(0, 31), 35, 174, "58 198 227")
            else:
                block(0, 8, 17, 1, 14, 48, "wheel")
                block(0, 10, 3, 1.6, 28, 34, "brass")
                for k in range(8):
                    t = k * tau / 8
                    block(
                        14 * cos(t),
                        9.7,
                        1.8,
                        1.3,
                        29 + 14 * sin(t),
                        33 + 14 * sin(t),
                        "bronze",
                    )
                block(0, 0, half, 8, 52, 56, "bronze")
        elif name == "eclipse":
            block(0, 0, half, 8, 7.25, 19, "marble")
            block(0, 0, half, 8, 19, 22, "inlay")
            block(
                0,
                0,
                half,
                6,
                22,
                68,
                ("corona", "crescent", "stars")[room]
                if focal
                else "dusk"
                if i % 3
                else "marble",
            )
            for side in (-1, 1):
                block(side * (half - 4), 0, 4, 9, 22, 68, "marble")
                block(side * (half - 7), 0, 3, 8, 54, 68, "marble", lean=-side * 7)
                block(side * (half - 4), 0, 4, 10, 50, 54, "brass")
            block(0, 0, half, 10, 68, 73, "marble", "inlay")
            if focal:
                light(*frame.at(0, 25), 41, 156, "255 183 84")


def ground(room):
    return ("sand", "scree", "floor", "floor")[room]


def outcrop(f, u, radius, height):
    # Chipped, leaning slabs instead of a continuous retaining wall.
    for i in (-1, 0, 1):
        x, y = f.at(u + i * radius * 0.56, -2 + i * 3)
        pillar(
            x,
            y,
            radius * (0.76 if not i else 0.49),
            -7 - height * 0.125 - i * 0.25,
            height * (1 - i * i * 0.49 + i * 0.1),
            "crag",
            "shingle",
            0.57,
            6,
            (f.b * 4 + f.a * i * 2, -f.a * 4 + f.b * i * 2),
            phase=0,
        )


def edge(cell, sections, room, f, half, start, end, focal):
    # All four corners are measured from the same inner perimeter, so
    # neighbouring hull planks meet even around a tight concave bend.
    def strip(inner, outer, z, top, side, lid):
        assert 2 * half + outer * (start + end) > 0.1
        prism(
            [
                f.at(-half - start * outer, 11 - outer),
                f.at(half + end * outer, 11 - outer),
                f.at(half + end * inner, 11 - inner),
                f.at(-half - start * inner, 11 - inner),
            ],
            z,
            top,
            side,
            lid,
        )

    beach = room == 0
    sea = beach and f.y < 40
    outdoor = room < 2
    if outdoor:
        cell["stone"] = "shingle"
    with sections.model(cell, "base"):
        if outdoor:
            strip(0, 18, -30, -0.15, "shingle", "surf" if sea else ground(room))
        else:
            strip(0, 18, -32, 7, "hull", "deck")
    with sections.model(cell, "wall"):
        if outdoor:
            bank(f, half, beach, sea)
            return
        strip(3, 16, 7.1, 32, "hull", "hull")
        strip(1, 18, 32, 36, "deck", "deck")
        n = max(1, round(half / 33))
        for j in range(n):
            u = (2 * j + 1 - n) * half / n
            if half < 15:
                continue
            if focal and j == n // 2:
                if room == 2:
                    # A torn square sail still hanging over the flooded deck.
                    f.block(u, 0, 3, 4, 36, 89, "post")
                    f.block(u, 0, 24, 3, 82, 86, "beam")
                    for k in range(-3, 4):
                        f.block(
                            u + k * 6, 5, 3, 1, 48 + (k * 13) % 15, 82, "canvas", lean=2
                        )
                else:
                    for side in (-1, 1):
                        v = u + side * 14
                        f.block(v, 0, 4, 4, 36, 48, "post")
                        f.block(v, 0, 5, 5, 48, 59, "lamp")
                        f.block(v, 0, 6, 6, 59, 62, "brass")
                    f.block(u, 0, 10, 2, 41, 44, "brass")
                    light(*f.at(u, 19), 55, 156, "255 154 52")
            elif room == 2 and j == 0 and focal:
                for side in (-1, 1):
                    f.block(u + side * 13, 0, 3, 6, 36, 55, "post")
                    f.block(u + side * 13, 0, 3.5, 6.5, 51, 54, "iron")
                f.block(u, 0, 19, 2, 45, 49, "iron")
                f.block(u, 0, 10, 6, 41, 53, "cord")
            elif room == 2 and j == 0 and half > 95 and not focal:
                for side in (-1, 1):
                    f.block(u + side * 16, 0, 2, 3, 36, 62, "post", lean=side * 3)
                f.block(u, 0, 20, 3, 59, 62, "beam")
                f.block(u, 3, 16, 1, 38, 59, "net")
            else:
                f.block(u, 1, 4, 10, 7.25, 43, "post")
                f.block(u, 1, 4.5, 10.5, 39, 42, "cord")
                if j % 3 == 1:
                    f.block(u, 1, 4, 4, 43, 54, "lamp")
                    f.block(u, 1, 5, 5, 54, 57, "iron")
                    light(*f.at(u, 20), 56, 125, "255 160 63")


def bank(f, half, beach, sea):
    rng = Random(round(f.x * 33 + f.y * 7))
    n = max(1, round(half / 16))
    for j in range(n):
        u = (2 * j + 1 - n) * half / n
        if sea:
            # Broken crests running along the open edge of the water.
            crest = rng.uniform(-3, 3)
            for k in range(-2, 3):
                width = half / n / 5
                # Short splashes, with intermittent dark water between them.
                if k and rng.random() < 0.24:
                    continue
                x = u + k * 2 * width
                v = crest + rng.uniform(-1, 1) + k * k * 0.6
                w = width * rng.uniform(0.53, 0.98)
                d = rng.uniform(0.55, 1.7)
                f.block(x, v, w, d, -0.5, rng.uniform(0.1, 0.45), "surf", "foam")
            continue
        if not beach or rng.random() < 0.35:
            outcrop(
                f,
                u,
                min(16, half / n),
                rng.uniform(7, 19) if beach else rng.uniform(13, 45),
            )
        else:
            # Leave stretches of open sand with occasional beach grass and driftwood.
            if half / n > 12 and j % 3 == 1:
                f.block(u, -1, 11, 2, -0.6, 3, "beam", lean=2)
                f.block(u - 5, 2, 2, 4, -0.4, 2, "post", lean=-2)
            else:
                pillar(
                    *f.at(u, -2),
                    rng.uniform(3, 7),
                    -3,
                    rng.uniform(1, 4),
                    "shingle",
                    "sand",
                    0.5,
                    7,
                )
        if rng.random() < 0.65:
            for k in range(-1, 2):
                f.block(
                    u + k * 3, 8, 0.85, 1, 0, rng.randint(7, 15), "rush", lean=k * 3
                )


def obstacle(x, y, i, name, room):
    if name == "eclipse":
        for low, high, r, mat in [
            (0, 4, 18, "marble"),
            (4, 8, 15, "inlay"),
            (8, 32, 12, "marble"),
            (32, 36, 13, "brass"),
            (36, 42, 16, "marble"),
        ]:
            pillar(x, y, r, low, high, mat, n=8)
        pillar(x, y, 12, 42, 43, "inlay", "brass", n=8)
        pillar(x, y, 9, 43, 44, "inlay", "marble", n=8)
        light(x, y, 62, 140, "255 197 116")
        return "pillar"
    if room == 1:
        for k in (-1, 0, 1):
            pillar(
                x + 9 * k,
                y + k * 4,
                11,
                0,
                24 + ((i + k) * 13) % 21,
                "crag",
                "basalt",
                0.52,
                6,
                (k * 3, 1),
            )
        return "rock"
    if i % 2:
        cask(x, y)
        return "cask"
    pillar(x, y, 17, 0, 6, "hull")
    pillar(x, y, 9, 6, 60, "stave", "deck", 0.8, 9, (5, 0))
    for h in (9, 13, 17):
        pillar(x + 1, y, 10, h, h + 3, "cord")
    return "mast"


def thorns(x, y):
    pillar(x, y, 21, 0, 1, "moss", n=6)
    for i in range(9):
        a = tau * i / 9
        dx, dy = cos(a) * 12, sin(a) * 12
        pillar(
            x + dx,
            y + dy,
            5,
            1,
            9 + i % 4 * 3,
            "thorn",
            taper=0.07,
            n=5,
            offset=(dy * 0.48, -dx * 0.48),
        )


def burial_bays(room, run, length):
    # Recessed niches, arched by stepped voussoirs. Everything rides the cut.
    count = max(1, round(length / 64))
    w = length / (2 * count)
    for j in range(count):
        u = (2 * j + 1 - count) * w
        f = Frame(*run.at(u, 0), run.a, run.b)
        b = f.block
        cap = ["slate", "ochre", "rime"][room]
        variant = (round(abs(f.x) * 0.27 + abs(f.y) * 0.18) + j) % 4
        b(0, -3, w, 5, 7.25, 54, "ashlar")
        b(0, 1.5, w, 9.5, 54, 58, cap)
        if w < 22:
            b(0, 6, w, 4, 7.25, 54, "ashlar")
            continue
        b(0, 2.6, 13, 0.6, 11, 45, "dark")
        b(0, 6, w, 4, 7.25, 12, "basalt")
        for s in (-1, 1):
            b(s * (w + 12) / 2, 6, (w - 12) / 2, 4, 12, 54, "ashlar")
            b(s * 14, 9, 2.25, 3, 12, 37, cap)
            b(s * 14, 9, 3.25, 3.6, 36, 39, "slate")
            b(s * 10, 7, 2, 4.6, 38, 47, cap, lean=-s * 8)
        b(0, 6, 12, 4, 47, 54, "ashlar")
        b(0, 10, 2.6, 2.8, 47.5, 53, "bronze")
        b(0, 8, 12, 5, 12, 15, cap)
        if variant == 0:
            for z in [16, 26, 36]:
                b(0, 6, 10, 2.4, z, z + 2, "slate")
                for s in [-6, 0, 6]:
                    b(s, 6, 2.45, 2.2, z + 2, z + 6, "lid")
                    b(s, 8.3, 1.8, 0.33, z + 3, z + 4, "dark")
        elif variant == 1:
            b(0, 6, 5.4, 2, 15, 33, "slate")
            b(0, 7, 3.4, 2.1, 33, 40, "lid")
            b(0, 9, 1, 1, 20, 33, "bronze")
        else:
            for k, h in [(-6, 23), (-2, 19), (4, 26), (8, 21)]:
                pillar(*f.at(k, 9), 1.3, 15, h, "wax", n=6)
                pillar(*f.at(k, 9), 1.02, h, h + 3.4, "lamp", taper=0.31, n=4)
            light(*f.at(0, 20), 27, 148, "255 156 64")
        if variant < 2:
            for side in [-1, 1]:
                b(side * (w - 3), 10, 2.25, 3, 8, 48, "basalt")
                for h in (11, 43):
                    b(side * (w - 3), 10, 2.7, 3.6, h, h + 3, cap)
        if room == 2:
            for k in range(-12, 13, 6):
                pillar(
                    *f.at(k, 13.5),
                    0.52,
                    48 - (k * 5 + j) % 11,
                    54,
                    "icicle",
                    taper=3.6,
                    n=5,
                )
