// The state bench: every bundled state builds and is the moment it says it is, a saved moment replays to
// the same table, the fake network behaves as each mode promises, and flights record and merge cleanly.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bundledFixture, zooDeck } from '../../src/content/zoo';
import { fixtureTable } from '../../src/engine/table';
import { FAKE_HOST_ID, fakeNet } from '../../src/bench/fake-net';
import { FlightRecorder, bundledFlights, unfinishedRun, validateFlight, validateResults } from '../../src/bench/flight';
import { summarize } from '../../src/bench/flight-summary';
import { benchId, importBenchFile, loadBenchState, removeBenchState, savedBenchStates } from '../../src/bench/store';
import { buildJournal, buildTableState, journalOf, momentOf, validateBenchState, type BenchState, type BenchTable } from '../../src/bench/state';
import { SESSION_GROUPS, TABLE_GROUPS, benchStates } from '../../src/bench/states';
import type { Connect } from '../../src/link';
import type { PlayState } from '../../src/play/rules';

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
  'cards-three-heroes': (s, v) => { assert.equal(s.phase, 'select'); assert.deepEqual(v.controls, ['rope', 'scribe', 'monk']); assert.ok(s.heroes.every(h => !h.plan)); },
  'half-played-move': (s, v) => { assert.equal(v.current?.kind, 'hero'); assert.equal(v.hero?.choice?.kind, 'move'); },
  'aoe-placement': (_s, v) => { const c = v.hero?.choice; assert.equal(c?.kind, 'attack'); assert.ok(c.kind === 'attack' && c.area); },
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
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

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
