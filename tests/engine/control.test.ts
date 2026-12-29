// Control without seats: everyone who opens the room link is a player; a character has at most one controlling player
// (who may control several, or none); readiness belongs to characters; a player with no characters only watches and never
// blocks anything; a dropped player's characters stay theirs, and their own link resumes them. Old seat links, saves and
// journals keep their meaning (seat N is player N). Headless, over the bench's fake transport.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeNet } from '../../src/bench/fake-net';
import { bundledJournal, bundledReopen, bundledRules, bundledTable } from '../../src/camp/bundled';
import { openCamp, type Table } from '../../src/camp/host';
import { readSave, startCheck, type CampSave } from '../../src/camp/state';
import type { CampView } from '../../src/camp/view';
import { codeParts, heartbeat, hostSession, isOnline, joinSession, parseInvite, playerInvite, roomInvite, rosterKey, seatInvite, tableCode, transport, useTransport, type PlayerInfo, type SessionInfo } from '../../src/play/net';
import type { Action, PlayState, PlayView } from '../../src/play/rules';
import { table } from './helpers';
import { sleep, until, useFakeClock } from './clock';

useFakeClock();

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_k: string, _o: unknown, fn: (l: unknown) => Promise<void>) => fn({}) } } });

const VESSA = 'lantern-vessa-thornwick', ORRIN = 'grave-orrin-ashgrove', MIRELLE = 'tide-mirelle-dunmore';

test('a table code carries a room link; room, player and older seat links parse', () => {
  const offline = tableCode(), online = tableCode(true);
  assert.equal(isOnline(offline), false);
  assert.equal(isOnline(online), true);
  assert.ok(codeParts(offline).watch && codeParts(online).watch);
  const room = parseInvite(roomInvite(offline)!);
  assert.deepEqual([room.kind, room.seat], ['room', undefined]);
  const personal = parseInvite(playerInvite(offline, 'a'.repeat(32)));
  assert.deepEqual([personal.kind, personal.identity], ['player', 'a'.repeat(32)]);
  assert.equal(parseInvite(seatInvite(offline, 2)).seat, 2, 'an older seat link still parses, as its number');
  assert.equal(parseInvite(roomInvite(online, 'hostid')!).hostId, 'hostid');
  assert.equal(parseInvite(playerInvite(online, 'b'.repeat(32), 'hostid')).hostId, 'hostid');
  assert.throws(() => parseInvite(`${offline.split('.')[0]}.w.not-a-secret`), /Invalid invitation/);
  assert.throws(() => parseInvite(`${offline.split('.')[0]}.p.short`), /Invalid invitation/);
  assert.throws(() => parseInvite(`${offline.split('.')[0]}.7.${crypto.randomUUID()}`), /Invalid invitation/, 'there are no seats past the third');
  // A code made before the room link has none, and its seat links work as they did.
  const old = offline.split('.').slice(0, 4).join('.');
  assert.equal(roomInvite(old), null);
  assert.equal(parseInvite(seatInvite(old, 1)).seat, 1);
});

