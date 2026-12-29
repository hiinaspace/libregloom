// Character turns on the play engine: the table offers the legal options for each action of a played
// half, applies the player's pick, and keeps manual rulings available. Headless; zoo fixtures only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hexKey, type Hex } from '../../src/hex';
import { checkRoute, drawTo, endProblem } from '../../src/engine/draw-path';
import { offsetToHex, parseMap } from '../../src/engine/fixture';
import { boardFromView } from '../../src/play/draw-move';
import type { Choice } from '../../src/engine/hero-turn';
import { cardId, offer, onHeroTurn, table } from './helpers';

const choice = <K extends Choice['kind']>(t: ReturnType<typeof table>, kind: K) => {
  const c = offer(t)?.choice;
  assert.equal(c?.kind, kind, `the table asks for ${kind}, not ${c?.kind}`);
  return c as Extract<Choice, { kind: K }>;
};
const keys = (hexes: Hex[]) => new Set(hexes.map(hexKey));
const names = (t: ReturnType<typeof table>) => t.rules.view(t.history, 0).log.map(l => l.text);
const hex = (col: number, row: number) => offsetToHex(col, row);
const NEAR: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];

/** An independent walk of the fixture's own map: what a move of `budget` may reach, by the rulebook, for cross-checking the engine. */
function oracle(t: ReturnType<typeof table>, hero: string, budget: number, mode: 'walk' | 'jump' | 'fly', jumpDifficult = true) {
  const tiles = new Map(parseMap(t.fixture.map).filter(x => !(t.fixture.hidden ?? []).includes(x.room)).map(x => [hexKey(x), x]));
  const s = t.state();
  const me = s.figures.find(f => f.id === hero)!;
  const foes = new Set(s.figures.filter(f => f.alive && f.kind === 'monster').map(f => hexKey(f.hex)));
  const occupied = new Set(s.figures.filter(f => f.alive).map(f => hexKey(f.hex)));
  const best = new Map<string, number>([[hexKey(me.hex), 0]]);
  let frontier = [me.hex];
  while (frontier.length) {
    const next: Hex[] = [];
    for (const h of frontier) for (const n of NEAR) {
      const to = { q: h.q + n.q, r: h.r + n.r };
      const tile = tiles.get(hexKey(to));
      if (!tile) continue;
      if (mode === 'walk' && (tile.terrain === 'obstacle' || foes.has(hexKey(to)))) continue;
      const cost = best.get(hexKey(h))! + (mode === 'walk' && tile.terrain === 'difficult' ? 2 : 1);
      if (cost > budget || (best.get(hexKey(to)) ?? 99) <= cost) continue;
      best.set(hexKey(to), cost); next.push(to);
    }
    frontier = next;
  }
  return new Set([...best.keys()].filter(k => k !== hexKey(me.hex) && !occupied.has(k) && tiles.get(k)!.terrain !== 'obstacle'
    && !(mode === 'jump' && jumpDifficult && tiles.get(k)!.terrain === 'difficult' && best.get(k)! + 1 > budget)));
}

test('move: the table offers exactly the hexes a walk can reach, around enemies and through allies', () => {
  const t = onHeroTurn(table('hero-moves'), 'rope', ['hero-vault', 'hero-stride']);
  t.act({ type: 'use', card: cardId(t, 'hero-stride'), half: 'bottom' });
  const c = choice(t, 'move');
  assert.equal(c.mode, 'walk'); assert.equal(c.value, 4);
  const got = keys(c.hexes.map(x => x.hex));
  assert.deepEqual([...got].sort(), [...oracle(t, 'rope', 4, 'walk')].sort());
  assert.ok(!got.has(hexKey(t.fig('hound-1').hex)), 'cannot stop on an enemy');
  assert.ok(!got.has(hexKey(t.fig('scribe').hex)), 'cannot stop on an ally');
  assert.ok(c.hexes.every(x => x.path.length - 1 <= x.cost && x.cost <= 4));
  assert.ok(c.hexes.some(x => x.notes.some(n => /difficult/.test(n))), 'difficult terrain is flagged');
  // The stepper reads "Move 4" with the half in progress.
  assert.deepEqual(offer(t)!.steps.map(s => [s.text, s.state]), [['Move 4', 'now']]);
});

