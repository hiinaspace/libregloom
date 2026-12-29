// The camp: the session journal (assign, reassign, ready, start, replay), the protocol that carries it (phase in
// snapshots, old snapshots as tables, chat outside every journal), and a whole trip from camp to a table and back
// with the results in the party. Headless, over the bench's fake transport.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeNet } from '../../src/bench/fake-net';
import { bundledJournal, bundledReopen, bundledRules, bundledTable } from '../../src/camp/bundled';
import { openCamp, type Table } from '../../src/camp/host';
import { outcomeOf, outcomeResult } from '../../src/camp/result';
import { applySession, campKey, newSession, readSave, replaySession, startCheck, type CampAction, type CampCommand, type CampSession } from '../../src/camp/state';
import type { CampView } from '../../src/camp/view';
import { heartbeat, hostSession, hostTable, joinSession, joinTable, playKey, seatInvite, tableCode, transport, useTransport, type ChatLine, type SessionInfo } from '../../src/play/net';
import type { Action, PlayState, PlayView } from '../../src/play/rules';
import { replayCampaign } from '../../src/campaign/state';
import type { CampaignRules } from '../../src/campaign/data';
import { until, useFakeClock } from './clock';

useFakeClock();

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_k: string, _o: unknown, fn: (l: unknown) => Promise<void>) => fn({}) } } });

const ctx = { members: ['brute', 'scoundrel', 'tinker', 'hatchet'], names: { brute: 'Brute', scoundrel: 'Scoundrel' } };
const withPlayers = (): CampSession => { let s = newSession('Hiral'); for (const [seat, name] of [[1, 'Vessa'], [2, 'Orrin']] as const) s = applySession(s, seat, { type: 'join', name }, ctx).session; return s; };
const run = (s: CampSession, seat: number, action: CampAction) => applySession(s, seat, action, ctx).session;

test('the host can assign and reassign anything; a guest takes an unclaimed character and puts back only their own', () => {
  let s = withPlayers();
  s = run(s, 1, { type: 'assign', member: 'brute', to: 1 });
  assert.equal(s.assign.brute, 1);
  assert.throws(() => run(s, 2, { type: 'assign', member: 'brute', to: 2 }), /holds this character/, 'a guest cannot take what another player holds');
  assert.throws(() => run(s, 2, { type: 'assign', member: 'scoundrel', to: 1 }), /Only the host/, 'a guest cannot give a character away');
  s = run(s, 0, { type: 'assign', member: 'brute', to: 2 });
  assert.equal(s.assign.brute, 2, 'the host reassigns');
  s = run(s, 2, { type: 'assign', member: 'scoundrel', to: 2 });
  s = run(s, 2, { type: 'assign', member: 'scoundrel', to: null });
  assert.equal('scoundrel' in s.assign, false, 'a guest puts their own character back on the bench');
  assert.throws(() => run(s, 0, { type: 'assign', member: 'nobody', to: 0 }), /Unknown character/);
  assert.throws(() => run(s, 0, { type: 'assign', member: 'tinker', to: 3 }), /not given a name/);
  assert.throws(() => run(s, 0, { type: 'assign', member: 'tinker', to: -1 }), /Unknown player/);
  // Players are not limited to four: anyone with a name can hold characters.
  const big = run(s, 9, { type: 'join', name: 'Tenth' });
  assert.equal(run(big, 0, { type: 'assign', member: 'tinker', to: 9 }).assign.tinker, 9);
  // Solo play: one player holds several characters, up to four.
  for (const id of ctx.members) s = run(s, 0, { type: 'assign', member: id, to: 0 });
  assert.equal(Object.keys(s.assign).length, 4);
});

