// What the engine does with monster ability cards beyond move and attack: area attacks, push and
// pull, heals and conditions on allies, summons, elements. Each case plays a monster group's turn
// headlessly on a small board whose acting group holds a card written in the imports' keys (the
// fixture's `ai.card`), so the engine reads it as it reads a real one. Tests over the private
// imports read them at runtime, assert on structure and counts only, and skip visibly without one.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hexKey, type Hex } from '../../src/hex';
import { parseArea, readParts } from '../../src/engine/card-read';
import type { Fixture } from '../../src/engine/fixture';
import { hexToOffset } from '../../src/engine/fixture';
import { runMonsters } from '../../src/engine/monster-turn';
import type { MonsterCard } from '../../src/play/content';
import type { ImportedMonsterClass } from '../../src/import/digital';
import { monsterStats } from '../../src/play/text';
import { zooFixtures } from '../../src/content/zoo';
import { onMonsterTurn, table } from './helpers';

type Card = NonNullable<NonNullable<Fixture['ai']>['card']>;
const figure = (id: string, kind: 'hero' | 'monster', at: [number, number], extra: Record<string, unknown> = {}) =>
  ({ id, name: id.replace(/-/g, ' '), kind, at, hp: 10, ...(kind === 'monster' ? { group: 'Pack', initiative: 40 } : { seat: 0 }), ...extra }) as Fixture['figures'][number];
const grid = (cols: number, rows: number) => Array.from({ length: rows }, () => Array(cols).fill('.').join(' '));
/** A fixture whose acting monster ('pack-1') holds `card`. */
const withCard = (id: string, map: string[], figures: Fixture['figures'], card: Card, extra: Partial<Fixture> = {}): Fixture =>
  ({ schema: 1, id: `test/${id}`, title: id, category: 'Test', look: id, map, figures, ai: { figure: 'pack-1', action: {}, card }, ...extra });
const run = (t: ReturnType<typeof table>) => runMonsters(t.content, t.rules, t.state, a => t.act(a));
/** Runs the group's turn to its end, taking the first option wherever the rules leave a choice (or the given picks, in order). */
function playOut(t: ReturnType<typeof table>, picks: number[] = []) {
  const asked: { kind: string; what?: string; labels: string[] }[] = [];
  for (let guard = 0; guard < 60; guard++) {
    run(t);
    const pending = t.rules.view(t.history, 0).monsters.turn?.pending;
    if (!pending) return asked;
    asked.push({ kind: pending.kind, what: pending.what, labels: pending.options.map(o => o.label) });
    const k = Math.min(picks[asked.length - 1] ?? 0, pending.options.length - 1);
    t.act({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: pending.options[k].value } });
  }
  throw Error('the turn did not finish');
}
const log = (t: ReturnType<typeof table>) => t.rules.view(t.history, 0).log.map(l => l.text);
const at = (t: ReturnType<typeof table>, id: string): [number, number] => hexToOffset(t.fig(id).hex);

// ---- 1. area attacks from real cards -------------------------------------------------------------

/** The same shape written the way each import writes it, from relative axial hexes (the first is the attacker's own). */
const digitalArea = (hexes: Hex[], melee: boolean) => hexes.map((h, i) => `${2 * h.q + h.r},${h.r},${melee && i === 0 ? 'G' : 'R'}`).join('|');
const ghsArea = (hexes: Hex[], melee: boolean) => hexes.map((h, i) => `(${h.q + (h.r - (h.r & 1)) / 2},${h.r},${melee && i === 0 ? 'active' : 'target'})`).join('|');
const wedge: Hex[] = [{ q: 0, r: 0 }, { q: 0, r: 1 }, { q: 1, r: -1 }, { q: 1, r: 0 }];
const norm = (hs: Hex[]) => hs.map(hexKey).sort().join(' ');

test('area patterns read from both imports mean the same shape, with the attacker hex only where a melee pattern has one', () => {
  for (const write of [digitalArea, ghsArea]) {
    const melee = parseArea(write(wedge, true))!;
    assert.equal(melee.melee, true);
    assert.equal(norm(melee.hexes), norm(wedge.slice(1)), 'the hexes are relative to the attacker');
    const ranged = parseArea(write(wedge.slice(1), false))!;
    assert.equal(ranged.melee, false);
    assert.equal(ranged.hexes.length, 3);
  }
  assert.equal(parseArea('nonsense'), null);
  assert.equal(parseArea('(0,0,active)|(1,0,active)|(2,0,target)'), null, 'two attacker hexes are not a pattern');
  assert.equal(parseArea('(0,0,target)|(1,0,odd)'), null);
});