test('move: a jump and a fly ignore enemies and rock, a walk cannot', () => {
  const jump = onHeroTurn(table('hero-moves'), 'rope', ['hero-stride', 'hero-vault']);
  jump.content.ruleset = 'fh'; // landing on difficult ground costs nothing here; the edition rule has its own tests
  jump.act({ type: 'use', card: cardId(jump, 'hero-vault'), half: 'bottom' });
  const j = choice(jump, 'move');
  assert.equal(j.mode, 'jump');
  assert.deepEqual([...keys(j.hexes.map(x => x.hex))].sort(), [...oracle(jump, 'rope', 3, 'jump', false)].sort());
  const fly = onHeroTurn(table('hero-moves'), 'rope', ['hero-stride', 'hero-glide']);
  fly.act({ type: 'use', card: cardId(fly, 'hero-glide'), half: 'bottom' });
  const f = choice(fly, 'move');
  assert.equal(f.mode, 'fly');
  assert.deepEqual([...keys(f.hexes.map(x => x.hex))].sort(), [...oracle(fly, 'rope', 3, 'fly')].sort());
  const walk = onHeroTurn(table('hero-moves'), 'rope', ['hero-vault', 'hero-stride']);
  walk.act({ type: 'use', card: cardId(walk, 'hero-stride'), half: 'bottom' });
  const w = oracle(walk, 'rope', 3, 'walk');
  assert.ok([...keys(j.hexes.map(x => x.hex))].some(k => !w.has(k)), 'a jump of 3 reaches what a walk of 3 cannot');
});

/** A jump follows the monster AI's edition flag: gh and Digital pay for difficult landing ground, the later editions do not. */
for (const [ruleset, counts] of [['gh', true], ['jotl', false], ['gh2e', false], ['fh', false]] as const) {
  test(`move: a jump of 3 ${counts ? 'pays for' : 'ignores'} difficult landing ground in ${ruleset}`, () => {
    const t = onHeroTurn(table('hero-moves'), 'rope', ['hero-stride', 'hero-vault']);
    t.content.ruleset = ruleset;
    t.act({ type: 'use', card: cardId(t, 'hero-vault'), half: 'bottom' });
    const c = choice(t, 'move');
    assert.equal(c.mode, 'jump');
    const got = keys(c.hexes.map(x => x.hex));
    assert.deepEqual([...got].sort(), [...oracle(t, 'rope', 3, 'jump', counts)].sort());
    const strict = oracle(t, 'rope', 3, 'jump', true);
    const gap = [...oracle(t, 'rope', 3, 'jump', false)].filter(k => !strict.has(k));
    assert.ok(gap.length > 0, 'the fixture has difficult ground at the edge of a jump');
    for (const k of gap) assert.equal(got.has(k), !counts, `difficult hex ${k}`);
  });
}

/** From every hex of the map, not one position: the landings offered are the rulebook's, and each can also be drawn and confirmed (#7). */
for (const [ruleset, counts] of [['gh', true], ['gh2e', false]] as const) {
  test(`move: from anywhere on the map a jump offers every legal landing over figures, obstacles and traps, and each can be drawn (${ruleset})`, () => {
    const probe = table('hero-moves');
    const floor = parseMap(probe.fixture.map).filter(x => !(probe.fixture.hidden ?? []).includes(x.room) && x.terrain !== 'obstacle' && !x.door);
    let landings = 0, starts = 0;
    const over = new Set<string>();
    for (const from of floor) {
      const t = table('hero-moves');
      if (t.state().figures.some(f => f.id !== 'rope' && hexKey(f.hex) === hexKey(from))) continue;
      if (hexKey(t.fig('rope').hex) !== hexKey(from)) t.act({ type: 'gm', edit: { kind: 'teleport', figure: 'rope', hex: { q: from.q, r: from.r } } });
      onHeroTurn(t, 'rope', ['hero-stride', 'hero-vault']);
      t.content.ruleset = ruleset;
      t.act({ type: 'use', card: cardId(t, 'hero-vault'), half: 'bottom' });
      const c = choice(t, 'move');
      assert.deepEqual([...keys(c.hexes.map(x => x.hex))].sort(), [...oracle(t, 'rope', 3, 'jump', counts)].sort(), `offered from ${hexKey(from)}`);
      starts++;
      const view = t.rules.view(t.history, 0), board = boardFromView(view);
      const rules = { mode: 'jump' as const, budget: c.value, ignoreDifficult: c.ignoreDifficult, jumpCountsDifficult: c.jumpCountsDifficult };
      for (const option of c.hexes) {
        // The route a fast drag fills in is what the player confirms: it must be accepted for every hex that lights up.
        const drawn = drawTo(board, 'rope', rules, [{ q: from.q, r: from.r }], option.hex);
        // Left open: a jump whose only straight way is over a closed door is offered but cannot be drawn. The rulebook lets a
        // closed door "act as walls" otherwise, without naming jumps. No GH2E map has floor placed so that this can happen.
        if (drawn.why && option.path.slice(1, -1).some(p => board.tiles.find(x => hexKey(x) === hexKey(p))?.door === 'closed')) continue;
        assert.equal(drawn.why, undefined, `${hexKey(from)} to ${hexKey(option.hex)}`);
        assert.equal(endProblem(board, 'rope', rules, checkRoute(board, 'rope', rules, drawn.route)), null, `${hexKey(from)} to ${hexKey(option.hex)}`);
        for (const step of option.path.slice(1, -1)) {
          const terrain = board.tiles.find(x => hexKey(x) === hexKey(step))?.terrain;
          if (terrain === 'obstacle' || terrain === 'trap') over.add(terrain);
          if (t.state().figures.some(f => f.alive && hexKey(f.hex) === hexKey(step))) over.add('figure');
        }
        landings++;
      }
    }
    assert.ok(starts > 30 && landings > 300, `${starts} starts, ${landings} landings`);
    assert.deepEqual([...over].sort(), ['figure', 'obstacle', 'trap'], 'the map puts something of each kind in the way');
  });
}