test('ready marks, and the start that waits for them', () => {
  let s = withPlayers();
  s = run(s, 0, { type: 'assign', member: 'brute', to: 1 });
  s = run(s, 0, { type: 'assign', member: 'scoundrel', to: 2 });
  assert.equal(startCheck(s).reason, 'Choose a scenario first.');
  s = run(s, 0, { type: 'scenario', id: 'salt-vault' });
  assert.throws(() => run(s, 1, { type: 'scenario', id: 'x' }), /Only the host/);
  assert.deepEqual(startCheck(s).waiting, ['brute', 'scoundrel'], 'the start waits for characters, not for players');
  s = run(s, 1, { type: 'ready', on: true });
  assert.deepEqual(s.ready, { brute: true }, 'a player is ready by readying the characters they hold');
  assert.throws(() => run(s, 1, { type: 'ready', on: true, seat: 2 }), /Only the host/);
  assert.throws(() => run(s, 1, { type: 'ready', on: true, member: 'scoundrel' }), /Only Orrin or the host/);
  assert.throws(() => run(s, 0, { type: 'ready', on: true, member: 'tinker' }), /not in play/);
  assert.throws(() => run(s, 0, { type: 'start' }), /Waiting for Scoundrel \(Orrin\)/);
  assert.throws(() => run(s, 1, { type: 'start', anyway: true }), /Only the host/);
  // A character that changes hands is not ready for its new player; the rest keep their marks.
  const moved = run(s, 0, { type: 'assign', member: 'brute', to: 2 });
  assert.equal(moved.ready.brute, undefined);
  // A player with no character is no one to wait for: watching players come and go and the start does not change.
  const watcher = run(s, 5, { type: 'join', name: 'Mira' });
  assert.deepEqual(startCheck(watcher).waiting, startCheck(s).waiting);
  assert.deepEqual(run(watcher, 5, { type: 'ready', on: true }), watcher, 'nothing to ready');
  const gone = run(run(watcher, 0, { type: 'assign', member: 'tinker', to: 5 }), 0, { type: 'remove-player', player: 5 });
  assert.equal(gone.players['5'], undefined);
  assert.equal('tinker' in gone.assign, false, 'a removed player\'s characters go back to the bench');
  assert.throws(() => run(s, 1, { type: 'remove-player', player: 2 }), /Only the host/);
  s = run(s, 0, { type: 'ready', on: true, seat: 2 });
  assert.equal(startCheck(s).everyoneReady, true);
  const started = run(s, 0, { type: 'start' });
  assert.equal(started.phase, 'table');
  assert.deepEqual(started.table!.members, ['brute', 'scoundrel']);
  assert.equal(started.tables, 1);
  assert.throws(() => run(started, 0, { type: 'assign', member: 'brute', to: 0 }), /at a table/);
  // Start anyway: the same session with Orrin not ready.
  const anyway = run(run(s, 0, { type: 'ready', on: false, seat: 2 }), 0, { type: 'start', anyway: true });
  assert.equal(anyway.phase, 'table');
});

test('a camp replays from its saved commands, and survives a restart', () => {
  const commands: CampCommand[] = [];
  let s = newSession('Hiral');
  const base = s;
  const send = (seat: number, action: CampAction) => { s = applySession(s, seat, action, ctx).session; commands.push({ id: String(commands.length), seat, action }); };
  send(1, { type: 'join', name: 'Vessa' });
  send(0, { type: 'assign', member: 'brute', to: 1 });
  send(1, { type: 'ready', on: true });
  send(0, { type: 'scenario', id: 'salt-vault' });
  commands.push({ id: 'stale', seat: 0, action: { type: 'assign', member: 'gone', to: 0 } });
  assert.deepEqual(replaySession({ version: 1, base, commands }, ctx), s, 'a command that no longer applies is skipped');
  const raw = JSON.stringify({ version: 1, base, commands });
  assert.deepEqual(readSave(raw)?.commands.length, commands.length);
  assert.equal(readSave('{"version":99}'), null);
  assert.equal(readSave('not json'), null);
});

test('a camp command round trip: names, presence and commands reach the host and come back in the snapshot', async () => {
  const saved = { ...heartbeat }, wire = { ...transport };
  Object.assign(heartbeat, { pingMs: 30, lostMs: 200 });
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const room = code.split('.')[0];
  const rules = bundledRules();
  const journal = bundledJournal();
  const camp = openCamp({ room, edition: 'bundled', rules, party: { load: () => journal, save: () => {} }, hostName: 'Hiral',
    openTable: async (plan, seed) => bundledTable(plan, seed), reopenTable: async j => bundledReopen(j), outcome: () => null, closeTable: () => {} });
  const hostInfo: SessionInfo<CampView>[] = [];
  const host = hostSession<Action, PlayState, PlayView, CampView>(code, { camp: camp.hooks, render: () => {}, onInfo: i => hostInfo.push(i), hostName: 'Hiral' });
  camp.attach(host);
  const guestInfo: (SessionInfo<CampView> | null)[] = [];
  const guest = joinSession<Action, PlayView, CampView>(seatInvite(code, 1), { render: () => {}, onInfo: i => guestInfo.push(i), name: '  Vessa   Thornwick ' });
  try {
    await until(() => guestInfo.some(i => i?.camp));
    const first = guestInfo.filter(Boolean).at(-1)!;
    assert.equal(first.phase, 'camp');
    assert.deepEqual(first.players.map(p => [p.seat, p.name, p.connected]), [[0, 'Hiral', true], [1, 'Vessa Thornwick', true]], 'the name is cleaned and the player listed');
    assert.equal(first.camp!.members.length, 6, 'every character, benched and retired ones too');
    assert.equal(first.camp!.members.filter(m => m.retired).length, 1);
    const take = camp.session.assign;
    assert.deepEqual(take, {});
    guest.submitCamp({ type: 'assign', member: 'lantern-vessa-thornwick', to: 1 });
    await until(() => guestInfo.at(-1)?.camp?.session.assign['lantern-vessa-thornwick'] === 1);
    // The host sees the same change, and a refused command comes back as a message.
    assert.equal(hostInfo.at(-1)?.camp?.session.assign['lantern-vessa-thornwick'], 1);
    guest.submitCamp({ type: 'assign', member: 'grave-orrin-ashgrove', to: 0 });
    await until(() => !!guestInfo.at(-1)?.error);
    assert.match(guestInfo.at(-1)!.error!, /Only the host/);
    // The camp keeps no table journal at all.
    assert.equal(store.get(playKey(room)), undefined);
  } finally { guest.close(); host.close(); net.close(); Object.assign(heartbeat, saved); useTransport(wire); }
});