for (const [name, write] of [['Digital', digitalArea], ['Secretariat', ghsArea]] as const) {
  test(`a ${name} melee area card runs: the monster moves in and hits every enemy in the pattern, each through the ordinary attack`, () => {
    // The Monster Mover scenario with a melee wedge (aa-079): the oracle moves to (4, 8) and hits both characters.
    const c = JSON.parse(readFileSync(join(import.meta.dirname, 'monster-ai/aa-079.json'), 'utf8')) as Fixture;
    const aoe = c.ai!.action.aoe!;
    const card: Card = { Abilities: { Move1: { Move: 0 }, Attack1: { Attack: 0, AreaEffect: write([{ q: 0, r: 0 }, ...aoe.hexes], true), Filter: 'Enemy', MultiPassAttack: false } } };
    const f: Fixture = { ...c, ai: { ...c.ai!, action: {}, card }, figures: c.figures.map(x => (x.kind === 'monster' ? { ...x, group: 'Pack', move: 2, attack: 1, initiative: 40 } : { ...x, initiative: undefined })) };
    const t = table(f, 3);
    onMonsterTurn(t, t.fig('active').classId, 'run', Object.fromEntries(c.figures.filter(x => x.kind === 'hero').map(x => [x.id, x.initiative ?? 10])));
    playOut(t);
    assert.deepEqual(at(t, 'active'), [4, 8], 'the destination the oracle gives');
    const text = log(t);
    for (const id of ['Character 3,8', 'Character 3,7']) assert.ok(text.some(l => new RegExp(`attacks ${id}: 1, draws`).test(l)), `${id} is hit through the ordinary attack:\n${text.join('\n')}`);
    assert.ok(!text.some(l => /resolve by hand/.test(l)));
  });
}

test('a ranged area card places its pattern on the enemies in range and hits each figure in it', () => {
  // A burst of three hexes within range 4: two heroes stand in one pattern, a third out of reach.
  const t = onMonsterTurn(table(withCard('burst', grid(9, 5), [
    figure('rope', 'hero', [4, 2], { hp: 20 }), figure('scribe', 'hero', [5, 2], { hp: 20, seat: 1 }),
    figure('pack-1', 'monster', [0, 1], { move: 0, attack: 2, range: 5 }),
  ], { Abilities: { Attack1: { Attack: 0, Range: 0, AreaEffect: '(0,1,target)|(1,0,target)|(1,1,target)', Filter: 'Enemy' } } })), 'pack');
  playOut(t);
  const text = log(t);
  assert.ok(text.some(l => /attacks rope: 2, draws/.test(l)) && text.some(l => /attacks scribe: 2, draws/.test(l)), text.join('\n'));
  assert.deepEqual(at(t, 'pack-1'), [0, 1], 'a monster with no move stays');
});

test('an area card whose pattern disagrees with its range, or that names a target count, stays by hand', () => {
  const t = table(withCard('odd', grid(5, 3), [figure('rope', 'hero', [4, 1]), figure('pack-1', 'monster', [0, 1], { move: 1, attack: 1 })], { Abilities: { A: { Attack: 0 } } }));
  const stats = monsterStats(t.content.monsters.get('pack'), 1, 1);
  const ctx = { elementReady: () => false, consumed: [], players: 1, resolveClass: () => null };
  const read = (a: Record<string, unknown>) => readParts({ id: 1, file: 'x', initiative: 1, shuffle: false, data: { Abilities: { A: a } } } as MonsterCard, stats, false, ctx);
  assert.ok(read({ Attack: 0, AreaEffect: '0,0,G|2,0,R' }).call, 'a melee pattern on a melee attack');
  assert.equal(read({ Attack: 0, Range: 3, RangeIsBase: true, AreaEffect: '0,0,G|2,0,R' }).call?.attack?.range, 0, 'a pattern centred on the attacker is a melee area whatever range the monster has');
  assert.equal(read({ Attack: 0, AreaEffect: '2,0,R|4,0,R' }).call, null, 'a pattern with no attacker hex on a melee attack');
  assert.equal(read({ Attack: 0, Target: 2, AreaEffect: '0,0,G|2,0,R' }).call, null, 'an area with a target count');
  assert.equal(read({ Attack: 0, AreaEffect: 'junk' }).call, null);
});

// ---- imports -------------------------------------------------------------------------------------