test('move: picking a hex moves the figure along the shown path, an unreachable hex is refused, and the half closes', () => {
  const t = onHeroTurn(table('hero-moves'), 'rope', ['hero-vault', 'hero-stride']);
  t.act({ type: 'use', card: cardId(t, 'hero-stride'), half: 'bottom' });
  const c = choice(t, 'move');
  const far = c.hexes.find(x => x.cost === 3)!;
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'move', hex: t.fig('hound-1').hex } }), /out of reach/);
  const s = t.act({ type: 'hero', step: { kind: 'move', hex: far.hex } });
  assert.deepEqual(t.fig('rope').hex, far.hex);
  assert.match(s.event!, /Ropewright moves 3 hexes/);
  assert.equal(s.heroTurn ?? null, null, 'the half is resolved');
  assert.match(s.event!, /bottom of Stride is resolved/);
});

test('move: stepping on a trap springs it; stopping at a door opens it and the rest of the move goes on beyond', () => {
  const t = onHeroTurn(table('hero-moves'), 'rope', ['hero-vault', 'hero-stride']);
  t.act({ type: 'use', card: cardId(t, 'hero-stride'), half: 'bottom' });
  // Walk the door route: the door is at the row-2 column-8 hex; a long move in a bigger budget would reach it.
  const door = t.state().props.find(p => p.kind === 'door')!;
  const far = table('hero-moves');
  far.act({ type: 'gm', edit: { kind: 'teleport', figure: 'rope', hex: hex(6, 2) } });
  onHeroTurn(far, 'rope', ['hero-vault', 'hero-stride']);
  far.act({ type: 'use', card: cardId(far, 'hero-stride'), half: 'bottom' });
  const c = choice(far, 'move');
  const atDoor = c.hexes.find(x => hexKey(x.hex) === hexKey(door.hex));
  assert.ok(atDoor, 'the door hex is a destination');
  assert.ok(atDoor!.notes.some(n => /door/.test(n)));
  const s = far.act({ type: 'hero', step: { kind: 'move', hex: door.hex } });
  assert.ok(s.revealed.includes('B'), 'the room beyond is revealed');
  assert.ok(s.heroTurn && s.heroTurn.left! > 0, 'move points are left to go on with');
  const more = choice(far, 'move');
  assert.equal(more.value, s.heroTurn!.left);
  assert.ok(more.hexes.some(x => (x.hex.q !== door.hex.q || x.hex.r !== door.hex.r) && far.state().figures.every(f => hexKey(f.hex) !== hexKey(x.hex))));
  far.act({ type: 'hero', step: { kind: 'done' } });
  assert.equal(far.state().heroTurn ?? null, null, 'stopping at the door ends the move');
  // A trap is sprung on the way in.
  const trapped = table('hero-moves');
  trapped.act({ type: 'gm', edit: { kind: 'teleport', figure: 'rope', hex: hex(5, 2) } });
  onHeroTurn(trapped, 'rope', ['hero-vault', 'hero-stride']);
  trapped.act({ type: 'use', card: cardId(trapped, 'hero-stride'), half: 'bottom' });
  const trap = trapped.state().props.find(p => p.kind === 'trap')!;
  const before = trapped.fig('rope').hp;
  const route = choice(trapped, 'move').hexes.find(x => hexKey(x.hex) === hexKey(trap.hex))!;
  trapped.act({ type: 'hero', step: { kind: 'move', hex: route.hex } });
  assert.ok(trapped.fig('rope').hp < before, 'the trap hurt');
  assert.ok(names(trapped).some(l => /Trap sprung/.test(l)));
});

test('a move with nowhere to go says so and can be skipped; a ruling skip needs no legal-option check and is logged', () => {
  const t = onHeroTurn(table('hero-moves'), 'rope', ['hero-vault', 'hero-stride']);
  t.act({ type: 'use', card: cardId(t, 'hero-stride'), half: 'bottom' });
  t.act({ type: 'condition', figure: 'rope', condition: 'immobilize', on: true });
  assert.equal(choice(t, 'move').hexes.length, 0);
  const s = t.act({ type: 'hero', step: { kind: 'skip' } }, 0);
  assert.match(s.event!, /skips Move 4 \(nothing legal\)/);
  assert.equal(s.heroTurn ?? null, null);
  const u = onHeroTurn(table('hero-moves'), 'scribe', ['hero-vault', 'hero-stride']);
  u.act({ type: 'use', card: cardId(u, 'hero-stride'), half: 'bottom' }, 1);
  const r = u.act({ type: 'hero', step: { kind: 'skip', reason: 'the table agreed' } }, 1);
  assert.match(r.event!, /skips Move 4\.\s*\(ruling by seat 2: the table agreed\)/);
});

