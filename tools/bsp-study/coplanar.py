"""Audit the final, front-face culled room mesh for depth conflicts."""

import argparse
import base64
import json
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

import numpy as np


def clip(poly, distance):
    """Keep the positive half-plane. Shared edges have zero area."""
    if not poly:
        return []
    result = []
    a = poly[-1]
    da = distance(a)
    for b in poly:
        db = distance(b)
        if (da >= 0) != (db >= 0):
            result.append(a + (b - a) * (da / (da - db)))
        if db >= 0:
            result.append(b)
        a, da = b, db
    return result


def overlap(a, b, na, nb, epsilon):
    # Project along the dominant axis and clip to the second triangle.
    # Restrict the intersection itself to the near-coplanar band, so a
    # shallow angle can qualify even if distant vertices lie outside it.
    k = np.argmax(abs(na))
    axes = [(k + 1) % 3, (k + 2) % 3]
    poly = list(a[:, axes])
    other = b[:, axes]
    sign = np.sign(nb[k])
    for p, q in zip(other, other[[1, 2, 0]]):
        dx, dy = q - p
        poly = clip(
            poly,
            lambda v, p=p, dx=dx, dy=dy: (
                sign * (dx * (v[1] - p[1]) - dy * (v[0] - p[0]))
            ),
        )
        if len(poly) < 3:
            return 0
    slope = nb[axes] / nb[k] - na[axes] / na[k]
    offset = a[0] @ na / na[k] - b[0] @ nb / nb[k]
    band = epsilon / abs(na[k])
    poly = clip(poly, lambda v: band + (offset + v @ slope))
    poly = clip(poly, lambda v: band - (offset + v @ slope))
    if len(poly) < 3:
        return 0
    u, v = np.asarray(poly).T
    return abs(u @ np.roll(v, 1) - v @ np.roll(u, 1)) / (2 * abs(na[k]))


def conflicts(mesh, epsilon=0.03):
    groups = []
    labels = []
    for label, data in mesh.items():
        tris = np.frombuffer(base64.b64decode(data), "<f4").reshape(-1, 3, 7)[:, :, :3]
        groups.append(tris)
        labels.extend([label] * len(tris))
    triangles = np.concatenate(groups).astype(float)
    normals = np.cross(
        triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    )
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    lo = triangles.min(axis=1) - epsilon
    hi = triangles.max(axis=1) + epsilon
    bins = defaultdict(list)
    for i, (start, end) in enumerate(
        zip(np.floor(lo / 32).astype(int), np.floor(hi / 32).astype(int))
    ):
        for key in product(*(range(a, b + 1) for a, b in zip(start, end))):
            bins[key].append(i)
    seen = set()
    areas = Counter()
    for ids in bins.values():
        i, j = np.asarray(ids)[np.array(np.triu_indices(len(ids), 1))]
        candidates = (
            np.all(hi[i] >= lo[j], axis=1)
            & np.all(hi[j] >= lo[i], axis=1)
            & (np.einsum("ij,ij->i", normals[i], normals[j]) > 0.99999)
        )
        # Reject distinct parallel planes before detailed polygon clipping.
        i, j = i[candidates], j[candidates]
        distances = np.einsum("ijk,ik->ij", triangles[j] - triangles[i, :1], normals[i])
        close = (distances.min(axis=1) <= epsilon) & (distances.max(axis=1) >= -epsilon)
        for u, v in zip(i[close], j[close]):
            if (u, v) in seen:
                continue
            seen.add((u, v))
            area = overlap(triangles[u], triangles[v], normals[u], normals[v], epsilon)
            if area > 1e-6:
                areas[tuple(sorted((labels[u], labels[v])))] += area
    return areas


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rooms", nargs="+", type=Path)
    parser.add_argument("--epsilon", type=float, default=0.03)
    parser.add_argument("--area", type=float, default=1.0)
    args = parser.parse_args()
    failed = False
    for room in args.rooms:
        areas = conflicts(json.loads(room.read_text())["mesh"], args.epsilon)
        hits = [(k, v) for k, v in areas.most_common() if v > args.area]
        print(
            room,
            len(hits),
            "group pairs,",
            round(sum(v for _, v in hits), 3),
            "square units",
        )
        for pair, v in hits:
            print(f"{v:9.3f}", *pair)
        failed |= bool(hits)
    raise SystemExit(int(failed))
