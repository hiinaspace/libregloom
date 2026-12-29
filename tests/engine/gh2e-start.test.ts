// GH2E scenarios 1 and 2 on authored maps, and the new-campaign start that leads to them. Needs the private GH2E import
// (npm run import-ghs -- --edition gh2e) and the authored layouts; skips cleanly without them.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { step } from '../../src/campaign/state';
import { checkRoute, drawTo, endProblem } from '../../src/engine/draw-path';
import { boardOf, reachable, revealed } from '../../src/engine/geometry';
import { hexKey } from '../../src/hex';
import { newCampaignKind, newCampaignState, recruitDefaults, withUnlocks } from '../../src/camp/new-campaign';
import { outcomeResult } from '../../src/camp/result';
import type { Hex } from '../../src/hex';
import { autoplay } from '../../tools/lib/autoplay';
import { GH2E_DIR, STARTERS, gh2eRules, hasAuthoredMaps, openTable, recruited } from './gh2e-helpers';

const skip = hasAuthoredMaps() ? false : 'no private GH2E import with authored maps';
const scenario = (id: string) => JSON.parse(readFileSync(join(GH2E_DIR, `scenarios/${id}.json`), 'utf8')) as {
  layout: string; rooms: { id: string; tiles: Hex[] }[]; monsters: { classId: string; hex: Hex; room: string; byPartySize: (string | null)[] }[];
  props: { kind: string; hex: Hex; room: string; section?: string; treasure?: string }[]; starts: Hex[]; winObjectives: string[]; notes: string[]; unlocks: string[];
};
const key = (h: Hex) => `${h.q},${h.r}`;
const neighbours = (h: Hex): Hex[] => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].map(([q, r]) => ({ q: h.q + q, r: h.r + r }));

/** Every floor hex of the scenario can be reached from the first start hex through floor. */
function connected(floor: Hex[], from: Hex) {
  const all = new Set(floor.map(key)); const seen = new Set([key(from)]); const todo = [from];
  while (todo.length) for (const n of neighbours(todo.pop()!)) if (all.has(key(n)) && !seen.has(key(n))) { seen.add(key(n)); todo.push(n); }
  return seen.size === all.size;
}

const ghs = join(homedir(), '.cache/libregloom/src/ghs/data/gh2e');
const sectionsOf = (id: string) => (JSON.parse(readFileSync(join(ghs, `scenarios/${id.padStart(3, '0')}.json`), 'utf8')) as { rooms: unknown[] }) && [...readdirSync(join(ghs, 'sections'))]
  .map(f => JSON.parse(readFileSync(join(ghs, 'sections', f), 'utf8')) as { index: string; parent?: string; rooms?: { treasures?: number[] }[] })
  .filter(x => x.parent === id && x.rooms?.length);

for (const id of ['1', '2']) {
  test(`scenario ${id} uses the authored book map`, { skip }, () => {
    const s = scenario(id);
    assert.equal(s.layout, 'book');
    const floor = s.rooms.flatMap(r => r.tiles);
    assert.ok(s.rooms.length >= 3 && s.rooms.every(r => new Set(r.tiles.map(key)).size >= 10), 'rooms with real floors, not placeholders');
    assert.ok(s.starts.length >= 4 && s.starts.every(h => floor.some(f => key(f) === key(h))), 'starts on the floor');
    assert.ok(s.monsters.every(m => floor.some(f => key(f) === key(m.hex))), 'monsters on the floor');
    assert.ok(connected(floor, s.starts[0]), 'the map is one connected floor');
    const doors = s.props.filter(p => p.kind === 'door');
    assert.equal(doors.length, s.rooms.length - 1);
    assert.ok(doors.every(d => d.section), 'each door reads its section');
    assert.deepEqual(s.winObjectives, ['Kill all enemies']);
    assert.match(s.notes.join(' '), /read section/);
  });
  test(`scenario ${id} puts each numbered chest and its coins on the floor`, { skip: skip || (existsSync(ghs) ? false : 'no Secretariat clone') }, () => {
    const s = scenario(id);
    const wanted = sectionsOf(id).flatMap(x => (x.rooms ?? []).flatMap(r => r.treasures ?? [])).map(String).sort();
    assert.deepEqual(s.props.filter(p => p.kind === 'chest').map(p => p.treasure).sort(), wanted);
  });
}