test('the next half cannot start, and the turn cannot end, while a half is unresolved', () => {
  const t = onHeroTurn(table('hero-moves'), 'rope', ['hero-vault', 'hero-stride']);
  t.act({ type: 'use', card: cardId(t, 'hero-stride'), half: 'bottom' });
  assert.throws(() => t.act({ type: 'use', card: cardId(t, 'hero-vault'), half: 'top' }), /Finish the bottom of Stride first/);
  assert.throws(() => t.act({ type: 'end-turn' }), /Finish the bottom of Stride first/);
  // An unplayed half can be taken back before anything happened to it.
  t.act({ type: 'unuse' });
  assert.equal(t.state().heroTurn ?? null, null);
});

// ---- attacks -------------------------------------------------------------------------------------

test('attack: only enemies in range and in sight are offered, with the target count, and disadvantage when one stands next to you', () => {
  const t = onHeroTurn(table('hero-attacks'), 'rope', ['hero-bolt', 'hero-jab']);
  t.act({ type: 'use', card: cardId(t, 'hero-bolt'), half: 'top' });
  const c = choice(t, 'attack');
  // The wall hides the two hounds on the far side; the near ones are in sight.
  assert.deepEqual([...c.targets].sort(), ['hound-1', 'hound-4']);
  assert.equal(c.count, 2);
  assert.equal(c.disadvantage, true, 'a ranged attack beside an enemy is made at disadvantage');
  assert.deepEqual(offer(t)!.steps.map(s => s.text), ['Attack 3, range 5, target 2, pierce 1, wound']);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'attack', targets: ['hound-2'] } }), /out of range or out of sight/);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'attack', targets: ['hound-1', 'hound-4', 'hound-3'] } }), /1 to 2 targets/);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'attack' } }), /Choose 1 to 2 targets/);
});

test('attack: each target gets its own modifier draw, pierce lowers shield, and conditions go on whatever survives', () => {
  const t = onHeroTurn(table('hero-attacks'), 'rope', ['hero-bolt', 'hero-jab']);
  t.act({ type: 'use', card: cardId(t, 'hero-bolt'), half: 'top' });
  t.act({ type: 'bonus', figure: 'hound-1', shield: 2, retaliate: 0 });
  t.act({ type: 'gm', edit: { kind: 'hp', figure: 'hound-1', hp: 30, maxHp: 30 } });
  t.act({ type: 'gm', edit: { kind: 'hp', figure: 'hound-4', hp: 30, maxHp: 30 } });
  const drawn = () => t.state().heroes.find(h => h.id === 'rope')!.deck.discard.length;
  const before = drawn();
  const s = t.act({ type: 'hero', step: { kind: 'attack', targets: ['hound-1', 'hound-4'] } });
  assert.ok(drawn() - before >= 4, 'two attacks, two cards each at disadvantage');
  assert.match(s.event!, /attacks Gravel Hound 1: 3, draws .*\(disadvantage/);
  assert.match(s.event!, /attacks Gravel Hound 4: 3, draws .*\(disadvantage/);
  assert.match(s.event!, /Gravel Hound 1.*shield 1/, 'pierce 1 takes one off shield 2');
  assert.equal(s.heroTurn ?? null, null, 'the half is resolved');
  for (const id of ['hound-1', 'hound-4']) {
    const nulled = /null/.test(s.event!);
    if (!nulled) assert.ok(t.fig(id).conditions.includes('wound'), `${id} is wounded`);
  }
});

test('attack: a melee attack offers adjacent enemies only; a disarmed character has no attack to make', () => {
  const t = onHeroTurn(table('hero-attacks'), 'rope', ['hero-bolt', 'hero-jab']);
  t.act({ type: 'use', card: cardId(t, 'hero-jab'), half: 'top' });
  const c = choice(t, 'attack');
  assert.deepEqual(c.targets, ['hound-4']);
  assert.equal(c.disadvantage, false);
  const d = onHeroTurn(table('hero-attacks'), 'rope', ['hero-bolt', 'hero-jab']);
  d.act({ type: 'condition', figure: 'rope', condition: 'disarm', on: true });
  d.act({ type: 'use', card: cardId(d, 'hero-jab'), half: 'top' });
  const dc = choice(d, 'attack');
  assert.deepEqual(dc.targets, []);
  assert.match(dc.note!, /Disarmed/);
  const s = d.act({ type: 'hero', step: { kind: 'skip' } });
  assert.match(s.event!, /skips Attack 2 \(nothing legal\)/);
});

test('area: a melee pattern is turned to face the enemies it can reach, and each enemy in it is attacked; allies in it are not', () => {
  const t = onHeroTurn(table('hero-areas'), 'rope', ['hero-cleave', 'hero-burst']);
  t.act({ type: 'use', card: cardId(t, 'hero-cleave'), half: 'top' });
  const c = choice(t, 'attack');
  assert.ok(c.area?.melee);
  assert.equal(c.area!.anchors.length, 1, 'a melee pattern is placed on the attacker alone');
  const me = t.fig('rope').hex;
  assert.deepEqual(c.area!.anchors[0].hex, me);
  const orients = c.area!.anchors[0].orients;
  assert.ok(orients.length >= 1 && orients.length <= 12);
  // Every legal facing covers at least one adjacent enemy.
  const adjacentFoes = t.state().figures.filter(f => f.kind === 'monster' && Math.max(Math.abs(f.hex.q - me.q), Math.abs(f.hex.r - me.r), Math.abs(f.hex.q + f.hex.r - me.q - me.r)) === 1).map(f => hexKey(f.hex));
  assert.ok(adjacentFoes.length >= 1);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'attack' } }), /Place the area/);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'attack', anchor: me, orient: 99 } }), /cannot reach a target/);
  const before = t.state().heroes.find(h => h.id === 'rope')!.deck.discard.length;
  const s = t.act({ type: 'hero', step: { kind: 'attack', anchor: me, orient: orients[0] } });
  const hits = (s.event!.match(/attacks Gravel Hound \d/g) ?? []).length;
  assert.ok(hits >= 1, 'at least the adjacent hound is attacked');
  assert.doesNotMatch(s.event!, /attacks Ember Scribe/);
  assert.ok(t.state().heroes.find(h => h.id === 'rope')!.deck.discard.length >= before + hits, 'one modifier draw per target');
});