test('snapshots say where the session is; one without a phase is a table, and an old host still serves an old guest', async () => {
  const wire = { ...transport };
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const game = { seats: 2, apply: (h: readonly number[]) => h.length, view: (h: readonly number[]) => ({ revision: h.length - 1 }) };
  const host = hostTable(code, game, [0], { seed: 1, commands: [] }, () => {});
  const seen: ({ revision: number } | null)[] = [];
  const infos: unknown[] = [];
  const guest = joinSession<number, { revision: number }, never>(seatInvite(code, 1), { render: v => seen.push(v), onInfo: i => infos.push(i) });
  try {
    await until(() => seen.some(Boolean));
    assert.deepEqual(seen.at(-1), { revision: 0 }, 'a snapshot from a host that knows nothing of camps lands at the table');
    assert.ok(infos.length > 0 && infos.every(i => (i as { camp: unknown }).camp === null), 'the guest hears about the room, and nothing about camps');
    assert.equal(host.phase(), 'table');
    // The wrappers old pages call still work.
    const old = joinTable<number, { revision: number }>(seatInvite(code, 1), () => {});
    old.close();
  } finally { guest.close(); host.close(); net.close(); useTransport(wire); }
});

test('chat is outside the journal: it reaches everyone, is kept, and changes neither history nor revision', async () => {
  const wire = { ...transport };
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const room = code.split('.')[0];
  const game = { seats: 4, apply: (h: readonly number[]) => h.length, view: (h: readonly number[]) => ({ revision: h.length - 1 }) };
  const history = [0], journal = { seed: 1, commands: [] as { id: string; revision: number; seat: number; action: number }[] };
  const kept: ChatLine[][] = [];
  const names: Record<number, string> = {};
  const camp = { view: () => 'camp', apply: () => {}, joined: (seat: number, name: string) => { names[seat] = name; }, names: () => names };
  const host = hostSession<number, number, { revision: number }, string>(code, { table: { game, history, journal }, camp, render: () => {}, hostName: 'Hiral',
    chatStore: { load: () => [], save: lines => kept.push(lines) } });
  const lines: ChatLine[] = [];
  const guest = joinSession<number, { revision: number }, string>(seatInvite(code, 1), { render: () => {}, name: 'Vessa', onChat: (l, replace) => { if (replace) lines.length = 0; lines.push(...l); } });
  try {
    await until(() => lines.length > 0);
    guest.chat('  hello   there  ');
    host.chat('welcome');
    await until(() => lines.some(l => l.text === 'welcome') && lines.some(l => l.text === 'hello there'));
    assert.deepEqual(lines.map(l => [l.seat, l.text]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))), [[1, 'hello there'], [0, 'welcome'], [null, 'Vessa joined.']].sort((a, b) => String(a[1]).localeCompare(String(b[1]))));
    assert.equal(history.length, 1, 'the table history is untouched');
    assert.equal(journal.commands.length, 0, 'and so is the journal');
    assert.equal(kept.at(-1)!.length, 3, 'the chat is kept for the session');
    assert.equal(store.get(playKey(room)), JSON.stringify(journal));
  } finally { guest.close(); host.close(); net.close(); useTransport(wire); }
});

