# Passages

A three-room crossing and five standalone Valve 220 brush rooms at one texel per unit, with a removable
hex grid at 48 units between centers. Drag to orbit, right-drag to pan
and scroll to zoom. 0 returns to the crossing. 1–5 change room without moving the camera. T/E/W reset
to table, eye or detail. G toggles the grid and L toggles the lightmaps.
RGB uses the source tiles for each biome. WAD uses the palette-indexed BSP
textures. Browser mipmaps are rebuilt from mip zero in both modes.

Optional **Load standee ZIP** reads up to 32 self-contained GLBs (static or rigged) from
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

Doubled coordinates in crossing.py keep one hex width at 48 units. The map
compiler keeps each sill, upper wall, frame and door leaf as an independent
brush model. This preserves the end faces when a neighbor is cut.
The packer maps BSP model face ranges back to the owning section. The
renderer reverses BSP winding for front-face culling. Each leaf keeps its
closed-position lightmap during its short slide and clips at the jamb.
Moving leaves do not cast baked shadows. There is no moving light probe
or general-purpose dynamic relighting in this study.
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

## Old Docks · private layout study

This is a separate, local warehouse build for the imported two-room dock
scenario. Keep the map, cell data, BSP, renders and bundled HTML private.
Use the same prerequisites as above and work in a fresh output folder.

```sh
set -e
out=$(mktemp -d)
uv run --with numpy --with pillow python materials.py "$out" "$PALETTE"
room="$out/warehouse"
uv run python warehouse.py ~/.cache/libregloom/digital/scenarios/*008_Hidden*.json "$room/cells.json" > "$room/warehouse.map"
(cd "$room" && qbsp -bsp2 -threads 2 -nofill warehouse.map && light -threads 2 -extra -lit warehouse.bsp)
uv run --with numpy --with pillow python pack.py "$room" "$PALETTE"
../../node_modules/.bin/esbuild viewer.js --bundle --minify --outfile="$out/viewer.js"
uv run python bundle.py "$out" ../../node_modules/three/LICENSE --warehouse
node verify.mjs "$out/index.html"
```

Use 1–3 to switch finishes, W for the pennant and threshold, E for the
aisle, T for the tabletop. M compares stacked and single drops everywhere.
O opens the room, R resets it. Loaded figures are scale references. The
room outline assumes rectangular rooms joined by a north threshold.
Footprints come from the private cache. The scenery choices are original.
The default bundle excludes the warehouse even if its room.json exists.

### What to reuse

- Give each wall run a shared sill and one visibility decision. Subdivide
  above it into roughly 74-unit bays with the same depth and post sockets.
  Stretch the infill to meet the next corner. Keep posts and trim fixed.
  Save a special panel such as the fish sign for a landmark.
- Place a shelf by the midpoint and axis of its two cells. Change the
  silhouette with shelf height, then change the load. Keep cargo within
  the footprint. Defer destructible props to runtime in a playable build.
- Make color decisions for a whole site. Tint wood, plaster, cloth and
  glaze separately. Keep metal, loot, the stencil and light colors readable.
  The viewer adds shutter stripes and material tints on top of the BSP bake.
