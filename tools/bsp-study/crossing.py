"""Cutaway study. Each cell owns its brushwork, including any removable wall."""

import json
import sys
from math import sqrt, tau
from pathlib import Path
from random import Random

from brushes import box
from rooms import light, lights, pillar

rng = Random(341)
# Doubled horizontal coordinates keep all six neighbor offsets integral.
rows = [
    {2: (-2, 2), 1: (-5, 3), 0: (-6, 4), -1: (-5, 3), -2: (-4, 2)},
    {
        2: (10, 14),
        1: (9, 15),
        0: (8, 16),
        -1: (9, 15),
        -2: (12, 16),
        -3: (13, 15),
        -4: (10, 14),
        -5: (11, 15),
        -6: (10, 14),
        -7: (11, 13),
    },
    {-4: (-2, 2), -5: (-5, 5), -6: (-6, 6), -7: (-5, 3), -8: (-4, 0)},
]
doors = [(6, 0), (8, -6)]
dirs = [(2, 0), (1, 1), (-1, 1), (-2, 0), (-1, -1), (1, -1)]
blocks = {
    (-3, -1): "pillar",
    (1, 1): "coffin",
    (3, 1): "coffin",
    (12, 0): "cart",
    (15, -1): "rock",
    (11, -5): "rock",
    (-2, -6): "ice",
    (2, -6): "ice",
}
rough = {
    (-2, 2),
    (-1, 1),
    (2, -2),
    (10, 2),
    (11, 1),
    (13, -3),
    (14, -4),
    (3, -5),
    (1, -5),
    (-3, -7),
}
cells = {}
for room, lines in enumerate(rows):
    for r, (lo, hi) in lines.items():
        for q in range(lo, hi + 1, 2):
            k = (q, r)
            assert (q + r) % 2 == 0 and k not in cells
            cells[k] = (room, blocks.get(k, "rough" if k in rough else "floor"))
for i, k in enumerate(doors):
    cells[k] = (i, "door")
assert blocks.keys() | rough <= cells.keys()
for (q, r), (room, kind) in list(cells.items()):
    for a, b in dirs:
        n = (q + a, r + b)
        if n not in cells or cells[n][1] == "wall" and cells[n][0] > room:
            cells[n] = (room, "wall")
        if kind != "door" and cells[n][1] not in ("door", "wall"):
            assert cells[n][0] == room


def build():
    print(
        '{\n"classname" "worldspawn"\n"mapversion" "220"\n"wad" "crossing.wad"\n"_minlight" "65"\n"_dirt" "1"\n"_dirtscale" "1.3"'
    )
    result = []
    for (q, r), (room, kind) in cells.items():
        x, y = q * 24, -r * 24 * sqrt(3)
        stone = ["ashlar", "basalt", "old"][room]
        floor = ["dust", "shale", "snow"][room]
        cap = ["carving", "moss", "snow"][room]

        # A narrow inset prevents merged BSP faces from spanning visibility groups.
        def slab(z, t, side, top, size=27.66, x=x, y=y):
            pillar(x, y, size, z, t, side, top, n=6, phase=tau / 12)

        result.append({"x": x, "z": -y, "room": room, "kind": kind})
        if kind == "wall":
            slab(-32, 4, stone, cap)
            h = rng.choice([60, 64, 68]) if room == 0 else rng.randint(42, 88)
            if room == 0:
                slab(4, h - 10, stone, stone, 26)
                slab(h - 10, h - 5, "carving", "carving", 27)
                slab(h - 5, h, stone, "dust")
                if (q - r) % 4 == 0:
                    slab(h, h + 6, "ashlar", "carving", 21)
            else:
                slab(4, 26, stone, stone, 27.4)
                pillar(
                    x,
                    y,
                    26,
                    26,
                    h,
                    stone if room == 1 else "ice",
                    cap,
                    rng.uniform(0.72, 0.97),
                    6,
                    (1, -1),
                    tau / 12,
                )
            continue
        slab(-32, 0, stone, "deck" if kind == "door" else floor)
        if kind == "pillar":
            for z, t, rad, mat in [
                (0, 7, 20, stone),
                (7, 12, 17, "carving"),
                (12, 35, 14, stone),
                (35, 40, 17, "carving"),
                (40, 45, 20, stone),
            ]:
                pillar(x, y, rad, z, t, mat, "dust")
        if kind == "coffin":
            box(x, y, 18, 14, 0, 17, stone)
            box(x, y, 18, 15, 17, 21, "carving")
            box(x, y, 18, 13, 21, 24, "dust")
            box(x, y, 10, 2, 24, 25, "brass")
        if kind == "cart":
            box(x, y, 16, 13, 0, 27, "timber", "deck")
            for u in (-11, 11):
                box(x + u, y, 2, 14, 0, 28, "iron")
        if kind in ("rock", "ice"):
            for i in [-1, 0, 1]:
                pillar(
                    x + i * 10,
                    y + abs(i) * 6,
                    10,
                    0,
                    rng.randint(34, 52) - abs(i) * 15,
                    stone if room == 1 else "ice",
                    cap,
                    0.21 if room == 2 else 0.63,
                    5,
                    (i * 3, 0),
                )
        if kind == "rough":
            pillar(
                x, y, 25, 0, 0.9, ["stone", "pool", "ice"][room], n=6, phase=tau / 12
            )
            for i, j in [
                (-11, 4),
                (10, 6),
                (-6, -9),
                (5, -13),
                (0, 0),
                (3, 13),
                (-15, -6),
                (14, -6),
            ]:
                pillar(
                    x + i + rng.uniform(-2, 2),
                    y + j,
                    rng.uniform(2.8, 4.25),
                    0.9,
                    rng.randint(3, 8),
                    stone,
                    floor,
                    0.71,
                    5,
                    (1, -1),
                )
        if kind == "floor" and (q, r) in [
            (-5, 1),
            (-4, -2),
            (3, -1),
            (14, 2),
            (14, -6),
            (-4, -8),
            (13, -1),
            (-1, -7),
        ]:
            # Flush perimeter lamps leave the center free.
            for dx, dy in [(0, 18)]:
                box(x + dx, y + dy, 4, 3, 0, 8, "iron")
                box(x + dx, y + dy, 3, 3, 8, 16, "lamp")
                box(x + dx, y + dy, 4, 4, 16, 18, "brass")
                light(x + dx, y + dy, 32, 136, "255 152 60")
    for x, y, z, p, c in [
        (0, 0, 135, 276, "255 216 180"),
        (289, 0, 122, 262, "172 238 231"),
        (310, 196, 125, 235, "140 218 236"),
        (0, 255, 154, 253, "172 207 255"),
        (144, 0, 65, 135, "255 164 83"),
        (192, 249, 68, 143, "255 153 66"),
    ]:
        light(x, y, z, p, c)
    print("}")
    for x, y, z, p, c in lights:
        print(
            f'{{\n"classname" "light"\n"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}'
        )
    Path(sys.argv[1]).write_text(json.dumps(result))


if __name__ == "__main__":
    build()
