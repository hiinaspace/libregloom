# Claude Code handoff · GH2e opening pair

S approved the desktop art studies for Bandit Camp and Ruinous Crypt. Put them on the **live play table** for a fresh four-player GH2e campaign. Keep the existing HUD, rules, movement, planning, picks, replay and multiplayer. First prove one selectable hero can walk through the first camp door. Then finish both scenarios and the roster. Leave XR, other scenarios and a general campaign art format for later.

## Inputs and boundaries

- Art source at `1480c88` on `codex/bsp-environments`, under `tools/bsp-study/`. Read alongside the active game branch. Port the small pieces below without merging the whole art branch or embedding the demo page. The game references here were checked against `origin/claude/gh2e-start` at `442d4bb`. Preserve newer scene and input work, including UI4 if present.
- **Private files on natto** under `~/.codex/worktrees/bsp-environments/`. Copy sibling directory `gh2e-art-1480c88/` into a private cache outside the game checkout and run `sha256sum -c SHA256SUMS` there. It contains the two ready-to-load files, `camp.json` and `crypt.json`. No BSP loader, Quake tools, rebake or additional texture downloads needed. See the table below for originals under `libregloom/dist/` in that worktree. Preserve the copies before cleaning dist or removing the worktree.
- Open each study's sibling `index.html` at the study root for the approved look. Use RGB, baked lighting, Cut and brass. Load incidentalstoat's optional `~/Downloads/Standee-Pack.zip` on natto to see the 3D figures. The crypt's four sprite types work without it. Consult `dist/gh2e-concepts/README.md` for private book references and credits.
- Keep book-derived layouts, compiled scenes, ZIP, extracted GLBs, gameplay captures and saves out of git and public builds. Use the existing private content path or an explicit local file import per client. Avoid bundling these inputs in Vite, journals or network state. The four original PNG sheets are already tracked. Test a second client with no local art.
- Follow `docs/gh2e-start.md` on the game branch for the private **book** import. Its cache is separate from the art. This machine lacked the authored GH2e import at handoff. The alignment below is verified within the art files only. Check the actual imported maps before enabling the skin.

| Study root | Original file | Art rooms in index order | Non-door hex counts |
| --- | --- | --- | --- |
| bandit-camp | camp/room.json | approach → clearing → cache | 23, 19, 12 |
| ruinous-crypt | crypt/room.json | center → Earth or Frost independently | 50, 31, 31 |

## 1. Establish the mapping before drawing

Select by imported scenario edition `gh2e`, index `1` or `2`, and `layout === 'book'` in the content loader. Check `src/import/ghs.ts` (`applyLayout`) and `tools/import-book-maps.ts`. Pass a render-only descriptor into the scene. The title and `PlayView.scenarioId` alone are insufficient. Missing, invalid or mismatched art should leave the existing board playable with a diagnostic. Keep fixtures and other editions working.

For each cell with integer `q` and `north`, including doors, convert doubled X into local axial coordinates. Walls and platforms are scenery. Preserve the original array order because mesh keys index it.

```ts
const offset = camp ? 1 : 0;
const local = { q: (cell.q + cell.north - offset) / 2, r: -cell.north };
const scale = Math.sqrt(3) / 48; // study units to src/hex.ts world units
// Before applying the board's rotation and translation:
// hexToWorld(local) == { x: (cell.x - 24 * offset) * scale, z: cell.z * scale }
```

Build a small private alignment test using both complete scenario JSONs. Match doors, all starts and room footprints. Try one global axial translation and six rotations, checking reflections only if needed. Match room IDs by these sets, never array order. Normalize shared doors into their own set and include corridor tiles once. Require a unique mapping or explicit verified anchors. If a wing is rotated independently, report differing hexes and resolve the transcription before shipping. Do not silently snap to nearest neighbors or change rules to fit art.

Check every mapped center against `hexToWorld` to 1e-4. Verified art totals including two doors each are 56 and 114 unique centers. Match overlays by kind and full transformed footprint. Use the full scenario for validation since live starts are sliced to party size and later disappear. Keep a private mapping report. Put only synthetic fixtures in public tests.

## 2. Draw into PlayScene

- In `src/play/scene.ts`, adapt `PlayScene.show` where it calls `drawBoard` from `src/art/scenario-board.ts`. Keep that renderer as fallback. Include scenario, art revision, visible rooms, starts and changed prop identities, locations and open states in invalidation. Cache decoded resources per scene. Respect the existing drawing request guard, discard stale async completions and dispose owned resources on replacement.
- Extract `bytes`, `texture` and `makeRoom` from `viewer.js`. Each mesh key is `material:cellIndex:part`. Base64 decodes into non-indexed triangles with seven float32 values per vertex (XYZ, UV, bakeUV). Use `sets.rgb` with per-material `wad` fallback, repeating mipmapped tiles and the linearly filtered `baked` atlas. Keep the shader's FOREST/CRYPT branches, light response and coin shine. Compare against the previews before applying renderer tone mapping or dynamic lighting. Keep key/fill for GLBs and bases.
- Use `study.js:passage` and `grove.js` for part mounting, mist, foliage, grid, altar halo, cutaways and gates. Apply the mapping to a static root, leaving mesh data in study units. Transform the camera into that root's local frame for `route.update`. **Sliding door trap** — the vertex shader currently compares world coordinates against study-space pockets. Use a study-relative transform including the moving leaf, or transform both plane and threshold to world space. Verify both leaf directions. Preserve local forest noise scale.
- Frame only revealed playable extents. `setTopView` and initial framing can include invisible descendants through `Box3.setFromObject`. Avoid revealing the map outline or zooming out to fit hidden geometry. Use stable proxies while art loads. Recompute wall cuts on navigation end, finished camera tweens, reveal and reset. Keep the solid lower wall and cap. Skip the default per-tile rise for combined platform meshes.
- `PlayScene.hit` tests for the exact shared `tileGeometry`. Retain one invisible raycastable proxy using it per revealed legal hex, plus opened thresholds, or explicitly change that predicate and its tests. Keep real prop IDs, all multihex targets and figure priority. Remove hidden picks from the list. Decoration never owns actions. Preserve starts, reach, actor rings, paths, area marks and ghosts. Check overlay height against `FLOOR_TOP` and terrain.

