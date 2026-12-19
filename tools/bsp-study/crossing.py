"""Three rooms with rectangular brush runs and independent hex footprints."""

import json
import sys
from math import sqrt, tau
from pathlib import Path
from random import Random

from brushes import box
from fittings import bench, chest, coins, plate, trap
from rooms import light, lights, pillar
from sections import Sections
from sluice import arcade, corner

rng = Random(341)
# Doubled horizontal coordinates keep all six neighbor offsets integral.
rows = [
    {2: (-4, 4), 1: (-5, 5), 0: (-4, 4), -1: (-5, 5), -2: (-4, 4)},
    {-4: (-4, 8), -5: (-5, 9), -6: (-4, 8), -7: (1, 9), -8: (2, 8)},
    {-4: (12, 20), -5: (11, 21), -6: (12, 20), -7: (11, 21), -8: (12, 20)},
]
doors = [(1, -3), (10, -6)]
dirs = [(2, 0), (1, 1), (-1, 1), (-2, 0), (-1, -1), (1, -1)]
blocks = {
    (-3, -1): "pillar",
    (1, 1): "coffin",
    (3, 1): "coffin",
    (4, -6): "cart",
    (-3, -5): "rock",
    (7, -7): "rock",
    (14, -6): "ice",
    (18, -6): "ice",
}
rough = {
    (-2, 2),
    (-1, 1),
    (4, -2),
    (5, -5),
    (6, -4),
    (3, -7),
    (17, -5),
    (19, -5),
    (15, -7),
}
details = {
    (-4, 0): "chest",
    (0, 0): "trap",
    (4, 2): "coins",
    (5, -1): "jaw",
    (1, -5): "bench",
    (3, -5): "bench",
    (-2, -6): "plate",
    (-5, -5): "coins",
    (4, -8): "water",
    (2, -8): "water",
    (1, -7): "water",
    (0, -6): "water",
    (14, -4): "trap",
    (16, -8): "chest",
}
cells = {}
for room, lines in enumerate(rows):
    for r, (lo, hi) in lines.items():
        for q in range(lo, hi + 1, 2):
            k = (q, r)
            assert (q + r) % 2 == 0 and k not in cells
            cells[k] = (room, blocks.get(k, "rough" if k in rough else "floor"))
for k, kind in details.items():
    room, old = cells[k]
    assert old == "floor", k
    cells[k] = (room, kind)
for i, k in enumerate(doors):
    cells[k] = (i, "door")
assert blocks.keys() | rough <= cells.keys()
for i, (q, r) in enumerate(doors):
    approaches = [cells[(q + a, r + b)] for a, b in dirs if (q + a, r + b) in cells]
    assert sorted(approaches) == [(i, "floor")] * (2 + i) + [(i + 1, "floor")] * (2 + i)


