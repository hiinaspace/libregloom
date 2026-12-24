// Round 8, GM mode: the staged batch every seat is told about, what a paused table lets a seat send, the draw overrides (a named
// modifier card, ability card and lost discard), shield and bless/curse edits, and pings over the session.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeNet } from '../../src/bench/fake-net';
import { attachStage, overlayPending, pauseGate, paused, stageEdit, staged, viewPatch, type PendingBatch } from '../../src/play/gm-stage';
import { heartbeat, hostTable, joinTable, PING_GAP_MS, seatInvite, signals, tableCode, transport, useTransport, type PingNote } from '../../src/play/net';
import type { Action, PlayState, PlayView } from '../../src/play/rules';
import { cardId, onMonsterTurn, table } from './helpers';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_k: string, _o: unknown, fn: (l: unknown) => Promise<void>) => fn({}) } } });
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw Error('timed out'); await sleep(10); } };

// ---- the rules: shield, bless and curse, and the draws the host may name -------------------------------------------------

test('shield points are set by hand, and a bless or curse can be taken out again', () => {
  const t = table('conditions-gallery');
  t.act({ type: 'bonus', figure: 'rope', shield: 2, retaliate: 0, reason: 'set by hand' });
  assert.equal(t.fig('rope').shield, 2);
  t.act({ type: 'bonus', figure: 'rope', shield: 1, retaliate: 0 });
  assert.equal(t.fig('rope').shield, 1);
  assert.throws(() => t.act({ type: 'bonus', figure: 'rope', shield: -1, retaliate: 0 }), /Choose a figure/);

  const heroDeck = () => t.state().heroes.find(h => h.id === 'rope')!.deck.draw;
  assert.equal(heroDeck().filter(c => c === 'bless').length, 0);
  t.act({ type: 'modifier-card', figure: 'rope', card: 'bless' });
  t.act({ type: 'modifier-card', figure: 'rope', card: 'curse' });
  assert.equal(heroDeck().filter(c => c === 'bless').length, 1);
  const before = heroDeck().length;
  t.act({ type: 'modifier-card', figure: 'rope', card: 'bless', remove: true });
  assert.equal(heroDeck().filter(c => c === 'bless').length, 0);
  assert.equal(heroDeck().length, before - 1);
  assert.match(t.state().event, /takes a bless card out of/);
  t.act({ type: 'modifier-card', figure: 'rope', card: 'curse', remove: true });
  assert.equal(heroDeck().includes('curse'), false);
  assert.throws(() => t.act({ type: 'modifier-card', figure: 'rope', card: 'curse', remove: true }), /There is no curse card/);
});

test('an attack with a named modifier card draws that card out of the deck', () => {
  const t = table('conditions-gallery', 11);
  const heroes = () => t.state().heroes.find(h => h.id === 'rope')!;
  const left = [...heroes().deck.draw];
  const named = left.find(c => /^(x2|null|[+-]\d)$/.test(c) && c !== left[0])!;
  t.act({ type: 'attack', attacker: 'rope', target: 'hound-1', value: 2, force: [named] });
  assert.ok(heroes().deck.discard.includes(named), 'the named card came out of the deck');
  assert.ok(heroes().deck.draw.length < left.length);
});

test('a short rest loses the discard the host names, or one at random; a seat other than the host cannot name it', () => {
  const t = table('long-rest', 5);
  const monk = t.state().heroes[0];
  const discard = [...monk.discard];
  assert.ok(discard.length >= 2);
  const named = discard[1];
  t.act({ type: 'short-rest', hero: monk.id, gm: true, lose: named });
  assert.equal(t.state().heroes.find(h => h.id === monk.id)!.lost.at(-1), named);
  assert.match(t.state().event, /named by the host/);

  const other = table('long-rest', 5);
  const was = [...other.state().heroes.find(h => h.id === monk.id)!.discard];
  other.act({ type: 'short-rest', hero: monk.id });
  assert.ok(was.includes(other.state().heroes.find(h => h.id === monk.id)!.lost.at(-1)!), 'random: one of the discard');
  assert.match(other.state().event, /at random/);
  assert.throws(() => table('long-rest', 5).act({ type: 'short-rest', hero: monk.id, lose: 999 }), /discard|rest/i);
});