async function camp(options: { names?: boolean } = {}) {
  const saved = { ...heartbeat }, wire = { ...transport };
  Object.assign(heartbeat, { pingMs: 30, lostMs: 200 });
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  void options;
  const code = tableCode();
  const room = code.split('.')[0];
  const rules = bundledRules();
  let party = bundledJournal();
  let current: Table | null = null;
  const c = openCamp({ room, edition: 'bundled', rules, hostName: 'Hiral', party: { load: () => party, save: j => { party = j; } },
    openTable: async (plan, seed) => { const o = bundledTable(plan, seed); current = o.table; return o; }, reopenTable: async j => { current = bundledReopen(j); return current; },
    outcome: () => null, closeTable: () => { current = null; } });
  const hostInfo: SessionInfo<CampView>[] = [];
  const host = hostSession<Action, PlayState, PlayView, CampView>(code, { camp: c.hooks, render: () => {}, onInfo: i => hostInfo.push(i), hostName: 'Hiral',
    holds: id => Object.values(c.session.assign).includes(id) || Boolean((current as Table | null)?.history.at(-1)?.heroes.some(h => h.seat === id)),
    onRemoved: id => { for (const h of (current as Table | null)?.history.at(-1)?.heroes ?? []) if (h.seat === id) host.submit({ type: 'release', hero: h.id }); } });
  c.attach(host);
  const players: ReturnType<typeof person>[] = [];
  /** Someone opens a link: the room link by default. */
  function person(name: string, invite = roomInvite(code)!) {
    const infos: (SessionInfo<CampView> | null)[] = [];
    const views: (PlayView | null)[] = [];
    const welcomes: { seat: number; invite?: string }[] = [];
    const handle = joinSession<Action, PlayView, CampView>(invite, { render: v => views.push(v), onInfo: i => infos.push(i), name, onWelcome: (seat, link) => welcomes.push({ seat, invite: link }) });
    const p = { name, handle, infos, views, welcomes, info: () => infos.filter(Boolean).at(-1)!, view: () => views.filter(Boolean).at(-1) ?? null };
    players.push(p);
    return p;
  }
  const done = () => { for (const p of players) p.handle.close(); host.close(); net.close(); Object.assign(heartbeat, saved); useTransport(wire); };
  return { net, code, camp: c, host, hostInfo, person, done, current: () => current as Table | null, players: () => hostInfo.at(-1)!.players };
}
const names = (players: PlayerInfo[]) => players.map(p => [p.seat, p.name]);

test('everyone who opens the room link is a player: a name, no characters, no approval, nothing to wait for', async () => {
  const t = await camp();
  const mira = t.person('  Mira  ');
  const vessa = t.person('Vessa');
  try {
    await until(() => mira.info()?.camp && vessa.info()?.camp);
    assert.deepEqual(names(t.players()), [[0, 'Hiral'], [1, 'Mira'], [2, 'Vessa']], 'each gets a player id');
    assert.equal(mira.handle.seat, 1);
    assert.equal(mira.info().camp!.members.length, 6, 'the whole party is in view');
    assert.deepEqual(t.camp.session.assign, {}, 'and nobody holds anything');
    // The welcome carries their own link, which is their identity.
    await until(() => mira.welcomes.length > 0);
    assert.equal(mira.welcomes[0].seat, 1);
    assert.equal(parseInvite(mira.welcomes[0].invite!).kind, 'player');
    // They can chat, rename themselves and make a character of their own on the bench, all without the host.
    mira.handle.chat('hello');
    await until(() => t.host.chatLog().some(l => l.text === 'hello' && l.name === 'Mira'));
    assert.equal(mira.handle.rename('Mira the Bold'), true);
    await until(() => t.players().some(p => p.name === 'Mira the Bold'));
    assert.equal(t.camp.session.players['1'], 'Mira the Bold');
    assert.equal(mira.handle.submitCamp({ type: 'edit', action: { type: 'recruit', name: 'Pip', classId: 'lantern' } }), true);
    await until(() => t.camp.campaign.members.some(m => m.name === 'Pip'));
    assert.equal(t.camp.campaign.members.find(m => m.name === 'Pip')!.player, 'Mira the Bold');
    // A player takes an uncontrolled character, gives it up; another takes it; a third cannot take a held one.
    mira.handle.submitCamp({ type: 'assign', member: VESSA, to: 1 });
    await until(() => t.camp.session.assign[VESSA] === 1);
    vessa.handle.submitCamp({ type: 'assign', member: VESSA, to: 2 });
    await until(() => /holds this character/.test(vessa.info().error ?? ''));
    mira.handle.submitCamp({ type: 'assign', member: VESSA, to: null });
    await until(() => !(VESSA in t.camp.session.assign));
    vessa.handle.submitCamp({ type: 'assign', member: VESSA, to: 2 });
    await until(() => t.camp.session.assign[VESSA] === 2);
    // One player may hold several; the host acts on all and reassigns.
    vessa.handle.submitCamp({ type: 'assign', member: ORRIN, to: 2 });
    await until(() => t.camp.session.assign[ORRIN] === 2);
    assert.equal(await t.host.submitCamp({ type: 'assign', member: ORRIN, to: 1 }), true, 'the host moves what another player holds');
    assert.equal(t.camp.session.assign[ORRIN], 1);
  } finally { t.done(); }
});