## 3. Reconcile from each seat view

Use `view.board.rooms[].revealed`, `view.board.props` and `view.figures`. Ignore preview unit, elite and placement hints. Reconstruct on load, undo and reconnect. The study's local reveal cursor, trial occupancy and key bindings belong only to the demo.

- Map revealed IDs into a set of art room indices. Gate ownership is `cell.room`, destination `cell.to ?? cell.room + 1`. The view can include doors in unseen rooms. Hide those gates and their targets until the owner is revealed. Drive `gate.userData.open(t)` from the actual open state. Snap on replay or reduced motion. Test the camp mist chain and both crypt orders. Keep effects, grids, picks and figures under the same visibility policy.
- Separate removable art from permanent floor. Camp `jaw` maps to trap. Group each three-cell tree as one obstacle, including canopy and root flare. The flare currently shares floor geometry and needs splitting for complete removal. Leave the wreck and campfire decorative. Crypt `crossing` is floor, `rubble` is difficult terrain with both gravel and prop parts. Seat a brass base 0.48 study units above the rubble. Keep the center walkable.
- Match chests, traps, obstacles, altar and coins to live state. Hide removed pieces without hiding their tiles. Render loot from current counts, including new drops, once per hex. The demo's global stack toggle is only a reference. Preserve imported treasure IDs. Expect residual baked shadows after removal and flag conspicuous ones for an art pass.

## 4. Replace only the figure visual

Keep the group keyed by `f.id` in `placeFigures`, its unit plate, movement, status, selection, standee number and hit target. Put the model and base in a scaled child. Use the same factory for `ghostOf` and batch previews. Keep existing `standFigure` recipes for unavailable or unsupported models. Resolve by actual imported `f.classId` and kind. Verify aliases against the private import, especially ritual cultists and scenario variants.

| Figure | Source |
| --- | --- |
| Ritual cultist | `ritualist.png` with sheet key `Cultist` |
| Night, Earth, Frost demons | `night.png`, `earth.png`, `frost.png` with keys `Night`, `Earth`, `Frost` |
| Camp enemies and crypt skeletons | ZIP `models/Bandit-Scout.glb`, `Bandit-Archer.glb`, `Living-Bones.glb` |
| Starting heroes | ZIP basenames Bruiser, Cragheart, Silent-Knife, Spellweaver, Tinkerer, Wildfury |

**Directional standees.** Port `impostor.js` intact where possible. Set `image.dataset.unit` to the sheet key before `loadTurnaround(image)`. Decode once per type. Each instance gets its own `cutout(atlas)` and direction history. Keep hand-registered feet, five 140-pixel-high views, three mirrored angles, alpha test, nearest magnification and partial tilt. Call `sprite.userData.face(stand, camera, false)` after movement and camera updates, before rendering. Both arguments must use the same coordinate frame. With nested groups use the actual world foot position and yaw, not a child at local zero. Use stable cosmetic headings per figure. Avoid yaw flicker directly overhead. Preserve the dead band for orbit. No facing state belongs in the reducer. Fixed two-sided cardboard is optional.

**3D pack.** See `viewer.js` upload handler for ZIP limits, model filtering, rejecting external resources and GLTFLoader parsing. Validate before decoding and handle bad entries without losing the board. Clone cached models per instance. The supplied GLBs use a 17.2 multiplier inside the study-scale child. Do not apply that multiplier to sprites. The preview's hard-coded hero queue is for illustration only.

**Bases and picking.** Use `study.js:miniature` and call `stand.userData.style('brass', floorTexture)`. Set hero trim from figure kind. Use `viewer.js:markElite` gold rim from live elite state. Avoid a second generic base. Keep plates above horns and crests. Raycasting a cutout hits transparent corners, so use a compact body/base proxy or alpha-aware picking. Remove frame callbacks when a figure disappears. Share atlas resources until the last instance and ghost are gone.

## Acceptance and handback

1. Start via `camp.html?edition=gh2e&new` with the private import. Confirm `tests/engine/gh2e-start.test.ts` and `tests/gh2e-start.spec.ts` actually run. Exercise the real play scene in a browser. Check 2/3/4-player rosters against seat views. The four-player crypt study contains 2 cultists, 3 Night, 4 Earth and 4 Frost, plus 6 Living Bones with the ZIP.
2. Click a hero, plan and cancel a path, move, open doors, trigger/remove a trap, loot a chest, move onto rubble, kill a unit and collect a drop. Check pick IDs and displayed positions before and after undo/reload. Confirm no hidden wing leaks from four angles. Test both crypt orders.
3. Orbit through eight directions, top view and back. Verify unit plates, elites, ghosts, cutaways, thresholds and path visibility. Check fallback with missing ZIP, absent scene, late loads and an unrelated scenario. Two seats with different local assets should agree on actions and state.
4. Report mapping differences, skipped checks and any remaining baked shadows. Show S in-game screenshots of the camp door, crypt with one wing hidden, and a mixed sprite/GLB party with targeting marks. Stop for visual review before extending coverage.
