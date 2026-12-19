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
sets["crossing"]["post"] = common["timber"]
for room, tiles in sets.items():
    path = root / room
    path.mkdir(parents=True, exist_ok=True)
    wad(path / f"{room}.wad", {**common, **tiles}, pal)
    for name, pixels in tiles.items():
        Image.fromarray(pixels).save(path / f"{name}.png")
    if room == "landing":
        Image.fromarray(np.hstack(list(tiles.values()))).save(path / "glacier-row.png")

# Dock kit. Keep grime in the indexed ramps so palette changes preserve wear.
planks = 0.50 + noise(4, 42) * 0.41 + grain * 0.18 + noise(3, 8) * 0.33
joint = (Y % 8 == 0) | ((X + Y // 8 * 23) % 64 == 0)
planks[joint] -= 0.42
planks[Y % 8 == 1] += 0.12
oak = ramp(planks, [(25, 20, 19), (114, 77, 52), (206, 163, 111)])
timber = ramp(planks, [(12, 11, 14), (72, 44, 31), (142, 87, 45)])
chips = noise(7, 8) + noise(19, 19) * 0.35 + grain * 0.34


def limewash(threshold):
    lime = ramp(f, [(78, 62, 43), (190, 161, 121), (245, 230, 198)])
    lime[chips > threshold] = stone[chips > threshold]
    lime[chips > threshold + 0.13] = basalt[chips > threshold + 0.13]
    return lime


sail = ramp(f, [(13, 22, 32), (33, 67, 109), (102, 138, 157)])
# A stencilled herring. The banner is aligned to the center of a full tile below.
xx, yy = X - 32, Y - 32
fish = ((xx / 19) ** 2 + (yy / 8) ** 2 < 1) | (
    (xx < -14) & (xx > -26) & (abs(yy) < -xx - 14)
)
fish &= ((xx - 11) ** 2 + yy**2 > 3) & (grain < 0.39)
flag = sail.copy()
flag[fish | (abs(yy) == 24)] = limewash(0.5)[fish | (abs(yy) == 24)]
tide = stone.copy()
tide[Y > 40] = (stone[Y > 40].astype(float) * 0.38 + moss[Y > 40] * 0.55).astype(
    "uint8"
)
dock = {
    "dark": basalt // 2,
    **common,
    **sets["deck"],
    "stone": stone,
    "coin": sets["crossing"]["coin"],
    "floor": oak,
    "beam": timber,
    "post": timber.transpose(1, 0, 2),
    "stave": oak.transpose(1, 0, 2),
    "tide": tide,
    "lime": limewash(0.31),
    "flaked": limewash(0.08),
    "glaze": ramp(f, [(44, 60, 66), (131, 148, 142), (205, 203, 176)]),
    "sail": sail,
    "pennant": flag,
    "skylight": ramp(f, [(41, 116, 171), (109, 193, 246), (228, 247, 255)]),
}
net = ramp(f, [(12, 19, 20), (45, 56, 51), (88, 95, 83)])
knot = np.minimum((X + Y) % 9, (X - Y) % 9)
net[knot < 2] = sets["deck"]["cord"][knot < 2]
dock["net"] = net
path = root / "warehouse"
path.mkdir(exist_ok=True)
wad(path / "warehouse.wad", dock, pal)
for name, pixels in dock.items():
    Image.fromarray(pixels).save(path / f"{name}.png")

brick = ramp(f, [(41, 23, 24), (131, 78, 57), (189, 147, 110)])
brick[(Y % 12 == 0) | ((X + Y // 12 * 16) % 32 == 0)] //= 2
paving = ramp(f, [(37, 30, 33), (119, 92, 81), (176, 148, 116)])
seams = (Y % 8 == 0) | ((X + Y // 8 * 8) % 16 == 0)
paving[seams] = paving[seams] * 0.78
pool = ramp(
    0.49 + noise(3, 25) * 0.45 + grain * 0.13 + cloud * 0.32,
    [(17, 34, 30), (46, 110, 93), (162, 198, 127)],
)
pool[(noise(5, 22) > 0.34) & (grain > 0.15)] = [154, 203, 166]
# Use the same relief for the oxidized gear and bright eclipse rim.
radius = np.hypot(xx, yy)
angle = np.arctan2(yy, xx)
bronze = ramp(f + cloud * 0.5, [(12, 49, 43), (83, 117, 88), (212, 141, 64)])
wheel = basalt // 2
gear = (radius < 25 + 4 * (np.cos(angle * 16) > 0.1)) & (
    (radius > 18) | (abs(np.sin(angle * 3)) < 0.23) | (radius < 8)
)
wheel[gear] = gold[gear]
wheel[(radius > 20) & (radius < 22)] = [205, 139, 65]
marble = ramp(
    f + np.sin(X * 0.21 + Y * 0.38 + cloud * 5) * 0.08,
    [(26, 22, 48), (92, 83, 131), (175, 161, 192)],
)
dusk = ramp(Y / 64 + noise(4, 17) * 0.14, [(15, 12, 48), (61, 43, 103), (186, 95, 110)])
dusk[(grain > 0.465) & (Y < 28)] = [196, 174, 217]
dusk[Y > 53 + noise(8, 1) * 14] = [32, 24, 58]
corona = dusk.copy()
corona[radius < 16 + noise(17, 18) * 5] = [220, 116, 56]
corona[radius < 14] = [255, 215, 140]
corona[radius < 12] = [13, 10, 29]
corona[(radius >= 16) & (radius < 25) & (np.cos(angle * 14) > 0.94)] = [229, 133, 71]
crescent = dusk.copy()
crescent[(radius < 13) & ((X - 38) ** 2 + (Y - 27) ** 2 > 13**2)] = [232, 209, 168]
stars = dusk.copy()
for x, y in [(10, 31), (21, 22), (31, 28), (37, 18), (51, 13), (46, 34)]:
    stars[(abs(X - x) * abs(Y - y) == 0) & (abs(X - x) + abs(Y - y) < 4)] = [
        238,
        199,
        119,
    ]
inlay = marble.copy()
inlay[(seal == 6) | (Y % 16 == 0)] = gold[(seal == 6) | (Y % 16 == 0)]
for name in ["sunken", "barrow", "cove", "eclipse", "vessel", "camp", "crypt"]:
    tiles = {
        **dock,
        "brick": brick,
        "cap": ramp(f, [(53, 36, 30), (160, 117, 83), (203, 181, 149)]),
        "border": gold,
        "standard": sets["deck"]["cloth"],
        "urn": sets["woods"]["heart"],
        "carving": gold,
        "lid": stone,
        "steel": sets["crossing"]["steel"],
        "moss": moss,
        "pool": pool,
        "rush": sets["woods"]["fern"],
    }
    if name == "barrow":
        tiles["floor"] = paving
    else:
        tiles["vine"] = ramp(f, [(30, 6, 12), (120, 29, 25), (196, 64, 34)])
        tiles["floor"] = ramp(
            planks + cloud * 0.22, [(20, 22, 20), (109, 86, 56), (193, 164, 102)]
        )
    tiles.update(
        ashlar=stone,
        bronze=bronze,
        basalt=basalt,
        crag=sets["cave"]["shale"],
        wheel=wheel,
        marble=marble,
        dusk=dusk,
        corona=corona,
        crescent=crescent,
        stars=stars,
        inlay=inlay,
        canvas=limewash(0.45),
        thorn=sets["woods"]["red"],
    )
    if name == "crypt":
        tiles["scree"] = ramp(
            mineral + chips * 0.35, [(27, 22, 18), (93, 81, 73), (178, 159, 136)]
        )
        # Sparse mortar chips and buried fragments between the larger pieces.
        rubble = np.random.default_rng(55)
        for x, y in rubble.integers(0, 64, (126, 2)):
            dx, dy = (X - x + 32) % 64 - 32, (Y - y + 32) % 64 - 32
            mask = abs(dx + 0.35 * dy) + abs(dy) < rubble.uniform(1.25, 3.4)
            tiles["scree"][mask] = rubble.choice(
                [[57, 44, 45], [150, 127, 106], [159, 98, 61], [118, 115, 108]]
            )
            tiles["scree"][mask & (dy < 0)] //= 2
        slate = ramp(mineral, [(24, 24, 31), (96, 92, 103), (174, 164, 158)])
        tile = slate.copy()
        tile[seams] = tile[seams] * 0.80
        span = ramp(f, [(32, 46, 49), (86, 111, 114), (142, 157, 158)])
        span[(Y % 13 == 0) | ((X + Y // 13 * 10) % 32 == 0)] //= 2
        tiles.update(
            wax=limewash(0.35),
            span=span,
            icicle=ramp(f, [(38, 91, 133), (145, 207, 244), (211, 251, 253)]),
            slate=slate,
            floor=tile,
            rime=ramp(f, [(32, 55, 78), (139, 185, 203), (234, 251, 253)]),
            ochre=ramp(f, [(44, 29, 24), (152, 105, 76), (211, 175, 129)]),
            vein=ramp(f, [(170, 4, 46), (252, 40, 67), (255, 113, 76)]),
            void=ramp(f, [(1, 1, 2), (8, 2, 16), (54, 5, 63)]),
        )
    if name == "camp":
        tiles["pan"] = ramp(f, [(60, 48, 39), (152, 128, 106), (210, 198, 175)])
        silk = ramp(f, [(42, 6, 16), (117, 21, 36), (192, 57, 59)])
        braid = (X + 2 * np.abs(Y % 8 - 4)) % 24
        silk[(braid < 2) | (Y % 24 < 2)] = [234, 166, 69]
        tiles.update(sets["woods"])
        tiles.update(
            sail=ramp(
                boards * 0.31 + f * 0.69,
                [(55, 33, 23), (169, 123, 71), (227, 202, 145)],
            ),
            floor=loam,
            silk=silk,
            grass=ramp(leaf, [(34, 35, 17), (97, 99, 43), (162, 139, 63)]),
        )
    if name == "cove":
        tiles.update(
            floor=ramp(mineral, [(27, 30, 35), (91, 107, 103), (171, 165, 137)]),
            pool=water,
        )
    if name == "eclipse":
        tile = np.minimum(marble.astype(float) * 1.13, 255).astype("uint8")
        tile[(X % 8 == 0) | (Y % 8 == 0)] = tile[(X % 8 == 0) | (Y % 8 == 0)] * 0.86
        tile[(X % 16 == 0) & (Y % 16 == 0)] = [140, 117, 95]
        tiles.update(floor=tile)
    if name == "vessel":
        tiles.update(
            floor=sets["deck"]["deck"],
            pool=np.minimum(water.astype(float) * 1.38, 255).astype("uint8"),
            scree=ramp(
                mineral + 0.25 * chips - 0.16 * (grain > 0.43),
                [(43, 39, 38), (124, 109, 86), (196, 166, 117)],
            ),
            shingle=ramp(leaf, [(30, 39, 43), (88, 81, 69), (156, 139, 110)]),
            surf=ramp(
                0.5 + noise(3, 23) * 0.48 + cloud * 0.32 + grain * 0.12,
                [(14, 60, 73), (32, 128, 139), (169, 226, 202)],
            ),
            foam=ramp(f, [(55, 140, 147), (159, 214, 197), (241, 244, 215)]),
            sand=ramp(f, [(89, 64, 42), (192, 156, 94), (238, 216, 159)]),
        )
    path = root / name
    path.mkdir(exist_ok=True)
    wad(path / f"{name}.wad", tiles, pal)
    for key, pixels in tiles.items():
        Image.fromarray(pixels).save(path / f"{key}.png")