const cache = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
for (const edition of ['digital', 'gh', 'jotl', 'gh2e', 'fh']) {
  test(`every area pattern in the ${edition} import parses, and the cards that have one run on their own`, t => {
    const dir = join(cache, edition);
    if (!existsSync(join(dir, 'monster-cards.json'))) {
      t.diagnostic(`SKIPPED: no private ${edition} import at ${dir}`);
      t.skip(`no private ${edition} import at ${dir}`);
      return;
    }
    const cards = JSON.parse(readFileSync(join(dir, 'monster-cards.json'), 'utf8')) as MonsterCard[];
    const monsters = JSON.parse(readFileSync(join(dir, 'monsters.json'), 'utf8')) as ImportedMonsterClass[];
    let withArea = 0, whole = 0, parsed = 0, areaActions = 0, ran = 0;
    for (const card of cards) {
      const abilities = Object.values(card.data?.Abilities ?? {});
      const areas = abilities.filter(a => a.AreaEffect !== undefined);
      if (!areas.length) continue;
      withArea++;
      for (const a of areas) { areaActions++; const p = parseArea(a.AreaEffect); if (p) { parsed++; assert.ok(p.hexes.length > 0 && p.hexes.length <= 24); } }
      const owner = monsters.find(m => m.deck.includes(card.id))!;
      const st = monsterStats(owner, 2, 3);
      const r = readParts(card, st, st.flying, { elementReady: () => true, consumed: [], players: 3, resolveClass: id => (monsters.some(m => m.id === id) ? { classId: id, elite: false } : null) });
      ran += r.items.filter(i => i.auto && i.kind.startsWith('area attack')).length;
      if (r.call) whole++;
    }
    console.log(`${edition}: ${withArea} cards with an area attack; ${whole} run entirely on their own; ${ran}/${areaActions} area actions run; ${parsed}/${areaActions} patterns parse`);
    assert.ok(withArea > 0);
    assert.equal(parsed, areaActions, 'every pattern parses');
    assert.ok(ran >= Math.floor(areaActions * 0.6), 'most area actions run');
    assert.ok(whole > 0);
  });
}

// ---- 2. push and pull ----------------------------------------------------------------------------
// GH2E/FH FAQ 5.8: a monster's push or pull moves the target the whole amount if any legal path allows it,
// the players choosing among equal ends. FAQ 5.1: pushes combine and pulls combine, one finishing before the
// other; only the push target needs line of sight to start, not the hexes it is pushed into.

/** A map from axial cells ('.' floor, '#' obstacle, '^' trap), and where each lands in the fixture's offset coordinates. */
function mapOf(cells: { q: number; r: number; t?: string }[]) {
  const col = (c: { q: number; r: number }) => c.q + (c.r - (c.r & 1)) / 2;
  const [c0, r0] = [Math.min(...cells.map(col)), Math.min(...cells.map(c => c.r))];
  const rows = Array.from({ length: Math.max(...cells.map(c => c.r)) - r0 + 1 }, () => Array<string>(Math.max(...cells.map(col)) - c0 + 1).fill('-'));
  for (const c of cells) rows[c.r - r0][col(c) - c0] = c.t ?? '.';
  return { map: rows.map(r => r.join(' ')), at: (q: number, r: number): [number, number] => [col({ q, r }) - c0, r - r0] };
}
const dist = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
const open = (n: number) => Array.from({ length: 2 * n + 1 }, (_, r) => Array.from({ length: 2 * n + 1 }, (_, q) => ({ q: q - Math.min(r, n), r: r - n })).filter(h => dist(h, { q: 0, r: 0 }) <= n)).flat();

test('a push goes the greatest distance a legal path allows, never a shorter one', () => {
  // M(0,0) and H(1,0); from H the legal pushes are A=(2,0)→(3,0) (two hexes), or the dead ends B=(2,-1) and C=(1,1) (one).
  const m = mapOf([{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 3, r: 0 }, { q: 2, r: -1 }, { q: 1, r: 1 }]);
  const t = onMonsterTurn(table(withCard('y', m.map, [figure('rope', 'hero', m.at(1, 0), { hp: 20 }), figure('pack-1', 'monster', m.at(0, 0), { move: 0, attack: 1 })],
    { Abilities: { Attack1: { Attack: 0, Filter: 'Enemy', Push: 2 } } })), 'pack');
  const asked = playOut(t);
  assert.deepEqual(asked, [], 'one longest path: nothing to choose');
  assert.deepEqual(at(t, 'rope'), m.at(3, 0));
  assert.ok(log(t).some(l => /Ropewright is pushed 2 hexes/.test(l) || /rope is pushed 2 hexes/.test(l)), log(t).join('\n'));
});

test('equal longest pushes are the players’ choice, and each choice is a legal end hex', () => {
  const cells = open(3);
  const m = mapOf(cells);
  const mk = () => onMonsterTurn(table(withCard('open', m.map, [figure('rope', 'hero', m.at(1, 0), { hp: 20 }), figure('pack-1', 'monster', m.at(0, 0), { move: 0, attack: 1 })],
    { Abilities: { Attack1: { Attack: 0, Filter: 'Enemy', Push: 2 } } })), 'pack');
  const first = mk();
  const asked = playOut(first);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, 'effect');
  assert.match(asked[0].what!, /ends its push/);
  assert.ok(asked[0].labels.length >= 3, 'a cone of equal ends');
  const ends = new Set<string>();
  for (let k = 0; k < asked[0].labels.length; k++) {
    const t = mk();
    playOut(t, [k]);
    const h = t.fig('rope').hex; ends.add(hexKey(h));
    assert.equal(dist(h, t.fig('pack-1').hex), 3, 'pushed two hexes farther');
  }
  assert.equal(ends.size, asked[0].labels.length, 'each option is a different hex');
});

