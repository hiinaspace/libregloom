// The state bench: every bundled state builds and is the moment it says it is, a saved moment replays to
// the same table, the fake network behaves as each mode promises, and flights record and merge cleanly.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import { bundledFixture, zooDeck } from '../../src/content/zoo';
import { fixtureTable } from '../../src/engine/table';
import { FAKE_HOST_ID, fakeNet } from '../../src/bench/fake-net';
import { FlightRecorder, RESULTS_SCHEMA, bundledFlights, unfinishedRun, validateFlight, validateResults, type Annotation } from '../../src/bench/flight';
import { summarize } from '../../src/bench/flight-summary';
import { benchId, importBenchFile, loadBenchState, removeBenchState, savedBenchStates } from '../../src/bench/store';
import { buildJournal, buildTableState, journalOf, momentOf, splitLeadIn, validateBenchState, type BenchState, type BenchTable } from '../../src/bench/state';
import { SESSION_GROUPS, TABLE_GROUPS, benchStates } from '../../src/bench/states';
import { ago } from '../../src/play/clock';
import type { Connect } from '../../src/link';
import type { PlayState } from '../../src/play/rules';
import { sleep as wait, useFakeClock } from './clock';

const tables = benchStates.filter((s): s is BenchTable => s.kind === 'table');
const digest = (history: PlayState[]) => createHash('sha256').update(JSON.stringify(history)).digest('hex').slice(0, 16);
class MemoryStore {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

// ---- states -----------------------------------------------------------------------------------------------------------

test('bundled states have unique ids, a theme from the lists and a one-line label', () => {
  const ids = benchStates.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of benchStates) {
    assert.doesNotThrow(() => validateBenchState(JSON.parse(JSON.stringify(s))), s.id);
    assert.ok((s.kind === 'table' ? TABLE_GROUPS : SESSION_GROUPS).includes(s.group as never), `${s.id}: unknown theme ${s.group}`);
    assert.ok(s.label.length > 10 && s.label.length < 160 && !s.label.includes('\n'), `${s.id}: label`);
  }
});

