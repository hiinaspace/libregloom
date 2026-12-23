# More pieces and boards for Libregloom

incidentalstoat and Astra, your existing pack is the scale reference. The GH2E opening pair is working on the play table. Camp shows the miniatures, and the crypt mixes them with directional cards. The easiest useful additions are **Mindthief** to finish the starting six, **a 3D counterpart to a crypt card**, or **a masonry kit tried in two different rooms**. Jaws still needs Demolitionist, Red Guard and Voidwarden. [Coverage across five campaigns](coverage.md) gives other options.

![Six ImageGen material and lighting auditions](auditions.png)

*The pitch.* A photographed miniature with a quiet floor. The attractive parts were the continuous deck planks, broken cave outline and snow gathered at the edges. The concepts overspent on surface detail and invented obstacles.

![Four original rooms in the offline Passages viewer](passages.png)

*The working scale.* Simple profiles, small painted textures and baked light. These four rooms use the same camera. Judge the silhouette, playable space and value contrast here before zooming in.

## Pick the subject from evidence

* Start with [Files for Creation](https://boardgamegeek.com/thread/1733586/files-for-creation) and the matching edition's pack. For GH2E use the class mat and standee references for identity, the scenario book for the entry and **the section book for the other side of each door**. Follow the actual section links. Check party-size stripes, starts, corridors, terrain, loot and multi-cell footprints. Some card files are blank templates.
* Cross-check [Secretariat](https://github.com/Lurkars/gloomhavensecretariat) for class IDs, variant names, linked rooms and possible spawns. [The import notes](../../README.md#gloomhaven-second-edition-frosthaven-and-other-boxes) cover other boxes, TTS, local map dumps and books. Digital is useful for density and door approaches in the first edition and Jaws. A matching title across editions is weak evidence for a matching board.
* Make a short brief per room. Separate rule-bearing cells from peripheral storytelling. In the camp a wreck, cookfire and patched shelter distinguish three spaces. In the crypt a warm collapse and a cold gallery reuse the same masonry. The concept wanted a narrow bridge where the book needed a wide crossing. The book won.

## Figure path

Audition a few **original** silhouettes in ImageGen at the same camera and lighting. Give each one a readable stance, a distinctive prop and one large colour break. Put the winner next to a familiar miniature at game zoom. Invent the back and obscured limbs coherently. A well registered standee is useful in play while modelling proceeds.

* For a directional card, make a transparent strip with front, three-quarter, side, rear three-quarter and back. Keep weapon, feet and scale consistent. [The four sheets](../../public/art/standees) (the [exact ImageGen prompts and a recipe](standee-prompts.md) are written up) and [SHEETS](../../src/art/skin/standee.ts) show the hand-set gutters and boot centres. Equal fifths clip shoulders. Five views become eight by mirroring, so watch handedness. Check for sliding boots and flicker at angle boundaries. The viewer's P key in the crypt compares flat cards.
* For 3D, use your Cast.blend lineup. Your first pack used static meshes of 585–1,222 triangles, nearest-filtered 296×194 skins and custom palettes. Use these as scale references. Blender Z up, facing −Y, feet at ground, scale applied. Export a self-contained GLB with embedded textures and no pedestal. The table adds brass, floor inset, contact shadow and elite rim. Check the silhouette from above and the back in camp.
* Keep the ZIP local at `~/.cache/libregloom/gh2e-art/standees.zip` on each client. Use `models/Mindthief.glb` style names, letters and hyphens only, exact case for lookup. [readPack](../../src/art/skin/figures.ts) accepts up to 64 MiB, 32 sorted models and 12 MB of unpacked GLBs. The [viewer](../../tools/bsp-study/viewer.js) uses the same model limits.
* A PNG-only pack works too. Keep illustrated standees at `gloomhaven 2e/<name>.png` or `frosthaven/<name>.png`, including the optional `crossover classes/` and `summons/` subdirectories. Use spaces or hyphens in names. The game decodes images on demand. It accepts up to 512 PNGs, 80 MB combined, at most 4096 pixels on either side. For a mixed pack put these folders next to `models/` in the same ZIP. Only use art you can share with your session participants.
* Map actual imported IDs in `HERO_MODELS` or `modelFor`. Only three monster mappings currently use the ZIP. [lookOf](../../src/art/skin/board.ts) prefers a loaded sprite, so a new demon GLB needs an explicit selection change with the card as fallback. Check the real figure, movement ghost and camp preview where applicable. A name in the inventory alone changes nothing in play.

## Board path

[Passages build recipes](../../tools/bsp-study/README.md) include the original Crossing fixture, the private Digital studies and the camp and crypt input formats. Start with Crossing if you have no books or cache. The tools are here alongside the live renderer. The older study branch is historical.

The useful lesson from [Burgess and Purkeypile's Bethesda kit process](https://www.gamedeveloper.com/design/skyrim-s-modular-approach-to-level-design) was to prove that pieces fit while they are still cheap to change. [Their iteration notes](https://media.gdcvault.com/GDC2014/Presentations/Burgess_Joel_How_We_Used.pdf) are worth a skim. Here is how we applied it.

1. Block out a floor, wall, return, door socket and one awkward footprint. Close a loop, turn a diagonal corner and approach the door from both sides with figures present. One owner per edge. Give the sill, upper wall, frame and moving leaves separate sections so the cutaway leaves capped ends.
2. Stretch infill between fixed posts. Keep the floor continuous across hexes. Centre a long obstacle on the whole footprint. Make removable roots, rubble and treasure separable from permanent floor. A baked shadow may remain after removal.
3. Try a second layout and palette. Indigo worked in dry storage, verdigris in damp buildings. Spend detail on one landmark, keep it off playable cells and reserve bright accents for interactive pieces. Check from table height and inside the room. Orbit past the cutaway and look for flickering seams.

The build goes from Python brush generators through Valve 220 maps, ericw-tools BSP2 and RGB lightmaps to `pack.py` and `room.json`. The live client reads the packed JSON. Keep the local palette and intermediate files outside git. Compare RGB, baked light, Cut and brass in the viewer. Its demo cast and reveal controls are for inspection only.

### Getting a board into play

[Author the private book layout](../gh2e-start.md) separately from the art. A generated layout won't line up. The opening pair uses `camp.json` and `crypt.json` under the same private art directory as the ZIP. A new filename alone won't register a board. Extend [artFor and ArtKey](../../src/art/skin/library.ts) by edition, index and layout. Check any special materials and effects in [art-room.ts](../../src/art/skin/art-room.ts) and [board.ts](../../src/art/skin/board.ts).

Keep the 48-unit hex spacing and doubled columns. [Mapping](../../src/art/skin/mapping.ts) needs one global rotation and translation matching all rooms and doors. Check parity first if it fails. Mesh keys index the cells array, so preserve its order. Let the seat view own reveals, actors, loot and removal. Keep picks on the hex proxies. Test each fork first, including top view, undo and a reload. A hidden room must have no visible pieces, picks or effect on framing.

## PR back to hiinaspace/libregloom

Branch from fresh main once this handoff lands. Until then use codex/art-handoff for the study tools. One coherent piece or kit is enough. Include the source or recipe, ID mapping and a table-scale comparison on an original fixture. Say what you tested and what you could only preview. For boards include a closed and open view. For figures include a neighbour for scale. Keep campaign screenshots private.

Run `npm ci` on Node 24, then `npm test` and `npm run build`. For the offline viewer use the linked recipes and `verify.mjs`. For live changes use `npx playwright test tests/gh2e-art.spec.ts` with local book maps and bakes. Skips mean the private path is still untested. Check one client with the pack absent.

Your existing ZIP stays with you. If you want to publish models, choose a credited, licensed asset folder here or a separate models repo that can supply the same local ZIP. Include provenance, tool credits and applicable permissions for each contribution. Keep any separate terms explicit alongside the files. The current client has no remote model fetch. Leave scans, source packs, extracted game assets, book-derived maps and bakes, inventories, saves and unclear-rights material out of the PR.

## Review directional figures locally

Run `npm run dev` and open [the standee viewer](http://127.0.0.1:5173/tools/standees.html).
It works with the four built-in sheets alone. Choose a reference image from your device to compare it with each angle. Selecting another figure clears the reference.

For optional local turnarounds, place the five-view PNGs in
`~/.cache/libregloom/gh2e-art/directional/` and restart the development server.
Use the lowercase monster ID plus `.png`. Ancient Artillery shares `doomcannon.png`.
The development server exposes these files to its clients. Keep it on loopback.
Production builds exclude the local directory. The ordinary play table prefers a matching
model, then a registered directional sheet, then the existing portrait or token.
The authored crypt uses its own four built-in sheets.

The optional registrations in [standee.ts](../../src/art/skin/standee.ts) were measured
from 2172 × 724 ImageGen turnarounds made on 20 December 2026 using privately supplied
standee illustrations as references. The original PNGs remain unchanged. The renderer
uses per-view bottom rows for foot alignment and mirrors selected frames of the cannon
and Prime Demon before selecting the camera angle. When substituting a different sheet,
measure its own gutters, bottom rows and foot centres. Test with
`npx playwright test tests/standees.spec.ts`.
