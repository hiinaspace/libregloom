# Passages

Five standalone Valve 220 brush rooms at one texel per unit, with a removable
29-cell grid at 48 units between centers. Drag to orbit, right-drag to pan
and scroll to zoom. 1–5 change room without moving the camera. T/E/W reset
to table, eye or detail. G toggles the grid and L toggles the lightmaps.
RGB uses the source tiles for each biome. WAD uses the palette-indexed BSP
textures. Browser mipmaps are rebuilt from mip zero in both modes.

Optional **Load standee ZIP** reads up to 16 static self-contained GLBs from
models/ in a trusted local ZIP. They stay in the page until reload. The
standees are a scale reference, with a fixed key and fill light. The room
lighting is baked separately. The viewer makes no network requests.

## Build

Run from this directory after npm ci at the repository root. Requires uv,
an absolute path in PALETTE to a local 768-byte palette.lmp and ericw-tools
on PATH (tested with 2.0.0-alpha11). Use a fresh output folder each time.

```sh
set -e
out=$(mktemp -d)
uv run --with numpy --with pillow python materials.py "$out" "$PALETTE"
uv run python landing.py > "$out/landing/landing.map"
for r in tomb cave woods deck; do
  uv run python rooms.py "$r" > "$out/$r/$r.map"
done
for r in landing tomb cave woods deck; do
  (cd "$out/$r" && qbsp -bsp2 -threads 2 -nofill "$r.map" && light -threads 2 -extra -lit "$r.bsp")
  uv run --with numpy --with pillow python pack.py "$out/$r" "$PALETTE"
done
../../node_modules/.bin/esbuild viewer.js --bundle --minify --outfile="$out/viewer.js"
uv run python bundle.py "$out" ../../node_modules/three/LICENSE
echo "$out/index.html"
```

Open the file in a WebGL2 browser. Edit each .map beside its .wad or regenerate
from the brush sources. These are open display models with no visibility pass
or player starts. The trusted build packer handles static single-style BSP2
faces, RGB .lit and 64×64 textures. Unlit faces get a constant. The shader
lifts shadows for readability. All generated files belong outside the repo.

The WADs contain four indexed mip levels excluding fullbrights. The glacier
row uses Fracture wall ice, Wind crust snow, Fracture old ice and its mask.
The RGB mask is for later terrain use. The model viewer does not emit glow
from it. The prior isolated glacier study is available at commit 0df9750.

## Optional local campaign figures

From the repository root, run `node tools/import-standees.mjs /path/to/Standee-Pack.zip`
with a trusted copy of the 16-figure pack. This replaces the local standee
cache in `~/.cache/libregloom/standees/pack.json` (or under LIBREGLOOM_CACHE).
Reload the local campaign viewer or play table. Each browser reads from its
own server. No figure data is sent to peers or included in the public build.
Move the cache file aside and reload to restore the bundled figures.
Unknown roles and classes retain their normal recipes. Wildfury uses the
display name because two editions share the same internal class key.
