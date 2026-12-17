"""Generate tileable RGB terrain rows and a Quake WAD2. No game data included."""

import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

Y, X = np.mgrid[:64, :64]
rng = np.random.default_rng(719)


def noise(w, h):
    field = rng.random((h, w))
    u, v = X * w / 64, Y * h / 64
    a, b = u.astype(int), v.astype(int)
    u, v = u - a, v - b
    u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)

    def row(k):
        return field[k % h, a] * (1 - u) + field[k % h, (a + 1) % w] * u

    return row(b) * (1 - v) + row(b + 1) * v - 0.5


def ramp(t, colors):
    samples = np.arange(len(colors))
    v = np.round(np.clip(t, 0, 1) * 15) / 15 * (len(colors) - 1)
    return np.stack([np.interp(v, samples, c) for c in zip(*colors)], -1).astype(
        "uint8"
    )


def glacier(wind):
    # Wrapped, warped fracture cells. Keep large facets distinct from the fine chips.
    grain = noise(64, 64)
    broad = noise(4, 4)
    chip = noise(24, 24)
    drift = noise(3, 9) + noise(8, 16) * 0.32 + chip * 0.12
    a, b = X + broad * 6 + chip * 1.4, Y + noise(5, 4) * 5
    distances = []
    for x, y in rng.uniform(0, 64, (12, 2)):
        distances.append(
            np.hypot((a - x + 32) % 64 - 32, ((b - y + 32) % 64 - 32) * 0.73)
        )
    d = np.sort(distances, axis=0)
    edge = d[1] - d[0]
    seam = np.exp(-edge * 1.7)
    facet = rng.uniform(-0.16, 0.16, 12)[np.argmin(distances, axis=0)]
    glint = np.roll(seam, 1, axis=0)
    strata = noise(3, 16) + noise(6, 32) * 0.35
    strata = np.take_along_axis(
        strata, (Y + X + np.rint(broad * 7).astype(int)) % 64, axis=0
    )
    ice = (
        0.5
        + facet
        + broad * 0.32
        + chip * 0.21
        + grain * 0.12
        + seam * 0.53
        - glint * 0.27
    )
    old = 0.33 + 0.48 * strata + 0.26 * broad + 0.17 * grain + 0.3 * seam
    crust = (drift > 0.16).astype(float)
    snow = 0.62 + drift * 0.43 + grain * 0.14 + broad * 0.14 + 0.09 * crust
    snow -= 0.16 * np.maximum(0, np.roll(crust, 1, axis=0) - crust)
    if not wind:
        snow = 0.55 + 0.41 * broad + 0.3 * chip + 0.23 * grain + 0.14 * seam
        ice = (
            0.42
            + 0.57 * strata
            + 0.32 * broad
            + 0.21 * chip
            + 0.22 * grain
            + 0.21 * seam
        )
    blues = [
        (12, 24, 48),
        (41, 73, 108),
        (69, 125, 153),
        (133, 182, 197),
        (217, 238, 237),
    ]
    whites = [
        (62, 85, 117),
        (120, 148, 176),
        (181, 201, 218),
        (213, 226, 235),
        (249, 248, 232),
    ]
    glow = np.where((edge < 0.65) & (broad > 0.12), 1, 0)
    return {
        "ice": ramp(ice, blues),
        "snow": ramp(snow, whites),
        "old": ramp(old, blues),
        "mask": ramp(glow, [(0, 0, 0), (255, 255, 255)]),
    }


def masonry():
    grit = noise(64, 64) * 0.18 + noise(16, 16) * 0.22 + noise(4, 4) * 0.32
    x, y = (X + Y // 16 * 16) % 32, Y % 16
    relief = 0.5 + grit - 0.46 * ((x == 0) | (y == 0)) + 0.22 * ((x == 1) | (y == 1))
    return {
        "stone": ramp(relief, [(22, 23, 32), (71, 75, 85), (148, 147, 141)]),
        "brass": ramp(
            0.54 + grit + 0.12 * np.sin(Y * 2),
            [(49, 23, 12), (160, 95, 36), (255, 210, 117)],
        ),
        "timber": ramp(
            0.4 + noise(32, 2) * 0.54 + grit - 0.32 * (X % 8 == 0),
            [(19, 13, 14), (85, 47, 31), (167, 109, 56)],
        ),
        "lamp": ramp(0.8 + grit, [(233, 95, 19), (255, 230, 147)]),
    }


def wad(path, tiles, palette):
    pal = Image.new("P", (1, 1))
    pal.putpalette(palette[:672] + palette[:3] * 32)
    data, toc = bytearray(12), bytearray()
    for key, rgb in tiles.items():
        name = key.encode()
        pos = len(data)
        data.extend(struct.pack("<16s6I", name, 64, 64, 40, 4136, 5160, 5416))
        for size in (64, 32, 16, 8):
            im = Image.fromarray(rgb).resize((size, size), Image.Resampling.LANCZOS)
            indices = np.array(im.quantize(palette=pal, dither=Image.Dither.NONE))
            indices[indices >= 224] = 0
            data.extend(indices.tobytes())
        length = len(data) - pos
        toc.extend(struct.pack("<iiiBBBB16s", pos, length, length, 68, 0, 0, 0, name))
    data[:12] = struct.pack("<4sii", b"WAD2", len(tiles), len(data))
    path.write_bytes(data + toc)


if __name__ == "__main__":
    dest = Path(sys.argv[1])
    palette = Path(sys.argv[2]).read_bytes()
    assert len(palette) == 768
    trim = masonry()
    trim["skip"] = trim["stone"]
    for name in ["drift", "shale"]:
        row = glacier(name == "drift")
        Image.fromarray(np.hstack(list(row.values()))).save(dest / f"{name}.png")
        wad(dest / f"{name}.wad", {**row, **trim}, palette)
