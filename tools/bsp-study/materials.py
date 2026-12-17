"""Produce color tiles and indexed WADs from the same fields."""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

from frost import X, Y, glacier, masonry, noise, ramp, wad

root = Path(sys.argv[1])
pal = Path(sys.argv[2]).read_bytes()
assert len(pal) == 768
common = masonry()
common["skip"] = common["stone"]
wind = glacier(True)
crack = glacier(False)
common["iron"] = ramp(
    0.42 + noise(64, 64) * 0.24 + noise(6, 6) * 0.34,
    [(12, 15, 21), (63, 66, 69), (140, 148, 152)],
)
grain = noise(64, 64)
chips = noise(18, 18)
cloud = noise(4, 4)
f = 0.5 + grain * 0.25 + chips * 0.24 + cloud * 0.29
mineral = f + np.sin((Y + X + cloud * 12) * np.pi / 8) * 0.055
wood = 0.49 + noise(3, 32) * 0.38 + noise(5, 15) * 0.22 + grain * 0.18
boards = (
    wood * 0.72
    + 0.14
    - 0.39 * (Y % 16 == 0)
    + 0.15 * (Y % 16 == 1)
    - 0.21 * ((X + Y // 16 * 32) % 64 == 0)
)
boards -= 0.31 * ((Y % 8 == 4) & ((X + Y // 16 * 32) % 64 == 4))
leaf = cloud * 0.36 + chips * 0.43 + grain * 0.29 + 0.52
moss = ramp(leaf, [(16, 28, 21), (55, 84, 34), (121, 139, 48), (202, 175, 68)])
basalt = ramp(mineral, [(10, 17, 29), (50, 67, 71), (110, 133, 127)])
bark = ramp(
    0.42 + noise(19, 2) * 0.51 + chips * 0.21 + grain * 0.22,
    [(32, 18, 13), (96, 59, 32), (164, 117, 67)],
)
water = ramp(
    0.53 + noise(3, 22) * 0.37 + grain * 0.14 + cloud * 0.26,
    [(6, 22, 33), (26, 107, 112), (132, 215, 194)],
)
loam = ramp(f + 0.32 * cloud, [(36, 28, 21), (125, 99, 63), (183, 138, 74)])
loam[leaf > 0.81] = moss[leaf > 0.81]
loam[grain > 0.485] = [174, 111, 48]
stone = ramp(f, [(43, 39, 43), (132, 120, 102), (196, 176, 133)])
j = (Y % 16 == 0) | ((X + Y // 16 * 16) % 32 == 0)
stone[j] = stone[j] // 2
seal = np.abs((X % 16) - 8) + np.abs((Y % 16) - 8)
gold = common["brass"].copy()
gold[(seal == 6) | (seal == 7) | (Y % 16 == 0)] = [53, 41, 29]
rings = np.sin(np.hypot(X - 32, Y - 32) * 1.7 + cloud * 2)
sets = {
    "landing": {**crack, "snow": wind["snow"]},
    "tomb": {
        "ashlar": stone,
        "carving": gold,
        "dust": ramp(
            f + 0.08 * cloud, [(48, 40, 40), (139, 123, 101), (196, 181, 147)]
        ),
        "dark": basalt // 2,
    },
    "cave": {
        "basalt": basalt,
        "moss": moss,
        "pool": water,
        "falls": water.transpose(1, 0, 2),
        "shale": ramp(mineral, [(17, 28, 32), (79, 100, 98), (145, 159, 147)]),
    },
    "woods": {
        "loam": loam,
        "fern": ramp(
            leaf, [(21, 39, 29), (39, 82, 42), (109, 142, 56), (167, 180, 69)]
        ),
        "moss": moss,
        "bark": bark,
        "heart": ramp(
            f + 0.16 * rings, [(62, 38, 20), (163, 104, 49), (221, 183, 110)]
        ),
        "red": ramp(f, [(66, 17, 12), (177, 42, 16), (255, 151, 52)]),
    },
    "deck": {
        "deck": ramp(boards, [(38, 23, 19), (147, 93, 52), (210, 161, 97)]),
        "hull": ramp(boards, [(31, 20, 16), (87, 41, 27), (136, 80, 51)]),
        "cord": ramp(
            f + 0.13 * np.sin((X + Y) * np.pi / 4),
            [(61, 45, 25), (179, 129, 66), (253, 214, 162)],
        ),
        "cloth": ramp(
            0.5 + noise(8, 2) * 0.43 + grain * 0.13,
            [(70, 12, 18), (167, 37, 30), (230, 83, 51)],
        ),
    },
}
sets["crossing"] = {**sets["tomb"], **sets["landing"], **sets["cave"], **sets["deck"]}
sets["crossing"]["steel"] = ramp(f, [(85, 85, 94), (192, 202, 207), (253, 247, 216)])
sets["crossing"]["coin"] = ramp(f, [(159, 69, 6), (252, 178, 39), (255, 241, 135)])
for room, tiles in sets.items():
    path = root / room
    path.mkdir(parents=True, exist_ok=True)
    wad(path / f"{room}.wad", {**common, **tiles}, pal)
    for name, pixels in tiles.items():
        Image.fromarray(pixels).save(path / f"{name}.png")
    if room == "landing":
        Image.fromarray(np.hstack(list(tiles.values()))).save(path / "glacier-row.png")
