"""Private two-room dock study. Feed the local Digital scenario, never a public asset."""

import json
import sys
from math import hypot, sqrt
from pathlib import Path

from brushes import box, prism
from fittings import chest, coins
from rooms import light, lights, pillar


# Local right/forward axes let the same planks follow all six hex directions.
class Frame:
    def __init__(self, x, y, a=1, b=0):
        self.x, self.y, self.a, self.b = x, y, a, b

    def at(self, u, v):
        return self.x + self.a * u - self.b * v, self.y + self.b * u + self.a * v

    def block(self, u, v, w, d, z, t, mat, lid=None, lean=0):
        prism(
            [
                self.at(u + i * w, v + j * d)
                for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
            ],
            z,
            t,
            mat,
            lid,
            1,
            (lean * self.a, lean * self.b),
            (self.a, self.b, w) if mat == "pennant" else None,
        )


def cask(x, y, r=15):
    pillar(x, y, r * 0.86, 0, 16, "stave", taper=1 / 0.86, n=10)
    pillar(x, y, r, 16, 32, "stave", "deck", 0.86, 10)
    for h, m in [(4, 0.95), (15, 1.04), (26, 0.95)]:
        pillar(x, y, r * m, h, h + 2, "iron", n=10)


def bundle(x, y, r):
    pillar(x, y, r * 0.78, 0, r, "net", taper=1.28)
    pillar(x, y, r, r, 1.65 * r, "net", taper=0.45)
    pillar(x, y, r * 0.34, 1.65 * r, 1.9 * r, "cord", taper=1.25)


def shelf(p, i):
    # Different silhouettes and loads share the same 82 x 26 footprint.
    b = p.block
    top = [27, 20, 33, 24][i % 4]
    for u in [-37, 37]:
        for v in [-10, 10]:
            b(u, v, 2, 2, 0, top + 4, "timber")
    for z in [3, top]:
        b(0, 0, 41, 13, z, z + 3, "beam", "deck")
    if top > 24:
        b(0, 0, 41, 12, 15, 17, "beam", "deck")
    for j, u in enumerate([-25, 0, 25]):
        if (i + j) % 3:
            b(u, 0, 10, 8, 6, 14, "hull", "deck")
        if i in (1, 4, 6) and j == 1:
            b(u, 0, 11, 10, top + 3, top + 16, "net")
            b(u, 0, 2, 11, top + 3, top + 17, "cord")
        elif (i + j) % 4 == 1:
            b(u, 1, 10, 8, top + 3, top + 13, "deck", "hull")
            for a in [-7, 7]:
                b(u + a, 1, 1, 8.5, top + 3, top + 14, "timber")
        elif (i + j) % 4 == 2:
            for a, v, h in [(-5, 1, 11), (5, -3, 7)]:
                x, y = p.at(u + a, v)
                pillar(x, y, 5, top + 3, top + 3 + h, "glaze", taper=0.78, n=6)
                pillar(x, y, 2.7, top + 3 + h, top + 6 + h, "glaze", "cord", n=6)
        elif (i + j) % 4 == 0:
            b(u, 0, 10, 13, top + 3, top + 4, "sail")
            for side in [-1, 1]:
                b(u, side * 13.5, 10, 0.7, top - 9, top + 4, "sail")
            b(u, 2, 8, 6, top + 4, top + 10, "cord")


def bay(p, span, index, style):
    # Keep the whole assembly inside the 24-unit wall envelope.
    b = p.block
    w = span / 2
    b(0, 0, w, 8, 7.25, 23, "tide")
    b(0, 0, w, 7, 23, 26, "beam")
    b(0, 0, w, 8, 73, 80, "beam", "deck")
    for side in [-1, 1]:
        b(side * (w - 2.5), 0, 2.5, 10, 7.25, 82, "post", "deck")
    if style == "shutter":
        b(0, 0, w - 5, 5, 26, 73, "skylight")
        for z in range(26, 73, 8):
            b(0, 0, w - 5, 7, z, z + 5, "beam")
        b(0, 0, w - 4, 10, 23, 27, "deck")
        light(*p.at(0, 36), 39, 218, "62 161 255")
    else:
        b(0, 0, w - 5, 5, 26, 73, "lime" if index % 3 else "flaked")
        sign = 1 if index % 2 else -1
        b(sign * (w - 8), 7, 3, 2, 38, 73, "timber", lean=-sign * (w - 10))
        if style == "lamp":
            b(0, 9, 4, 2, 36, 51, "iron")
            b(0, 10, 3, 2, 38, 49, "lamp")
            b(0, 9, 5, 3, 49, 52, "brass")
            light(*p.at(0, 24), 46, 168, "255 151 62")
        if style == "banner":
            b(0, 10, 17, 1, 34, 67, "pennant")
            b(0, 10, 20, 2, 67, 69, "brass")