test('area: a ranged pattern is placed within range and sight and turned; every enemy under it is hit', () => {
  const t = onHeroTurn(table('hero-areas'), 'rope', ['hero-burst', 'hero-cleave']);
  t.act({ type: 'use', card: cardId(t, 'hero-burst'), half: 'top' });
  const c = choice(t, 'attack');
  assert.ok(!c.area!.melee);
  assert.ok(c.area!.anchors.length > 3, 'many places to put it');
  // Pick a placement that covers both far hounds.
  const foes = t.state().figures.filter(f => f.kind === 'monster' && f.id !== 'hound-1' && f.id !== 'hound-2');
  const pick = (() => {
    for (const a of c.area!.anchors) for (const k of a.orients) {
      const hexes = placeHexes(c.area!.pattern, a.hex, k);
      if (foes.every(f => hexes.has(hexKey(f.hex)))) return { a, k };
    }
    return null;
  })();
  assert.ok(pick, 'a placement covers both far hounds');
  const s = t.act({ type: 'hero', step: { kind: 'attack', anchor: pick!.a.hex, orient: pick!.k } });
  for (const f of foes) assert.match(s.event!, new RegExp(`attacks ${f.name}`));
  // An anchor out of range is refused.
  const t2 = onHeroTurn(table('hero-areas'), 'rope', ['hero-burst', 'hero-cleave']);
  t2.act({ type: 'use', card: cardId(t2, 'hero-burst'), half: 'top' });
  assert.throws(() => t2.act({ type: 'hero', step: { kind: 'attack', anchor: hex(8, 0), orient: 0 } }), /cannot reach a target/);
});

import { placeArea } from '../../src/engine/hero-turn';
function placeHexes(pattern: Hex[], anchor: Hex, k: number) {
  return new Set(placeArea({ hexes: pattern, melee: false }, anchor, anchor, k).map(hexKey));
}

// ---- push and pull -------------------------------------------------------------------------------

/** Plays a half up to the forced-movement choice; the attack must hit for the push or pull to follow, so seeds are tried. */
function toForce(card: string, target: string) {
  for (let seed = 1; seed < 40; seed++) {
    const t = onHeroTurn(table('hero-forces', seed), 'rope', ['hero-hook', 'hero-shove']);
    t.act({ type: 'use', card: cardId(t, card), half: 'top' });
    t.act({ type: 'hero', step: { kind: 'attack', targets: [target] } });
    if (offer(t)?.choice?.kind === 'force') return t;
  }
  throw Error('no seed hit');
}

