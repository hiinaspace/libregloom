"""Dress a private import with straight wall runs and independently revealed rooms."""

import json
import sys
from math import cos, hypot, sin, sqrt, tau
from pathlib import Path
from random import Random

import coast
from brushes import Frame, box, face
from fittings import chest, coins, plate
from rooms import light, lights, pillar
from sections import Sections
from warehouse import bay

rng = Random(256)
pitch = 24 * sqrt(3)


def project(h):
    return 24 * (2 * h["q"] + h["r"]), -pitch * h["r"]


def bounds(points):
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def layout(s):
    # Use shared threshold membership rather than the prop's nominal room.
    gates = {project(p["hex"]): [] for p in s["props"] if p["kind"] == "door"}
    cells = {}
    floors = []
    # Traverse the room graph from the revealed root. Imported room numbers
    # need not describe the order of exploration.
    pending = sorted(s["rooms"], key=lambda r: r["id"])
    reached = set()
    while pending:
        r = next(
            r
            for r in pending
            if r["revealed"] or any(project(h) in reached for h in r["tiles"])
        )
        pending.remove(r)
        i = len(floors)
        reached.update(project(h) for h in r["tiles"])
        points = []
        for h in r["tiles"]:
            pos = project(h)
            if pos in gates:
                gates[pos].append(i)
            else:
                assert pos not in cells
                points.append(pos)
                cells[pos] = {"x": pos[0], "z": -pos[1], "kind": "floor", "room": i}
        floors.append(points)
    doors = []
    for (x, y), ids in gates.items():
        external = len(ids) == 1
        a, b = ids[0], ids[-1]
        vertical = not external and all(any(v == y for u, v in floors[i]) for i in ids)
        cell = {
            "x": x,
            "z": -y,
            "kind": "exit" if external else "door",
            "room": a,
            "to": b,
            "across": not vertical,
        }
        cells[x, y] = cell
        doors.append(cell)
    assert sorted(d["to"] for d in doors if d["kind"] == "door") == list(
        range(1, len(floors))
    )
    return cells, floors, doors


def rectangles(grid):
    # Greedily merge identical strips for long unbroken runs.
    while grid:
        x, y = min(grid, key=lambda p: (p[1], p[0]))
        kind = grid[x, y]
        u = x + 4
        while grid.get((u, y)) == kind:
            u += 4
        v = y + 4
        while all(grid.get((k, v)) == kind for k in range(x, u, 4)):
            v += 4
        for i in range(x, u, 4):
            for j in range(y, v, 4):
                del grid[i, j]
        yield kind, x, y, u, v