test('readiness is per character: a player with none never blocks, and joining or leaving does not change the start', async () => {
  const t = await camp();
  const vessa = t.person('Vessa');
  try {
    await until(() => vessa.info()?.camp);
    await t.host.submitCamp({ type: 'assign', member: VESSA, to: 1 });
    await t.host.submitCamp({ type: 'assign', member: ORRIN, to: 0 });
    await t.host.submitCamp({ type: 'scenario', id: 'salt-vault' });
    assert.deepEqual(startCheck(t.camp.session).waiting, [VESSA, ORRIN]);
    // A watcher comes: nothing changes. Their ready mark is nothing; they leave: nothing changes.
    const mira = t.person('Mira');
    await until(() => t.players().some(p => p.name === 'Mira') && mira.info()?.camp);
    assert.deepEqual(startCheck(t.camp.session).waiting, [VESSA, ORRIN]);
    assert.equal(mira.handle.submitCamp({ type: 'ready', on: true }), true);
    await sleep(60);
    assert.deepEqual(t.camp.session.ready, {}, 'nothing of theirs to ready');
    // The characters' players ready them; the host marks the one that is theirs.
    vessa.handle.submitCamp({ type: 'ready', on: true, member: VESSA });
    await until(() => t.camp.session.ready[VESSA] === true);
    assert.equal(startCheck(t.camp.session).everyoneReady, false, 'the host\'s character has not been marked');
    mira.handle.close();
    await until(() => !t.players().some(p => p.name === 'Mira'), 4000);
    assert.equal(await t.host.submitCamp({ type: 'ready', on: true }), true, 'the host readies everything it holds');
    assert.equal(startCheck(t.camp.session).everyoneReady, true);
    assert.equal(await t.host.submitCamp({ type: 'start' }), true, 'and the party sets out: no one else was ever waited for');
  } finally { t.done(); }
});

test('a player who drops keeps their characters; their own link resumes them; the host can move them or remove the player', async () => {
  const t = await camp();
  const first = t.person('Vessa');
  try {
    await until(() => first.welcomes.length > 0 && first.info()?.camp);
    const link = first.welcomes[0].invite!;
    first.handle.submitCamp({ type: 'assign', member: VESSA, to: 1 });
    await until(() => t.camp.session.assign[VESSA] === 1);
    first.handle.submitCamp({ type: 'assign', member: MIRELLE, to: 1 });
    await until(() => t.camp.session.assign[MIRELLE] === 1);
    first.handle.close();
    await until(() => t.players().find(p => p.seat === 1)?.away === true);
    const gone = t.players().find(p => p.seat === 1)!;
    assert.equal(gone.away, true, 'shown as away');
    assert.equal(t.camp.session.assign[VESSA], 1, 'and still theirs');
    // Their own link (any device) is the same player again.
    const back = t.person('Vessa', link);
    await until(() => back.info()?.camp && t.players().find(p => p.seat === 1)?.connected === true);
    assert.equal(back.handle.seat, 1);
    assert.equal(t.players().filter(p => !p.host).length, 1, 'no second player');
    assert.equal(t.camp.session.assign[VESSA], 1);
    assert.equal(t.camp.session.players['1'], 'Vessa', 'their name stays');
    // Removing them frees their characters and closes the link.
    t.host.kick(1);
    await until(() => !(VESSA in t.camp.session.assign) && !(MIRELLE in t.camp.session.assign));
    assert.equal(t.players().some(p => p.seat === 1), false);
    const again = t.person('Vessa', link);
    await sleep(250);
    assert.equal(again.info(), undefined, 'a removed player\'s link is refused');
  } finally { t.done(); }
});

