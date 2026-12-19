"""A chamber with two independently revealed burial galleries."""

import json
from math import cos, sin, sqrt, tau
from pathlib import Path
from random import Random
import sys

from brushes import box, prism, Frame
from fittings import chest, coins
from rooms import pillar, light, lights
from sections import Sections
from shoreline import architecture


def altar(x, y):
    # Open grooves converge below the dark shard.
    pillar(x, y, 21, 0, 4, "basalt", "dark", 0.88, 8)
    pillar(x, y, 17, 4, 7, "vein", n=8)
    for a in [0, tau / 4, tau / 2, 3 * tau / 4]:
        f = Frame(x, y, cos(a), sin(a))
        prism(
            [f.at(u, v) for u, v in [(1, 1), (17, 1), (17, 8), (8, 17), (1, 17)]],
            7,
            15,
            "basalt",
            "slate",
            0.76,
            (-2 * cos(a) + 2 * sin(a), -2 * sin(a) - 2 * cos(a)),
        )
        pillar(*f.at(13, 13), 3.4, 0, 19, "iron", "vein", 0.47, 4)
    pillar(x, y, 1, 19, 33, "void", "void", 7, 5, (1, 0))
    pillar(x + 1, y, 7, 33, 51, "void", "void", 0.05, 5, (2, 0))
    box(x, y, 14, 0.72, 13.1, 14.8, "vein")
    box(x, y, 0.7, 14, 13.2, 14.9, "vein")
    light(x, y - 12, 27, 206, "202 56 249")
    light(x - 11, y + 8, 19, 108, "253 28 48")


def spikes(x, y):
    # Low recessed grate so the floor stays legible at a threshold.
    box(x, y, 14, 12, 0, 1.7, "iron", "dark")
    for v in [-11, 11]:
        box(x, y + v, 14, 1, 1.7, 3, "bronze")
    for u in [-12, -6, 0, 6, 12]:
        box(x + u, y, 0.8, 10, 1.7, 2.2, "iron")
    for u in [-9, -3, 3, 9]:
        for v in (-5, 4):
            pillar(x + u, y + v, 2.9, 1.7, 9 if v > 0 else 7, "steel", taper=0.08, n=4)
    light(x, y, 22, 115, "255 92 37")


def debris(x, y, room, sections, cell):
    # Walkable scatter. A 16.5-unit base clears the loose wood and
    # broken brick. Keep the center flush enough for path highlights.
    rng = Random(round(x + 3 * y))
    a = rng.uniform(0, tau)
    f = Frame(x, y, cos(a), sin(a))
    with sections.model(cell, "gravel"):
        pillar(x, y, 22.5, 0, 0.48, "scree", "scree", 1, 8, phase=a)
    for u, v, length in [(0, 19, 9), (-3, -19, 6)]:
        # A splintered end and a short iron binding.
        prism(
            [
                f.at(u + i, v + j)
                for i, j in [
                    (-length, -1.55),
                    (length, -1.55),
                    (length - 2, 1.55),
                    (-length, 1.55),
                ]
            ],
            0.48,
            2,
            "beam",
            "deck",
        )
        f.block(u - length + 3, v, 0.72, 1.58, 2, 2.42, "iron")
    for i in [-3, -2, -1, 0, 1, 2, 3, 7, 8, 9, 10, 11, 12, 13]:
        angle = a + tau * (i + rng.uniform(-0.1, 0.1)) / 20
        radius = rng.uniform(19.65, 20.65)
        b = Frame(
            x + radius * cos(angle), y + radius * sin(angle), -sin(angle), cos(angle)
        )
        if i in (-2, 1, 8, 12):
            b.block(
                0,
                0,
                2.65,
                1.65,
                0.48,
                rng.uniform(2.5, 3.6),
                "brick",
                "ochre" if room == 1 else "lid",
            )
        else:
            pillar(
                b.x,
                b.y,
                rng.uniform(1.55, 2.15),
                0.48,
                rng.uniform(1.2, 2.8),
                "crag",
                "rime" if room == 2 and i % 2 else "slate",
                0.8,
                4,
                phase=angle,
            )


def build(rows):
    sections = Sections()
    cells, doors = [], []
    floors = [[] for room in rows]
    print(
        '{\n"classname" "worldspawn"\n"mapversion" "220"\n"wad" "crypt.wad"\n"_dirt" "1"\n"_dirtscale" "1.3"\n"_minlight" "56"'
    )
    occupied = set()
    for room, lines in enumerate(rows):
        for r, q, row in lines:
            for j, k in enumerate(row):
                u = q + 2 * j
                assert (u + r) % 2 == 0 and (u, r) not in occupied
                occupied.add((u, r))
                x, y = u * 24, r * 24 * sqrt(3)
                kind = {
                    "X": "trap",
                    "V": "altar",
                    "T": "chest",
                    "R": "rubble",
                    "G": "coins",
                    "=": "crossing",
                }.get(k, "floor")
                c = dict(room=room, x=x, z=-y, q=u, north=r, kind=kind)
                cells.append(c)
                if k in "12":
                    c.update(kind="door", to=int(k), across=True)
                    doors.append(c)
                    continue
                floors[room].append((x, y))
                if k == "H":
                    c["start"] = True
                if k.upper() in "CNEFB":
                    c.update(
                        unit={
                            "B": "Living-Bones",
                            "C": "Cultist",
                            "N": "Night",
                            "E": "Earth",
                            "F": "Frost",
                        }[k.upper()],
                        elite=k.islower(),
                    )
                if k == "=":
                    with sections.model(c, "prop"):
                        pillar(
                            x, y, 26.5, 0, 0.67, "slate", "span", n=6, phase=tau / 12
                        )
                if k in "XVTRG":
                    with sections.model(c, "prop"):
                        if k == "R":
                            debris(x, y, room, sections, c)
                        else:
                            {"X": spikes, "V": altar, "T": chest, "G": coins}[k](x, y)
    architecture(cells, floors, doors, sections, "crypt")
    for d in doors:
        sections.portal(d, "crypt")
    for i, floor in enumerate(floors):
        x = sum(p[0] for p in floor) / len(floor)
        y = sum(p[1] for p in floor) / len(floor)
        light(x, y, 131, 288, ["174 180 228", "245 185 126", "118 199 255"][i])
        for side in (-1, 1):
            u, v = max(floor, key=lambda p: side * p[0] + abs(p[1]) * 0.62)
            light(u, v, 68, 209, ["255 84 56", "255 164 64", "113 198 255"][i])
        for d in (-1, 1):
            near = max(floor, key=lambda p: p[0] * d - abs(p[1]) * 1.2)
            light(
                near[0],
                near[1],
                68,
                146,
                ["204 184 165", "255 155 78", "111 214 255"][i],
            )
    print("}")
    sections.emit()
    for x, y, z, p, c in lights:
        print(
            f'{{\n"classname" "light"\n"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}'
        )
    Path(sys.argv[2]).write_text(json.dumps(cells))


if __name__ == "__main__":
    build(json.loads(Path(sys.argv[1]).read_text()))