for (const result of ['won', 'lost'] as const) test(`camp to table and back, scenario ${result} by the host's ruling: assignments seat the table, results land in the party, the camp journal continues`, async () => {
  const saved = { ...heartbeat }, wire = { ...transport };
  Object.assign(heartbeat, { pingMs: 30, lostMs: 200 });
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const room = code.split('.')[0];
  const rules = bundledRules();
  let party = bundledJournal();
  let current: Table | null = null;
  const camp = openCamp({
    room, edition: 'bundled', rules, hostName: 'Hiral',
    party: { load: () => party, save: j => { party = j; } },
    openTable: async (plan, seed) => { const opened = bundledTable(plan, seed); current = opened.table; return opened; },
    reopenTable: async j => { current = bundledReopen(j); return current; },
    outcome: () => (current ? outcomeOf(current.game.view(current.history, 0)) : null),
    closeTable: () => { current = null; },
  });
  const hostRender: (PlayView | null)[] = [];
  const host = hostSession<Action, PlayState, PlayView, CampView>(code, { camp: camp.hooks, render: v => hostRender.push(v), hostName: 'Hiral' });
  camp.attach(host);
  const views: (PlayView | null)[] = [];
  const infos: (SessionInfo<CampView> | null)[] = [];
  const guest = joinSession<Action, PlayView, CampView>(seatInvite(code, 1), { render: v => views.push(v), onInfo: i => infos.push(i), name: 'Vessa' });
  try {
    await until(() => infos.some(i => i?.camp));
    const [vessa, orrin, mirelle] = ['lantern-vessa-thornwick', 'grave-orrin-ashgrove', 'tide-mirelle-dunmore'];
    assert.equal(await host.submitCamp({ type: 'assign', member: vessa, to: 1 }), true);
    assert.equal(await host.submitCamp({ type: 'assign', member: orrin, to: 0 }), true);
    assert.equal(await host.submitCamp({ type: 'assign', member: mirelle, to: 0 }), true, 'one player may hold several characters');
    assert.equal(await host.submitCamp({ type: 'scenario', id: 'salt-vault' }), true);
    assert.equal(await host.submitCamp({ type: 'start' }), false, 'nobody is ready yet');
    guest.submitCamp({ type: 'ready', on: true });
    await until(() => infos.at(-1)?.camp?.session.ready[vessa] === true);
    assert.equal(await host.submitCamp({ type: 'start' }), false, 'the host has not marked ready either');
    assert.equal(await host.submitCamp({ type: 'start', anyway: true }), true);
    // The table is open, seated as assigned, and the guest is told.
    assert.equal(host.phase(), 'table');
    await until(() => views.some(Boolean));
    const table = current as unknown as Table;
    const state = table.history.at(-1)!;
    const seats = Object.fromEntries(state.heroes.map(h => [h.member.name, h.seat]));
    assert.equal(Object.values(seats).filter(s => s === 0).length, 2, 'the host plays two characters');
    assert.equal(Object.values(seats).filter(s => s === 1).length, 1, 'the guest plays one');
    assert.equal(views.at(-1)!.controls.length, 1, 'and the guest controls exactly that one');
    assert.equal(camp.session.phase, 'table');
    // The table's host ends the scenario by ruling (#19), then everyone goes back.
    assert.equal(host.submit({ type: 'result', result, reason: 'test' }), true);
    await until(() => views.at(-1)?.result === result);
    const before = camp.campaign.members.find(m => m.id === vessa)!;
    const out = outcomeOf(table.game.view(table.history, 0))!;
    assert.equal(out.success, result === 'won');
    // A guest may ask to return; the host's table decides what was won.
    guest.submitCamp({ type: 'return' });
    await until(() => infos.at(-1)?.phase === 'camp' && infos.at(-1)?.camp?.session.phase === 'camp');
    const after = camp.campaign.members.find(m => m.id === vessa)!;
    assert.equal(camp.session.phase, 'camp');
    const rose = (a: number, b: number) => a - b;
    const gained = camp.session.last!.members.map(m => m.xp).sort(rose), atTable = out.heroes.map(h => h.xp).sort(rose);
    if (result === 'won') assert.ok(gained.every((xp, i) => xp > atTable[i]), 'the table\'s experience and the success bonus');
    else assert.deepEqual(gained, atTable, 'the table\'s experience and no success bonus');
    assert.equal(after.xp - before.xp, camp.session.last!.members.find(m => m.id === vessa)!.xp, 'and that is what went into the party');
    assert.equal(camp.session.last?.success, result === 'won');
    assert.equal(camp.session.last?.members.length, 3);
    assert.match(camp.session.last?.campaignEvent ?? '', result === 'won' ? /^Won / : /^Lost /, 'the result keeps the campaign’s scenario rewards and changes for disclosure');
    assert.equal(camp.campaign.scenarios['salt-vault'] === 'completed', result === 'won');
    assert.equal(camp.session.assign[vessa], 1, 'who plays whom carries over');
    assert.deepEqual(camp.session.ready, {}, 'ready marks do not');
    assert.equal(host.phase(), 'camp');
    // The party persisted, and a restarted host lands in camp with the same session.
    const reopened = openCamp({ room, edition: 'bundled', rules, party: { load: () => party, save: j => { party = j; } }, openTable: async (p, s) => bundledTable(p, s),
      reopenTable: async j => bundledReopen(j), outcome: () => null, closeTable: () => {} });
    assert.deepEqual(reopened.session, camp.session);
    assert.equal(reopened.campaign.members.find(m => m.id === vessa)!.xp, after.xp);
    assert.equal((await reopened.resume()), undefined);
    assert.ok(replayCampaign(party, rules).length > 1, 'the campaign journal replays with the recorded scenario');
  } finally { guest.close(); host.close(); net.close(); Object.assign(heartbeat, saved); useTransport(wire); }
});