test('a link made for a player works before they arrive, and is the same player on every device', async () => {
  const t = await camp();
  try {
    const made = t.host.invite('Orrin');
    assert.equal(made.id, 1);
    assert.deepEqual(t.players().filter(p => p.invited).map(p => p.name), ['Orrin'], 'listed as invited');
    const link = t.host.playerLink(1)!;
    const arriving = t.person('Orrin', link);
    await until(() => arriving.info()?.camp);
    assert.equal(arriving.handle.seat, 1);
    assert.equal(t.players().find(p => p.seat === 1)!.invited, undefined);
    // A second device with the same link takes over: the first is told it has been replaced.
    const second = t.person('Orrin', link);
    await until(() => second.info()?.camp);
    assert.equal(t.players().filter(p => !p.host).length, 1);
    // An unknown personal link is refused.
    const stranger = t.person('X', playerInvite(t.code, 'c'.repeat(32)));
    await sleep(150);
    assert.equal(stranger.info(), undefined);
  } finally { t.done(); }
});

test('older seat links still open: seat N is player N, and the room link does not take their number', async () => {
  const t = await camp();
  const old = t.person('Vessa', seatInvite(t.code, 2));
  const fresh = t.person('Mira');
  try {
    await until(() => old.info()?.camp && fresh.info()?.camp);
    assert.equal(old.handle.seat, 2, 'seat 2 is player 2');
    assert.equal(old.welcomes.length, 0, 'it needs no new link');
    assert.equal(fresh.handle.seat, 1, 'a newcomer takes the first free id');
    // Reopening the same older link resumes the same player.
    old.handle.close();
    const again = t.person('Vessa', seatInvite(t.code, 2));
    await until(() => again.info()?.camp);
    assert.equal(again.handle.seat, 2);
    assert.deepEqual(names(t.players()), [[0, 'Hiral'], [1, 'Mira'], [2, 'Vessa']]);
  } finally { t.done(); }
});

test('saves from the seats era load: seat numbers are player ids and per-seat ready marks become the characters\' own', () => {
  const save = { version: 1, base: { version: 1, players: { 0: 'Hiral', 1: 'Vessa', 2: 'Orrin' }, assign: { a: 1, b: 1, c: 2 }, ready: { 1: true, 2: false }, scenario: 'salt-vault', phase: 'camp', tables: 0, table: null, last: null }, commands: [] };
  const read = readSave(JSON.stringify(save)) as CampSave;
  assert.deepEqual(read.base.ready, { a: true, b: true }, 'a ready seat is ready for each of its characters');
  assert.deepEqual(read.base.assign, { a: 1, b: 1, c: 2 });
  // A journal's commands as an older camp wrote them still replay: a seat's ready command readies its characters.
  assert.equal(readSave(JSON.stringify({ ...save, base: { ...save.base, ready: {} }, commands: [{ id: '1', seat: 1, action: { type: 'ready', on: true } }] }))!.commands.length, 1);
});

