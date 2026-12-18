"""Fit straight brush runs to a hex coast, preserving holes and shared doors."""

from collections import defaultdict
from math import hypot, sqrt

import coast
from brushes import Frame, prism

# Exact integer coordinates on the corner lattice, independent of map rotation.
CORNERS = [(1, 1), (0, 2), (-1, 1), (-1, -1), (0, -2), (1, -1)]
STEP = 24 / sqrt(3)


def world(p):
    return p[0] * 24, p[1] * STEP


def turn(a, b, c):
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])


def outline(floors, doors):
    edges = {}
    slabs = defaultdict(list)
    for r, floor in enumerate(floors):
        for x, y in floor + [(d["x"], -d["z"]) for d in doors if d["room"] == r]:
            ring = [(round(x / 24) + i, round(y / STEP) + j) for i, j in CORNERS]
            slabs[r].append(list(map(world, ring)))
            for a, b in zip(ring, ring[1:] + ring[:1]):
                if (b, a) in edges:
                    del edges[b, a]
                else:
                    edges[a, b] = r
    nxt = {a: b for a, b in edges}
    runs = []
    while nxt:
        ring = [next(iter(nxt))]
        while (b := nxt.pop(ring[-1])) != ring[0]:
            ring.append(b)
        # Bridge inward half-hex notches. Fill the wedges under each chord
        # so cutaways still show a continuous floor.
        corners = [
            i
            for i, p in enumerate(ring)
            if turn(ring[i - 1], p, ring[(i + 1) % len(ring)]) > 0
        ]
        assert corners
        loop = []
        for i, j in zip(corners, corners[1:] + [corners[0] + len(ring)]):
            chain = (ring + ring)[i : j + 1]
            r = edges[chain[0], chain[1]]
            if len(chain) > 2:
                slabs[r].append(list(map(world, reversed(chain))))
            loop.append((r, chain[0], chain[-1]))
        # Start at a real corner, then merge collinear spans across hexes.
        k = next(i for i, (_, a, b) in enumerate(loop) if turn(loop[i - 1][1], a, b))
        merged = []
        for r, a, b in loop[k:] + loop[:k]:
            if merged and merged[-1][0] == r and not turn(merged[-1][1], a, b):
                merged[-1] = (r, merged[-1][1], b)
            else:
                merged.append((r, a, b))
        runs.extend((r, world(a), world(b)) for r, a, b in merged)
    return slabs, runs