test('a host that reloads mid-scenario reopens the table; one whose table is gone returns to camp', async () => {
  const rules = bundledRules();
  const room = 'reload-room';
  let party = bundledJournal();
  let current: Table | null = null;
  const make = () => openCamp({ room, edition: 'bundled', rules, hostName: 'Hiral', party: { load: () => party, save: j => { party = j; } },
    openTable: async (plan, seed) => { const o = bundledTable(plan, seed); current = o.table; return o; }, reopenTable: async j => { current = bundledReopen(j); return current; },
    outcome: () => null, closeTable: () => {} });
  const camp = make();
  const net = { startTable: (t: Table) => { localStorage.setItem(playKey(room), JSON.stringify(t.journal)); }, endTable() {}, note() {}, refresh() {} };
  camp.attach(net);
  await camp.hooks.apply(0, { type: 'assign', member: 'lantern-vessa-thornwick', to: 0 });
  await camp.hooks.apply(0, { type: 'ready', on: true });
  await camp.hooks.apply(0, { type: 'scenario', id: 'salt-vault' });
  await camp.hooks.apply(0, { type: 'start' });
  assert.equal(camp.session.phase, 'table');
  const again = make();
  const table = await again.resume();
  assert.ok(table, 'the table reopens from its journal');
  assert.equal(table!.history.length, current!.history.length);
  localStorage.removeItem(playKey(room));
  const lost = make();
  assert.equal(await lost.resume(), undefined);
  assert.equal(lost.session.phase, 'camp', 'with no table to reopen the party is back in camp');
  void campKey;
});

test('results: experience with the success bonus, gold, and the heroes with no character are left out', () => {
  const { result, record } = outcomeResult({ scenario: 'salt-vault', title: 'The Salt Vault', success: true, level: 2,
    heroes: [{ name: 'A', xp: 3, coins: 12, resources: null, treasures: ['12', '?'] }, { name: 'B', xp: 0, coins: 0, treasures: [] }, { name: 'C', xp: 9, coins: 9, treasures: [] }] },
  ['one', 'two'], { one: 'One' });
  assert.deepEqual(record.results, { one: { xp: 3 + 8, gold: 12, checks: 0 }, two: { xp: 8, gold: 0, checks: 0 } });
  assert.deepEqual(record.treasures, [{ treasure: '12', member: 'one' }], 'only numbered treasures go to the campaign');
  assert.equal(result.members.length, 2);
  assert.equal(result.members[0].name, 'One');
  const lost = outcomeResult({ scenario: 's', title: 'T', success: false, level: 1, heroes: [{ name: 'A', xp: 2, coins: 5, treasures: [] }] }, ['one']);
  assert.equal(lost.record.results.one.xp, 2, 'no success bonus on a loss');
  assert.equal(lost.record.results.one.gold, 5, 'but the gold stays');

  const rewards = Array.from({ length: 53 }, (_, i) => i === 52 ? 'gold:17' : 'gold:1');
  const disclosed = outcomeResult({ scenario: 's', title: 'T', success: true, level: 1, heroes: [{ name: 'A', xp: 0, coins: 0, treasures: ['53'] }] }, ['one'], {}, { progress: { treasures: rewards } } as CampaignRules);
  assert.deepEqual(disclosed.result.treasureRewards, { '53': '17 gold' }, 'the camp result carries a resolved numbered treasure reward');
});