test('at a table a player with no character is only watching: they see the board with no hand, their commands are turned away, and the round advances without them', async () => {
  const t = await camp();
  const vessa = t.person('Vessa');
  try {
    await until(() => vessa.info()?.camp);
    for (const [m, to] of [[VESSA, 1], [ORRIN, 0]] as const) assert.equal(await t.host.submitCamp({ type: 'assign', member: m, to }), true);
    assert.equal(await t.host.submitCamp({ type: 'scenario', id: 'salt-vault' }), true);
    assert.equal(await t.host.submitCamp({ type: 'start', anyway: true }), true);
    await until(() => vessa.view() !== null);
    // A watcher joins mid-round.
    const mira = t.person('Mira');
    await until(() => mira.view() !== null);
    const w = mira.view()!;
    assert.deepEqual(w.controls, []);
    assert.ok(w.heroes.every(h => h.hand === null), 'no hand is shown');
    assert.equal(mira.handle.submit({ type: 'note', text: 'hi' }), true, 'a note is allowed');
    assert.equal(mira.handle.submit({ type: 'long-rest', lose: 0 } as Action), true, 'a second is held until the first is answered');
    assert.equal(mira.handle.submit({ type: 'end-turn' }), false, 'and no third');
    await until(() => (t.current()?.history.length ?? 0) > 1);
    await sleep(40);
    // Their play is refused with the reason.
    const before = t.current()!.history.length;
    mira.handle.submit({ type: 'end-turn' });
    await until(() => /watching/.test(mira.info().error ?? ''));
    assert.equal(t.current()!.history.length, before, 'nothing changed');
    // The two characters choose; the watcher leaves in the middle; the round goes on without a word to them.
    const state = () => t.current()!.history.at(-1)!;
    for (const mine of state().heroes.filter(h => h.seat === 0)) {
      assert.equal(t.host.submit({ type: 'plan', plan: { cards: [mine.hand[0], mine.hand[1]], lead: mine.hand[0] }, hero: mine.id }), true);
    }
    mira.handle.close();
    await until(() => !t.players().some(p => p.name === 'Mira'), 4000);
    const theirs = state().heroes.find(h => h.seat === 1)!;
    assert.equal(state().phase, 'select', 'the table waits for the character that has not chosen');
    assert.equal(vessa.handle.submit({ type: 'plan', plan: { cards: [theirs.hand[0], theirs.hand[1]], lead: theirs.hand[0] }, hero: theirs.id }), true);
    await until(() => state().phase === 'turns');
  } finally { t.done(); }
});

test('at a table a character without a player waits; the host plays it, hands it on or removes the player who held it', async () => {
  const t = await camp();
  const vessa = t.person('Vessa');
  try {
    await until(() => vessa.info()?.camp);
    for (const [m, to] of [[VESSA, 1], [ORRIN, 0]] as const) await t.host.submitCamp({ type: 'assign', member: m, to });
    await t.host.submitCamp({ type: 'scenario', id: 'salt-vault' });
    await t.host.submitCamp({ type: 'start', anyway: true });
    await until(() => vessa.view() !== null);
    const state = () => t.current()!.history.at(-1)!;
    const hero = state().heroes.find(h => h.seat === 1)!;
    // The player gives their character up: nobody controls it, and it is not theirs to plan for.
    assert.equal(vessa.handle.submit({ type: 'release', hero: hero.id }), true);
    await until(() => state().heroes.find(h => h.id === hero.id)!.seat === null);
    for (const mine of state().heroes.filter(h => h.seat === 0)) t.host.submit({ type: 'plan', plan: { cards: [mine.hand[0], mine.hand[1]], lead: mine.hand[0] }, hero: mine.id });
    assert.equal(state().phase, 'select', 'the round waits for the uncontrolled character');
    // They take it back (a claim that keeps what they hold).
    await until(() => vessa.view() !== null && vessa.view()!.heroes.find(h => h.id === hero.id)!.seat === null);
    await sleep(60);
    assert.equal(vessa.handle.submit({ type: 'claim', hero: hero.id, keep: true }), true);
    await until(() => state().heroes.find(h => h.id === hero.id)!.seat === 1);
    // The host removing the player releases what they held, and then plays it.
    t.host.kick(1);
    await until(() => state().heroes.find(h => h.id === hero.id)!.seat === null);
    assert.equal(t.host.submit({ type: 'claim', hero: hero.id, keep: true }), true);
    const taken = state().heroes.find(h => h.id === hero.id)!;
    assert.equal(t.host.submit({ type: 'plan', plan: { cards: [taken.hand[0], taken.hand[1]], lead: taken.hand[0] }, hero: taken.id }), true);
    await until(() => state().phase === 'turns');
  } finally { t.done(); }
});

