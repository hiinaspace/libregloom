"""Build a woodland study from private rows in doubled coordinates, north up."""

import json
import sys
from math import sin, cos, tau, sqrt
from pathlib import Path
from random import Random

from brushes import box, prism
from fittings import chest, trap
from rooms import pillar, light, lights
from sections import Sections

rng = Random(1998)
step = 24 * sqrt(3)
models = Sections()
cells = []
neighbors = [(2, 0), (-2, 0), (1, 1), (-1, 1), (1, -1), (-1, -1)]


def position(p):
    return p[0] * 24, p[1] * step


def crate(x, y):
    box(x, y, 10, 9, 0, 17, "deck")
    for u in (-8, 8):
        box(x + u, y, 1.45, 10, 0, 18, "beam")
    for h in (1, 14):
        box(x, y - 9.6, 10.5, 1, h, h + 2, "post")


def landmark(style, x, y):
    if style == "fire":
        for i in range(9):
            a = tau * i / 9
            pillar(
                x + 14 * cos(a),
                y + 14 * sin(a),
                4.6,
                0,
                5 + i % 3,
                "crag",
                taper=0.68,
                n=5,
            )
        for i in (-1, 1):
            pillar(x + i * 14, y, 1.5, 0, 33, "bark", offset=(-i * 6, 0))
            pillar(
                x + i * 4, y, 5, 0, 11 - i * 3, "lamp", taper=0.14, n=5, offset=(-2, 1)
            )
        box(x, y, 13, 1, 32, 34, "beam")
        box(x, y, 1, 1, 23, 32, "iron")
        pillar(x, y, 5, 16, 24, "iron", "dark", 1.45)
        light(x, y - 7, 20, 224, "255 99 24")
        return
    for dx in (-29, 28):
        crate(x + dx, y)
    if style == "tent":
        for i in (-1, 1):
            for j in (-1, 1):
                pillar(x + i * 35, y + 14 * j, 2, 0, 24, "bark")
            # A pitched fly with a raised central ridge.
            prism(
                [
                    (x + i * 36 + u, y + v)
                    for u, v in [(-2, -19), (2, -19), (2, 20), (-2, 20)]
                ],
                22,
                43,
                "sail",
                shift=(-i * 33.9, 0),
            )
            box(x, y + i * 16, 1.7, 1.7, 0, 46, "post")
        box(x, y, 2.25, 20, 42, 44, "beam")
    else:
        box(x, y, 23, 12, 7, 11, "beam")
        for i in (-1, 1):
            for h in (11, 16, 21):
                box(x, y + i * 11, 23, 1, h, h + 4.5, "deck")
            box(x + i * 21, y, 2, 12, 10, 27, "stave")
        box(x + 9, y, 2, 17, 9, 12, "iron")
        for side in (-1, 1):
            for i in range(12):
                a = tau * i / 12

                def vertex(r, t):
                    return (x + 9 + r * cos(t), y + side * 15, 12 + r * sin(t))

                # Thick polygon wheel assembled from a ring of studs.
                u, v, h = vertex(10, a)
                box(u, v, 2.55, 1.7, h - 2.54, h + 2.54, "beam")
            box(x + 9, y + side * 15, 1, 1, 3, 21, "brass")
    box(x - 12, y - 7, 7, 7, 24, 26, "silk")
    prism(
        [(x - 12 + u, y - 18 + v) for u, v in [(-7, -1), (7, -1), (7, 1), (-7, 1)]],
        1.4,
        26,
        "silk",
        shift=(0, 5),
    )
    box(x - 12, y - 20, 7, 3, 0, 1.4, "silk")


def oak(room, x, y, height, rim=False):
    # Keep the root flare and a sawn cap visible even with the crown lifted.
    pillar(x, y, 10, 0, 14, "bark", "heart", 0.69, 7)
    for i in range(5):
        a = tau * i / 5
        pillar(
            x + 12 * cos(a),
            y + 12 * sin(a),
            5,
            0,
            10,
            "bark",
            taper=0.4,
            n=5,
            offset=(-9 * cos(a), -9 * sin(a)),
        )
    if not rim:
        light(x + 5, y - 6, 54, 109, "223 235 175")
    c = dict(
        room=room,
        x=x,
        z=-y,
        kind="wall",
        bounds=[x - 12, -y - 12, x + 12, -y + 12],
        miter=True,
        crown=height,
        rim=rim,
    )
    cells.append(c)
    with models.model(c, "wall"):
        pillar(x, y, 6.9, 14, height, "bark", "heart", 0.64, 7, (3, 1))
        for i in range(3):
            a = tau * i / 3 + x + 0.18
            pillar(
                x + 2,
                y,
                4,
                height * 0.48 + i * 3,
                height - 4 + i * 3,
                "bark",
                "heart",
                0.45,
                5,
                (16 * cos(a), 16 * sin(a)),
            )