test('the host may name the ability card a monster group drew, or have another drawn at random; the order follows', () => {
  const base = table('monster-round', 3);
  const classId = base.state().figures.find(f => f.kind === 'monster')!.classId!;
  const t = onMonsterTurn(base, classId, 'off');
  const deck = () => t.state().monsterDecks[classId];
  // Put the group back before its turn: it sits at the end of the order, so it has not acted.
  t.content.monsterCards.set(9001, { id: 9001, file: 'test', initiative: 25, shuffle: false, data: null });
  t.content.monsterCards.set(9002, { id: 9002, file: 'test', initiative: 5, shuffle: false, data: null });
  const s = structuredClone(t.state()); s.turn = 0; s.monsterDecks[classId].draw = [9001, 9002]; t.history.push({ ...s, parentRevision: t.history.length - 1 });
  const old = deck().current!;
  const other = deck().draw.find(id => id !== old)!;
  const size = deck().draw.length;
  t.act({ type: 'gm', edit: { kind: 'ability', classId, card: other } });
  assert.equal(deck().current, other);
  assert.ok(deck().draw.includes(old) && !deck().draw.includes(other), 'the drawn card went back into the deck');
  assert.equal(deck().draw.length, size, 'the pile keeps its size');
  const entry = t.state().order.find(e => e.kind === 'monster' && e.classId === classId)!;
  assert.equal(entry.initiative, 25);
  assert.equal(t.state().order[0].kind, 'hero');
  t.act({ type: 'gm', edit: { kind: 'ability', classId, card: 9002 } });
  assert.deepEqual(t.state().order.map(e => e.initiative), [5, 10, 10, 10], 'a lower card moves the group up the order');
  assert.equal(t.state().order[0].kind, 'monster');
  // At random: another card (or the same one if the deck holds nothing else).
  t.act({ type: 'gm', edit: { kind: 'ability', classId, card: null } });
  assert.notEqual(deck().current, null);
  assert.throws(() => t.act({ type: 'gm', edit: { kind: 'ability', classId, card: 987654 } }), /not left in the deck/);
});

// ---- the staged batch: what the host sees, and what every seat is told ---------------------------------------------------

function staging() {
  const t = table('conditions-gallery');
  attachStage({ table: () => ({ history: t.history, rules: t.rules, cardName: id => String(id) }), changed: () => {}, refused: m => { throw Error(m); } });
  return t;
}

test('staged edits are off the journal; seats are told the pending batch, and it applies as the table the host sees', () => {
  const t = staging();
  const base = t.history.length - 1;
  const hound = t.fig('hound-1');
  assert.equal(staged.active, false);
  const free = t.rules.view(t.history, 0).board.rooms.filter(r => r.revealed).flatMap(r => r.tiles).find(h => { try { t.rules.apply(t.history, { id: 'probe', revision: t.history.length - 1, seat: 0, action: { type: 'gm', edit: { kind: 'teleport', figure: 'hound-1', hex: h } } }); return true; } catch { return false; } })!;
  assert.equal(stageEdit({ type: 'gm', edit: { kind: 'teleport', figure: 'hound-1', hex: free } }), true);
  assert.equal(stageEdit({ type: 'hp', figure: 'rope', delta: -2 }), true);
  assert.equal(t.history.length - 1, base, 'nothing was journaled');
  assert.equal(staged.edits, 2);
  const live = t.rules.view(t.history, 1);
  const pending = staged.pendingFor(1, live);
  assert.equal(pending.edits, 2);
  assert.equal(pending.base, live.revision);
  assert.deepEqual(pending.ghosts, [{ figure: 'hound-1', hex: hound.hex }]);
  assert.ok(pending.summary.some(l => /HP \d+ → \d+/.test(l)), pending.summary.join(' | '));
  assert.ok(pending.patch && !('log' in pending.patch) && !('seat' in pending.patch), 'the patch carries neither the log nor the seat');
  assert.ok(Object.keys(pending.patch!).length < Object.keys(live).length / 2, 'only what differs');
  // A guest draws the host's staged table: the figure is over there, the log has one waiting line.
  const shown = overlayPending(JSON.parse(JSON.stringify(live)) as PlayView, JSON.parse(JSON.stringify(pending)) as PendingBatch);
  assert.deepEqual(shown.figures.find(f => f.id === 'hound-1')!.hex, free);
  assert.equal(shown.figures.find(f => f.id === 'rope')!.hp, t.fig('rope').hp - 2);
  assert.equal(shown.log.length, live.log.length + 1);
  assert.match(shown.log.at(-1)!.text, /adjusting the table: 2 changes waiting/);
  // The guest's own live view is untouched, and a batch for another revision is ignored.
  assert.equal(live.figures.find(f => f.id === 'rope')!.hp, t.fig('rope').hp);
  assert.equal(overlayPending(live, { ...pending, base: pending.base - 1 }), live);
  assert.equal(paused(pending, live), true);
  assert.equal(paused({ ...pending, base: live.revision + 1 }, live), false);
  // Committing the same list as one journal entry gives the table the host saw.
  const taken = staged.take()!;
  t.act({ type: 'gm-commit', actions: taken.actions, summary: taken.summary });
  assert.equal(t.fig('rope').hp, shown.figures.find(f => f.id === 'rope')!.hp);
  assert.deepEqual(t.fig('hound-1').hex, free);
  assert.equal(staged.active, false);
  assert.equal(staged.pendingFor(1, t.rules.view(t.history, 1)).patch, null, 'nothing staged: paused only');
});