def shell(floors, doors, shaped=False):
    # Plan the architecture on a four-unit lattice, independently of the hex overlay.
    snap = lambda n: 4 * round(n / 4)

    def area(x, y, u, v):
        for i in range(snap(x), snap(u), 4):
            for j in range(snap(y), snap(v), 4):
                yield i, j

    plans = []
    for floor in floors:
        x, y, u, v = bounds(floor)
        if shaped:
            # Split long bent rooms into runs of similar width.
            plan = set()
            for row in sorted({y for x, y in floor}):
                xs = [x for x, y in floor if abs(y - row) < pitch * 1.1]
                plan.update(area(min(xs) - 32, row - 28, max(xs) + 32, row + 28))
            plans.append(plan)
        else:
            plans.append(set(area(x - 32, y - 32, u + 32, v + 32)))
    runs = {}
    for d in doors:
        a, b = d["room"], d["to"]
        x, y = snap(d["x"]), snap(-d["z"])
        vertical = not d["across"]

        def world(k, t, x=x, y=y, vertical=vertical):
            return (x + k, y + t) if vertical else (x + t, y + k)

        if a == b:
            # Outside arrival door closes the entry, never a reveal target.
            for k in range(-8, 12, 4):
                for t in range(-24, 24, 4):
                    plans[a].add(world(k, t))
            continue
        overlap = plans[a] & plans[b]
        along = [i - y if vertical else h - x for h, i in overlap]
        lo = min([-28, *along])
        hi = max([24, *along])
        axis = 0 if vertical else 1
        left, right = sorted(
            [a, b], key=lambda r: sum(p[axis] for p in floors[r]) / len(floors[r])
        )
        if shaped:
            lo, hi = -28, 24
        for t in range(lo, hi + 1, 4):
            # Leave the two far ends of offset rooms free to widen again.
            for k in range(-168, 168, 4):
                p = world(k, t)
                if k < 8:
                    plans[right].discard(p)
                if k >= -8:
                    plans[left].discard(p)
                if -24 <= t < 24 and not vertical:
                    if -16 <= k < -8:
                        plans[left].add(p)
                    if 8 <= k < 16:
                        plans[right].add(p)
                if -8 <= k < 8:
                    if -24 <= t < 24:
                        plans[a].add(p)
                    else:
                        runs[p] = a
    if shaped:
        for i, one in enumerate(plans):
            for j, two in enumerate(plans[:i]):
                for p in one & two:

                    def distance(ps, p=p):
                        return min(
                            max(abs(p[0] + 2 - x), abs(p[1] + 2 - y)) for x, y in ps
                        )

                    (one if distance(floors[i]) > distance(floors[j]) else two).remove(
                        p
                    )
    floor = {}
    for i, plan in enumerate(plans):
        assert not plan.intersection(floor), (i, len(plan.intersection(floor)))
        for pos in plan:
            floor[pos] = i
        for x, y in floors[i]:
            assert (snap(x), snap(y)) in plan, (i, x, y)
    # A transverse wing can meet the nave again around a short door return.
    # Close the remaining seams, leaving only the portal itself walkable.
    returns = {}
    for (x, y), room in floor.items():
        for dx, dy in [(4, 0), (0, 4)]:
            neighbor = floor.get((x + dx, y + dy), room)
            if neighbor == room:
                continue
            if any(
                abs(x + 2 - d["x"]) <= 28 and abs(y + 2 + d["z"]) <= 28 for d in doors
            ):
                continue
            for n in (-1, 0, 1, 2):
                p = (x + n * dx, y + n * dy)
                returns[p] = min(room, neighbor, returns.get(p, room))
    for p, r in returns.items():
        if p in floor:
            del floor[p]
            runs[p] = r
    for i, points in enumerate(floors):
        for x, y in points:
            assert floor.get((snap(x), snap(y))) == i
    # Close the outside with a capped 24-unit sill. Interior walls belong to
    # the earlier room so there is always a backing before a reveal.
    for (x, y), room in floor.items():
        for i in range(x - 24, x + 25, 4):
            for j in range(y - 24, y + 25, 4):
                if (i, j) not in floor:
                    runs[i, j] = min(room, runs.get((i, j), room))
    for d in doors:
        x, y = snap(d["x"]), snap(-d["z"])
        if d["kind"] == "exit":
            for p in area(x - 24, y - 32, x + 24, y):
                runs.pop(p, None)
    return floor, runs


def grave_bay(p, span, i):
    b = p.block
    w = span / 2
    b(0, 0, w, 7, 7.25, 63, "brick")
    b(0, 0, w, 10, 60, 65, "border")
    b(0, 0, w, 11, 65, 69, "brick", "cap")
    b(0, 0, w, 10, 8, 16, "cap")
    for side in [-1, 1]:
        b(side * (w - 3), 0, 3, 11, 16, 60, "cap")
    if span < 42:
        return
    if i % 4 == 2:
        b(0, 9, 9, 2, 21, 50, "dark")
        b(0, 10, 6, 2, 28, 34, "brass")
        b(0, 10, 3, 2, 34, 43, "lamp")
        b(0, 10, 5, 2, 43, 46, "iron")
        light(*p.at(0, 30), 41, 199, "255 109 36")
    elif i % 3 == 0:
        b(0, 8, 13, 1, 21, 59, "standard")
        b(0, 10, 15, 1.5, 56, 59, "brass")
        for t, w in [(0, 3), (1, 5), (2, 7), (3, 5), (4, 3)]:
            b(0, 10, w, 1, 33 + t * 3, 36 + t * 3, "carving")
    else:
        for z in (17, 38):
            b(0, 7, 13, 1, z, z + 17, "dark")
            b(0, 9, 15, 3, z, z + 2, "cap")
            x, y = p.at(0, 9)
            pillar(x, y, 3, z + 2, z + 10, "urn", taper=0.72, n=6)
            pillar(x, y, 2, z + 10, z + 12, "brass", n=6)