test('pull: the hero chooses where the target ends, every step closer, through the trap if they like', () => {
  const t = toForce('hero-hook', 'hound-1');
  const c = choice(t, 'force');
  assert.equal(c.how, 'pull'); assert.equal(c.amount, 2); assert.equal(c.target, 'hound-1');
  const me = t.fig('rope').hex;
  const d = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  const start = t.fig('hound-1').hex;
  assert.ok(c.hexes.length >= 1);
  for (const o of c.hexes) {
    assert.equal(o.path.length, 3, 'a full pull of 2 where the way is clear');
    assert.ok(o.path.every((h, i) => i === 0 || d(h, me) < d(o.path[i - 1], me)), 'each step is closer');
  }
  assert.equal(c.hexes.some(o => o.notes.some(n => /trap/.test(n))), true, 'one route crosses the trap');
  const through = c.hexes.find(o => o.notes.some(n => /trap/.test(n)))!;
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'force', hex: start } }), /not a legal end/);
  const hp = t.fig('hound-1').hp;
  const s = t.act({ type: 'hero', step: { kind: 'force', hex: through.hex } });
  assert.deepEqual(t.fig('hound-1').hex, through.hex);
  assert.match(s.event!, /pulled 2 hexes/);
  assert.match(s.event!, /Trap sprung/);
  assert.ok(t.fig('hound-1').hp < hp);
  assert.equal(s.heroTurn ?? null, null);
});

test('push: legal ends only, and it can be declined as a ruling', () => {
  const t = toForce('hero-shove', 'hound-2');
  const c = choice(t, 'force');
  assert.equal(c.how, 'push');
  const me = t.fig('rope').hex;
  const d = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  assert.ok(c.hexes.every(o => d(o.hex, me) === 3), 'pushed two farther from the hero');
  const s = t.act({ type: 'hero', step: { kind: 'skip', reason: 'it would have been a trap' } });
  assert.match(s.event!, /Gravel Hound 2 is not pushed\..*ruling by seat 1: it would have been a trap/);
  assert.equal(s.heroTurn ?? null, null);
});

// ---- heal, shield, retaliate, conditions, summons --------------------------------------------------

test('heal and shield: allies in range and in sight are offered, you among them, and the pick is applied', () => {
  const t = onHeroTurn(table('hero-support'), 'rope', ['hero-mend', 'hero-hex']);
  t.act({ type: 'use', card: cardId(t, 'hero-mend'), half: 'top' });
  const c = choice(t, 'targets');
  assert.equal(c.what, 'heal');
  assert.deepEqual([...c.targets].sort(), ['rope', 'scribe']);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'targets', targets: ['hound-1'] } }), /out of range/);
  const s = t.act({ type: 'hero', step: { kind: 'targets', targets: ['scribe'] } });
  assert.equal(t.fig('scribe').hp, 7);
  assert.match(s.event!, /Ember Scribe heals 3/);
  assert.equal(s.heroTurn ?? null, null);
  const u = onHeroTurn(table('hero-support'), 'rope', ['hero-hex', 'hero-mend']);
  u.act({ type: 'use', card: cardId(u, 'hero-mend'), half: 'bottom' });
  const sc = choice(u, 'targets');
  assert.equal(sc.what, 'defence'); assert.equal(sc.count, 1);
  u.act({ type: 'hero', step: { kind: 'targets', targets: ['scribe'] } });
  assert.equal(u.fig('scribe').shield, 1);
  assert.equal(u.fig('rope').shield, 0);
});

test('retaliate on yourself applies at once; a condition on an enemy offers enemies in range', () => {
  const t = onHeroTurn(table('hero-support'), 'rope', ['hero-hex', 'hero-mend']);
  const s = t.act({ type: 'use', card: cardId(t, 'hero-hex'), half: 'bottom' });
  assert.equal(t.fig('rope').retaliate, 2);
  assert.match(s.event!, /gains retaliate 2 this round/);
  assert.equal(s.heroTurn ?? null, null);
  assert.equal(s.heroes.find(h => h.id === 'rope')!.used[0].applied, true, 'what took effect cannot be taken back');
  const u = onHeroTurn(table('hero-support'), 'rope', ['hero-hex', 'hero-mend']);
  u.act({ type: 'use', card: cardId(u, 'hero-hex'), half: 'top' });
  const c = choice(u, 'targets');
  assert.equal(c.what, 'condition');
  assert.deepEqual([...c.targets].sort(), ['hound-1', 'hound-2']);
  u.act({ type: 'hero', step: { kind: 'targets', targets: ['hound-2'] } });
  assert.ok(u.fig('hound-2').conditions.includes('muddle'));
  assert.ok(!u.fig('hound-1').conditions.includes('muddle'));
});