def architecture(result, floors, doors, sections, name):
    stone = coast.stone[name]

    def cell(r, points, kind):
        xs, ys = zip(*points)
        x, y, u, v = min(xs), min(ys), max(xs), max(ys)
        c = {
            "room": r,
            "x": (x + u) / 2,
            "z": -(y + v) / 2,
            "bounds": [x, -v, u, -y],
            "kind": kind,
            "stone": stone,
        }
        result.append(c)
        return c

    slabs, runs = outline(floors, doors)
    for r, polys in slabs.items():
        c = cell(r, [p for poly in polys for p in poly], "platform")
        ground = coast.ground(r) if name == "vessel" else "floor"
        if ground != "floor":
            c["stone"] = "shingle"
        with sections.model(c, "base"):
            for poly in polys:
                if name == "crypt":
                    cx = sum(p[0] for p in poly) / len(poly)
                    ground = (
                        "brick" if cx < -178 else "basalt" if cx < -108 else "floor"
                    )
                prism(
                    poly,
                    -32,
                    0,
                    c["stone"],
                    "surf"
                    if name == "vessel" and r == 0 and max(y for x, y in poly) < 30
                    else ground,
                )

    for d in doors:
        x, y = d["x"], -d["z"]
        near = [
            (u - x, v - y) for u, v in floors[d["room"]] if hypot(u - x, v - y) < 49
        ]
        dx, dy = map(sum, zip(*near))
        length = hypot(dx, dy)
        a, b = d["axis"] = [-dy / length, dx / length]
        if d["kind"] == "exit":
            continue
        # Intersect the door tangent with the perimeter in both directions.
        # Keep the part on the approach side visible before the reveal.
        for sign in (-1, 1):
            f = Frame(x, y, a * sign, b * sign)
            hits = []
            for index, (r, p, q) in enumerate(runs):
                if r not in (d["room"], d["to"]):
                    continue
                s, t = [(px - x) * b - (py - y) * a for px, py in (p, q)]
                if abs(s - t) < 1e-6 or min(s, t) > 1e-6 or max(s, t) < -1e-6:
                    continue
                frac = s / (s - t)
                hit = (p[0] + frac * (q[0] - p[0]), p[1] + frac * (q[1] - p[1]))
                distance = (hit[0] - x) * f.a + (hit[1] - y) * f.b
                if distance > 0:
                    hits.append((distance, index, hit, s, t))
            distance, index, hit, s, t = min(hits)
            assert 23 < distance < 120
            _, p, q = runs[index]
            # Positive s is on the approach side.
            if min(abs(s), abs(t)) > 1:
                runs[index : index + 1] = [
                    (d["to"] if s < 0 else d["room"], p, hit),
                    (d["to"] if t < 0 else d["room"], hit, q),
                ]
            end = distance + 7
            half = (end - 23) / 2
            c = cell(
                d["room"], [f.at(u, v) for u in (23, end) for v in (-5, 5)], "wall"
            )
            c.update(axis=[a, b], half=[half, 5])
            h, cap = {
                "eclipse": (51, "inlay"),
                "crypt": (50, "slate"),
                "cove": (43, "bronze"),
                "vessel": (31, "deck"),
            }[name]
            if name == "vessel" and d["room"] == 0:
                c.update(stone="shingle", miter=True)
                with sections.model(c, "base"):
                    f.block(23 + half, 0, half, 5, -31, 0.2, "shingle", "sand")
                with sections.model(c, "wall"):
                    coast.outcrop(f, 23 + half, half, 19)
                continue
            with sections.model(c, "base"):
                f.block(23 + half, 0, half, 5, -31, 7.12, stone)
            with sections.model(c, "wall"):
                f.block(23 + half, 0, half, 4, 7.5, h, stone)
                f.block(23 + half, 0, half, 5, h, h + 4, cap)

    # One focal bay per room, favouring a long wall facing the table camera.
    def score(run):
        _, (x, y), (u, v) = run
        return hypot(u - x, v - y) + (140 if x > u and abs(y - v) < 1 else 0)

    landmarks = {max((run for run in runs if run[0] == r), key=score) for r in slabs}

    # A pair of matching mitres replaces overlapping end caps. The signed
    # tangent of half the turn gives the extension per unit of wall depth.
    def tangent(run):
        _, (x, y), (u, v) = run
        k = hypot(u - x, v - y)
        return (u - x) / k, (v - y) / k

    def joint(prev, cur):
        assert prev[2] == cur[1]
        a, b = tangent(prev)
        u, v = tangent(cur)
        return (a * v - b * u) / (1 + a * u + b * v)

    for index, run in enumerate(runs):
        r, (x, y), (u, v) = run
        length = hypot(u - x, v - y)
        a, b = (u - x) / length, (v - y) / length
        f = Frame((x + u) / 2 + b * 11, (y + v) / 2 - a * 11, a, b)
        half = length / 2
        c = cell(r, [f.at(i * half, j * 11) for i in [-1, 1] for j in [-1, 1]], "wall")
        c.update(axis=[a, b], half=[half, 11])
        start = joint(runs[index - 1], run)
        end = joint(run, runs[(index + 1) % len(runs)])
        c["miter"] = True
        if name == "vessel":
            coast.edge(c, sections, r, f, half, start, end, run in landmarks)
            continue
        masonry(c, sections, name, r, f, half, start, end, run in landmarks)


def masonry(c, sections, name, r, f, half, start, end, focal):
    length = 2 * half
    stone = c["stone"]
    # Use one mitred stone joint instead of overlapping cylindrical
    # end caps. Short necks narrow to leave a positive outer edge.
    depth = min(
        12 if length < 40 or min(start, end) < -0.9 else 19,
        (length - 1) / max(0.01, -start - end),
    )

    def course(left, right, low, high, mat):
        prism(
            [
                f.at(left[1], 11 - depth),
                f.at(right[1], 11 - depth),
                f.at(right[0], 11),
                f.at(left[0], 11),
            ],
            low,
            high,
            mat,
        )

    left = (-half, -half - start * depth)
    right = (half, half + end * depth)
    with sections.model(c, "base"):
        course(left, right, -32, 7, stone)
    with sections.model(c, "wall"):
        h, cap = {
            "crypt": (54, "slate"),
            "eclipse": (58, "inlay"),
            "cove": (46, "bronze"),
        }[name]
        lo = max(left) + 1
        hi = min(right) - 1

        def pier(p, q):
            course(p, q, 7.25, h, stone)
            course(p, q, h, h + 4, cap)

        if hi - lo < 40:
            pier(left, right)
        else:
            pier(left, (lo, lo))
            pier((hi, hi), right)
            frame = Frame(*f.at((lo + hi) / 2, 0), f.a, f.b)
            coast.wall(name, r, frame, hi - lo, focal)