test('the host\'s roster survives a restart: identities, ids and removed players', async () => {
  const t = await camp();
  const vessa = t.person('Vessa');
  try {
    await until(() => vessa.welcomes.length > 0);
    const link = vessa.welcomes[0].invite!;
    const stored = JSON.parse(store.get(rosterKey(t.code.split('.')[0]))!);
    assert.equal(Object.values(stored.identities).includes(1), true);
    vessa.handle.close();
    t.host.close();
    // A new host process over the same storage knows the player.
    const second = hostSession<Action, PlayState, PlayView, CampView>(t.code, { camp: t.camp.hooks, render: () => {}, hostName: 'Hiral' });
    t.camp.attach(second);
    const back = t.person('Vessa', link);
    await until(() => back.info()?.camp);
    assert.equal(back.handle.seat, 1, 'the same player, after the host reloaded');
    second.close();
  } finally { t.done(); }
});

// ---- the engine: players are ids, not chairs -----------------------------------------------------------------------

test('any player id may act: a character\'s player is whoever holds it, with no limit of four', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim', hero: 'rope', seat: 7 }, 0);
  t.act({ type: 'claim', hero: 'monk', seat: 12, keep: true }, 0);
  assert.deepEqual(t.state().heroes.map(h => h.seat), [7, null, 12].map((x, i) => (i === 1 ? t.state().heroes[1].seat : x)));
  // The player of a character plans for it; another player may not.
  const rope = t.state().heroes.find(h => h.id === 'rope')!;
  assert.throws(() => t.act({ type: 'plan', plan: { cards: [rope.hand[0], rope.hand[1]], lead: rope.hand[0] }, hero: 'rope' }, 12), /not your character/);
  t.act({ type: 'plan', plan: { cards: [rope.hand[0], rope.hand[1]], lead: rope.hand[0] }, hero: 'rope' }, 7);
  assert.ok(t.state().heroes.find(h => h.id === 'rope')!.plan);
  assert.throws(() => t.act({ type: 'note', text: 'x' }, 5000), /Unknown player/);
});

test('release: a player gives a character up, the host takes one from anyone, and nobody else may', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim', hero: 'rope', seat: 3 }, 0);
  assert.throws(() => t.act({ type: 'release', hero: 'rope' }, 4), /not your character/);
  assert.throws(() => t.act({ type: 'release', hero: 'monk' }, 3), /not your character/, 'another player\'s character is not theirs to give up');
  t.act({ type: 'release', hero: 'rope' }, 3);
  assert.equal(t.state().heroes.find(h => h.id === 'rope')!.seat, null);
  assert.throws(() => t.act({ type: 'release', hero: 'rope' }, 0), /Nobody controls/);
  t.act({ type: 'claim', hero: 'rope', seat: 3, keep: true }, 0);
  const text = t.act({ type: 'release', hero: 'rope' }, 0).event!;
  assert.match(text, /no player now.*ruling/, 'the host taking it is logged as a ruling');
  // An uncontrolled character holds the round: it is not ready until someone plans for it.
  const s = t.state();
  assert.equal(s.heroes.find(h => h.id === 'rope')!.seat, null);
});

test('a player with no character may take one, note and propose, and nothing else', () => {
  const t = table('push-into-trap');
  const ask = (seat: number, action: Action) => t.rules.allows(t.history, { seat, action });
  assert.equal(ask(9, { type: 'claim', hero: 'rope' }), null);
  assert.equal(ask(9, { type: 'note', text: 'x' }), null);
  assert.match(ask(9, { type: 'end-turn' }) ?? '', /watching/);
  assert.match(ask(9, { type: 'monster', step: { kind: 'pick' } } as unknown as Action) ?? '', /watching/);
  assert.equal(ask(0, { type: 'end-turn' }), null, 'the host may do anything');
  assert.equal(ask(1, { type: 'end-turn' }), null, 'a character\'s player may');
});