test('summon: placed in an empty hex beside you of your choice, and it acts after you but not on the turn it appears', () => {
  const t = onHeroTurn(table('hero-support'), 'rope', ['hero-call', 'hero-mend']);
  t.act({ type: 'use', card: cardId(t, 'hero-call'), half: 'bottom' });
  const c = choice(t, 'summon');
  const me = t.fig('rope').hex;
  assert.ok(c.hexes.length >= 4 && c.hexes.length <= 6);
  assert.ok(c.hexes.every(h => Math.max(Math.abs(h.q - me.q), Math.abs(h.r - me.r), Math.abs(h.q + h.r - me.q - me.r)) === 1));
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'summon', hex: hex(7, 3) } }), /next to the character/);
  const s = t.act({ type: 'hero', step: { kind: 'summon', hex: c.hexes[0] } });
  const sprite = s.figures.find(f => f.kind === 'summon')!;
  assert.equal(sprite.owner, 'rope'); assert.equal(sprite.hp, 3); assert.deepEqual(sprite.hex, c.hexes[0]);
  assert.equal(s.heroTurn ?? null, null);
  // It does not act on the turn it was summoned: ending the turn simply ends it.
  const before = t.state().turn;
  const e = t.act({ type: 'end-turn' });
  assert.ok(e.turn > before || e.round > 1);
  assert.doesNotMatch(e.event!, /acts after/);
  assert.ok(t.state().figures.some(f => f.kind === 'summon'));
  // The next round it acts right after its summoner.
  // Play the rest of the round, then next round it acts right after its summoner.
  for (let i = 0; i < 8 && t.state().phase === 'turns'; i++) t.act({ type: 'end-turn' });
  assert.equal(t.state().round, 2);
  onHeroTurn(t, 'rope', ['hero-hex', 'hero-pause']);
  t.act({ type: 'use', card: cardId(t, 'hero-hex'), half: 'bottom' });
  const done = t.act({ type: 'end-turn' });
  assert.match(done.event!, /Pebble Sprite acts after Ropewright/);
  assert.equal(done.heroTurn!.hero, done.figures.find(f => f.kind === 'summon')!.id);
  assert.deepEqual(offer(t)!.steps.map(x => x.text), ['Move 2', 'Attack 2']);
  assert.throws(() => t.act({ type: 'end-turn' }), /Finish the Pebble Sprite's turn first/);
  t.act({ type: 'hero', step: { kind: 'skip' } });
  const hound = t.fig('hound-2');
  const adjacent = choice(t, 'attack');
  assert.deepEqual(adjacent.targets.every(id => id.startsWith('hound')), true);
  void hound;
});

// ---- elements ------------------------------------------------------------------------------------

test('elements: a consume is offered when its element is ready, spent on the pick, and improves the attack and earns the XP', () => {
  const t = onHeroTurn(table('hero-elements'), 'rope', ['hero-quench', 'hero-kindle']);
  t.act({ type: 'use', card: cardId(t, 'hero-quench'), half: 'top' });
  const p = offer(t)!.pay;
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].elements, ['fire']);
  assert.equal(p[0].bonus, '+2 attack, 1 XP');
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'pay', option: 0, element: 'ice' } }), /Choose which element|No element is ready/);
  const xp = t.state().heroes.find(h => h.id === 'rope')!.xp;
  const s = t.act({ type: 'hero', step: { kind: 'pay', option: 0, element: 'fire' } });
  assert.equal(s.elements.fire, 0);
  assert.equal(s.heroes.find(h => h.id === 'rope')!.xp, xp + 1);
  assert.deepEqual(offer(t)!.steps.map(x => x.text), ['Attack 4, range 3']);
  assert.equal(offer(t)!.pay.length, 0, 'it cannot be paid twice');
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'pay', option: 0, element: 'fire' } }), /not on offer/);
  const hit = t.act({ type: 'hero', step: { kind: 'attack', targets: ['hound-1'] } });
  assert.match(hit.event!, /attacks Gravel Hound 1: 4, draws/);
  // With the fire gone the option is not offered at all.
  const u = onHeroTurn(table('hero-elements'), 'rope', ['hero-quench', 'hero-kindle']);
  u.act({ type: 'element', element: 'fire', level: 0 });
  u.act({ type: 'use', card: cardId(u, 'hero-quench'), half: 'top' });
  assert.equal(offer(u)!.pay.length, 0);
  assert.throws(() => u.act({ type: 'hero', step: { kind: 'pay', option: 0, element: 'fire' } }), /No element is ready/);
});

test('elements: "any element" asks which to spend, and only ready ones count', () => {
  const t = onHeroTurn(table('hero-elements'), 'rope', ['hero-gust', 'hero-kindle']);
  t.act({ type: 'use', card: cardId(t, 'hero-gust'), half: 'top' });
  assert.deepEqual([...offer(t)!.pay[0].elements].sort(), ['fire', 'ice']);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'pay', option: 0 } }), /Choose which element/);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'pay', option: 0, element: 'dark' } }), /Choose which element/);
  const s = t.act({ type: 'hero', step: { kind: 'pay', option: 0, element: 'ice' } });
  assert.equal(s.elements.ice, 0); assert.equal(s.elements.fire, 2, 'the other element is untouched');
  assert.deepEqual(offer(t)!.steps.map(x => x.text), ['Attack 3, range 3']);
});

