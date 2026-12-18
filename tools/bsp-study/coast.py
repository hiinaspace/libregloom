"""The tidal works, twilight temple and wreck. Dimensions are in Quake units."""

from math import cos, sin, tau

from brushes import Frame
from rooms import light, pillar
from warehouse import cask

stone = {"eclipse": "marble", "vessel": "hull", "cove": "basalt"}


def wall(name, room, run, length, landmark):
    a, b = run.a, run.b
    cx, cy = run.x, run.y
    depth = 22
    n = max(1, round(length / 68))
    half = length / (2 * n)
    for j in range(n):
        shift = (2 * j + 1 - n) * half
        frame = Frame(cx + a * shift, cy + b * shift, a, b)
        block = frame.block
        i = int(abs(cx + cy) // 24) + room + j
        focal = landmark and j == n // 2
        if half < 20:
            h = {"vessel": 28, "eclipse": 58, "cove": 46}[name]
            block(0, 0, half, depth / 2, 7.25, h, stone[name])
            block(
                0,
                0,
                half,
                depth / 2,
                h,
                h + 4,
                {"vessel": "deck", "eclipse": "inlay", "cove": "bronze"}[name],
            )
            continue
        if name == "cove":
            block(0, 0, half, 7, 7.25, 52, "basalt")
            for side in (-1, 1):
                height = 56 + (i * 13 + side * 5) % 19
                block(side * (half - 4), 0, 4, 10, 7.25, height, "crag", lean=-side * 2)
            if i % 3 == 0:
                for z in [16, 36]:
                    block(0, 8, half, 2, z, z + 5, "bronze")
                    for u in [-half * 0.6, half * 0.6]:
                        block(u, 9, 2, 2, z - 1, z + 6, "brass")
                block(0, 9, 4, 2, 12, 49, "iron")
                block(0, 11, 2, 0.8, 23, 31, "lamp")
                light(*frame.at(0, 30), 33, 149, "245 139 53")
            elif i % 3 == 1:
                for k in range(-2, 3):
                    block(k * 6, 8, 1, 2, 9, 51, "iron")
                for z in [15, 41]:
                    block(0, 9, half, 2, z, z + 4, "bronze")
                light(*frame.at(0, 31), 35, 174, "58 198 227")
            else:
                block(0, 8, 17, 1, 14, 48, "wheel")
                block(0, 10, 3, 1.6, 28, 34, "brass")
                for k in range(8):
                    t = k * tau / 8
                    block(
                        14 * cos(t),
                        9.7,
                        1.8,
                        1.3,
                        29 + 14 * sin(t),
                        33 + 14 * sin(t),
                        "bronze",
                    )
                block(0, 0, half, 8, 52, 56, "bronze")
        elif name == "eclipse":
            block(0, 0, half, 8, 7.25, 19, "marble")
            block(0, 0, half, 8, 19, 22, "inlay")
            block(
                0,
                0,
                half,
                6,
                22,
                68,
                ("corona", "crescent", "stars")[room]
                if focal
                else "dusk"
                if i % 3
                else "marble",
            )
            for side in (-1, 1):
                block(side * (half - 4), 0, 4, 9, 22, 68, "marble")
                block(side * (half - 7), 0, 3, 8, 54, 68, "marble", lean=-side * 7)
                block(side * (half - 4), 0, 4, 10, 50, 54, "brass")
            block(0, 0, half, 10, 68, 73, "marble", "inlay")
            if focal:
                light(*frame.at(0, 25), 41, 156, "255 183 84")
        else:
            # Gunwales become a broken rail near the beach.
            h = 18 if room == 0 else 30 + (i % 3) * 6
            block(0, 0, half, 6, 7.25, h, "hull")
            block(0, 0, half, 8, h, h + 4, "deck")
            for side in [-1, 1]:
                block(side * (half - 5), 0, 4, 9, 7.25, h + 10, "post", lean=-side * 3)
            if focal and room == 0:
                block(0, 0, 3, 4, h + 4, h + 48, "post")
                block(0, 0, 19, 3, h + 42, h + 46, "beam")
                for k in range(-2, 3):
                    block(
                        k * 6, 5, 3, 1, h + 10 + (k * 13) % 15, h + 42, "canvas", lean=2
                    )
            elif focal and room == 2:
                # Windlass between two timber cheeks.
                for side in (-1, 1):
                    block(side * 13, 0, 3, 6, h + 4, h + 23, "post")
                    block(side * 13, 0, 3.5, 6.5, h + 19, h + 22, "iron")
                block(0, 0, 19, 2, h + 13, h + 17, "iron")
                block(0, 0, 10, 6, h + 9, h + 21, "cord")
            elif focal and room == 3:
                # Tall stern lanterns mark the treasure hold.
                for side in (-1, 1):
                    u = side * 14
                    block(u, 0, 4, 4, h + 4, h + 16, "post")
                    block(u, 0, 5, 5, h + 16, h + 27, "lamp")
                    block(u, 0, 6, 6, h + 27, h + 30, "brass")
                block(0, 0, 10, 2, h + 9, h + 12, "brass")
                light(*frame.at(0, 19), h + 23, 156, "255 154 52")
            elif focal:
                for side in (-1, 1):
                    block(side * 16, 0, 2, 3, h + 4, h + 30, "post", lean=side * 3)
                block(0, 0, 20, 3, h + 27, h + 30, "beam")
                block(0, 3, 16, 1, h + 6, h + 27, "net")
            elif i % 4 == 1:
                block(0, 0, 4, 4, h + 4, h + 15, "lamp")
                block(0, 0, 5, 5, h + 15, h + 18, "iron")
                light(*frame.at(0, 20), h + 16, 125, "255 160 63")


def obstacle(x, y, i, name, room):
    if name == "eclipse":
        for low, high, r, mat in [
            (0, 4, 18, "marble"),
            (4, 8, 15, "inlay"),
            (8, 32, 12, "marble"),
            (32, 36, 13, "brass"),
            (36, 42, 16, "marble"),
        ]:
            pillar(x, y, r, low, high, mat, n=8)
        pillar(x, y, 12, 42, 43, "inlay", "brass", n=8)
        pillar(x, y, 9, 43, 44, "inlay", "marble", n=8)
        light(x, y, 62, 140, "255 197 116")
        return "pillar"
    if room == 1:
        for k in (-1, 0, 1):
            pillar(
                x + 9 * k,
                y + k * 4,
                11,
                0,
                24 + ((i + k) * 13) % 21,
                "crag",
                "basalt",
                0.52,
                6,
                (k * 3, 1),
            )
        return "rock"
    if i % 2:
        cask(x, y)
        return "cask"
    pillar(x, y, 17, 0, 6, "hull")
    pillar(x, y, 9, 6, 60, "stave", "deck", 0.8, 9, (5, 0))
    for h in (9, 13, 17):
        pillar(x + 1, y, 10, h, h + 3, "cord")
    return "mast"


def thorns(x, y):
    pillar(x, y, 21, 0, 1, "moss", n=6)
    for i in range(9):
        a = tau * i / 9
        dx, dy = cos(a) * 12, sin(a) * 12
        pillar(
            x + dx,
            y + dy,
            5,
            1,
            9 + i % 4 * 3,
            "thorn",
            taper=0.07,
            n=5,
            offset=(dy * 0.48, -dx * 0.48),
        )