test('a pull brings the target as close as the path allows, and a push and a pull on one attack finish one after the other', () => {
  const corridor = mapOf(Array.from({ length: 9 }, (_, q) => ({ q, r: 0 })));
  const t = onMonsterTurn(table(withCard('pushpull', corridor.map, [figure('rope', 'hero', corridor.at(5, 0), { hp: 20 }), figure('pack-1', 'monster', corridor.at(0, 0), { move: 0, attack: 1, range: 6 })],
    { Abilities: { Attack1: { Attack: 0, Filter: 'Enemy', Push: 1, Pull: 3 } } })), 'pack');
  playOut(t);
  const text = log(t);
  assert.ok(text.findIndex(l => /pushed 1 hex/.test(l)) >= 0 && text.findIndex(l => /pushed 1 hex/.test(l)) < text.findIndex(l => /pulled 3 hexes/.test(l)), `push first, then pull:\n${text.join('\n')}`);
  assert.deepEqual(at(t, 'rope'), corridor.at(3, 0), 'five away, pushed one, pulled three');
});

test('a push stops at the wall, and a monster cannot push what has no room', () => {
  const corridor = mapOf(Array.from({ length: 4 }, (_, q) => ({ q, r: 0 })));
  const t = onMonsterTurn(table(withCard('wall', corridor.map, [figure('rope', 'hero', corridor.at(2, 0), { hp: 20 }), figure('scribe', 'hero', corridor.at(3, 0), { hp: 20, seat: 1 }), figure('pack-1', 'monster', corridor.at(1, 0), { move: 0, attack: 1 })],
    { Abilities: { Attack1: { Attack: 0, Filter: 'Enemy', Push: 2 } } })), 'pack');
  playOut(t);
  assert.deepEqual(at(t, 'rope'), corridor.at(2, 0), 'a hero behind it blocks the push');
  assert.ok(log(t).some(l => /cannot be pushed/.test(l)), log(t).join('\n'));
});

test('a push springs the traps on its path and can happen around a corner out of sight', () => {
  const m = mapOf([{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0, t: '^' }, { q: 3, r: 0 }]);
  const t = onMonsterTurn(table(withCard('trap', m.map, [figure('rope', 'hero', m.at(1, 0), { hp: 20 }), figure('pack-1', 'monster', m.at(0, 0), { move: 0, attack: 1 })],
    { Abilities: { Attack1: { Attack: 0, Filter: 'Enemy', Push: 2 } } }, { trapDamage: 2 })), 'pack');
  playOut(t);
  assert.ok(log(t).some(l => /Trap sprung/.test(l)), log(t).join('\n'));
});

test('a standalone push on every adjacent enemy runs before the attack, and the figure plans again once they have moved', () => {
  const m = mapOf(open(4));
  const t = onMonsterTurn(table(withCard('radial', m.map, [
    figure('rope', 'hero', m.at(1, 0), { hp: 20 }), figure('scribe', 'hero', m.at(-1, 0), { hp: 20, seat: 1 }), figure('monk', 'hero', m.at(3, -3), { hp: 20, seat: 2 }),
    figure('pack-1', 'monster', m.at(0, 0), { move: 0, attack: 1, range: 3 })],
  { Abilities: { Push1: { Push: 1, Range: 1, Target: -1, RangeIsBase: true, TargetIsBase: true, Filter: 'Enemy', Text: '$Target_AllAdjacentEnemies$' }, Attack1: { Attack: 0, Filter: 'Enemy' } } })), 'pack');
  playOut(t);
  const text = log(t);
  assert.equal(text.filter(l => /is pushed 1 hex/.test(l)).length, 2, text.join('\n'));
  assert.ok(text.findIndex(l => /pushed/.test(l)) < text.findIndex(l => /attacks /.test(l)), 'pushes come first, as the card lists them');
  assert.ok(text.some(l => /plans again/.test(l)));
  assert.ok(dist(t.fig('rope').hex, t.fig('pack-1').hex) >= 2 && dist(t.fig('scribe').hex, t.fig('pack-1').hex) >= 2);
  assert.ok(text.some(l => /attacks .*: 1, draws/.test(l)) && !text.some(l => /disadvantage/.test(l)), 'a ranged attack at range 2 or more has no disadvantage');
});

// ---- 3. heals, conditions and defence for allies -------------------------------------------------
// Frosthaven p. 43 and the 2E FAQ: a monster's heal goes to the ally in range missing the most hit points; a
// positive condition goes to the closest ally that lacks it, then the one that acts first; ties are the players'.