def architecture(result, floors, doors, crypt, sections, name):
    floor, walls = shell(floors, doors, name not in ("sunken", "barrow"))
    for wall, plan in [(False, floor), (True, walls)]:
        for r, x, y, u, v in rectangles(plan):
            cx, cy = (x + u) / 2, (y + v) / 2
            width, depth = u - x, v - y
            stone = coast.stone.get(name, "brick" if crypt else "tide")
            result.append(
                {
                    "x": cx,
                    "z": -cy,
                    "room": r,
                    "bounds": [x, -v, u, -y],
                    "kind": "wall" if wall else "platform",
                    "stone": stone,
                }
            )
            with sections.model(result[-1], "base"):
                box(
                    cx,
                    cy,
                    width / 2,
                    depth / 2,
                    -32,
                    7 if wall else 0,
                    stone,
                    stone
                    if wall
                    else "sand"
                    if name == "vessel" and r == 0
                    else "floor",
                )
            if not wall:
                continue
            with sections.model(result[-1], "wall"):
                if name in coast.stone:
                    x1, y1, x2, y2 = bounds(floors[r])
                    coast.wall(
                        name, r, cx, cy, width, depth, ((x1 + x2) / 2, (y1 + y2) / 2)
                    )
                    continue
                span = max(width, depth)
                if crypt and min(width, depth) == 8 and span >= 42:
                    p = Frame(cx, cy, 1, 0) if width > depth else Frame(cx, cy, 0, 1)
                    p.block(0, 0, span / 2, 2.5, 7.25, 58, "brick")
                    for h in (12, 53):
                        p.block(0, 0, span / 2, 3.5, h, h + 4, "border")
                    for k in range(round(span / 58)):
                        p.block(
                            (k + 0.5) * span / round(span / 58) - span / 2,
                            0,
                            8,
                            3.6,
                            22,
                            51,
                            "standard",
                        )
                    continue
                if min(width, depth) in (16, 20) and span >= 42 and crypt:
                    p = Frame(cx, cy, 1, 0) if width > depth else Frame(cx, cy, 0, 1)
                    p.block(0, 0, span / 2, 5, 7.25, 55, "brick")
                    for h in [11, 49]:
                        p.block(0, 0, span / 2, 6, h, h + 4, "border")
                    p.block(0, 0, span / 2, 7, 55, 60, "cap")
                    for j in range(round(span / 72)):
                        off = (j + 0.5) * span / round(span / 72) - span / 2
                        p.block(off, 0, 9, 6, 20, 48, "standard")
                        for t, w in [(0, 2), (1, 4), (2, 6), (3, 4), (4, 2)]:
                            p.block(off, 0, w, 7, 27 + t * 3, 30 + t * 3, "brass")
                    continue
                if (
                    not crypt
                    and min(width, depth) >= 16
                    and min(width, depth) < 24
                    and span >= 40
                ):
                    p = Frame(cx, cy, 1, 0) if width > depth else Frame(cx, cy, 0, 1)
                    p.block(0, 0, span / 2, 5, 7.25, 69, "flaked")
                    for h in (12, 61):
                        p.block(0, 0, span / 2, 7, h, h + 7, "beam")
                    for k in (-1, 1):
                        p.block(k * (span / 2 - 4), 0, 4, 7, 7.25, 70, "post")
                    continue
                if min(width, depth) < (22 if crypt else 24) or span < 36:
                    box(
                        cx,
                        cy,
                        width / 2,
                        depth / 2,
                        7.25,
                        61 if crypt else 70,
                        stone if crypt else "post",
                        "cap" if crypt else "beam",
                    )
                    continue
                mx, my, ux, uy = bounds(floors[r])
                if width > depth:
                    a, b = (1 if cy < (my + uy) / 2 else -1), 0
                else:
                    a, b = 0, (1 if cx > (mx + ux) / 2 else -1)
                n = max(1, round(span / 62))
                for j in range(n):
                    delta = span * ((j + 0.5) / n - 0.5)
                    p = Frame(cx + a * delta, cy + b * delta, a, b)
                    if crypt:
                        grave_bay(p, span / n, j + r + (1 if a else 0))
                    else:
                        style = (
                            "shutter"
                            if j % 3 == 1 and r != 2
                            else "lamp"
                            if j == 0 and n >= 3
                            else "plain"
                        )
                        bay(p, span / n, j + r, style)
                        if r == 2 and style == "plain":
                            u0 = rng.randint(-9, 9)
                            for h in range(15, 68, 9):
                                drift = rng.randint(-6, 6)
                                if abs(u0 + drift) > 14:
                                    drift = -drift
                                p.block(u0, 10, 2, 1, h, h + 9, "vine", lean=drift)
                                if h in (24, 42, 60):
                                    p.block(
                                        u0,
                                        10,
                                        1,
                                        1,
                                        h,
                                        h + 10,
                                        "vine",
                                        lean=12 if u0 < 0 else -12,
                                    )
                                u0 += drift
                        if style == "shutter":
                            xx, yy = p.at(0, 54)
                            result[-1].setdefault("shutters", []).append(
                                [xx, -yy, a, b, span / n - 12]
                            )