/** What each table state must hold: the moment it names, read from the engine's own view. */
const moments: Record<string, (s: PlayState, v: ReturnType<ReturnType<typeof fixtureTable>['rules']['view']>) => void> = {
  'replay-attack-draws': (_s, v) => { assert.ok(v.log.length > 4); assert.ok(v.log.slice(1).every(e => typeof e.from === 'number')); assert.ok(v.lastDraw); },
  'replay-door-and-ruling': (s, v) => { assert.equal(v.log.at(-1)!.from, v.log.length - 2, 'the ruling replays from its checkpoint'); assert.ok(s.revealed.length > 0); assert.match(v.log.at(-1)!.text, /^GM commit/); },
  'replay-reset': (_s, v) => { assert.equal(v.log.length, 6); assert.ok(v.log.every(e => e.active)); },
  'cards-three-heroes': (s, v) => { assert.equal(s.phase, 'select'); assert.deepEqual(v.controls, ['rope', 'scribe', 'monk']); assert.ok(s.heroes.every(h => !h.plan)); },
  'half-played-move': (s, v) => { assert.equal(v.current?.kind, 'hero'); assert.equal(v.hero?.choice?.kind, 'move'); },
  'move-draw-path': (_s, v) => { const c = v.hero?.choice; assert.equal(c?.kind, 'move'); assert.ok(c.kind === 'move' && c.mode === 'walk' && c.value === 4); },
  'attack-targets': (_s, v) => { const c = v.hero?.choice; assert.equal(c?.kind, 'attack'); assert.ok(c.kind === 'attack' && c.targets.length >= 2 && c.count === 2); },
  'initiative-cards': (_s, v) => { assert.ok(v.order.some(o => o.kind === 'monster')); assert.ok(v.monsterClasses.every(m => m.card)); assert.ok(v.heroes.every(h => h.plan)); },
  'turn-cards-panel-hero': (_s, v) => { assert.ok(v.heroes.find(h => h.id === 'rope')!.plan && 'cards' in v.heroes.find(h => h.id === 'rope')!.plan!); },
  'turn-cards-panel-monster': (_s, v) => { assert.ok(v.monsterClasses[0].card); assert.ok(v.figures.some(f => f.id === 'hound-1')); },
  'committed-cards': (_s, v) => { assert.equal(v.current?.kind, 'hero'); assert.ok(v.heroes.find(h => h.id === 'rope')!.plan && 'cards' in v.heroes.find(h => h.id === 'rope')!.plan!); assert.equal(v.hero?.choice ?? null, null); },
  'card-faces': (_s, v) => { assert.equal(v.current?.kind, 'hero'); assert.equal(v.heroes.find(h => h.id === 'rope')!.used.length, 0); },
  'aoe-placement': (_s, v) => { const c = v.hero?.choice; assert.equal(c?.kind, 'attack'); assert.ok(c.kind === 'attack' && c.area); },
  'condition-tooltips': s => { assert.deepEqual(s.figures.find(f => f.id === 'rope')!.conditions.sort(), ['poison', 'wound']); assert.ok(s.figures.find(f => f.id === 'hound-1')!.conditions.includes('stun')); },
  'push-into-trap-death': (s, v) => { assert.equal(v.hero?.choice?.kind, 'force'); const hound = s.figures.find(f => f.id === 'hound-2')!; assert.ok(hound.alive && hound.hp <= 4, `hound hp ${hound.hp}`); },
  'exhausted-animation': s => assert.equal(s.heroes.find(h => h.id === 'scribe')!.exhausted, true),
  'gm-staged-batch': s => assert.ok(s.figures.some(f => f.id === 'hound-1' && f.alive)),
  'gm-draw-modifier': (_s, v) => assert.equal(v.hero?.choice?.kind, 'attack'),
  'gm-draw-ability': (s, v) => { assert.equal(s.phase, 'turns'); assert.ok(v.monsterClasses.some(c => c.pool?.length)); },
  'gm-draw-rest': s => { assert.equal(s.phase, 'select'); assert.ok(s.heroes.find(h => h.id === 'monk')!.discard.length >= 2); },
  'gm-drag': s => assert.ok(s.figures.some(f => f.kind === 'monster' && f.alive)),
  'push-choice': (_s, v) => assert.equal(v.hero?.choice?.kind, 'force'),
  'monster-tie': (_s, v) => { assert.equal(v.current?.kind, 'monster'); assert.equal(v.monsters.turn?.pending?.kind, 'destination'); },
  'monster-mid-turn': (s, v) => { assert.equal(s.monsterMode, 'step'); assert.ok(v.monsters.turn?.figure); },
  'resolve-by-hand': (_s, v) => assert.ok(v.monsters.turn?.manual?.length),
  'exhausted-hero': s => { assert.equal(s.round, 2); assert.equal(s.heroes.find(h => h.id === 'scribe')!.exhausted, true); },
  'long-rest': (s, v) => { assert.equal(v.current?.kind, 'hero'); const h = s.heroes.find(x => x.id === 'monk')!; assert.ok(h.plan && 'rest' in h.plan && !h.rested); },
  'door-reveal': s => assert.ok(s.revealed.includes('B')),
  'scenario-won': s => assert.equal(s.result, 'won'),
  'scenario-lost': s => assert.equal(s.result, 'lost'),
};

for (const state of tables) {
  test(`table state ${state.id} builds on the engine and is the moment it names`, () => {
    const built = buildTableState(state);
    const history = built.history;
    assert.ok(history.length > 1 || state.steps.length === 0);
    const { rules } = fixtureTable(built.fixture!, zooDeck);
    const check = moments[state.id];
    assert.ok(check, `no check written for ${state.id}`);
    check(history.at(-1)!, rules.view(history, 0));
    // The journal alone replays to the same table (what the page stores and boots from).
    assert.equal(digest(rules.replay(journalOf(state))), digest(history));
  });
}

test('a table state can be played on: the half-played move completes into an end of turn', () => {
  const b = buildTableState(tables.find(s => s.id === 'half-played-move')!);
  const { rules } = fixtureTable(b.fixture!, zooDeck);
  const choice = rules.view(b.history, 0).hero!.choice!;
  assert.equal(choice.kind, 'move');
  const hex = (choice as { hexes: { hex: { q: number; r: number } }[] }).hexes[0].hex;
  b.history.push(rules.apply(b.history, { id: 'p', revision: b.history.length - 1, seat: 0, action: { type: 'hero', step: { kind: 'move', hex } } }));
  assert.equal(rules.view(b.history, 0).hero?.choice?.kind === 'move', false);
});

