"""Blind arcades for the dry hall and filter gallery of Crossing."""

from brushes import Frame, prism


def corner(bounds, bottom, top, stone, cap):
    """Join the north gallery to its return with a diagonal outer face."""
    x, z, _, v = bounds
    width = v - z
    prism([(x, -v), (x + width, -v), (x + width, -z)], bottom, top, stone, cap)


def arcade(bounds, height, room, *, valve=False):
    x, z, u, v = bounds
    horizontal = u - x > v - z
    span, depth = sorted((u - x, v - z), reverse=True)
    frame = Frame((x + u) / 2, -(z + v) / 2, *((1, 0) if horizontal else (0, 1)))
    b = frame.block
    stone, coping, inset = [
        ("ashlar", "carving", "cloth"),
        ("basalt", "shale", "moss"),
    ][room]
    d = depth / 2
    spring = height - 23
    bays = max(1, round((span - 14) / 60))
    pitch = (span - 14) / bays
    # Keep both terminal piers inside the run, including the short return.
    for i in range(bays + 1):
        a = (i - bays / 2) * pitch
        b(a, 0, 7, d, 7.25, 14, coping)
        b(a, 0, 6, d - 1, 14, spring - 4, stone)
        b(a, 0, 7, d, spring - 4, spring, coping)
        b(a, 0, 7, d - 1, spring, height - 6, stone)
        b(a, 0, 7, d, height, height + 4, coping)
    b(0, 0, span / 2, d, height - 6, height, stone, coping)
    for i in range(bays):
        a = (i + 0.5 - bays / 2) * pitch
        w = pitch / 2 - 7
        # Recess the backing so the diagonal haunches read from either side.
        b(a, 0, w, d - 5, 7.25, height - 6, "dark")
        b(a, 0, w, d - 1, 7.25, 13, stone, coping)
        b(a, 0, w, d - 1, height - 12, height - 6, stone)
        for side in (-1, 1):
            b(
                a + side * (w - 3),
                0,
                3,
                d - 1,
                spring,
                height - 12,
                coping,
                lean=-side * (w - 6),
            )
        b(a, 0, 3, d, height - 15, height - 6, coping)
        if room:
            for j in range(-2, 3):
                b(a + j * w / 3, 0, 1, d - 3, 13, spring, "iron")
            b(a, 0, w, d - 2, 13, 17, inset)
        else:
            b(a, 0, 8, d - 4, 19, spring, inset)
            b(a, 0, 4, d - 4, 15, 19, inset)
            b(a, 0, 10, d - 2, spring, spring + 2, "timber")

        if valve and i == bays // 2:
            handwheel(b, a, -d, spring - 7)


def handwheel(b, a, face, z):
    """Octagonal iron wheel over the filter grille, facing into the room."""
    b(a, face + 1, 3, 5, z - 3, z + 3, "iron")
    b(a, face - 3, 1, 1, z - 11, z + 11, "timber")
    b(a, face - 3, 11, 1, z - 1, z + 1, "timber")
    for side in (-1, 1):
        b(a + side * 11, face - 3, 1.5, 1.5, z - 5, z + 5, "iron")
        b(a + side * 5, face - 3, 1.5, 1.5, z - 11, z - 5, "iron", lean=side * 6)
        b(a + side * 11, face - 3, 1.5, 1.5, z + 5, z + 11, "iron", lean=-side * 6)
        rail = z + side * 11
        b(a, face - 3, 5, 1.5, rail - 1, rail + 1, "iron")
    b(a, face - 5, 2, 1, z - 2, z + 2, "carving")