def table(x, y):
    for i in (-12, 12):
        for j in (-9, 9):
            box(x + i, y + j, 2, 2, 0, 16, "post")
    for j in [-10, 0, 10]:
        box(x, y + j, 17, 4.7, 16, 19, "beam", "deck")
    pillar(x + 6, y, 5, 19, 26, "glaze", taper=0.68, n=7)
    pillar(x + 6, y, 3, 26, 29, "glaze", "dark", n=7)
    box(x - 7, y, 4, 14, 19, 20, "sail")


def stove(x, y):
    box(x, y, 15, 13, 0, 25, "brick")
    box(x, y, 17, 14, 25, 29, "cap")
    box(x, y + 8, 7, 5, 29, 50, "brick")
    box(x, y + 8, 8, 6, 50, 53, "iron")
    box(x, y - 13, 10, 1, 5, 18, "dark")
    box(x, y - 14, 8, 1, 6, 9, "lamp")
    for i in range(-8, 9, 4):
        box(x + i, y - 15, 0.8, 1, 5, 18, "iron")
    pillar(x - 4, y - 5, 7, 29, 36, "iron", "dark", 0.82, 8)
    light(x, y - 21, 16, 103, "255 110 31")


def pool(x, y, i):
    pillar(x, y, 27.65, 0, 0.8, "pool", n=6, phase=tau / 12)
    if i % 3 != 1:
        for j in range(7):
            dx, dy = rng.uniform(-6, 6), rng.uniform(-4, 4)
            pillar(
                x + dx - 13,
                y + dy + 8,
                1.35,
                0.8,
                rng.randrange(9, 23),
                "rush",
                taper=0.24,
                n=4,
                offset=(dx * 0.67, dy),
            )
        for j in range(3):
            pillar(x + 5 * j, y - 10 + j * 5, 3, 0.8, 1.25, "moss", n=7)


def coffin(p):
    for z, t, w, d, m in [
        (0, 5, 41, 16, "cap"),
        (5, 17, 38, 14, "brick"),
        (17, 19, 40, 15, "border"),
        (19, 23, 41, 16, "cap"),
        (23, 26, 37, 13, "lid"),
    ]:
        p.block(0, 0, w, d, z, t, m)
    for i in (-28, 28):
        p.block(i, 0, 1.5, 13, 26, 27, "carving")
    p.block(0, 0, 20, 1, 26, 27, "brass")
    pillar(p.x, p.y, 10, 26, 28, "brass", "carving", n=8)
    pillar(p.x, p.y, 6, 28, 29, "dark", "urn", n=8)


def jaws(x, y):
    # Two hinged crescents. Each tooth has triangular sides meeting at one vertex.
    pillar(x, y, 10, 0, 2, "iron", "cloth")
    box(x, y, 20, 2, 0, 2, "iron")
    for s in [-1, 1]:
        box(x + s * 18, y, 3, 4, 1, 7, "brass")
        for i in range(7):
            a = (i + 0.5) * tau / 14
            u, v = cos(a) * s, sin(a) * s
            p = Frame(x + 16 * u, y + 16 * v, v, -u)
            p.block(0, 0, 3.85, 2, 1, 5, "iron")
            corners = [
                (*p.at(j, k), 5) for j, k in [(-3, -2), (3, -2), (3, 2), (-3, 2)]
            ]
            tip = (*p.at(0, -4), 13)
            print("{")
            face(*corners[:3], "steel", "[ 1 0 0 0 ] [ 0 -1 0 0 ]")
            for j, q in enumerate(corners):
                nxt = corners[(j + 1) % 4]
                axis = "1 0" if abs(q[0] - nxt[0]) > abs(q[1] - nxt[1]) else "0 1"
                face(q, tip, nxt, "steel", f"[ {axis} 0 0 ] [ 0 0 -1 0 ]")
            print("}")
    light(x, y, 31, 119, "255 140 85")