test('a moment saved from a live table is the same format and replays to the same table', () => {
  const live = buildTableState(tables.find(s => s.id === 'monster-tie')!);
  const saved = momentOf(live.journal, { id: 'tie-again', title: 'Tie again', ui: { topView: true } });
  const roundTrip = validateBenchState(JSON.parse(JSON.stringify(saved))) as BenchTable;
  assert.equal(roundTrip.group, 'Saved');
  assert.ok(roundTrip.engine);
  assert.ok(roundTrip.steps.every(s => 'action' in s), 'a saved moment is raw commands');
  assert.equal(digest(buildTableState(roundTrip).history), digest(live.history));
  assert.equal(roundTrip.ui?.topView, true);
});

test('states are rejected when malformed and stored, listed and removed by id', () => {
  assert.throws(() => validateBenchState({ schema: 2 }), /Not a bench state/);
  assert.throws(() => validateBenchState({ schema: 1, id: 'Bad Id', title: 't', group: 'g', label: 'l', kind: 'table', source: { fixture: 'x' }, steps: [] }), /lowercase/);
  assert.throws(() => validateBenchState({ schema: 1, id: 'x', title: 't', group: 'g', label: 'l', kind: 'session', scenario: 'wrong-code', net: { mode: 'sideways' } }), /network mode/);
  const store = new MemoryStore();
  const state = momentOf(buildTableState(tables[0]).journal, { id: benchId('A name!', 'ab12'), title: 'A name!' });
  assert.equal(state.id, 'a-name-ab12');
  importBenchFile(JSON.stringify(state), store);
  assert.equal(loadBenchState('a-name-ab12', store)!.title, 'A name!');
  assert.equal(savedBenchStates(store).length, 1);
  removeBenchState('a-name-ab12', store);
  assert.equal(loadBenchState('a-name-ab12', store), null);
  assert.throws(() => importBenchFile('{"hello":1}', store));
});

test('a state over a private setup keeps raw commands only and builds without fixtures', () => {
  const live = buildTableState(tables[0]).journal;
  const moment: BenchState = { ...momentOf({ ...live, setup: { scenario: 'imported-1', members: [], edition: 'gh2e' } }, { id: 'x', title: 'X' }), steps: [{ action: { type: 'note', text: 'hi' } }] };
  assert.ok('setup' in (moment as BenchTable).source);
  const j = journalOf(moment as BenchTable);
  assert.equal(j.commands.length, 1);
  assert.equal(j.setup.scenario, 'imported-1');
});

test('buildJournal explains a script that cannot reach its moment', () => {
  assert.throws(() => buildJournal({ fixture: 'zoo/monster-tie' }, [{ solo: true }, { choose: 'first' }, { endTurnsUntil: 'nobody' }]), /nobody/);
  assert.throws(() => buildJournal({ fixture: 'zoo/does-not-exist' }, []), /No fixture/);
  assert.ok(bundledFixture('zoo/monster-tie'));
});

// ---- fake network -----------------------------------------------------------------------------------------------------

/** A host and a guest on the fake wire, recording what each side sees. */
function wire(mode: Parameters<typeof fakeNet>[0], random = () => 0.9) {
  const net = fakeNet(mode, { random, slowMs: 60 });
  const log = { host: [] as unknown[], guest: [] as unknown[], hostClosed: 0, guestClosed: 0, links: [] as { send(p: unknown): void }[] };
  const hostConnect: Connect = link => { log.links.push(link); return { receive: p => { log.host.push(p); link.send({ echo: p }); }, closed: () => { log.hostClosed++; } }; };
  const guestConnect: Connect = link => { log.links.push(link); return { receive: p => log.guest.push(p), closed: () => { log.guestClosed++; } }; };
  const options = { room: 'r', password: 'p', onError: () => {} };
  const stopHost = net.remote({ ...options, onHostIdentity: () => {} }, hostConnect);
  const stopGuest = net.remote({ ...options, hostId: FAKE_HOST_ID }, guestConnect);
  return { net, log, stop: () => { stopHost(); stopGuest(); net.close(); } };
}