test('undoing the last staged edit, and an edit the rules refuse, leave the stage as it was', () => {
  const t = staging();
  stageEdit({ type: 'hp', figure: 'rope', delta: -1 });
  stageEdit({ type: 'condition', figure: 'rope', condition: 'wound', on: true });
  assert.equal(staged.edits, 2);
  staged.undoLast();
  assert.equal(staged.edits, 1);
  assert.throws(() => stageEdit({ type: 'hp', figure: 'nobody', delta: -1 }), /GM edit refused/);
  assert.equal(staged.edits, 1);
  staged.undoLast();
  assert.equal(staged.active, false);
  void t;
});

test('a staged batch follows the live table: a command that lands is not lost, and one that no longer fits drops the stage', () => {
  const t = staging();
  stageEdit({ type: 'hp', figure: 'rope', delta: -1 });
  const hpThen = t.fig('rope').hp;
  t.act({ type: 'note', text: 'a word' });
  const pending = staged.pendingFor(1, t.rules.view(t.history, 1));
  assert.equal(pending.base, t.history.length - 1);
  assert.equal(pending.edits, 1, 'restaged on the new table');
  assert.equal(pending.patch && (pending.patch as { figures: PlayView['figures'] }).figures.find(f => f.id === 'rope')!.hp, hpThen - 1);
  staged.clear();
});

test('viewPatch lists only the fields that differ', () => {
  const t = table('conditions-gallery');
  const a = t.rules.view(t.history, 1);
  assert.deepEqual(viewPatch(a, a), {});
});

// ---- what a paused table lets a seat send --------------------------------------------------------------------------------

test('hand edits are the host\'s alone; while the host adjusts the table a seat may only choose cards, take a character, or ask to go back', () => {
  for (const type of ['door', 'trap', 'loot', 'hp', 'condition', 'bonus', 'element', 'zone', 'xp', 'modifier-card', 'gm', 'gm-commit', 'result']) {
    assert.match(pauseGate(2, { type }, { gm: false }) ?? '', /Only the host/, type);
    assert.equal(pauseGate(0, { type }, { gm: true }), null, `${type}: the host may`);
  }
  assert.equal(pauseGate(2, { type: 'move' }, { gm: false }), null);
  assert.match(pauseGate(2, { type: 'move' }, { gm: true }) ?? '', /adjusting the table/);
  assert.match(pauseGate(1, { type: 'end-turn' }, { gm: true }) ?? '', /adjusting the table/);
  for (const type of ['plan', 'claim', 'propose', 'dismiss']) assert.equal(pauseGate(1, { type }, { gm: true }), null, type);
});

// ---- over the session: pending batch, gate, ping -------------------------------------------------------------------------

async function session(guests: number[] = [1, 2]) {
  const saved = { ...heartbeat }, wire = { ...transport };
  Object.assign(heartbeat, { pingMs: 40, lostMs: 400 });
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const t = table('conditions-gallery');
  const code = tableCode();
  const host = hostTable(code, { seats: 3, apply: t.rules.apply, view: t.rules.view }, t.history, t.journal, () => {}, undefined, undefined, { hostName: 'Hiral' });
  const pending: Record<number, (PendingBatch | null)[]> = {};
  const pings: PingNote[] = [];
  const joined = guests.map(seat => {
    pending[seat] = [];
    const views: PlayView[] = [];
    const messages: string[] = [];
    signals.pending = b => { pending[seat].push(b as PendingBatch | null); };
    const guest = joinTable<Action, PlayView>(seatInvite(code, seat), (v, message) => { if (v) views.push(v); if (message) messages.push(message); }, { name: seat === 1 ? 'Bram' : 'Sorrel' });
    return { seat, guest, views, messages };
  });
  signals.ping = n => pings.push(n);
  const done = () => { for (const j of joined) j.guest.close(); host.close(); net.close(); Object.assign(heartbeat, saved); useTransport(wire); signals.pending = undefined; signals.ping = undefined; signals.gate = undefined; };
  return { t, host, joined, pending, pings, code, done };
}

