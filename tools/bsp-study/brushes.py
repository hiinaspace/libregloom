def face(a, b, c, texture, axis):
    def point(v):
        return "( " + " ".join(f"{i:.4f}" for i in v) + " )"

    print(point(a), point(b), point(c), texture, axis, "0 1 1")


def prism(points, z, top, side, lid=None, scale=1, shift=(0, 0), wrap=None):
    # Counterclockwise footprint, homothetic top keeps the side planes planar.
    cx, cy = (sum(p) / len(points) for p in zip(*points))
    low = [(x, y, z) for x, y in points]
    high = [
        (cx + (x - cx) * scale + shift[0], cy + (y - cy) * scale + shift[1], top)
        for x, y in points
    ]
    print("{")
    flat = "[ 1 0 0 0 ] [ 0 -1 0 0 ]"
    face(*low[:3], side, flat)
    face(*high[:3][::-1], lid or side, flat)
    for i, a in enumerate(low):
        b = low[(i + 1) % len(low)]
        axis = "1 0" if abs(a[0] - b[0]) > abs(a[1] - b[1]) else "0 1"
        mapping = f"[ {axis} 0 0 ] [ 0 0 -1 0 ]"
        if wrap and i % 2 == 0:
            rx, ry, w = wrap
            scale = 64 / (2 * w)
            mapping = f"[ {rx * scale} {ry * scale} 0 {32 - scale * (rx * cx + ry * cy)} ] [ 0 0 {-64 / (top - z)} {top * 64 / (top - z)} ]"
        face(a, high[i], b, side, mapping)
    print("}")


def box(x, y, w, d, z, t, mat, lid=None):
    prism(
        [(x - w, y - d), (x + w, y - d), (x + w, y + d), (x - w, y + d)], z, t, mat, lid
    )