describe('the fake network, on a hand-turned clock', () => {
useFakeClock();

test('fake network, normal: packets arrive both ways almost at once', async () => {
  const w = wire('normal');
  await wait(30);
  w.log.links[1].send({ hello: 1 });
  await wait(30);
  assert.deepEqual(w.log.host, [{ hello: 1 }]);
  assert.deepEqual(w.log.guest, [{ echo: { hello: 1 } }]);
  w.stop();
});

test('fake network, slow: a packet takes about the slow delay, and not less', async () => {
  const w = wire('slow');
  await wait(120);
  const before = w.net.stats().delivered;
  w.log.links[1].send({ n: 1 });
  await wait(20);
  assert.equal(w.log.host.length, 0, 'not yet');
  await wait(120);
  assert.equal(w.log.host.length, 1);
  assert.ok(w.net.stats().delivered > before);
  w.stop();
});

test('fake network, drop: about half of the packets are lost, the rest arrive intact', async () => {
  let seed = 7;
  const lcg = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const w = wire('drop', lcg);
  await wait(40);
  for (let i = 0; i < 40; i++) w.log.links[1].send({ i });
  await wait(60);
  assert.ok(w.log.host.length >= 8 && w.log.host.length <= 32, `delivered ${w.log.host.length} of 40`);
  assert.ok(w.net.stats().lost > 0);
  w.stop();
});

test('fake network, vanish: nothing arrives and no one is told', async () => {
  const w = wire('normal');
  await wait(30);
  w.net.setMode('vanish');
  w.log.links[1].send({ lost: true });
  await wait(40);
  assert.equal(w.log.host.length, 0);
  assert.equal(w.log.hostClosed + w.log.guestClosed, 0, 'no close event');
  w.stop();
});

test('fake network, refuse: links close for both sides, new ones are turned away, and a return to normal reconnects', async () => {
  const w = wire('normal');
  await wait(30);
  assert.equal(w.net.stats().connections, 1);
  w.net.setMode('refuse');
  assert.equal(w.log.guestClosed, 1); assert.equal(w.log.hostClosed, 1);
  await wait(60);
  assert.equal(w.net.stats().connections, 1, 'refused while the mode lasts');
  w.net.setMode('normal');
  await wait(1700);
  assert.equal(w.net.stats().connections, 2, 'the guest knocked again and was let in');
  w.log.links[3].send({ back: true });
  await wait(30);
  assert.deepEqual(w.log.host.at(-1), { back: true });
  w.stop();
});

test('fake network: the mode can be switched live and listeners hear it; the host announces its identity', async () => {
  const net = fakeNet('slow', { slowMs: 50 });
  const heard: string[] = [];
  const off = net.onMode(m => heard.push(m));
  let identity = '';
  net.remote({ room: 'r', password: 'p', onError: () => {}, onHostIdentity: id => { identity = id; } }, () => ({ receive() {}, closed() {} }));
  await wait(80);
  assert.equal(identity, FAKE_HOST_ID);
  net.setMode('drop'); net.setMode('drop'); net.setMode('normal'); off(); net.setMode('vanish');
  assert.deepEqual(heard, ['drop', 'normal']);
  net.close();
});
});

// ---- flights ----------------------------------------------------------------------------------------------------------

test('the first flight is a valid manifest over bundled states, about a dozen long', () => {
  const flight = bundledFlights.find(f => f.id === 'first-flight')!;
  assert.ok(flight.entries.length >= 10 && flight.entries.length <= 15);
  for (const e of flight.entries) assert.ok(benchStates.some(s => s.id === e.state), `${e.state} is a bundled state`);
  assert.equal(new Set(flight.entries.map(e => e.state)).size, flight.entries.length);
  assert.ok(flight.entries.some(e => benchStates.find(s => s.id === e.state)?.kind === 'table'));
  assert.ok(flight.entries.some(e => benchStates.find(s => s.id === e.state)?.kind === 'session'));
  assert.throws(() => validateFlight({ schema: 1, id: 'x', title: 't', entries: [] }), /entries/);
  assert.throws(() => validateFlight({ schema: 1, id: 'x', title: 't', entries: [{ state: 'a' }] }), /question/);
});