# Straight architectural runs are independent of the playable grid. Bounds
# use viewer X,Z. The negative Z direction is north (Quake positive Y).
def architecture(result, sections, sluice=False):
    def rect(bounds, bottom, top, side, lid=None, inset=0):
        x, z, u, v = bounds
        box(
            (x + u) / 2,
            -(z + v) / 2,
            (u - x) / 2 - inset,
            (v - z) / 2 - inset,
            bottom,
            top,
            side,
            lid,
        )

    def platform(room, bounds):
        x, z, u, v = bounds
        result.append(
            {
                "room": room,
                "x": (x + u) / 2,
                "z": (z + v) / 2,
                "bounds": bounds,
                "kind": "platform",
            }
        )
        with sections.model(result[-1], "base"):
            rect(
                bounds,
                -32,
                0,
                ["ashlar", "basalt", "old"][room],
                ["dust", "shale", "snow"][room],
            )

    def wall(room, bounds, h, *, socket=False, valve=False):
        x, z, u, v = bounds
        result.append(
            {
                "room": room,
                "x": (x + u) / 2,
                "z": (z + v) / 2,
                "bounds": bounds,
                "kind": "wall",
            }
        )
        stone = ["ashlar", "basalt", "old"][room]
        cap = ["dust", "shale", "snow"][room]
        # A short permanent curb with its own cut face sits below each removable section.
        with sections.model(result[-1], "base"):
            if sluice and valve:
                # One owner for the diagonal joint and the projecting wheel.
                # Skip the packer's rectangular clipping on this run.
                result[-1]["miter"] = True
                corner(bounds, -32, 7, stone, cap)
                rect([x + v - z, z, u, v], -32, 7, stone, cap)
            else:
                rect(bounds, -32, 7, stone, cap)
        with sections.model(result[-1], "wall"):
            if sluice and room < 2:
                # The second door is centered on the hex, 0.415 units
                # north of the rounded socket. Leave its full 48 units free.
                run = bounds
                if valve:
                    corner(bounds, 7.25, h - 6, stone, cap)
                    corner(bounds, h - 6, h, cap, stone)
                    run = [x + v - z, z, u, v]
                if socket:
                    run = [x, z, u, doors[1][1] * 24 * sqrt(3) - 24]
                arcade(run, h, room, valve=valve)
                return
            rect(bounds, 7.25, h - 9, stone, None, 3)
            rect(bounds, h - 9, h - 5, ["carving", "timber", "ice"][room])
            rect(bounds, h - 5, h, stone, cap)
            # Buttresses subdivide long runs without tying the spacing to hex vertices.
            extent = max(u - x, v - z)
            for i in range(int(extent // 64)):
                t = (i + 0.5) / int(extent // 64)
                cx = x + (u - x) * t if u - x > v - z else (x + u) / 2
                cz = z + (v - z) * t if v - z > u - x else (z + v) / 2
                if room == 2:
                    pillar(
                        cx,
                        -cz,
                        6.8,
                        h,
                        h + 12 + int(cx) % 17,
                        "ice",
                        "snow",
                        0.19,
                        5,
                        (1, 1),
                    )
                else:
                    # Dressed piers and lintel bands fit inside the wall envelope.
                    sx, sy = (7, (v - z) / 2) if u - x > v - z else ((u - x) / 2, 7)
                    trim = "carving" if room == 0 else "timber"
                    box(cx, -cz, sx, sy, 7.25, h - 16, stone if room == 0 else "timber")
                    box(cx, -cz, sx, sy, h - 16, h - 9, trim)
                    box(cx, -cz, 7, 7, h, h + 5, stone, cap)
                    if room == 0:
                        box(cx, -cz, 5, 5, h + 5, h + 7, "carving")

            # Recessed standards and lamp niches, attached to the upper wall.
            horizontal = u - x > v - z
            for i in range(int(extent // 64) - 1):
                frac = (i + 1) / int(extent // 64)
                ax = x + frac * (u - x) if horizontal else (u + x) / 2
                az = (z + v) / 2 if horizontal else z + frac * (v - z)

                def strip(a, b, w, d, low, high, t, ax=ax, az=az):
                    if horizontal:
                        box(ax + a, -az + b, w, d, low, high, t)
                    else:
                        box(ax + b, -az + a, d, w, low, high, t)

                if room == 0:
                    strip(0, 0, 13, 7.3, 16, h - 12, "dark")
                    strip(0, 0, 10, 8, 19, h - 14, "cloth")
                    strip(0, 0, 6, 8, 15, 19, "cloth")
                    strip(0, 0, 14, 9, h - 14, h - 11, "brass")
                    strip(0, 0, 2, 8.6, 24, 41, "carving")
                    strip(0, 0, 6, 8.6, 31, 35, "brass")
                if room == 1 and extent > 120 and min(u - x, v - z) >= 19:
                    strip(0, 0, 22, 7.3, 10, h - 12, "hull")
                    for a in (-16, -8, 0, 8, 16):
                        strip(a, 0, 1.5, 8, 10, h - 12, "iron")
                    strip(0, 0, 22, 9, 10, 14, "moss")
                    strip(0, 0, 22, 9, h - 16, h - 12, "timber")
            if room == 1:
                for z0 in (20, 32):
                    rect(bounds, z0, z0 + 4, "brass", None, 1.8)

    # Align the first gate to a pair of tile corners and the second to a shared edge.
    platform(0, [-151, -115, 151, 115])
    platform(0, [0, -134, 48, -115])
    wall(0, [-171, -134, 0, -115], 63)
    wall(0, [48, -134, 171, -115], 63)
    wall(0, [-171, -115, -151, 115], 62)
    wall(0, [151, -115, 171, 115], 62)
    wall(0, [-171, 115, 171, 135], 55)

    platform(1, [-151, -281, 232, -134])
    platform(1, [-6, -363, 232, -281])
    platform(1, [171, -134, 232, -115])
    platform(1, [232, -273, 248, -225])
    wall(1, [-171, -301, -151, -134], 61)
    wall(1, [-151, -301, -6, -281], 61)
    wall(1, [-26, -363, -6, -301], 64)
    wall(1, [-26, -383, 232, -363], 65, valve=True)
    wall(1, [171, -115, 232, -95], 49)
    wall(1, [232, -383, 248, -273], 57, socket=True)
    wall(1, [232, -225, 248, -95], 57)

    platform(2, [248, -363, 535, -135])
    wall(2, [248, -383, 555, -363], 63)
    wall(2, [535, -363, 555, -135], 58)
    wall(2, [248, -135, 555, -115], 48)


def build():
    print(
        '{\n"classname" "worldspawn"\n"mapversion" "220"\n"wad" "crossing.wad"\n"_minlight" "65"\n"_dirt" "1"\n"_dirtscale" "1.3"'
    )
    sluice = "--sluice" in sys.argv[2:]
    rocks = {}
    loot = {"chest": chest, "coins": coins}
    result = []
    for (q, r), (room, kind) in cells.items():
        x, y = q * 24, -r * 24 * sqrt(3)
        stone = ["ashlar", "basalt", "old"][room]
        floor = ["dust", "shale", "snow"][room]
        cap = ["carving", "moss", "snow"][room]

        result.append({"x": x, "z": -y, "room": room, "kind": kind})
        if not sluice and kind in loot:
            loot[kind](x, y)
        if kind in ("trap", "jaw"):
            trap(x, y, kind == "jaw")
        if kind == "plate":
            plate(x, y)
        if not sluice and kind == "bench" and q == 1:
            bench(x + 24, y)
        if kind == "water":
            pillar(x, y, 27.6, -0.5, 1.2, "pool", n=6, phase=tau / 12)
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
                args = (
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
                if sluice and kind == "rock":
                    rocks.setdefault(len(result) - 1, []).append(args)
                else:
                    pillar(*args)
        if kind == "rough":
            pillar(
                x, y, 25, 0, 0.9, ["stone", "moss", "ice"][room], n=6, phase=tau / 12
            )
            for i, j in [
                (-11, 4),
                (10, 6),
                (-6, -9),
                (5, -13),
                (0, 0),
                (3, 13),
                (-15, -6),
                (6, -8),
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
            (-4, -4),
            (6, -8),
            (20, -8),
            (13, -5),
            (21, -5),
        ]:
            # Flush perimeter lamps leave the center free.
            for dx, dy in [(0, 18)]:
                box(x + dx, y + dy, 4, 3, 0, 8, "iron")
                box(x + dx, y + dy, 3, 3, 8, 16, "lamp")
                box(x + dx, y + dy, 4, 4, 16, 18, "brass")
                light(x + dx, y + dy, 32, 136, "255 152 60")
    sections = Sections()
    for c in result:
        if c["kind"] == "door":
            c["across"] = c["room"] == 0
            sections.portal(c, "crossing")
    architecture(result, sections, sluice)
    if sluice:
        # Keep low coin faces off the permanent platform. Append after
        # architecture to preserve the indices of every existing model.
        for c in result:
            if c["kind"] in loot:
                with sections.model(c, "loot"):
                    loot[c["kind"]](c["x"], -c["z"])

        # Both floor proxies address one assembly, including its feet and jars.
        footprint = [i for i, c in enumerate(result) if c["kind"] == "bench"]
        left, right = [result[i] for i in footprint]
        assert left["room"] == right["room"] and left["z"] == right["z"]
        assert right["x"] - left["x"] == 48
        left["footprint"] = footprint
        with sections.model(left, "obstacle"):
            bench((left["x"] + right["x"]) / 2, -left["z"])
        for index, pieces in rocks.items():
            with sections.model(result[index], "obstacle"):
                for args in pieces:
                    pillar(*args)
    for x, y, z, p, c in [
        (0, 0, 135, 265, "255 212 174"),
        (-50, 202, 140, 235, "135 192 213"),
        (137, 262, 140, 245, "154 220 231"),
        (398, 250, 148, 282, "176 210 255"),
        (24, 125, 65, 136, "255 154 72"),
        (240, 249, 64, 140, "255 167 88"),
    ]:
        light(x, y, z, p, c)
    print("}")
    sections.emit()
    for x, y, z, p, c in lights:
        print(
            f'{{\n"classname" "light"\n"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}'
        )
    Path(sys.argv[1]).write_text(json.dumps(result))


if __name__ == "__main__":
    build()