// Party-size placements against Secretariat's scenario and section data (the clone the importer reads).
const expected = (files: string[], n: number) => {
  const out = new Map<string, number>();
  for (const f of files) for (const room of JSON.parse(readFileSync(join(ghs, f), 'utf8')).rooms as { monster?: Record<string, string>[] }[]) {
    for (const m of room.monster ?? []) { const t = m.type ?? m[`player${n}`]; if (t) out.set(`${m.name}:${t}`, (out.get(`${m.name}:${t}`) ?? 0) + 1); }
  }
  return out;
};
const deviationFile = join(homedir(), '.cache/libregloom/book-maps/gh2e/deviations.json');
const deviations: Record<string, Record<string, number>> = existsSync(deviationFile) ? JSON.parse(readFileSync(deviationFile, 'utf8')) : {};
const placed = (id: string, n: number) => {
  const out = new Map<string, number>();
  for (const m of scenario(id).monsters) { const t = m.byPartySize[n - 1]; if (t) out.set(`${m.classId}:${t}`, (out.get(`${m.classId}:${t}`) ?? 0) + 1); }
  return out;
};
for (const [id, files] of [['1', ['scenarios/001.json', 'sections/11-1.json', 'sections/43-2.json']], ['2', ['scenarios/002.json', 'sections/16-1.json', 'sections/18-2.json']]] as const) {
  for (const n of [2, 3, 4]) {
    test(`scenario ${id} places the book's monsters for ${n} characters`, { skip: skip || (existsSync(ghs) ? false : 'no Secretariat clone') }, () => {
      const want = expected([...files], n); const have = placed(id, n);
      // Where the printed book differs from Secretariat's data, the authored map follows the book; the private list says where.
      for (const [k, v] of Object.entries(deviations[`${id}/${n}`] ?? {})) want.set(k, (want.get(k) ?? 0) + v);
      assert.deepEqual([...have].sort(), [...want].sort());
    });
  }
}

test('scenario 1 plays: each door reveals its room, and killing everything wins', { skip }, async () => {
  const t = await openTable('1', STARTERS.slice(0, 3));
  const before = t.now();
  assert.equal(before.revealed.length, 1);
  assert.equal(before.level, 1);
  const alive = () => t.now().figures.filter(f => f.kind === 'monster' && f.alive);
  const first = alive().length;
  for (let i = 2; i <= scenario('1').rooms.length; i++) {
    const door = t.now().props.find(p => p.kind === 'door' && !p.open)!;
    assert.ok(door, 'a closed door');
    t.act({ type: 'door', prop: door.id });
    assert.equal(t.now().revealed.length, i);
    assert.ok(alive().length >= first, 'the opened room brings its monsters');
  }
  assert.equal(t.now().result, null, 'not won while enemies stand');
  for (const f of alive()) t.act({ type: 'gm', edit: { kind: 'remove', figure: f.id } });
  assert.equal(t.now().result, 'won');
});

test('a new GH2E campaign starts empty with scenario 1 open and makes level-1 characters', { skip }, async () => {
  const rules = await gh2eRules();
  const kind = newCampaignKind('gh2e')!;
  const fresh = newCampaignState(rules, kind);
  assert.deepEqual(fresh.members, []);
  assert.deepEqual(fresh.scenarios, { '1': 'available' });
  const { state } = recruited(rules, STARTERS);
  assert.equal(state.members.length, 4);
  for (const m of state.members) {
    const cls = rules.classes.get(m.classId)!;
    assert.equal(m.level, 1); assert.equal(m.gold, 25); assert.equal(m.xp, 0); assert.deepEqual(m.items, []);
    assert.equal(m.hand.length, cls.handSize);
    assert.ok(m.ownedCards.length >= cls.handSize);
    assert.ok(rules.classPerks(m.classId).length > 0, 'a perk sheet');
  }
  assert.throws(() => recruitDefaults(fresh, rules, { type: 'recruit', name: 'X', classId: 'fh:drifter' }, kind), /starting classes/);
});

