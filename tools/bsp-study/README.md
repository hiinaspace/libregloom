# North Landing

An isolated material viewer for a 29-hex glacier landing. Each cell is 48 Quake
units across flats. The grid is an overlay. The same Valve 220 brushes work
without the grid. No game engine, campaign or network changes.

Run from this directory after npm ci in the repo. Requires uv, an absolute
path in PALETTE to your local 768-byte palette.lmp, and ericw-tools on PATH
(tested with 2.0.0-alpha11). Only use the packer on these trusted build outputs.

```sh
set -e
out=$(mktemp -d)
uv run --with numpy --with pillow python frost.py "$out" "$PALETTE"
uv run python landing.py > "$out/landing.map"
(cd "$out" && qbsp -bsp2 -threads 2 -nofill landing.map && light -threads 2 -extra -lit landing.bsp)
uv run --with numpy --with pillow python pack.py "$out" "$PALETTE"
../../node_modules/.bin/esbuild viewer.js --bundle --minify --outfile="$out/viewer.js"
uv run python bundle.py "$out" ../../node_modules/three/LICENSE
echo "$out/index.html"
```

Open the resulting HTML directly in a WebGL2 browser. Drag to orbit, right-drag
to pan and scroll to zoom. T/E/W reset to table, eye or wall. G toggles the
grid and L toggles lightmaps. The table preset restores the grid.

- 2 and 3 swap RGB wind crust and fracture on identical geometry with identical lighting.
- 4 samples wind crust from the indexed BSP texture. Browser mipmaps are rebuilt
  from mip zero. The WADs themselves have four indexed levels excluding fullbrights.
- Optional 1 compares an external control. Place control.rgba in the output
  directory before packing, a 256 by 64 raw RGBA8 row in wall ice, snow,
  old ice, mask order. The fourth channel group is for future terrain use.
  Only diffuse textures swap. This is a lighting study, not engine emulation.

The two PNG rows and WAD2 sets come from the same seeded fields. The floor
uses world-aligned coordinates. Edit landing.map beside drift.wad in a brush
editor, or change landing.py and regenerate. The compiler produces an open
display model, without a sealed world, game entities or visibility pass.
pack.py handles static BSP2 faces with a single style, pads each lightmap
and uses a constant for unlit faces. The viewer applies an artistic lift to
the RGB bake. Keep generated files and external inputs outside the checkout.