def build(s, name, out):
    crypt = name == "barrow"
    cells, floors, doors = layout(s)
    print(
        f'{{\n"classname" "worldspawn"\n"mapversion" "220"\n"wad" "{name}.wad"\n"_minlight" "58"\n"_dirt" "1"\n"_dirtscale" "1.4"'
    )
    furniture = iter([stove, table])
    for i, p in enumerate(s["props"]):
        if p["kind"] == "door":
            continue
        pts = list(map(project, p["hexes"]))
        x, y = pts[0]
        if p["prefab"] == "TerrainWater":
            if name == "sunken":
                pool(x, y, i)
            else:
                pillar(x, y, 27.65, 0, 0.8, "pool", n=6, phase=tau / 12)
            kind = "water"
        elif p["kind"] == "loot":
            coins(x, y)
            light(x, y, 16, 85, "255 174 52")
            kind = "coins"
        elif p["prefab"] == "PressurePlate":
            plate(x, y)
            kind = "plate"
        elif p["prefab"] == "TerrainThorns":
            coast.thorns(x, y)
            kind = "thorns"
        elif p["kind"] == "obstacle" and name in coast.stone:
            kind = coast.obstacle(x, y, i, name, cells[x, y]["room"])
        elif p["kind"] == "trap":
            jaws(x, y)
            kind = "jaw"
        elif p["kind"] == "chest":
            chest(x, y)
            box(x, y, 15.5, 10.5, 15, 16.5, "lamp")
            light(x, y, 43, 208, "255 191 76")
            kind = "chest"
            if p["prefab"] == "GoalChest":
                kind = "goal"
                box(x, y, 6, 6, 24, 26, "inlay")
                pillar(x, y, 4, 26, 31, "lamp", taper=0.25, n=4)
        elif len(pts) == 2:
            u, v = pts[1]
            assert abs(hypot(u - x, v - y) - 48) < 0.01
            coffin(Frame((x + u) / 2, (y + v) / 2, (u - x) / 48, (v - y) / 48))
            kind = "coffin"
        else:
            obj = next(furniture)
            obj(x, y)
            kind = obj.__name__
        for pos in pts:
            assert cells[pos]["kind"] == "floor"
            cells[pos]["kind"] = kind
    data = list(cells.values())
    sections = Sections()
    architecture(data, floors, doors, crypt, sections, name)
    for d in doors:
        sections.portal(d, name)
    for i, floor in enumerate(floors):
        x, y, u, v = bounds(floor)
        color = {
            "cove": "136 211 228",
            "vessel": "255 223 169",
            "eclipse": "161 136 253",
        }.get(name) or (
            [
                "250 166 105",
                "194 190 228",
                "138 191 226",
                "229 143 72",
                "153 196 160",
                "215 130 100",
            ][i]
            if crypt
            else ["222 233 168", "115 187 184", "225 135 138"][i]
        )
        if name in coast.stone:
            centers = []
            for px, py in floor:
                if all(hypot(px - xx, py - yy) > 148 for xx, yy in centers):
                    centers.append((px, py))
                    light(px, py, 111, 247 if name == "vessel" else 216, color)
        else:
            light((x + u) / 2, (y + v) / 2, 121, 279, color)
        if crypt and i == 1:
            light((x + u) / 2, v - 20, 62, 220, "255 121 46")
    for d in doors:
        for side in [-1, 1]:
            dx, dy = (0, side * 31) if d["across"] else (side * 31, 0)
            light(
                d["x"] + dx,
                -d["z"] + dy,
                45,
                123,
                "255 172 86" if name != "eclipse" else "206 170 255",
            )
    print("}")
    sections.emit()
    for x, y, z, p, c in lights:
        print(
            f'{{\n"classname" "light"\n"origin" "{x} {y} {z}"\n"light" "{p}"\n"_color" "{c}"\n}}'
        )
    Path(out).write_text(json.dumps(data))


if __name__ == "__main__":
    build(json.loads(Path(sys.argv[1]).read_text()), sys.argv[2], sys.argv[3])