test('the host\'s pending batch reaches every seat, a late joiner sees it, and clearing it clears it', async () => {
  const s = await session([1]);
  try {
    await until(() => s.joined[0].views.length > 0);
    // Pending state is per seat: each seat's own staged view. (The page does this with the stage; here a plain function stands in.)
    let n = 0;
    signals.setPending!(seat => ({ base: s.t.history.length - 1, edits: ++n, summary: [`for seat ${seat}`], note: '', ghosts: [], patch: null }));
    await until(() => s.pending[1].some(b => b && b.summary[0] === 'for seat 1'));
    // A late joiner is told in the snapshot that welcomes them.
    const late: (PendingBatch | null)[] = [];
    signals.pending = b => { late.push(b as PendingBatch | null); };
    const guest = joinTable<Action, PlayView>(seatInvite(s.code, 2), () => {}, { name: 'Sorrel' });
    try {
      await until(() => late.some(b => b?.summary[0] === 'for seat 2'));
    } finally { guest.close(); }
    signals.pending = b => { s.pending[1].push(b as PendingBatch | null); };
    signals.setPending!(null);
    await until(() => s.pending[1].at(-1) === null);
  } finally { s.done(); }
});

test('while the host has the table paused a seat\'s move is refused with the reason; a hand edit is never taken', async () => {
  const s = await session([1]);
  try {
    const g = s.joined[0];
    await until(() => g.views.length > 0);
    let adjusting = true;
    signals.gate = (seat, action) => pauseGate(seat, action as { type?: string }, { gm: adjusting });
    const count = () => s.t.history.length;
    const before = count();
    const rope = s.t.fig('rope');
    g.guest.submit({ type: 'move', figure: 'rope', hex: { q: rope.hex.q + 1, r: rope.hex.r } } as Action);
    await until(() => g.messages.some(m => /adjusting the table/.test(m)));
    assert.equal(count(), before, 'the move did not land');
    // A hand edit is refused whether or not the host is adjusting.
    adjusting = false;
    g.guest.submit({ type: 'hp', figure: 'rope', delta: -1 } as Action);
    await until(() => g.messages.some(m => /Only the host edits/.test(m)));
    assert.equal(count(), before);
  } finally { s.done(); }
});

test('a ping from a seat reaches the host and the other seat with the sender\'s name, not back to the sender; pings are rate-limited and the hex is checked', async () => {
  const s = await session([1, 2]);
  try {
    await until(() => s.joined.every(j => j.views.length > 0));
    // Every handler is the page's one `signals.ping`; the last seat to join owns `signals.sendPing`, so that is Sorrel pinging.
    const hex = { q: 3, r: 1 };
    assert.equal(signals.sendPing!(hex), true);
    await until(() => s.pings.length >= 2);
    await sleep(80);
    assert.deepEqual(s.pings.map(p => p.from), ['Sorrel', 'Sorrel'], 'the host and the other seat heard it, the sender did not');
    assert.deepEqual(s.pings[0].hex, hex);
    // A hex that is no hex is dropped, and so is a second ping inside the gap.
    const n = s.pings.length;
    signals.sendPing!({ q: 1.5, r: 0 } as unknown as { q: number; r: number });
    signals.sendPing!({ q: 9999, r: 0 });
    await sleep(80);
    assert.equal(s.pings.length, n, 'a hex off any board is not a ping');
    signals.sendPing!({ q: 2, r: 2 });
    await sleep(80);
    assert.equal(s.pings.length, n, `a ping inside ${PING_GAP_MS} ms of the last is dropped`);
    await sleep(PING_GAP_MS);
    signals.sendPing!({ q: 2, r: 2 });
    await until(() => s.pings.length >= n + 2);
  } finally { s.done(); }
});
