// Every zoo fixture loads into the play engine and keeps its invariants, and
// each fixture's rule helper preview runs without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hexKey } from '../../src/hex';
import { allZoo, zooDeck, zooFixtures } from '../../src/content/zoo';
import { offsetToHex, parseMap } from '../../src/engine/fixture';
import { area, boardOf, forced, lineOfSight, previewFocus, reachable, turnOrder } from '../../src/engine/geometry';
import { fixtureContent, toFixture } from '../../src/engine/table';
import { bundledFixture } from '../../src/content/zoo';
import { table } from './helpers';

test('every zoo fixture loads into the play engine with its invariants', () => {
  assert.ok(zooFixtures.length >= 15);
  assert.equal(new Set(allZoo().map(f => f.id)).size, allZoo().length);
  for (const f of allZoo()) {
    const t = table(f);
    const s = t.state();
    const floor = new Set(t.content.scenario.rooms.flatMap(r => r.tiles.map(hexKey)));
    assert.ok(f.look.length > 20, f.id);
    assert.equal(s.figures.length, f.figures.length, `${f.id}: every figure is on the table`);
    assert.equal(new Set(s.figures.map(x => x.id)).size, s.figures.length, `${f.id}: unique ids`);
    for (const spec of f.figures) {
      const x = t.fig(spec.id);
      assert.deepEqual(x.hex, offsetToHex(...spec.at), `${f.id}/${spec.id} position`);
      assert.equal(x.hp, spec.hp, `${f.id}/${spec.id} hp`);
      assert.deepEqual(x.conditions, spec.conditions ?? [], `${f.id}/${spec.id} conditions`);
      assert.ok(floor.has(hexKey(x.hex)), `${f.id}/${spec.id} stands on floor`);
    }
    const alive = s.figures.filter(x => x.alive).map(x => hexKey(x.hex));
    assert.equal(new Set(alive).size, alive.length, `${f.id}: one figure per hex`);
    for (const h of s.heroes) {
      const cards = [...h.hand, ...h.discard, ...h.lost, ...h.active];
      assert.equal(new Set(cards).size, cards.length, `${f.id}/${h.id}: a card is in one zone`);
      assert.ok(cards.every(c => t.content.cards.has(c)), `${f.id}/${h.id}: known cards`);
    }
    assert.equal(s.event, `Loaded ${f.title}.`);
    // Every seat gets a view, and the view hides other seats' hands.
    for (let seat = 0; seat < s.players; seat++) {
      const v = t.rules.view(t.history, seat);
      assert.equal(v.figures.length, s.figures.filter(x => x.alive && (x.kind !== 'monster' || s.revealed.includes(x.room))).length);
      assert.ok(v.heroes.every(h => h.seat === seat || h.hand === null), `${f.id}: hands are private`);
    }
    // Saving the table writes a fixture that loads back to the same board.
    const again = fixtureContent(toFixture(t.content, s, f.id, f.title, zooDeck), zooDeck).fixture!.initial(1);
    assert.deepEqual(again.figures.map(x => [x.id, x.hex, x.hp, x.conditions]), s.figures.map(x => [x.id, x.hex, x.hp, x.conditions]), `${f.id} round-trips`);
    assert.equal(again.props.filter(p => p.kind !== 'loot').length, s.props.filter(p => p.kind !== 'loot').length, `${f.id} terrain round-trips`);
  }
  const dense = table('dense-p90');
  assert.equal(dense.content.fixture!.tiles.length, 200);
  assert.ok(dense.state().figures.filter(f => f.kind === 'monster').length >= 24);
  assert.throws(() => parseMap(['. . x']));
});

test('each fixture with a focus previews headlessly', () => {
  let count = 0;
  for (const f of allZoo()) {
    if (!f.focus?.tool) continue;
    const t = table(f);
    const p = previewFocus(t.content, t.state(), f.focus);
    assert.ok(p, `${f.id} previews`);
    if (p!.tool === 'move' || p!.tool === 'jump' || p!.tool === 'fly' || p!.tool === 'push' || p!.tool === 'pull') {
      // The immobilized crawler has nowhere to go; everything else has somewhere.
      if (f.id === 'stun-disarm-immobilize') assert.equal(p!.options.length, 0);
      else assert.ok(p!.options.length > 0, `${f.id} has destinations`);
    }
    if (p!.tool === 'attack') assert.ok(p!.targets.length > 0, `${f.id} has targets`);
    if (p!.tool === 'aoe') assert.ok(p!.targets.length > 0, `${f.id} hits something`);
    if (p!.tool === 'measure') assert.ok(p!.sights.some(x => x.sight) && p!.sights.some(x => !x.sight), `${f.id} has clear and blocked sight`);
    count++;
  }
  assert.ok(count >= 12);
});