function fixtureFlight() {
  return validateFlight({ schema: 1, id: 'mini', title: 'Mini', entries: [
    { state: 'cards-three-heroes', question: 'Q1?' }, { state: 'monster-tie', question: 'Q2?' }] });
}

test('a flight run records votes, tags, notes, time and bookmarks, and ends with a valid results file', () => {
  let t = 1_000_000;
  const store = new MemoryStore();
  const rec = new FlightRecorder(fixtureFlight(), { clock: () => t, store, player: 'Ada', run: 'run-1' });
  rec.begin(); t += 12_500; rec.bookmark(); t += 7_500; rec.bookmark('the tabs'); t += 30_000;
  rec.stop();
  assert.equal(rec.entry.seconds, 50);
  t += 9_000; // the player dawdles over the prompt: no more time is counted
  rec.vote('meh', 'confusing', ' whose hand? ');
  assert.equal(rec.index, 1); assert.equal(rec.done, false);
  rec.begin(); t += 20_000;
  rec.vote('good'); // voting without stopping stops the clock first
  assert.equal(rec.done, true);
  const parsed = validateResults(JSON.parse(rec.file()));
  assert.equal(parsed.finishedAt !== null, true);
  assert.equal(parsed.player, 'Ada');
  assert.deepEqual(parsed.entries.map(e => [e.state, e.vote, e.tag, e.note, e.seconds]), [['cards-three-heroes', 'meh', 'confusing', 'whose hand?', 50], ['monster-tie', 'good', null, '', 20]]);
  assert.deepEqual(parsed.entries[0].bookmarks, [{ at: 12.5 }, { at: 20, note: 'the tabs' }]);
  assert.ok(parsed.entries.every(e => e.engine && e.engine === parsed.engine), 'each entry names the engine version');
  assert.match(rec.fileName(), /^flight-mini-run-1\.json$/);
  assert.throws(() => rec.vote('great' as never), /Unknown/);
});

test('an unfinished run is kept in storage and resumes where it stopped; a bad result file is refused', () => {
  const store = new MemoryStore();
  const rec = new FlightRecorder(fixtureFlight(), { store, run: 'r2' });
  rec.begin(); rec.vote('bad', 'slow');
  const left = unfinishedRun('mini', store)!;
  assert.equal(left.entries.filter(e => e.vote).length, 1);
  const again = new FlightRecorder(fixtureFlight(), { store, resume: left });
  assert.equal(again.index, 1);
  again.begin(); again.vote('good');
  assert.equal(unfinishedRun('mini', store), null, 'a finished run is not offered for resuming');
  assert.throws(() => validateResults({ schema: 1 }), /needs a flight/);
  assert.throws(() => validateResults({ ...JSON.parse(again.file()), entries: [{ state: 's', engine: 'e', question: 'q', vote: 'ok', tag: null, note: '', seconds: 1, bookmarks: [] }] }), /Unknown vote/);
});