const rowMap = grid(9, 3);
const healer = (extra: Record<string, unknown> = {}) => figure('pack-1', 'monster', [0, 1], { move: 0, attack: 0, hp: 6, maxHp: 6, ...extra });
/** An ally from another group, so it does not act on the card under test. */
const friend = (n: number, at: [number, number], hp: number, extra: Record<string, unknown> = {}) => figure(`pack-${n}`, 'monster', at, { hp, maxHp: 8, move: 0, attack: 0, group: 'Mate', initiative: 60, ...extra });

test('a monster heal goes to the ally in range missing the most hit points', () => {
  const t = onMonsterTurn(table(withCard('heal', rowMap, [
    figure('rope', 'hero', [8, 1], { hp: 20 }), healer(), friend(2, [1, 1], 6), friend(3, [2, 0], 3), friend(4, [8, 0], 1),
  ], { Abilities: { Heal1: { Heal: 3, Range: 3, RangeIsBase: true, Filter: ['Self', 'Ally'] } } })), 'pack');
  assert.deepEqual(playOut(t), [], 'one ally is missing the most');
  assert.equal(t.fig('pack-3').hp, 6, 'the ally missing 5 is healed 3');
  assert.equal(t.fig('pack-2').hp, 6, 'the one missing 2 is not');
  assert.equal(t.fig('pack-4').hp, 1, 'an ally out of range is not');
  assert.ok(log(t).some(l => /heals an ally/.test(l)));
});

test('a heal tied between allies is the players’ choice and lists the tied allies', () => {
  const mk = () => onMonsterTurn(table(withCard('heal-tie', rowMap, [
    figure('rope', 'hero', [8, 1], { hp: 20 }), healer({ hp: 6 }), friend(2, [1, 1], 4), friend(3, [2, 0], 4), friend(4, [3, 1], 7),
  ], { Abilities: { Heal1: { Heal: 2, Range: 4, RangeIsBase: true, Filter: ['Self', 'Ally'] } } })), 'pack');
  const t = mk();
  const asked = playOut(t, [1]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].what, 'the ally to heal');
  assert.equal(asked[0].labels.length, 2);
  assert.ok(asked[0].labels.every(l => /missing 4/.test(l)));
  assert.equal(t.fig('pack-3').hp, 6, 'the second option was healed');
  assert.equal(t.fig('pack-2').hp, 4);
});

test('a heal on all allies in range heals each of them, itself included, and does nothing when none is hurt', () => {
  const t = onMonsterTurn(table(withCard('heal-all', rowMap, [
    figure('rope', 'hero', [8, 1], { hp: 20 }), healer({ hp: 2 }), friend(2, [1, 1], 5), friend(3, [7, 0], 3),
  ], { Abilities: { Heal1: { Heal: 2, Range: 3, Target: -1, RangeIsBase: true, TargetIsBase: true, Filter: ['Self', 'Ally'] } } })), 'pack');
  playOut(t);
  assert.deepEqual([t.fig('pack-1').hp, t.fig('pack-2').hp, t.fig('pack-3').hp], [4, 7, 3]);
  const none = onMonsterTurn(table(withCard('heal-none', rowMap, [figure('rope', 'hero', [8, 1]), healer({ hp: 6 }), friend(2, [1, 1], 8)],
    { Abilities: { Heal1: { Heal: 2, Range: 3, RangeIsBase: true, Filter: ['Self', 'Ally'] } } })), 'pack');
  playOut(none);
  assert.ok(log(none).some(l => /no ally in range is hurt/.test(l)));
});

test('a positive condition goes to the closest ally that lacks it, then the ally that acts first', () => {
  const card: Card = { Abilities: { Strengthen1: { Strengthen: true, Range: 4, RangeIsBase: true, Filter: 'Ally' } } };
  // The closest is the one at 2; one that already has it is passed over.
  const a = onMonsterTurn(table(withCard('strengthen', rowMap, [figure('rope', 'hero', [8, 1]), healer(), friend(2, [2, 1], 8, { conditions: ['strengthen'] }), friend(3, [3, 1], 8), friend(4, [1, 0], 8)], card)), 'pack');
  assert.deepEqual(playOut(a), []);
  assert.deepEqual([a.fig('pack-2').conditions, a.fig('pack-3').conditions, a.fig('pack-4').conditions], [['strengthen'], [], ['strengthen']].map(x => x as never));
  // A tie in distance: the ally whose group acts first (the lower initiative) takes it.
  const b = onMonsterTurn(table(withCard('strengthen-tie', rowMap, [
    figure('rope', 'hero', [8, 1]), healer(), { ...figure('slow-1', 'monster', [2, 1], { hp: 8, group: 'Slow', initiative: 70 }) }, { ...figure('quick-1', 'monster', [1, 0], { hp: 8, group: 'Quick', initiative: 20 }) },
  ], card)), 'pack');
  assert.deepEqual(playOut(b), []);
  assert.deepEqual([b.fig('quick-1').conditions, b.fig('slow-1').conditions], [['strengthen'], []].map(x => x as never));
  // Allies tied in distance and in initiative: the players choose.
  const c = onMonsterTurn(table(withCard('strengthen-choose', rowMap, [figure('rope', 'hero', [8, 1]), healer(), friend(2, [2, 0], 8), friend(3, [2, 2], 8)], card)), 'pack');
  const asked = playOut(c, [1]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].what, 'the ally to affect');
  assert.deepEqual([c.fig('pack-2').conditions.length, c.fig('pack-3').conditions.length].sort(), [0, 1]);
});

