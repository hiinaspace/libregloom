# Passages

A three-room crossing and five standalone Valve 220 brush rooms at one texel per unit, with a removable
hex grid at 48 units between centers. Drag to orbit, right-drag to pan
and scroll to zoom. 0 returns to the crossing. 1–5 change room without moving the camera. T/E/W reset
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
uv run python crossing.py "$out/crossing/cells.json" > "$out/crossing/crossing.map"
for r in landing tomb cave woods deck crossing; do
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

## Crossing

Press 0 for the three-room study. Click the timber doors or press O twice
to reveal the route. R resets it. Hover cells to inspect obstacles and
difficult terrain (amber dashes). This is a visual test without game rules.

Cut (C) removes obstructing upper wall sections when an orbit ends or a
preset changes. Fade (F) leaves a translucent outline instead. Low (K)
keeps just the capped sills for every view. Full (U) keeps the enclosure.
The bake stays fixed. Hidden rooms are bundled locally.

Doubled coordinates in crossing.py keep one hex width at 48 units. Straight
brush runs and platforms have independent rectangular bounds for assigning
BSP faces in pack.py. The viewer fills exposed wall backs and caps the cut.
The entry has two floor neighbors on each side, the second door three.
Run `node door-audit.mjs [scenario-directory]` to count immediate neighbors
in a local Digital import. The second tally excludes listed obstacles
regardless of party size. Neither tally simulates movement.

Loading a local standee ZIP defaults to brass with a floor-textured inset.
Compare bare feet and plain discs in the same scene. These are viewer options.

Run `node verify.mjs "$out/index.html"` with Playwright Chromium installed.
Append the local pack path to include the three base comparisons.

## Campaign art coverage

After a local Digital import, run this from the repository root with the
rulebase paths from your own installation. Set DIGITAL_CACHE to use an
alternate private import directory.

```sh
node_modules/.bin/tsx tools/bsp-study/art-audit.ts "$rules/Campaign.ruleset" "$rules/DLC/DLC_JoTL/DLC_JoTL_Campaign.ruleset"
```

The terminal report counts placements across the supplied maps, including
conditional placements. The available column uses the cached quest statuses.
Keep the report private. It includes identifiers for available scenarios.
Override tuples are biome / sub-biome / theme / sub-theme / tone. A dash
means no matching record. Zero is preserved. The game also stores seeds and
sibling indices. A generic obstacle and an override do not tell us which
mesh Digital would choose.

Crossing uses original scenery. The red-marked traps, treasure, pressure
plate, water and two-cell bench are visual examples. Hover for labels.
The bench spans both blocked cells. Props are baked into the model here.
A playable board will need independent objects for looted, sprung and
destroyed states. Trap conditions are counted but have no visual encoding yet.