test('the summary merges runs into one short section per state', () => {
  const runs = ['Ada', 'Bo'].map((player, i) => {
    let t = 0;
    const rec = new FlightRecorder(fixtureFlight(), { clock: () => t, player, run: `s${i}` });
    rec.begin(); t += 30_000; rec.bookmark();
    rec.vote(i ? 'bad' : 'good', i ? 'confusing' : null, i ? 'could not find Ready' : '');
    rec.begin(); t += 60_000; rec.vote('meh');
    return JSON.parse(rec.file());
  });
  const md = summarize(runs, { titles: id => (id === 'monster-tie' ? 'A monster turn paused on a tie' : undefined) });
  assert.match(md, /# Flight summary: mini/);
  assert.match(md, /2 runs \(Ada, Bo\)/);
  assert.match(md, /## cards-three-heroes[\s\S]*1 good, 0 meh, 1 bad · tags: confusing x1 · median time 0:30/);
  assert.match(md, /- Bo \(bad, confusing\): could not find Ready/);
  assert.match(md, /Bookmarks: Ada at 0:30; Bo at 0:30\./);
  assert.match(md, /## A monster turn paused on a tie/);
  assert.match(md, /0 good, 2 meh, 0 bad/);
  assert.ok(md.length < 1500, 'short');
});

// ---- results version 2: resets and annotations ------------------------------------------------------------------------

const redline = (over: Partial<Annotation> = {}): Omit<Annotation, 'at'> => ({
  viewport: { w: 1440, h: 900 },
  strokes: [{ kind: 'pen', points: [{ x: .1, y: .2 }, { x: .3, y: .25 }] }, { kind: 'arrow', from: { x: .5, y: .5 }, to: { x: .6, y: .4 } }, { kind: 'text', at: { x: .2, y: .7 }, text: 'wrong hex' }],
  image: { type: 'image/webp', w: 1280, h: 800, data: Buffer.from('not-really-a-picture').toString('base64'), layers: 'page' },
  ...over,
});

test('results are version 2: a reset and several annotations are kept on the entry they belong to', () => {
  let t = 0;
  const store = new MemoryStore();
  const rec = new FlightRecorder(fixtureFlight(), { clock: () => t, store, run: 'v2' });
  rec.begin(); t += 10_000; rec.reset(); t += 5_000; rec.annotate(redline()); t += 5_000; rec.annotate(redline({ strokes: [{ kind: 'text', at: { x: 0, y: 0 }, text: 'second' }], image: undefined }));
  rec.bookmark('still works');
  rec.vote('meh');
  const parsed = validateResults(JSON.parse(rec.file()));
  assert.equal(parsed.schema, RESULTS_SCHEMA);
  assert.deepEqual(parsed.entries[0].resets, [{ at: 10 }]);
  assert.deepEqual(parsed.entries[0].annotations.map(a => a.at), [15, 20]);
  assert.equal(parsed.entries[0].annotations[0].viewport.w, 1440);
  assert.equal(parsed.entries[0].annotations[1].image, undefined);
  assert.equal(parsed.entries[0].bookmarks.length, 1);
  assert.deepEqual(parsed.entries[1].annotations, []);
  // The stored run carries the same.
  assert.equal(JSON.parse(store.getItem('libregloom-flight-run:v2')!).entries[0].annotations.length, 2);
});

test('a malformed annotation is refused, and a full store does not stop the run', () => {
  const rec = new FlightRecorder(fixtureFlight(), { run: 'v2b' });
  rec.begin();
  assert.throws(() => rec.annotate(redline({ strokes: [{ kind: 'pen', points: [{ x: 4, y: 0 }] }] })), /stroke/);
  assert.throws(() => rec.annotate(redline({ viewport: { w: 0, h: 5 } })), /viewport/);
  assert.throws(() => rec.annotate(redline({ image: { type: 'image/gif' as never, w: 1, h: 1, data: '', layers: 'page' } })), /picture/);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem() {}, key: () => null, length: 0 };
  const rec2 = new FlightRecorder(fixtureFlight(), { run: 'v2c', store: full });
  rec2.begin(); rec2.annotate(redline()); rec2.vote('good');
  assert.equal(rec2.results.entries[0].annotations.length, 1);
});

test('going back to the live state before voting keeps the clock honest', () => {
  let t = 0;
  const rec = new FlightRecorder(fixtureFlight(), { clock: () => t, run: 'v2d' });
  rec.begin(); t += 20_000; rec.stop(); t += 60_000;
  rec.resume(); t += 5_000;
  assert.equal(rec.elapsed(), 25);
  rec.stop(); rec.vote('good');
  assert.equal(rec.results.entries[0].seconds, 25);
});

test('a version 1 results file still reads (with empty resets and annotations) and merges with version 2', () => {
  const v1 = {
    schema: 1, flight: 'mini', run: 'old', engine: 'abc1234', player: 'Old', startedAt: '2026-12-17T10:00:00Z', finishedAt: '2026-12-17T10:05:00Z',
    entries: [{ state: 'cards-three-heroes', question: 'Q1?', engine: 'abc1234', vote: 'meh', tag: null, note: 'older note', seconds: 60, bookmarks: [] },
      { state: 'monster-tie', question: 'Q2?', engine: 'abc1234', vote: 'good', tag: null, note: '', seconds: 20, bookmarks: [] }],
  };
  const read = validateResults(v1);
  assert.equal(read.schema, 2);
  assert.deepEqual(read.entries.map(e => [e.resets.length, e.annotations.length]), [[0, 0], [0, 0]]);
  assert.throws(() => validateResults({ ...v1, schema: 3 }), /schema/);
  assert.throws(() => validateResults({ ...v1, schema: 2 }), /Resets/, 'a version 2 file must carry the new lists');

  let t = 0;
  const rec = new FlightRecorder(fixtureFlight(), { clock: () => t, player: 'New', run: 'new' });
  rec.begin(); t += 40_000; rec.reset(); rec.annotate(redline({ strokes: [{ kind: 'text', at: { x: .5, y: .5 }, text: 'the ghost is wrong' }] }));
  rec.vote('bad', null, 'newer note');
  rec.begin(); rec.vote('good');
  const saved: { name: string; type: string; base64: string }[] = [];
  const md = summarize([v1, JSON.parse(rec.file())], { saveImage: f => { saved.push(f); return `imgs/${f.name}`; } });
  assert.match(md, /2 runs \(Old, New\)/);
  assert.match(md, /older note/); assert.match(md, /newer note/);
  assert.match(md, /Resets: New x1 \(at 0:40\)/);
  assert.match(md, /Annotations:\n- New at 0:40 \(1 text; labels "the ghost is wrong"\) !\[cards-three-heroes annotation\]\(imgs\/cards-three-heroes-new-new-1\.webp\)/);
  assert.equal(saved.length, 1);
  assert.equal(Buffer.from(saved[0].base64, 'base64').toString(), 'not-really-a-picture');
  // Without a place to put pictures the summary says so rather than dropping them.
  assert.match(summarize([JSON.parse(rec.file())]), /picture not extracted/);
});

// ---- lead-ins -------------------------------------------------------------------------------------------------------

test('a lead-in holds back the last commands, and playing them again reaches exactly the same table', () => {
  const lead = tables.filter(s => s.leadIn);
  assert.deepEqual(lead.map(s => s.id).sort(), ['door-reveal', 'exhausted-animation', 'half-played-move', 'monster-mid-turn', 'monster-tie', 'push-choice', 'push-into-trap-death', 'resolve-by-hand']);
  for (const state of lead) {
    const full = journalOf(state);
    const { journal, lead: actions } = splitLeadIn(full, state.leadIn);
    assert.equal(actions.length, state.leadIn, `${state.id} holds back its lead-in`);
    assert.equal(journal.commands.length, full.commands.length - actions.length);
    const { rules } = fixtureTable(('fixtureInline' in state.source ? state.source.fixtureInline : bundledFixture(state.source.fixture))!, zooDeck);
    const history = rules.replay(journal);
    for (const action of actions) history.push(rules.apply(history, { id: `lead${history.length}`, revision: history.length - 1, seat: 0, action }));
    const reference = rules.replay(full);
    // Command ids differ; the table the players see does not.
    assert.deepEqual(rules.view(history, 0), rules.view(reference, 0), `${state.id}: the lead-in ends on the same table`);
  }
});

test('the door reveal opens before the lead-in and the new room only appears when it plays', () => {
  const state = tables.find(s => s.id === 'door-reveal')!;
  const { journal, lead } = splitLeadIn(journalOf(state), state.leadIn);
  assert.equal(lead.length, 1);
  assert.equal(lead[0].type, 'move');
  const { rules } = fixtureTable(bundledFixture('zoo/door-and-reveal')!, zooDeck);
  const before = rules.view(rules.replay(journal), 0);
  assert.equal(before.board.rooms.filter(r => r.revealed).length, 1);
  assert.ok(!before.log.some(l => /Revealed Room B/.test(l.text)));
});

test('a lead-in stops short of another seat\'s command and is validated', () => {
  const journal = { seed: 1, setup: {} as never, commands: [
    { id: 'a', revision: 0, seat: 0, action: { type: 'end-turn' } as never }, { id: 'b', revision: 1, seat: 2, action: { type: 'end-turn' } as never }, { id: 'c', revision: 2, seat: 0, action: { type: 'end-turn' } as never }] };
  assert.equal(splitLeadIn(journal, 2).lead.length, 1, 'seat 2 cannot be replayed by the host');
  assert.equal(splitLeadIn(journal, 0).lead.length, 0);
  const state = structuredClone(tables[0]);
  assert.doesNotThrow(() => validateBenchState({ ...state, leadIn: 2 }));
  assert.throws(() => validateBenchState({ ...state, leadIn: -1 }), /lead-in/);
  assert.throws(() => validateBenchState({ ...state, leadIn: 40 }), /lead-in/);
});

// ---- the second flight --------------------------------------------------------------------------------------------

test('the second flight re-asks the first flight\'s meh and bad moments over bundled states', () => {
  const second = bundledFlights.find(f => f.id === 'second-flight')!;
  assert.ok(second.entries.length >= 8 && second.entries.length <= 12);
  for (const e of second.entries) assert.ok(benchStates.some(s => s.id === e.state), `${e.state} is a bundled state`);
  for (const id of ['cards-three-heroes', 'half-played-move', 'push-choice', 'monster-tie', 'resolve-by-hand', 'door-reveal', 'expired-invite', 'host-drops']) {
    assert.ok(second.entries.some(e => e.state === id), `${id} is asked again`);
  }
  assert.equal(new Set(second.entries.map(e => e.state)).size, second.entries.length);
});

test('the third flight asks the bad and meh moments again over the new layout', () => {
  const third = bundledFlights.find(f => f.id === 'third-flight')!;
  assert.ok(third.entries.length >= 8 && third.entries.length <= 12);
  for (const e of third.entries) assert.ok(benchStates.some(s => s.id === e.state), `${e.state} is a bundled state`);
  for (const id of ['push-choice', 'monster-tie', 'resolve-by-hand', 'exhausted-hero', 'host-drops', 'expired-invite', 'cards-three-heroes', 'committed-cards', 'card-faces']) {
    assert.ok(third.entries.some(e => e.state === id), `${id} is in the flight`);
  }
  assert.equal(new Set(third.entries.map(e => e.state)).size, third.entries.length);
});

test('the lost-connection clock reads in seconds, then minutes', () => {
  assert.equal(ago(0), '0 s'); assert.equal(ago(15_400), '15 s'); assert.equal(ago(59_600), '60 s'.replace('60 s', '1 min 00 s'));
  assert.equal(ago(65_000), '1 min 05 s'); assert.equal(ago(-5), '0 s');
});

// ---- camp states -------------------------------------------------------------------------------------------------------

test('the camp states are scripts the camp reducer accepts, and the camp flight asks about bundled ones', async () => {
  const { applySession, newSession } = await import('../../src/camp/state');
  const { bundledState } = await import('../../src/camp/bundled');
  const members = bundledState().members.map(m => m.id);
  const camps = benchStates.filter((s): s is Extract<typeof s, { kind: 'session' }> => s.kind === 'session' && s.scenario === 'camp');
  assert.equal(camps.length, 15);
  for (const state of camps) {
    const plan = state.camp!;
    let session = newSession('Hiral');
    const ctx = { members, names: {} };
    const seatOf = (who: number) => (who === 0 ? 0 : who - 1 + (plan.view === 'guest' ? 2 : 1));
    if (plan.view === 'guest') session = applySession(session, 1, { type: 'join', name: plan.named ?? 'Guest' }, ctx).session;
    plan.peers.forEach((name, i) => { session = applySession(session, seatOf(i + 1), { type: 'join', name }, ctx).session; });
    for (const step of [...plan.steps].sort((a, b) => a.at - b.at)) {
      if ('act' in step) session = applySession(session, seatOf(step.who), step.act, ctx).session;
      else if ('chat' in step || 'away' in step || 'back' in step) assert.ok(step.who <= plan.peers.length, `${state.id}: no such peer ${step.who}`);
      else assert.ok(members.includes(step.open), `${state.id}: ${step.open} is a bundled character`);
    }
  }
  for (const id of ['camp-flight', 'camp-flight-2']) {
    const flight = bundledFlights.find(f => f.id === id)!;
    assert.ok(flight.entries.length >= 6 && flight.entries.length <= 10, id);
    for (const e of flight.entries) assert.ok(camps.some(s => s.id === e.state), `${e.state} is a camp state`);
  }
});