test('winning scenario 1 opens what it unlocks and pays its rewards to each character', { skip }, async () => {
  const rules = await gh2eRules();
  const { history, state } = recruited(rules, STARTERS.slice(0, 3));
  const ids = state.members.map(m => m.id);
  const out = { scenario: '1', title: 'Bandit Camp', success: true, level: 1, heroes: ids.map((_, i) => ({ name: `h${i}`, xp: 4, coins: 3, treasures: [] as string[] })) };
  const built = outcomeResult(out, ids);
  const record = withUnlocks(built.record, rules);
  const book = JSON.parse(readFileSync(join(GH2E_DIR, 'scenarios/1.json'), 'utf8')) as { unlocks: string[]; rewards: { gold?: number } };
  assert.ok(book.unlocks.length > 0);
  assert.deepEqual(record.unlock, book.unlocks);
  const next = step(history, { id: 'win', seat: 0, revision: history.length - 1, action: record }, rules).state;
  assert.equal(next.scenarios['1'], 'completed');
  for (const id of book.unlocks) assert.equal(next.scenarios[id], 'available');
  for (const m of next.members) assert.equal(m.gold, 25 + 3 + (book.rewards.gold ?? 0));
});

for (const n of [2, 3]) {
  test(`a headless run of scenario 1 with ${n} characters reaches a result`, { skip }, async () => {
    const t = await openTable('1', STARTERS.slice(0, n), 3);
    const out = autoplay(t);
    assert.equal(out.stuck, null);
    assert.ok(out.result === 'won' || out.result === 'lost', 'the table reached a result');
    assert.ok(out.commands > 20);
  });
}

/** The alpha's report was on scenario 1's map, from a position since lost (#7), so every position is tried. */
for (const id of ['1', '2']) {
  test(`scenario ${id}: from every hex, every jump landing offered can also be drawn, with the doors open and shut`, { skip }, async () => {
    const t = await openTable(id, STARTERS);
    const whole = boardOf(t.content, t.now());
    let landings = 0;
    for (const open of [false, true]) {
      const board = { ...whole, revealed: open ? t.content.scenario.rooms.map(r => r.id) : whole.revealed, tiles: whole.tiles.map(x => (open && x.door ? { ...x, door: 'open' as const } : x)) };
      const others = board.figures.filter(f => f.kind !== 'hero');
      for (const from of board.tiles.filter(x => revealed(board, x) && x.terrain !== 'obstacle' && !x.door && !others.some(f => hexKey(f.hex) === hexKey(x)))) {
        const me = { id: 'me', name: 'me', kind: 'hero', hex: { q: from.q, r: from.r }, conditions: [], hp: 10 };
        const here = { ...board, figures: [...others, me] };
        for (const budget of [2, 3, 4, 5]) {
          const rules = { mode: 'jump' as const, budget };
          for (const { path } of reachable(here, 'me', budget, 'jump').values()) {
            const to = path.at(-1)!;
            if (path.length < 2 || here.figures.some(f => hexKey(f.hex) === hexKey(to)) || here.tiles.find(x => hexKey(x) === hexKey(to))!.terrain === 'obstacle') continue;
            const drawn = drawTo(here, 'me', rules, [me.hex], to);
            assert.equal(drawn.why ?? endProblem(here, 'me', rules, checkRoute(here, 'me', rules, drawn.route)), null, `${key(from)} to ${key(to)}, move ${budget}, doors ${open ? 'open' : 'shut'}`);
            landings++;
          }
        }
      }
    }
    assert.ok(landings > 1000, `${landings} landings`);
  });
}
