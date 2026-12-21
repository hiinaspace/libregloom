# Generating directional standee sheets

The four turnaround sheets in [`public/art/standees/`](../../public/art/standees) (`ritualist.png` for the cultist, and `night.png`, `earth.png`, `frost.png` for the three elemental demons) were made with ChatGPT ImageGen (the Codex `image_gen` tool) using the prompts below. Each prompt was run once. The files are byte-for-byte the generator output with no retouching. Registration and cutting happen in code, see [`SHEETS`](../../src/art/skin/standee.ts).

![Frost demon sheet](../../public/art/standees/frost.png)

Each output is a 2172 × 724 RGBA PNG holding five views of one figure in a row: front, front three-quarter, right profile, rear three-quarter and back. The game mirrors these to get the other three sides, which gives eight directions.

## Cultist

One figure, so the prompt describes it in full. Use `transparent_background: true`.

```text
A production sprite sheet for an original retro dark fantasy PC tactics game. Extra wide 3:1 landscape TRANSPARENT PNG. EXACTLY FIVE separate full body sprites in ONE horizontal row. Five uniformly sized equally spaced isolated cutouts of the SAME original hooded ritualist standing in an identical pose, rotating in place. Orthographic camera level with torso. From left to right precisely: 1 front facing viewer, 2 front three-quarter facing screen right, 3 pure right profile facing screen right, 4 rear three-quarter facing away to screen right, 5 straight back facing away. Keep each entire figure isolated with clean transparent space between them AND a generous empty margin around the sheet. Feet aligned along the same horizontal baseline. Show all boots and hoods. Absolutely no labels, text, grid lines, shadows on ground, floor, scenery, bases or frame. Each sprite looks like an actual chunky 1997 low-poly 3D RPG character render with crunchy low-res hand-painted pixel textures, bold faceted angular geometry, hard shading, excellent value contrast. Stocky ominous adult human dark cultist in rich oxblood crimson heavy hood and angular broad mantle with worn ochre gold piping, black void face and two tiny vivid amber eyes. Distinct little antiqued brass sunburst clasp on chest. Long faded crimson split robes with a dark near-black skirt, wide brown leather belt, dull bronze buckle, dark boots peeking out. Narrow ochre-gold vertical embroidered stripe down the BACK only. Both elbows close to body, two gauntleted hands clutching one pale steel sacrificial dagger upright at sternum pointing up just below chin, a little away from chest so visible in side views. No spread limbs. Back views show cloak and pointed folded hood, no face or dagger. Same proportions, same size, same colors, same pose, centered in each of five imaginary columns. Clear readable silhouettes when tiny.
```

![Cultist sheet](../../public/art/standees/ritualist.png)

## Elemental demons

Three creatures share one style paragraph, and each adds a creature paragraph. The prompt sent is the style text followed directly by the creature text. All three were sent in parallel with `transparent_background: true`.

Shared style text:

```text
Production cutout sprite sheet for an ORIGINAL retro fantasy tactical RPG. 3:1 very wide landscape transparent PNG. EXACTLY FIVE evenly spaced isolated full body sprites in ONE horizontal row. Five uniformly sized views of the SAME creature, turning in place in identical compact standing pose, orthographic camera level with torso. Left to right: 1 front facing viewer, 2 front three-quarter facing screen RIGHT, 3 pure right side profile facing RIGHT, 4 rear three-quarter facing away to screen RIGHT, 5 straight back facing away. Every pose same height, equally spaced horizontal centers, feet on one baseline. Leave transparent gutters between all 5 and transparent margin all around. No text, shadows on ground, pedestals, background or separators. Every sprite looks like an actual chunky low-poly late 1990s 3D game render with crisp gritty low-resolution hand-painted pixel textures, hard shading, polygon facets and contrasting readable silhouettes at 100px tall. Whole body, hands close to sides, no wings, no extended limbs. Back has no face. No particle effects or aura.
```

**Night** (`night.png`):