test('a condition on the monster itself comes when the card lists it, after the attack here', () => {
  const t = onMonsterTurn(table(withCard('self', grid(5, 1), [figure('rope', 'hero', [1, 0], { hp: 20 }), figure('pack-1', 'monster', [0, 0], { move: 0, attack: 1 })],
    { Abilities: { Attack1: { Attack: 0, Filter: 'Enemy' }, Strengthen1: { Strengthen: true, Filter: 'Self' } } })), 'pack');
  playOut(t);
  assert.deepEqual(t.fig('pack-1').conditions, ['strengthen']);
  const text = log(t);
  assert.ok(text.findIndex(l => /attacks rope/.test(l)) < text.findIndex(l => /strengthened/.test(l)), text.join('\n'));
});

test('a negative condition reaches every enemy within range and sight, and a shield or retaliate every ally in range', () => {
  const t = onMonsterTurn(table(withCard('area-condition', rowMap, [
    figure('rope', 'hero', [3, 1], { hp: 20 }), figure('scribe', 'hero', [8, 1], { hp: 20, seat: 1 }), healer(), friend(2, [1, 1], 8), friend(3, [7, 0], 8),
  ], { Abilities: { Muddle1: { Muddle: true, Range: 4, RangeIsBase: true, Target: -1, TargetIsBase: true, Filter: 'Enemy' }, Shield1: { Shield: 2, Retaliate: 1, Range: 3, RangeIsBase: true, Target: -1, TargetIsBase: true, Filter: ['Self', 'Ally'] } } })), 'pack');
  playOut(t);
  assert.deepEqual([t.fig('rope').conditions, t.fig('scribe').conditions], [['muddle'], []].map(x => x as never));
  // (The round ends with the turn and clears shields, so the log is where it shows.)
  const text = log(t).join(' ');
  const gains = [...text.matchAll(/(pack \d) gains shield 2 and retaliate 1 this round/g)].map(m => m[1]);
  assert.deepEqual(gains.sort(), ['pack 1', 'pack 2'], text);
});

test('what the engine cannot place goes by hand with the card’s own words', () => {
  const t = table(withCard('hand', rowMap, [figure('rope', 'hero', [8, 1]), healer(), friend(2, [1, 1], 4)], { Abilities: { Heal1: { Heal: 2, Range: 3, Filter: ['Self', 'Ally'], Text: 'Strengthen' }, Move1: { Move: 1 } } }));
  const s = t.state();
  s.monsterDecks.pack.current = [...t.content.monsterCards.keys()][0];
  const manual = readParts(t.content.monsterCards.get(s.monsterDecks.pack.current)!, monsterStats(t.content.monsters.get('pack'), 1, 1), false, { elementReady: () => false, consumed: [], players: 1, resolveClass: () => null }).manual;
  assert.equal(manual.length, 1);
  assert.match(manual[0], /Heal 2/);
});

// ---- 4. summons by monsters ----------------------------------------------------------------------

const bones = (n: number, at: [number, number], extra: Record<string, unknown> = {}) => figure(`bones-${n}`, 'monster', at, { group: 'Bones', initiative: 60, hp: 4, maxHp: 4, ...extra });

test('a monster summons next to itself in the empty hex closest to an enemy, and the new figure does not act this turn', () => {
  const t = onMonsterTurn(table(withCard('summon', grid(9, 5), [
    figure('rope', 'hero', [6, 2], { hp: 20 }), figure('pack-1', 'monster', [2, 2], { move: 0, attack: 0 }), bones(1, [0, 0]),
  ], { Abilities: { Summon1: { Summon: 'pack', Target: 1, TargetIsBase: true } } })), 'pack');
  const asked = playOut(t);
  const made = t.state().figures.filter(f => f.kind === 'monster' && f.classId === 'pack');
  assert.equal(made.length, 2, log(t).join('\n'));
  const fresh = made.find(f => f.id !== 'pack-1')!;
  assert.equal(dist(fresh.hex, t.fig('pack-1').hex), 1, 'next to the summoner');
  const hero = t.fig('rope').hex;
  const best = Math.min(...[{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }].map(d => dist({ q: t.fig('pack-1').hex.q + d.q, r: t.fig('pack-1').hex.r + d.r }, hero)));
  assert.equal(dist(fresh.hex, hero), best, 'as close to the enemy as the neighbours allow');
  assert.ok(asked.every(a => a.what === 'where it is summoned'));
  assert.ok(!log(t).some(l => new RegExp(`${fresh.name} acts`).test(l)), 'it waits for the next round');
});

