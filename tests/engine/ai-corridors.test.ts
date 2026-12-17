// Line of sight down one-hex corridors, under every rule set. The border of wall hexes
// stands for the rock beyond the board; every corner of a corridor hex touches it.
// Gloomhaven 1E: there is sight when a line from some corner of one hex to some corner of
// the other touches no wall, and a line may start and end on a corner that rests against the
// rock (otherwise nobody could see down a corridor); only its interior must stay clear.
// Jaws of the Lion, Gloomhaven 2E and Frosthaven accept any line between any two points.
// So down a straight corridor the answer is always: they see each other, and a melee
// monster walks up to its focus.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Hex } from "../../src/hex";
import type { AiRuleSetId } from "../../src/engine/fixture";
import { planMonster, withBorder } from "../../src/engine/monster-ai";
import type { AiScene } from "../../src/engine/ai-grid";

const DIR = { east: { q: 1, r: 0 }, southEast: { q: 0, r: 1 }, southWest: { q: -1, r: 1 } };
const line = (from: Hex, d: Hex, n: number): Hex[] => Array.from({ length: n + 1 }, (_, i) => ({ q: from.q + d.q * i, r: from.r + d.r * i }));
const sceneOf = (hexes: Hex[], monster: Hex, hero: Hex): AiScene => withBorder({
  tiles: hexes.map(hex => ({ hex, content: "floor" as const })),
  thinWalls: [],
  figures: [
    { id: "m", role: "self", hex: monster },
    { id: "h", role: "enemy", hex: hero },
  ],
});
const rulesets: AiRuleSetId[] = ["gh", "jotl", "fh"];

for (const [name, d] of Object.entries(DIR)) for (const rule of rulesets) for (let n = 1; n <= 5; n++) {
  test(`a straight corridor (${name}, ${n} apart) gives a focus under ${rule}`, () => {
    const hexes = line({ q: 0, r: 0 }, d, n);
    const scene = sceneOf(hexes, hexes[0], hexes[n]);
    // Ranged: sees the hero from where it stands, and shoots without moving.
    const ranged = planMonster(scene, "m", { move: 0, attack: 2, range: n }, rule);
    assert.deepEqual(ranged.focus?.ids, ["h"], "ranged focus");
    assert.ok(ranged.canAttack, "ranged attack from the start hex");
    // Melee: walks up to the hero and hits.
    const melee = planMonster(scene, "m", { move: n, attack: 2 }, rule);
    assert.deepEqual(melee.focus?.ids, ["h"], "melee focus");
    assert.ok(melee.canAttack);
    assert.deepEqual(melee.options[0].destination, hexes[n - 1], "stops beside the hero");
  });
}

// A bend: east, east, then south-east. Neighbours always see each other; the ends of a
// bent corridor of three hexes do too (a line crosses the middle hex corner to corner).
for (const rule of rulesets) test(`a corridor with a bend gives a focus under ${rule}`, () => {
  const hexes: Hex[] = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 2, r: 1 }, { q: 2, r: 2 }];
  const scene = sceneOf(hexes, hexes[0], hexes[4]);
  const melee = planMonster(scene, "m", { move: 4, attack: 1 }, rule);
  assert.deepEqual(melee.focus?.ids, ["h"]);
  assert.deepEqual(melee.options[0].destination, hexes[3]);
  const next = sceneOf(hexes, hexes[2], hexes[3]);
  assert.deepEqual(planMonster(next, "m", { move: 0, attack: 1 }, rule).focus?.ids, ["h"], "adjacent across the bend");
});