```text
Night demon: sinewy tall hunched shadow fiend in black indigo faceted chitin armor, two sharp swept-back curling horns, a narrow angular eyeless mask except two fierce luminous magenta eyes, vivid violet glowing fissures in ribs with small purple crystal at sternum, lavender rim highlights, ragged tattered midnight waistcloth, digitigrade clawed feet. Long lethal talon fingers hanging at knees. Violet ridged spine on back.
```

**Earth** (`earth.png`):

```text
Earth demon: massively built squat boulder brute with broad shoulders like piled layered sandstone cliffs. Boulder fists by hips, trunk-like stubby legs. Rich russet and warm ochre granite with dark crevices, bright amber glowing eyes under monolithic brow, ancient molten gold fissures between rocks especially on chest and forearms. Asymmetric chipped stone armor, a few small moss streaks. No clothing. Square silhouette.
```

**Frost** (`frost.png`):

```text
Frost demon: a lean tall angular ice guardian with a distinctive high five-point jagged crystal crown, armored overlapping dark cobalt blue ice plates with white snow edges and pale turquoise crystalline icicle spikes clustered upright on shoulders, luminous cyan slit eyes and a bright cyan diamond at sternum, tapering narrow waist and long blade-like frozen forearms ending in claws, jointed crystalline armored boots. Strong blue shadows, opaque ice with sharp white facets. No robe.
```

| Night | Earth |
| --- | --- |
| ![Night](../../public/art/standees/night.png) | ![Earth](../../public/art/standees/earth.png) |

## Why the prompts read this way

* **Five named views in order, left to right.** Name each angle and which way it faces. A sheet that says only "turnaround" drifts in angle and spacing.
* **Orthographic, torso-height camera, feet on one baseline.** This keeps the figures the same size so the boots can be registered by hand.
* **"Transparent gutters" and a margin.** Without these, shoulders and weapons touch the next view and the cut clips them. Even so, the gutters came out uneven, so the sheets are cut with hand-set anchors and edges and not by equal fifths.
* **Hands and weapons held close to the body.** The cultist's dagger is held upright and "a little away from chest so visible in side views". Spread limbs and wings widen the cut and hide in profile.
* **"Back has no face", "back stripe on the BACK only".** State what differs on the rear views, otherwise the generator copies the front onto the back.
* **Distinct colour breaks and a readable silhouette "at 100px tall".** The figures are drawn about 140 px high in the game.
* **"Late 1990s low-poly render with low-res hand-painted textures".** This matches the flat, faceted look of the board art and survives nearest-filter shrinking.
* **Original designs only.** Each prompt describes a new creature. It does not name a licensed character, and none should.

## Making a new one

1. Copy the cultist prompt for a humanoid, or the shared style text for a creature, and write a new description paragraph. Give it a large silhouette feature, one or two accent colours and an eye or gem colour. Put anything that differs on the back in its own sentence.
2. Generate with a transparent background, 3:1 landscape. Regenerate until all five views are the same figure, the same height, and facing in the right order. Check the profile faces screen right and the rear three-quarter faces away to the right.
3. Save it as `public/art/standees/<name>.png`. Expect a slight coloured fringe on the cutout edge (visible on `frost.png`). It is covered by the card's alpha test, but check the edge against the board background.
4. Register it in [`SHEETS`](../../src/art/skin/standee.ts): `height` (figure height in game units), `top` and `bottom` (pixel rows of the head and boots), `anchors` (x of the boots in each view) and `edges` (x where one view ends and the next begins, six numbers). Equal fifths clip shoulders.
5. Check in the crypt viewer (P compares a flat card, 5 turns the figures 45°) for sliding boots and flicker at angle boundaries. Put the new figure next to an existing miniature at game scale.

## Provenance

Generated on 18 December 2026 with ChatGPT ImageGen (the Codex `image_gen` tool, `transparent_background: true`). The sheets are original output with no reference images and no imported art. Anyone adding to them should note the tool and date, and say whether a result was edited.
