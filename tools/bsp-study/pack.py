"""Read local ericw BSP2 + RGB .lit into web triangles with a padded light atlas."""

import base64
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(sys.argv[1])
data = (root / "landing.bsp").read_bytes()
lit = (root / "landing.lit").read_bytes()
assert data[:4] == b"BSP2" and lit[:8] == b"QLIT\x01\0\0\0"


def lump(i):
    start, length = struct.unpack_from("<II", data, 4 + 8 * i)
    return data[start : start + length]


def encode(raw):
    return base64.b64encode(raw).decode()


def rgba(rgb):
    return encode(np.dstack((rgb, np.full(rgb.shape[:2], 255, "u1"))).tobytes())


light = np.frombuffer(lit, "u1", offset=8).reshape(-1, 3)
assert len(light) == len(lump(8))
points = np.frombuffer(lump(3), "<f4").reshape(-1, 3).astype(float)
edges = np.frombuffer(lump(12), "<i4").reshape(-1, 2)
se = np.frombuffer(lump(13), "<i4")
indices = edges[abs(se), (se < 0).astype(int)]
tex = lump(2)
palette = np.frombuffer(Path(sys.argv[2]).read_bytes(), "u1").reshape(256, 3)
groups, textures = {}, {}
atlas = np.zeros((512, 512, 3), "u1")
x = y = row = 0
for plane, side, start, count, info, styles, offset in struct.iter_unpack(
    "<5i4si", lump(7)
):
    axes = struct.unpack_from("<8fii", lump(6), info * 40)
    pos = struct.unpack_from("<i", tex, 4 + axes[8] * 4)[0]
    assert pos >= 0
    raw, w, h, pix = struct.unpack_from("<16siii", tex, pos)
    key = raw.rstrip(b"\0").decode()
    assert w == h == 64, (key, w, h, offset, styles)
    if key not in textures:
        pixels = np.frombuffer(tex, "u1", w * h, pos + pix).reshape(h, w)
        assert pixels.max() < 224
        textures[key] = rgba(palette[pixels])
    xyz = points[indices[start : start + count]]
    m = np.array(axes[:8]).reshape(2, 4)
    uv = xyz @ m[:, :3].T + m[:, 3]
    base = np.floor(uv.min(0) / 16)
    width, height = (np.ceil(uv.max(0) / 16) - base + 1).astype(int)
    if x + width + 2 > 512:
        x, y, row = 0, y + row, 0
    assert y + height + 2 <= 512
    if offset == -1:
        assert styles == bytes([255] * 4)
        block = np.full((height, width, 3), 44, dtype="u1")
    else:
        assert offset >= 0 and styles == bytes([0, 255, 255, 255])
        block = light[offset : offset + width * height].reshape(height, width, 3)
    atlas[y : y + height + 2, x : x + width + 2] = np.pad(
        block, ((1, 1), (1, 1), (0, 0)), mode="edge"
    )
    lm = (uv / 16 - base + [x + 1.5, y + 1.5]) / 512
    x += width + 2
    row = max(row, height + 2)
    # Convert Z-up Quake coordinates to Three's Y-up frame.
    verts = np.column_stack((xyz[:, 0], xyz[:, 2], -xyz[:, 1], uv / 64, lm))
    for i in range(1, count - 1):
        groups.setdefault(key, []).extend(verts[[0, i, i + 1]])
print("Triangles by material", {k: len(v) // 3 for k, v in groups.items()})
sets = {}
for name in ["drift", "shale", "control"]:
    if name == "control":
        if not (root / "control.rgba").exists():
            continue
        image = np.frombuffer((root / "control.rgba").read_bytes(), "u1").reshape(
            64, 256, 4
        )[:, :, :3]
    else:
        image = np.asarray(Image.open(root / f"{name}.png"))
    sets[name] = {
        k: rgba(image[:, i * 64 : i * 64 + 64])
        for i, k in enumerate(["ice", "snow", "old"])
    }
result = {
    "mesh": {k: encode(np.array(v, "<f4").tobytes()) for k, v in groups.items()},
    "baked": rgba(atlas),
    "wad": textures,
    "sets": sets,
}
(root / "room.json").write_text(json.dumps(result))