test('push into a trap: a forced path through the trap springs it and is logged as one ruling', () => {
  const t = table('push-into-trap');
  const p = previewFocus(t.content, t.state(), t.fixture.focus!);
  assert.equal(p?.tool, 'push');
  const route = p!.tool === 'push' ? p!.options.find(o => o.notes.some(n => /trap/.test(n))) : undefined;
  assert.ok(route, 'a push path crosses the trap');
  const before = t.fig('hound-1').hp;
  const s = t.act({ type: 'move', figure: 'hound-1', hex: route!.hex, forced: 'push', path: route!.path, by: 'rope', amount: 2, reason: 'Shoulder Check push 2' });
  assert.doesNotMatch(s.event!, /Off the rules/);
  assert.equal(t.fig('hound-1').hp, Math.max(0, before - 3));
  assert.match(s.event!, /pushed 2 hexes .*ruling by seat 1: Shoulder Check push 2.*Trap sprung/);
  assert.ok(s.props.filter(x => x.kind === 'trap').every(x => x.gone));
});

test('rule helpers: jump reaches farther than walking, sight, area rotation, ties', () => {
  const jump = table('jump-over-obstacles');
  const b = boardOf(jump.content, jump.state());
  assert.ok(reachable(b, 'rope', 3, 'jump').size > reachable(b, 'rope', 3, 'move').size);
  const pull = table('pull-around-obstacle');
  assert.ok(forced(boardOf(pull.content, pull.state()), 'crawler-1', pull.fig('rope').hex, 2, 'pull').size > 0);
  const los = table('line-of-sight');
  const lb = boardOf(los.content, los.state());
  const sight = los.state().figures.filter(f => f.kind === 'monster').map(f => lineOfSight(lb, los.fig('scribe').hex, f.hex).clear);
  assert.ok(sight.includes(true) && sight.includes(false));
  assert.equal(area({ hexes: [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 2, r: -1 }], melee: true }, { q: 0, r: 0 }, { q: 0, r: 0 }, 0).length, 3);
  assert.deepEqual(area({ hexes: [{ q: 1, r: 0 }], melee: true }, { q: 0, r: 0 }, { q: 0, r: 0 }, 3), [{ q: -1, r: 0 }]);
  const ties = table('initiative-ties');
  assert.ok(turnOrder(boardOf(ties.content, ties.state())).some(e => e.tie));
});

test('forced movement checks its path; an off-rules path needs a reason and is logged as a ruling', () => {
  const t = table('push-into-trap');
  const hound = t.fig('hound-1').hex;
  const far = { q: hound.q + 3, r: hound.r };
  // A teleport dressed as a push: one step of three hexes.
  assert.throws(() => t.act({ type: 'move', figure: 'hound-1', hex: far, forced: 'push', by: 'rope', amount: 2, path: [hound, far] }), /not next to.*Give a reason/);
  // Too long, and toward the pusher.
  const step = (h: { q: number; r: number }, dq: number, dr: number) => ({ q: h.q + dq, r: h.r + dr });
  const a = step(hound, 1, 0); const b = step(a, 1, 0); const c = step(b, 1, 0);
  assert.throws(() => t.act({ type: 'move', figure: 'hound-1', hex: c, forced: 'push', by: 'rope', amount: 2, path: [hound, a, b, c] }), /more than push 2/);
  assert.throws(() => t.act({ type: 'move', figure: 'hound-1', hex: a, forced: 'pull', by: 'rope', amount: 2, path: [hound, a] }), /not closer to Ropewright/);
  assert.throws(() => t.act({ type: 'move', figure: 'hound-1', hex: a, forced: 'push', amount: 2, path: [hound, a] }), /no source figure/);
  // With a reason any seat may rule it anyway; the log says why it was off the rules.
  const s = t.act({ type: 'move', figure: 'hound-1', hex: far, forced: 'push', by: 'rope', amount: 2, path: [hound, far], reason: 'the table agreed' }, 2);
  assert.deepEqual(t.fig('hound-1').hex, far);
  assert.match(s.event!, /Off the rules: .*not next to.*\(ruling by seat 3: the table agreed\)/);
});

test('coin stacks keep their count through save and reload', () => {
  const t = table('loot');
  t.act({ type: 'gm', edit: { kind: 'coins', hex: { q: 2, r: 2 }, coins: 3 } });
  const saved = toFixture(t.content, t.state(), 'stack', 'Stack', zooDeck);
  assert.ok(saved.map.some(row => row.split(' ').includes('$3')));
  const again = fixtureContent(saved, zooDeck).fixture!.initial(1);
  const coins = (s: typeof again) => s.props.filter(p => p.kind === 'loot' && !p.gone && p.hex.q === 2 && p.hex.r === 2).reduce((n, p) => n + (p.value ?? 1), 0);
  assert.equal(coins(again), 3);
  assert.deepEqual(parseMap(['$2 . A$12']).map(x => x.loot), [2, undefined, 12]);
  assert.throws(() => parseMap(['#2']));
});

test('an unqualified fixture name resolves to the zoo', () => {
  assert.equal(bundledFixture('push-into-trap')?.id, 'push-into-trap');
  assert.equal(bundledFixture('zoo/push-into-trap')?.id, 'push-into-trap');
  assert.equal(bundledFixture('salt-vault')?.id, 'salt-vault');
  assert.equal(bundledFixture('no-such-fixture'), null);
});