def build(rooms):
    play = {}
    for i, room in enumerate(rooms):
        for r, start, row in room["rows"]:
            for j, k in enumerate(row):
                q = start + 2 * j
                assert (q + r) % 2 == 1 and (q, r) not in play
                play[q, r] = (i, k)
    border = {}
    for (q, r), (i, k) in play.items():
        for a, b in neighbors:
            p = q + a, r + b
            if p not in play:
                border.setdefault(p, i)
    print(
        '{\n"classname" "worldspawn"\n"mapversion" "220"\n"wad" "camp.wad"\n"_dirt" "1"\n"_minlight" "60"'
    )
    for i, room in enumerate(rooms):
        style, q, r = room["landmark"]
        assert border[q, r] == i
        lx, ly = position((q, r))
        inside = [p for p in play if play[p][0] == i]
        outside = [p for p in border if border[p] == i]
        xs, ys = zip(*(position(p) for p in inside + outside))
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        base = dict(
            kind="platform",
            room=i,
            x=cx,
            z=-cy,
            bounds=[min(xs) - 25, -max(ys) - 28, max(xs) + 25, -min(ys) + 28],
        )
        cells.append(base)
        apron = dict(
            **base, rim=True, meadow=[], perimeter=[position(p) for p in outside]
        )
        cells.append(apron)
        with models.model(base, "land"):
            for p in inside:
                x, y = position(p)
                pillar(
                    x,
                    y,
                    48 / sqrt(3),
                    -14,
                    0,
                    "bark",
                    "grass" if i == 1 else "floor",
                    n=6,
                    phase=tau / 12,
                )
                k = play[p][1]
                kind = {
                    "J": "jaw",
                    "B": "bush",
                    "T": "tree",
                    "C": "chest",
                    "D": "door",
                }.get(k, "floor")
                c = dict(room=i, kind=kind, x=x, z=-y, q=p[0], north=p[1])
                cells.append(c)
                if k == "T":
                    oak(i, x, y, rng.randint(43, 54))
                if k == "H":
                    c["start"] = True
                if k in "SsAa":
                    c["unit"] = "Scout" if k.upper() == "S" else "Archer"
                    c["elite"] = k.islower()
                if k in "JC":
                    with models.model(c, "object"):
                        if k == "J":
                            trap(x, y, True)
                        else:
                            chest(x, y)
                if k == "D":
                    c["mist"] = True
                    for dx in (-20, 20):
                        pillar(x + dx, y, 3.5, 0, 17, "post", "heart", 0.85, 6)
                        pillar(x + dx, y, 3.9, 11, 14, "silk", n=6)
                        pillar(x + dx, y, 3, 17, 23, "lamp", n=6)
                    light(x, y, 33, 124, "160 220 255")
        with models.model(apron, "skirt"):
            for p in outside:
                x, y = position(p)
                pillar(x, y, 48 / sqrt(3), -14, 0, "bark", "grass", n=6, phase=tau / 12)
                if abs(x - lx) < 52 and abs(y - ly) < 24:
                    continue
                apron["meadow"].append([x, -y])
                if rng.random() < 0.48:
                    oak(i, x, y, rng.randrange(58, 87), True)
                else:
                    for j in (-1, 1):
                        u, v = x + j * 10, y + rng.uniform(-9, 9)
                        pillar(
                            u,
                            v,
                            rng.uniform(7, 12),
                            0,
                            rng.uniform(6, 19),
                            "crag",
                            "moss",
                            0.59,
                            5,
                            (3, -1),
                            rng.random(),
                        )
            landmark(style, lx, ly)
        light(lx, ly - 34, 79, 164, "255 220 169")
        light(cx, cy, 175, 278, "239 233 211")
        for p in inside[::4]:
            x, y = position(p)
            light(x - 12, y + 14, 115, 172, "255 228 175")
    # Anchor worldspawn inside the first foundation.
    x, y = position(next(iter(play)))
    box(x, y, 5, 5, -11, -6, "bark")
    print("}")
    models.emit()
    for x, y, z, p, c in lights:
        print(
            f'{{\n"classname" "light"\n"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}'
        )
    Path(sys.argv[2]).write_text(json.dumps(cells))


if __name__ == "__main__":
    build(json.loads(Path(sys.argv[1]).read_text()))