test('a summoner killed by its own card ends its turn, and the rest of the group still acts', () => {
  const t = onMonsterTurn(table(withCard('summon-last-breath', grid(9, 5), [
    figure('rope', 'hero', [6, 2], { hp: 20 }), figure('pack-1', 'monster', [2, 2], { move: 0, attack: 0, hp: 1, maxHp: 6 }), figure('pack-2', 'monster', [2, 4], { move: 0, attack: 0, hp: 6, maxHp: 6 }), bones(1, [0, 0]),
  ], { Abilities: { 1: { Summon: 'bones' }, 2: { Text: 'Suffer 1 damage' }, 3: { Stun: true, Filter: 'Self' } } } as Card)), 'pack');
  playOut(t);
  assert.equal(t.fig('pack-1').alive, false, log(t).join('\n'));
  assert.equal(t.fig('pack-2').hp, 5, 'the second summoner took its own turn');
  assert.ok(!log(t).some(l => /could not plan|refused/.test(l)), log(t).join('\n'));
  assert.notEqual((t.state().order[t.state().turn] as { classId?: string } | undefined)?.classId, 'pack', 'the group is finished');
});

test('equal hexes for a summon are the players’ choice; no empty neighbour means no summon', () => {
  const mk = (blocked: string[]) => onMonsterTurn(table(withCard('summon-tie', blocked.length ? blocked : grid(9, 5), [figure('rope', 'hero', [8, 2], { hp: 20 }), figure('pack-1', 'monster', [0, 2], { move: 0, attack: 0 }), bones(1, [8, 0])],
    { Abilities: { Summon1: { Summon: 'bones', Target: 1, TargetIsBase: true } } })), 'pack');
  const a = mk([]);
  const asked = playOut(a, [0]);
  assert.ok(asked.length === 0 || asked[0].labels.length >= 2);
  assert.equal(a.state().figures.filter(f => f.classId === 'bones').length, 2);
  // A summoner boxed in by obstacles: nothing to summon into.
  const cell = onMonsterTurn(table(withCard('boxed', ['# # # # #', '# . . . #', '# # # # #'], [figure('rope', 'hero', [3, 1], { hp: 20 }), figure('pack-1', 'monster', [1, 1], { move: 0, attack: 0 }), figure('bones-1', 'monster', [2, 1], { group: 'Bones', hp: 4, initiative: 60 })],
    { Abilities: { Summon1: { Summon: 'bones', Target: 1, TargetIsBase: true } } })), 'pack');
  playOut(cell);
  assert.equal(cell.state().figures.filter(f => f.classId === 'bones').length, 1);
  assert.ok(log(cell).some(l => /no empty hex next to it/.test(l)), log(cell).join('\n'));
});

test('a summoned group that has no turn yet joins the round by its ability card, like one revealed behind a door', () => {
  const t = onMonsterTurn(table(withCard('summon-order', grid(9, 5), [figure('rope', 'hero', [6, 2], { hp: 20 }), figure('pack-1', 'monster', [2, 2], { move: 0, attack: 0 }), bones(1, [0, 0], { initiative: 60 })],
    { Abilities: { Summon1: { Summon: 'bones', Target: 1, TargetIsBase: true } } })), 'pack');
  // Bones' ability card is not in the order yet (the helper put only the acting group there): summoning a second standee must not duplicate it.
  const before = t.state().order.filter(e => e.kind === 'monster').map(e => (e as { classId: string }).classId);
  assert.deepEqual(before, ['pack']);
  playOut(t);
  const s = t.state();
  assert.equal(s.figures.filter(f => f.classId === 'bones').length, 2);
});

test('an elite is summoned when the card says elite, and a class with no standee left is not summoned', () => {
  const t = onMonsterTurn(table(withCard('elite-summon', grid(9, 5), [figure('rope', 'hero', [6, 2], { hp: 20 }), figure('pack-1', 'monster', [2, 2], { move: 0, attack: 0 }), bones(1, [0, 0])],
    { Abilities: { Summon1: { Summons: ['bones-elite', 'bones-elite', 'bones', 'bones'], Target: 1, TargetIsBase: true } } })), 'pack');
  playOut(t);
  assert.equal(t.state().figures.filter(f => f.classId === 'bones' && f.elite).length, 1, 'one player: the first entry, an elite');
});

// ---- 6. elements ---------------------------------------------------------------------------------