- Test both above and inside the board. See [Burgess and Purkeypile on
  fitting kits together](https://www.gamedeveloper.com/design/skyrim-s-modular-approach-to-level-design)
  and [material masking in a modular streetscape](https://80.lv/articles/creating-a-stylized-barcelona-environment-using-a-modular-architecture-kit).

## Lowlands · five private layouts

Use the private Digital import and a fresh directory. Keep all outputs
private. As with Old Docks, run from tools/bsp-study with PALETTE set.

```sh
set -e
out=$(mktemp -d)
cache="$HOME/.cache/libregloom/digital/scenarios"
uv run --with numpy --with pillow python materials.py "$out" "$PALETTE"
uv run python chambers.py "$cache"/*007_Sunken*.json sunken "$out/sunken/cells.json" > "$out/sunken/sunken.map"
uv run python chambers.py "$cache"/*Campaign_002.json barrow "$out/barrow/cells.json" > "$out/barrow/barrow.map"
for pair in 066:cove 081:eclipse 093:vessel; do
  r=${pair#*:}
  uv run python chambers.py "$cache"/*Campaign_${pair%:*}.json "$r" "$out/$r/cells.json" > "$out/$r/$r.map"
done
for r in sunken barrow cove eclipse vessel; do
  (cd "$out/$r" && qbsp -bsp2 -threads 2 -nofill "$r.map" && light -threads 2 -extra -lit "$r.bsp")
  uv run --with numpy --with pillow python pack.py "$out/$r" "$PALETTE"
done
../../node_modules/.bin/esbuild viewer.js --bundle --minify --outfile="$out/viewer.js"
uv run python bundle.py "$out" ../../node_modules/three/LICENSE --chambers
node verify.mjs "$out/index.html"
```

Keys 1–5 select the houses, burial chambers, tidal works, eclipse temple
and wreck. Click a closed door to choose a branch. O opens
the next accessible door in room order. R resets discovery. E and W
focus the latest revealed room. T frames all visible rooms.

The generator expects these five tree-shaped layouts, each with one
revealed root. It orders the rooms from that root. Shared threshold coordinates
determine the edges. An exterior entry has no destination. Each imported
cell keeps its original axial location. Sunken Tumor and Barrow Lair use a
four-unit lattice. For Cove, Eclipse and Vessel, shoreline.py traces exposed
hex edges, fills the notches and merges straight spans. The approach hexes
set the door tangent in Quake XY. Both returns extend to the perimeter.
The viewer uses the same tangent for panel motion and pocket clipping, and
tests cutaways in each wall’s local coordinates.
The study includes all prop records without filtering party size. Figures
loaded from a local ZIP are scale references. No gameplay state is imported.

### Checking depth conflicts

From this directory, after packing the rooms, run

```sh
uv run --with numpy python -m unittest test_coplanar
uv run --with numpy python coplanar.py "$out/vessel/room.json"
```

The audit works on the exported triangles. It bins them spatially, compares
same-facing normals within about 0.26 degrees, projects each pair onto its
dominant plane and clips the overlap to a depth band. It ignores edge contact
and returns a failure if the accumulated overlap for a mesh pair exceeds
one square Quake unit within 0.03 units of separation. Use `--epsilon` and
`--area` to vary these thresholds. The labels give texture, cell index and
part. The report includes buried surfaces and tests doors in their closed
pose. It measures geometric risk, not camera-dependent depth precision.

Lowlands props have independent BSP models attached to their source hex.
The browser check rejects unassigned geometry so a prop cannot leak into
another room through overlapping rectangular bounds. The Vessel study uses
sand and open surf, a scree path, then two shipboard rooms. Its perimeter
strips share mitred ends. Preserve those points during export, including
vertices outside the rectangular picking bounds.

## Campaign art inventory

Run from tools/bsp-study with a local Secretariat checkout (gh, jotl,
gh2e, fh and fc) and Digital imports. For the original 16 models use the
[names-only coverage recipe](../../docs/art/coverage.md#rerun-locally).
The standalone report contains spoilers. Keep it in ignored output.

```sh
mkdir -p ../../dist/inventory
../../node_modules/.bin/tsx inventory.mjs > ../../dist/inventory/index.html
```

Optional positional paths in order are the Secretariat data directory,
Digital directory, standee pack.json and imported cache root. Defaults
under ~/.cache/libregloom are src/ghs/data, digital, standees/pack.json
and the cache root itself. Only the manifest is needed for pack matching.

Use Pilot maps to pick one example per starting kit. Keep floor fills,
straight runs with mitred ends, open banks, door sockets, capped cutaways
and baked lighting independent of obstacle footprints. Try reusing each
layout with a second palette and a different landmark before making a
scenario-specific piece. Check closed and opened doors, ownership of
hidden rooms, hex readability and the depth audit in both palettes.

Kit assignments are art direction estimates. Prop counts measure prefab
types, which can hide several different objects. Figure placement counts
include conditional variants. The broader Secretariat roster overlaps
Digital and includes linked sections. Generated layouts cannot establish
actual prop coverage for those campaigns.

## Woodland tabletop study

Build in a fresh private output folder. Keep book transcriptions, compiled
boards and miniature packs out of source control. The local layout is an
array of three rooms in reveal order. Each has a rows array of triples
[north, firstX, string] in doubled coordinates. Characters advance X by
two and X + north must be odd. Use a dot for floor, H for a possible
hero start, S and A for scouts and archers (lowercase for elite), T for
each cell of a tree, B for bush, J for jaws, C for chest and D for the
mist passage to the next room. The four-player cast is illustrative.
Each room also needs a landmark triple [style, X, north] on its outside
ring, with style wagon, fire or tent. Shared rim cells belong to the first
room that touches them. The first room owns the first passage.

Run after the materials step above with LAYOUT pointing at the private JSON.

```sh
uv run python woodland.py "$LAYOUT" "$out/camp/cells.json" > "$out/camp/camp.map"
(cd "$out/camp" && qbsp -threads 2 -bsp2 -nofill camp.map && light -threads 2 -extra -lit camp.bsp)
uv run --with numpy --with pillow python pack.py "$out/camp" "$PALETTE"
uv run --with numpy python coplanar.py "$out/camp/room.json"
../../node_modules/.bin/esbuild viewer.js --bundle --minify --outfile="$out/viewer.js"
uv run python bundle.py "$out" ../../node_modules/three/LICENSE --camp
node verify.mjs "$out/index.html"
```

1–3 jump between reveal stages, O enters the mist, B toggles the one-cell
forest edge. The size readout assumes 32 mm center spacing and measures
the axis-aligned slab, excluding overhanging foliage. Cut samples after
orbit. Low removes all upper trunks and crowns independent of viewpoint.
Baked shadows remain fixed in both modes. The foundation, landmarks and
trunks are BSP geometry. Leaf clusters, mist, grid and miniature bases
belong to the viewer. Sun flecks use a fixed world-space shader pattern.

## Twin galleries

Use a fresh private output directory and the woodland build steps with
crypt.py, the crypt directory and basename, and the --crypt bundle flag.
The input is three arrays of [north, firstX, string] rows, with even
X + north. A dot is clear floor. Use H for a possible start, 1 and 2 for
doorways from the central room, = for corridor, X for trap, R for rubble,
V for altar, T for treasure and G for coins. Four-player previews use
C/N/E/F/B for cultist, night, earth, frost and bones, lowercase for elite.
The vestibule and crossing material boundaries assume the study origin.

Press 1 or 2 to open either wing, then press its key again to inspect it.
3 frames the altar. T frames the revealed board. In the woodland viewer
4 and 5 inspect the wreck and iron jaws.

### Eight-way standees

The crypt embeds four original transparent ImageGen sheets (ritualist.png,
night.png, earth.png and frost.png). All 13 standees work offline. A local
ZIP can add heroes and skeletons. Press 4 to frame a cultist or D to see
a demon in the latest room. Orbit or press 5 to turn the figures 45°.
P compares fixed two-sided cards. R resets the study.

impostor.js registers each pose at the feet and samples five shared
textures per figure type at 140 pixels high. Front, quarter, profile,
rear quarter and back cover eight directions by reflecting three views.
A small dead band stabilizes camera motion. Deliberate turns bypass it.
Partial tilt keeps silhouettes readable from above. Shading is baked
into the art.

After opening a wing, B temporarily places one demon per open wing on
difficult terrain to check base clearance. The layout stays unchanged.

For the live GH2e play table, see the [art guide](../../docs/art/README.md).

## Sluice arcade study

For the optional masonry variant, substitute this line in the Build recipe
before compiling the maps. The default Crossing stays unchanged.

```sh
uv run python crossing.py "$out/crossing/cells.json" --sluice > "$out/crossing/crossing.map"
```

Room 0 is a dry memorial hall. Red hangings mark the recesses behind the
paired coffins. Room 1 turns around a flooded work area. Iron grilles and
moss replace the hangings on the short return and long gallery. Both use
fixed-width piers with sloping supports over variable bays. A diagonal
corner joins the north grille to the return. Low keeps a capped sill
along the same profile. Floor geometry, obstacle positions, door frames
and moving leaves stay in place. Room 2 keeps its ice walls.

The viewer uses the original `crossing` ID. Gate 1 links rooms 0 and 1,
and Gate 2 links rooms 1 and 2. This fixture has no campaign ID or live
registration.

![Dry hall with first gate shut](../../docs/art/sluice-closed.webp)
![Filter gallery after opening the first gate](../../docs/art/sluice-open.webp)

The new geometry is procedural Python authored with Codex using existing
Passages materials. The previews use ericw-tools 2.0.0-alpha11 and the
Three.js viewer in Chromium. No private maps or model pack are required.

The wheel on the north grille is decorative. Its entire assembly cuts
away with the wall. The second gate uses its exact hex center to keep the
lintel clear of the end pier.

The optional scale figures are Kay Lousberg's CC0 KayKit Adventurers and
Skeletons from [the public kit](../../public/models/kit/CREDITS.md).
Blender 5.2 freezes their idle poses into eight static models. The names
are for the study viewer only. Use a new output path for each ZIP.

```sh
blender -b --factory-startup --python-exit-code 1 -P study_cast.py -- "$out/study.zip"
uv run --with numpy python -m unittest test_sluice test_coplanar
uv run --with numpy python coplanar.py "$out/crossing/room.json"
node verify.mjs "$out/index.html"
node verify.mjs "$out/index.html" "$out/study.zip"
```

Choose **Load standee ZIP** to add the figures. Press O to reveal the
gallery and E for eye level. Compare the base styles, then use R to close
the gate again.

In Crossing, select **Gate 1** or **Gate 2** in the footer to face the
figures toward a doorway. Open the first door to enable Gate 2. The two
approaches alternate through the roster, so even a two-model pack puts
one figure on either side when open. Figures behind a closed gate stay
hidden. With the study pack, opening Gate 1 takes the count from two to
four and opening Gate 2 takes it from three to six. **Spread** restores
the normal placement without closing doors. **Reset** also closes them.

In the Sluice variant, click a chest or gold pile to collect it. Click
the same hex to restore it, or use **Reset** to return all four items.
The two chests and two piles have separate brush models so even the lowest
coins disappear while the hex and continuous floor stay in place. Baked
shadows and warm light remain. This preview changes no campaign state.

Open the first gate and click either hex of the apothecary bench to clear
both spaces. Click either space to restore the complete bench. The first
cell owns one brush model centered between the cells. Its footprint lists
both cell indices so the viewer can pick either end. Reset restores the
bench along with the treasure. Each of the two boulder clusters in the
gallery also clears and restores independently.