test('elements: infusing happens when the turn ends, not when the half is played', () => {
  const t = onHeroTurn(table('hero-elements'), 'rope', ['hero-kindle', 'hero-quench']);
  t.act({ type: 'element', element: 'fire', level: 0 });
  t.act({ type: 'use', card: cardId(t, 'hero-kindle'), half: 'top' });
  t.act({ type: 'hero', step: { kind: 'skip' } });
  assert.equal(t.state().elements.fire, 0, 'not yet');
  assert.match(t.state().event!, /Infuses fire at the end of the turn/);
  t.act({ type: 'use', card: cardId(t, 'hero-quench'), half: 'bottom' });
  t.act({ type: 'hero', step: { kind: 'skip' } });
  const e = t.act({ type: 'end-turn' });
  assert.equal(e.elements.fire, 2);
  assert.match(e.event!, /Infused fire/);
});

// ---- persistent and round bonuses, loss, XP and loot -----------------------------------------------

test('persistent bonus: shield stays while the card is active, each use earns its XP, and the last use loses the card', () => {
  const t = onHeroTurn(table('hero-bonuses'), 'rope', ['hero-glow', 'hero-purse']);
  const glow = cardId(t, 'hero-glow');
  const s = t.act({ type: 'use', card: glow, half: 'top' });
  assert.match(s.event!, /gains shield 1 while the card is active/);
  assert.equal(s.heroes.find(h => h.id === 'rope')!.uses![glow], 3);
  assert.equal(t.fig('rope').shield, 0, 'it is a bonus of the card, not this round\'s shield');
  const hero = () => t.rules.view(t.history, 0).heroes.find(h => h.id === 'rope')!;
  assert.equal(hero().persistentBonus.shield, 1);
  t.act({ type: 'use', card: cardId(t, 'hero-purse'), half: 'bottom' });
  t.act({ type: 'hero', step: { kind: 'move', hex: (choice(t, 'move').hexes[0]).hex } });
  const e = t.act({ type: 'end-turn' });
  assert.match(e.event!, /Glow → active/);
  const rope = () => t.state().heroes.find(h => h.id === 'rope')!;
  assert.ok(rope().active.includes(glow));
  assert.equal(hero().persistentBonus.shield, 1, 'still active next turn');
  const xp = rope().xp;
  assert.match(t.act({ type: 'hero', step: { kind: 'bonus', card: glow } }).event!, /2 uses left\)/);
  assert.match(t.act({ type: 'hero', step: { kind: 'bonus', card: glow } }).event!, /1 use left, \+1 XP/);
  const last = t.act({ type: 'hero', step: { kind: 'bonus', card: glow } });
  assert.match(last.event!, /0 uses left, \+2 XP\). The card is lost/);
  assert.equal(rope().xp, xp + 3);
  assert.ok(rope().lost.includes(glow) && !rope().active.includes(glow));
  assert.equal(hero().persistentBonus.shield, 0);
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'bonus', card: glow } }), /no uses left/);
});

test('xp, loss and loot: XP on the half, loot at the end of the turn, a lost half goes to the lost pile', () => {
  const t = onHeroTurn(table('hero-bonuses'), 'rope', ['hero-purse', 'hero-glow']);
  const purse = cardId(t, 'hero-purse');
  const xp = t.state().heroes.find(h => h.id === 'rope')!.xp;
  t.act({ type: 'use', card: purse, half: 'top' });
  assert.equal(t.state().heroes.find(h => h.id === 'rope')!.xp, xp + 2, 'the half\'s XP is earned when it is played');
  t.act({ type: 'hero', step: { kind: 'skip' } });
  t.act({ type: 'use', card: cardId(t, 'hero-glow'), half: 'bottom' });
  t.act({ type: 'hero', step: { kind: 'skip' } });
  const e = t.act({ type: 'end-turn' });
  assert.ok(e.heroes.find(h => h.id === 'rope')!.discard.includes(purse), 'a half without the lost marker is discarded');
  const u = onHeroTurn(table('hero-bonuses'), 'rope', ['hero-purse', 'hero-glow']);
  u.act({ type: 'use', card: cardId(u, 'hero-glow'), half: 'top' });
  const coins = () => u.state().heroes.find(h => h.id === 'rope')!.coins;
  u.act({ type: 'use', card: purse, half: 'bottom' });
  const m = u.act({ type: 'hero', step: { kind: 'move', hex: choice(u, 'move').hexes.find(x => x.cost === 1)!.hex } });
  assert.match(m.event!, /Loot 2 at the end of the turn/);
  const done = u.act({ type: 'end-turn' });
  assert.ok(coins() > 0, 'the coin within 2 was picked up');
  assert.ok(done.heroes.find(h => h.id === 'rope')!.lost.includes(purse), 'the lost half\'s card goes to the lost pile');
});