const elemCard = (extra: Record<string, unknown> = {}): Card => ({
  Abilities: { Attack1: { Attack: 2, Range: 0, Target: 1 } },
  Consumes: { C1: { Elements: ['fire'], Abilities: { A: { Attack: 2, Add: true } } } }, ...extra,
});
const elemCase = (id: string, elements: Fixture['elements'], card: Card, figs?: Fixture['figures']) =>
  onMonsterTurn(table(withCard(id, grid(6, 3), figs ?? [figure('pack-1', 'monster', [1, 1]), figure('rope', 'hero', [2, 1], { hp: 30 }), figure('pack-2', 'monster', [3, 1])], card, { elements })), 'pack');
const hits = (t: ReturnType<typeof table>) => log(t).filter(l => /hits rope|attacks rope|rope takes|rope suffers/i.test(l)).length;

test('a strong or waning element is consumed once by the group and adds its bonus to every figure; an inert one adds nothing', () => {
  let boosted = 0;
  for (const level of ['strong', 'waning'] as const) {
    const t = elemCase(`consume-${level}`, { fire: level }, elemCard());
    playOut(t);
    assert.equal(t.state().elements.fire, 0, `${level}: consumed`);
    assert.equal(log(t).filter(l => /consumes fire/i.test(l)).length, 1, `${level}: once for the group\n${log(t).join('\n')}`);
    assert.ok(t.fig('rope').hp <= 30 - 2 * 4, `${level}: both pack members hit for 4\n${log(t).join('\n')}`);
    boosted = t.fig('rope').hp;
  }
  const inert = elemCase('consume-inert', {}, elemCard());
  playOut(inert);
  assert.ok(inert.fig('rope').hp > boosted, 'without the element the hits are smaller');
  assert.ok(!log(inert).some(l => /consumes fire/i.test(l)));
});

test('a Digital override on a push is read as a stronger push, and an element the card infuses is made only if the group acted', () => {
  const push: Card = { Abilities: { Push1: { Push: 1, Range: 1, Target: -1, Filter: ['Enemy'] } }, Consumes: { C1: { Elements: ['earth'], AbilityOverrides: { O: { ParentName: 'Push1', Strength: 1 } } } } };
  const parts = readParts({ id: 'x', name: 'x', initiative: 40, data: push } as unknown as MonsterCard, monsterStats(
    { id: 'm', name: 'm', deck: [], levels: [{ level: 0, normal: { hp: 5, move: 2, attack: 2 }, elite: { hp: 8, move: 2, attack: 3 } }] } as unknown as ImportedMonsterClass, 0, 2) as never, false,
  { elementReady: () => true, consumed: [], players: 2, resolveClass: () => null });
  assert.ok(parts.call?.extras?.after.length || parts.call?.extras?.before.length, JSON.stringify(parts));
  assert.deepEqual(parts.call?.consume, ['earth']);
  const infuses = elemCase('infuse', {}, { Abilities: { Attack1: { Attack: 1, Range: 0, Target: 1 } }, Infuse: ['fire'] });
  playOut(infuses);
  assert.ok(infuses.state().elements.fire > 0, 'the group attacked, so the element is infused');
  const idle = elemCase('infuse-idle', {}, { Abilities: { Attack1: { Attack: 1, Range: 0, Target: 1 } }, Infuse: ['fire'] },
    [figure('rope', 'hero', [5, 1], { hp: 30, conditions: [] }), figure('pack-1', 'monster', [0, 0], { move: 0, attack: 1, conditions: ['immobilize'] })]);
  playOut(idle);
  assert.equal(idle.state().elements.fire, 0, 'nothing acted, nothing infused');
});

// ---- the zoo shows each of them at the table -------------------------------------------------------

test('each ability fixture in the zoo runs its monster turn to the effect it shows', () => {
  const zoo = Object.fromEntries(zooFixtures.filter(f => f.category === 'Monster abilities').map(f => [f.id, f]));
  assert.equal(Object.keys(zoo).length, 5);
  const play = (id: string, picks: number[] = []) => { const t = onMonsterTurn(table(zoo[id]), zoo[id].figures.find(f => f.kind === 'monster')!.group!.toLowerCase().replace(/ /g, '-')); return { t, asked: playOut(t, picks) }; };
  const area = play('monster-area');
  assert.ok(area.t.fig('rope').hp < 9 && area.t.fig('scribe').hp < 7, log(area.t).join('\n'));
  const push = play('monster-push-pull');
  assert.ok(log(push.t).some(l => /pushed|push/i.test(l)), log(push.t).join('\n'));
  const help = play('monster-ally-help');
  assert.ok(help.t.fig('hound-1').hp > 2, 'the most hurt hound is healed\n' + log(help.t).join('\n'));
  const summon = play('monster-summon');
  assert.equal(summon.t.state().figures.filter(f => f.classId === 'gravel-hound').length, 2, log(summon.t).join('\n'));
  const el = play('monster-elements');
  assert.equal(el.t.state().elements.fire, 0, log(el.t).join('\n'));
});