def structure(cells, room, bounds, start, end, shared_end):
    def slab(bounds, wall=False):
        x, y, u, v = bounds
        cx, cy = (x + u) / 2, (y + v) / 2
        cells.append(
            {
                "room": room,
                "x": cx,
                "z": -cy,
                "bounds": [x, -v, u, -y],
                "kind": "wall" if wall else "platform",
                "stone": "stone",
            }
        )
        box(
            cx,
            cy,
            (u - x) / 2,
            (v - y) / 2,
            -32,
            7 if wall else 0,
            "stone",
            "stone" if wall else "floor",
        )

    def run(x, y, a, b, length, feature=None):
        if length < 1:
            return
        center = Frame(x, y, a, b)
        cx, cy = center.at(length / 2, -12)
        w, d = (length / 2, 12) if a else (12, length / 2)
        slab([cx - w, cy - d, cx + w, cy + d], True)
        n = max(1, round(length / 74))
        for i in range(n):
            style = "plain"
            if i == 0 and feature:
                style = feature
            elif n >= 4 and i % 3 == 1 and i < n - 1:
                style = "shutter"
            elif n >= 5 and i == n - 2:
                style = "lamp"
            p = Frame(*center.at((i + 0.5) * length / n, -12), a, b)
            bay(p, length / n, i + room, style)
            if style == "shutter":
                # Place slatted light on the floor even when this wall is cut.
                cx, cy = p.at(0, 61)
                cells[-1].setdefault("shutters", []).append(
                    [cx, -cy, a, b, length / n - 13]
                )

    x, y, u, v = bounds
    slab(bounds)
    run(u, y, 0, 1, v - y)
    run(x, v, 0, -1, v - y)
    if not room:
        run(x - 24, y, 1, 0, u - x + 48)
        run(u + 24, v, -1, 0, u + 24 - end, "lamp")
        run(start, v, -1, 0, start - x + 24, "banner")
        slab([start, v, end, v + 24])
    else:
        run(u + 24, v, -1, 0, u - x + 48, "banner")
        # Share the existing threshold wall. Close any extension beyond it.
        if u + 24 > shared_end:
            run(shared_end, y, 1, 0, u - shared_end + 24)


def build(s):
    rooms = sorted(s["rooms"], key=lambda r: not r["revealed"])
    assert len(rooms) == 2 and rooms[0]["revealed"] and not rooms[1]["revealed"]
    (door,) = [p["hex"] for p in s["props"] if p["kind"] == "door"]

    def coords(h):
        return (2 * h["q"] + h["r"]) * 24, h["r"] * 24 * sqrt(3)

    origin = [
        round((min(k) + max(k)) / 2)
        for k in zip(*(coords(h) for h in rooms[0]["tiles"] if h != door))
    ]

    def xy(h):
        x, y = coords(h)
        return origin[0] - x, y - origin[1]

    dx, dy = xy(door)
    assert dy > 0
    cells = {}
    print(
        '{\n"classname" "worldspawn"\n"mapversion" "220"\n"wad" "warehouse.wad"\n"_minlight" "58"\n"_dirt" "1"\n"_dirtscale" "1.4"'
    )
    bounds = []
    for i, r in enumerate(rooms):
        floor = [xy(h) for h in r["tiles"] if h != door]
        for x, y in floor:
            assert (x, y) not in cells
            cells[x, y] = {"x": x, "z": -y, "room": i, "kind": "floor"}
        xs, ys = zip(*floor)
        bounds.append([min(xs) - 32, min(ys) - 32, max(xs) + 32, max(ys) + 32])
    assert bounds[0][3] < dy < bounds[1][1], "Expected one north threshold"
    assert bounds[1][0] >= bounds[0][0], "Unsupported west extension"
    bounds[0][3] = round(dy) - 12
    bounds[1][1] = round(dy) + 12
    cells[dx, dy] = {"x": dx, "z": -dy, "room": 0, "kind": "door"}
    count = 0
    singles = 0
    for p in s["props"]:
        if p["kind"] == "door":
            continue
        pts = [xy(h) for h in p["hexes"]]
        x, y = pts[0]
        if len(pts) == 2:
            (u, v) = pts[1]
            assert abs(hypot(u - x, v - y) - 48) < 0.01
            shelf(Frame((x + u) / 2, (y + v) / 2, (u - x) / 48, (v - y) / 48), count)
            count += 1
            kind = "shelf"
        elif p["kind"] == "obstacle":
            if singles % 2:
                bundle(x, y, 17)
                kind = "bundle"
            else:
                cask(x, y)
                kind = "cask"
            singles += 1
        elif p["kind"] == "chest":
            chest(x, y)
            box(x, y, 15.5, 10.5, 15, 16.5, "lamp")
            light(x, y, 43, 233, "255 188 83")
            kind = "chest"
        elif p["kind"] == "loot":
            coins(x, y)
            light(x, y, 16, 94, "255 174 42")
            kind = "coins"
        else:
            raise ValueError(p["prefab"])
        for pos in pts:
            assert cells[pos]["kind"] == "floor"
            cells[pos]["kind"] = kind
    result = list(cells.values())
    for i, b in enumerate(bounds):
        structure(result, i, b, dx - 24, dx + 24, bounds[0][2] + 24)
        x, y, u, v = b
        for j in range(2):
            light(
                (x + u) / 2,
                y + (v - y) * (0.25 + j * 0.5),
                135,
                292,
                "223 221 219" if i == 0 else "242 116 96",
            )
    light(dx, dy - 26, 66, 165, "253 156 72")
    print("}")
    for x, y, z, p, c in lights:
        print(
            f'{{\n"classname" "light"\n"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}'
        )
    Path(sys.argv[2]).write_text(json.dumps(result))


if __name__ == "__main__":
    build(json.loads(Path(sys.argv[1]).read_text()))
