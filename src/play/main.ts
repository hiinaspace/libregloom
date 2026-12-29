// Play an imported scenario at a three-seat table. The host loads the private
// import, owns the journal and sends each seat a filtered view; every seat
// (host included) renders only that view and sends commands back.
import { NO_ROOM, remember, saveNow, savedGame } from '../save';
import { hexKey, type Hex } from '../hex';
import { browserFetch, loadCatalog, loadContent, NEEDS_IMPORTER, type BookPage } from './content';
import { ago } from './clock';
import { guestAssets, hostAssets } from '../assets/session';
import { startFilesLink } from '../assets/files-link';
startFilesLink();
import { takeHostAddress } from './host-address';
import { heartbeat, joinSession, LOST, hostTable, isOnline, parseInvite, playKey, roomInvite, roomOf, signals, tableCode, type PlayerInfo } from './net';
import { readScenarioFile, scenarioFile, scenarioFileName } from './scenario-file';
import { peoplePanel, type PeopleIO } from '../camp/people';
import { askName } from '../camp/ui';
import { download, openLoadDialog, openSaveDialog, type FilesIO } from '../camp/files-ui';
import { boardFromView, drawnPlan, readout, readoutText, type Drawn } from './draw-move';
import { drawTo, type PathRules } from '../engine/draw-path';
import { conditionNames, createRules, elementNames, type Action, type CardFace, type Condition, type Draw, type FigureView, type Journal, type PlayView, type Rules, type SeatMember, type Zone } from './rules';
import { nextMonsterAction } from '../engine/monster-turn';
import { placeArea } from '../engine/hero-turn';
import type { MonsterMode } from './monster-state';
import { PlayScene, type Pick } from './scene';
import { planMarks, type PlanMarks } from './plan-marks';
import { loadParty } from '../campaign/api';
import { savePlayResult, successXp } from '../campaign/handoff';
import { EDITIONS, currentEdition, editionName, importBase, importCommand } from '../edition';
import type { ImportedCard, ImportedClass } from '../import/digital';
import { heroCrestSvg } from '../ui/crests';
import { formatAbilityRow } from '../ui-tokens';
import { findFixture, fixtureName, saveFixture, savedFixtures, zooDeck } from '../debug/zoo';
import { fixtureContent, fixtureJournal, toFixture } from '../engine/table';
import { saveMoment } from '../bench/moment';
import { catchUp, gameId } from '../autosave';
import { campSaveOf, hostCamp, joinCamp, type PageHooks } from '../camp/page';
import type { OpenBench } from '../bench/runtime';
import type { Content } from './content';
import type { PlayState } from './rules';
import { $, button, h, nodes, svgBox, type Child } from './dom';
import { paintDecision, type Decision, type DecisionButton } from './decision';
import { undoTarget } from './gm-batch';
import { drawPicker, setDrawVariant, type DrawOption } from './draw-picker';
import { attachStage, HAND_EDITS, overlayPending, pauseGate, paused, stageEdit, staged, type PendingBatch } from './gm-stage';
import { drawKey, isRestoreView, moveHints, type StepPlan } from './animate';
import { createReplay, type ReplayState, type ReplayStep } from './replay';
import { roundSteps, undoneBy } from './replay-span';
import { confirmReset, guardInput, paintBar } from './replay-ui';
import { cardEl, linkHalves, monsterCardEl } from './card-view';
import { itemColumn, loseParts, peekable, pilesEl, selectParts, type HandCtx } from './hand';
import { emptyPick, isComplete, pickedIds, within, type Pick as CardPick } from './hand-pick';
import { readRows } from '../ui/card-text';
import { hpTicksBar } from './plates';
import { nextLevelXp, XP_FOR_LEVEL } from '../campaign/rules';
import { deckPips, drawPopEl, installDeckHover, modCardEl, type DeckView } from './mod-deck';
import { glossOf } from '../ui/glossary';
import { iconHtml } from '../ui/icons';
import { installTooltips } from '../ui/tooltip';
import '../style.css';
import './play.css';
import './layout.css';
import './gm.css';
import { showTreasure } from './guide';
import { installPing, pingAt } from './ping';
import { feedback } from '../feedback';
import type { Mark } from '../feedback/store';

const edition = currentEdition();
let get = browserFetch(importBase(edition));
const stage = $('#stage');
const scene = new PlayScene(stage);

const replay = createReplay({
  fetch: replayViews,
  show: paintReplay,
  settled: boardSettled,
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  changed(state: ReplayState | null) {
    guardInput(Boolean(state));
    paintBar(state, { stop: () => replay.stop(), pause: () => replay.pause(), resume: () => replay.resume(), prev: () => replay.goto((replay.state()?.index ?? 0) - 1), next: () => replay.goto((replay.state()?.index ?? 0) + 1) });
  },
  finish() {
    // Back to the live table, as it is now: no walking from the replayed state, and no draw pop for what happened meanwhile.
    if (!liveView) return;
    drawSeen = drawKey(liveView);
    snapNext = true;
    view = overlay(liveView);
    show(view);
  },
});
Object.assign(window, { playReplay: replay });
Object.assign(window, { playScene: scene, playView: () => view, playDraw: () => (ui.draw ? { route: ui.draw.route, why: ui.draw.why, live: ui.draw.live } : null), playSubmit: (action: Action) => submit(action), playDrawPop: (d: Draw, target: string) => scene.plates.pop(d.attacker, drawPopEl(d, target), 3400) });
const topView = $<HTMLButtonElement>('#top-view');
topView.onclick = () => {
  const top = topView.getAttribute('aria-pressed') !== 'true';
  topView.setAttribute('aria-pressed', String(top));
  scene.setTopView(top);
};

// Drawer toggles for secondary panels (Decks, Party, Log)
const drawerIds = ['monsters-panel', 'party-panel', 'history-panel', 'table-panel'] as const;
let openDrawer: string | null = null;
function setDrawer(id: string | null) {
  openDrawer = openDrawer === id ? null : id;
  for (const d of drawerIds) {
    const el = $(`#${d}`);
    el.hidden = openDrawer !== d;
  }
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-drawer]'))) {
    const active = btn.dataset.drawer === openDrawer;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-expanded', String(active));
  }
  // A hidden drawer has no scrollable height while the log redraws. Once it is
  // visible, land on the newest journal event rather than an old revision.
  if (openDrawer === 'history-panel') requestAnimationFrame(() => {
    const log = $<HTMLOListElement>('#game-log');
    log.scrollTop = log.scrollHeight;
  });
}
for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-drawer]'))) {
  btn.onclick = () => setDrawer(btn.dataset.drawer ?? null);
}
for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-close-drawer]'))) {
  btn.onclick = () => setDrawer(null);
}

let view: PlayView | null = null;
let submit: (action: Action) => void = () => {};
/** The host's table and engine, for running monster turns (see tickMonsters). */
let hostSubmit: ((action: Action) => boolean) | null = null;
let hostError: () => string = () => '';
const delayParam = new URLSearchParams(location.search).get('monsterDelay');
/** The pause between the engine's steps, so a person can follow them (`?monsterDelay=0` for tests). */
const monsterDelay = delayParam !== null && Number.isFinite(Number(delayParam)) ? Number(delayParam) : 700;
/** How a new table runs its monsters: on their own unless `?monsters=step|off` says otherwise. */
const newTableMonsters = (): MonsterMode => {
  const m = new URLSearchParams(location.search).get('monsters');
  return m === 'step' || m === 'off' ? m : 'run';
};
let monsterTimer: ReturnType<typeof setTimeout> | undefined;
let isHost = false;
let hostCode = '';
let hostEdition = edition;
let hostIdentity = '';
/** Who is in the room (the host's session or the host's word to a guest), who this page is, and what this person can do about it (links, names, removing people). */
let playersNow: PlayerInfo[] = [];
let youId = 0;
let peopleBase: Partial<PeopleIO> | null = null;
const playerName = (id: number) => playersNow.find(p => p.seat === id)?.name ?? `Player ${id + 1}`;
/** The log and decisions say "seat 2" where the engine wrote a player id: here it is the player's name. */
const playerText = (text: string) => text.replace(/\b[Ss]eat (\d+)\b/g, (_all, n: string) => playerName(Number(n) - 1));
/** The party's files (camp hosts only): saving and loading characters and the campaign. */
let partyFiles: FilesIO | null = null;
// Local, per-seat interface state; never shared.
const ui = {
  /** Card choices per character (a seat may play several), and the character whose hand and panel show. */
  picks: {} as Record<string, CardPick>, focus: undefined as string | undefined,
  actor: undefined as string | undefined, inspect: undefined as string | undefined, prop: undefined as string | undefined,
  zones: {} as Record<string, Zone>, attack: { value: '', pierce: '0', mode: '', conditions: new Set<Condition>(), curse: false }, attackFor: '',
  /** A rest waiting on a confirm: the long or short rest declared here, and the short rests whose lost card was accepted (by character and round). */
  restConfirm: {} as Record<string, 'long' | 'short'>, restAccepted: new Set<string>(),
  /** The discard to lose on a long rest (by character), picked in the pile or the list. */
  restLose: {} as Record<string, number | undefined>,
  /** The cards picked to lose instead of suffering damage, for the question at one revision. */
  negate: null as { key: string; cards: number[] } | null,
  /** The GM's short rest: the discard named to be lost (absent: drawn at random on commit), by character. */
  restDraw: {} as Record<string, number>,
  /** A half waiting on the answer to "consume?" (a table that resolves halves by hand), and the halves the player declined to consume for (hero, round and source). */
  pendingUse: null as { hero: string; card: number; half: 'top' | 'bottom'; elements: string[]; text: string } | null, payAsked: new Set<string>(),
  /** The attack by hand: the pair the panel shows, what its selects changed, and the modifier cards a GM chose to draw. */
  atkExtra: true,
  atk: { for: '', attacker: undefined as string | undefined, target: undefined as string | undefined, force: ['', ''] as string[] },
  /** The character's card action in progress: the figures picked as targets, the hex picked for a move, the area placed. */
  heroPick: [] as string[], heroHex: null as Hex | null, area: null as { anchor: Hex; orient: number } | null, heroKey: '', skipReason: '',
  /** A move being drawn (the pointer is down) or staged (let go, waiting for Confirm), and the board hex the pointer was last over. */
  draw: null as Drawn | null, drawHex: '',
  /** The initiative-bar entry the pointer is on (a hero id or a monster class), whose cards pop up and whose figures glow. */
  orderHover: '',
  /** The initiative card popup is under the pointer, so its card icons remain reachable. */
  orderPopHover: false,
  /** The figure the camera was last kept clear of the panels for. */
  framed: '', framedStep: '',
  /** GM mode: place figures anywhere and edit the table by hand. Off in normal play; on by default on a rules-zoo fixture. */
  gm: false, gmInit: false,
  /** Leaving GM mode with edits pending opens the summary first (`gmReview`). */
  gmReview: false,
  /** A monster tie option picked (by button or on the board) and waiting for Confirm, and the tie it belongs to. */
  tiePick: null as string | null, tieKey: '',
  /** Whether the goal panel is open (it starts open). */
  goalOpen: true,
};
$<HTMLButtonElement>('#goal-toggle').onclick = () => { ui.goalOpen = !ui.goalOpen; if (view) showGoal(view); };
const gmToggle = $<HTMLButtonElement>('#gm-toggle');
// What rides the session beside the journal: the host's pending batch (guests draw it), what a seat may send while the table is paused, pings.
signals.ping = note => pingAt(note.hex, note.from);
installPing({ canvas: scene.renderer.domElement, hexUnder: (x, y) => scene.pickAt(x, y)?.hex ?? scene.hexUnder(x, y), screenOf: hex => scene.screenOf(hex), send: hex => signals.sendPing?.(hex) ?? false });
signals.pending = batch => { pendingBatch = batch as PendingBatch | null; };
signals.gate = (seat, action) => pauseGate(seat, action as { type?: string }, { gm: ui.gm });
/** Why a guest's own command is not sent: a hand edit is the host's, and a paused table takes no moves. */
const guestRefusal = (action: Action) => pauseGate(1, action, { gm: tablePaused() });
/** Turns GM mode on or off (the toolbar button, or the one-click offer on a hand-resolved line). */
function setGm(on: boolean, redraw = true, auto = false) {
  if (on === ui.gm || (on && !isHost)) return;
  gmAuto = auto;
  // Leaving GM mode with edits pending opens the summary first; the batch is committed or discarded from the bar.
  if (!on && isHost && staged.active && !ui.gmReview) { ui.gmReview = true; if (redraw) show(view!); return; }
  if (!on) dropStage();
  ui.gm = on;
  ui.gmReview = false;
  staged.note = '';
  if (isHost) publishPending();
  gmToggle.setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('gm-mode', on);
  if (redraw && view) show(view);
}

// ---- GM staging: edits made in GM mode wait here, off the journal, until Commit ---------------------------------------
/**
 * The host's GM-mode session (src/play/gm-stage.ts). Each edit is run against a private copy of the table, nothing is journaled,
 * and every seat is told the pending batch so it draws the same ghosts, paths and changed values live. Commit sends the whole
 * list as ONE `gm-commit` journal entry; Discard throws it away.
 */
/** The table as the guests and the journal have it; the page shows `view`, which is this with the staged edits on top. */
let liveView: PlayView | null = null;
let snapNext = false;
/** On a guest: the host's pending batch (null when the host is not adjusting the table). On the host: the digest of what was last sent. */
let pendingBatch: PendingBatch | null = null;
let pendingSent = '';
/** On a guest: the staged table being shown (its checkpoint revision and the ghosts), so a commit can be played out from it. */
let stagedShown: { base: number; ghosts: { figure: string; hex: Hex }[] } | null = null;
/** Play-flow actions go straight to the journal even in GM mode (fixtures open in GM mode); only hand edits wait for Commit. */
const NOT_STAGED = new Set(['rollback', 'propose', 'dismiss', 'gm-commit', 'gm-batch', 'claim', 'claim-all', 'release', 'plan', 'short-rest', 'swap-order', 'use', 'unuse', 'monster', 'monster-mode', 'end-turn', 'result', 'note', 'long-rest', 'hero', 'item', 'section', 'defend']);

function attachHostStage() {
  attachStage(hosted ? {
    table: () => (hosted ? { history: hosted.history, rules: hosted.rules, cardName: id => hosted!.content.cards.get(id)?.name ?? `card ${id}` } : null),
    changed: () => { if (!liveView) return; $('#message').textContent = ''; view = overlay(liveView); show(view); applyBenchUi(view); publishPending(true); },
    refused: message => { $('#message').textContent = message; },
  } : null);
}
/** Tells every seat what the host has pending: the table is paused while GM mode is on, and the staged edits are drawn as they come. */
/** A fixture table opens in GM mode for the host's convenience: that alone does not pause the others, only the host's staged edits or a GM mode they opened do. */
let gmAuto = false;
function publishPending(force = false) {
  if (!isHost || !signals.setPending) return;
  const quiet = gmAuto && !staged.edits;
  const digest = !ui.gm || quiet ? 'off' : `on|${staged.edits}|${staged.note}`;
  if (digest === pendingSent && !force) return;
  pendingSent = digest;
  signals.setPending(ui.gm && !quiet && hosted ? seat => (seat === 0 || !hosted ? null : staged.pendingFor(seat, hosted.rules.view(hosted.history, seat))) : null);
}
function dropStage() { staged.clear(); snapNext = true; }
/** The live view with the staged edits on top: the same table the host will have once the edits are committed. Guests get the host's pending batch on top. */
function overlay(live: PlayView): PlayView {
  if (!isHost) return overlayPending(live, pendingBatch);
  if (!staged.active || !hosted) return live;
  const sv = staged.stagedView(0);
  if (!sv) return live;
  // The log shows the table as it is, and one line for the edits waiting to be committed (never the parts).
  const log = sv.log.slice(0, staged.base + 1);
  log.push({ revision: sv.revision, round: sv.round, text: `GM changes waiting to be committed (${staged.edits} edit${staged.edits === 1 ? '' : 's'})`, icons: [], flips: [], active: true, pending: true } as typeof log[number]);
  return { ...sv, log };
}
/** The one-line summary of what the staged edits changed, with old and new values (the host's own, or the host's as a guest was told). */
const stagedChanges = () => (isHost ? staged.changes() : pendingBatch?.summary ?? []);
/** Figures drawn at their old place while edits are pending, and the checkpoint state to compare values with. */
const stagedGhosts = () => (isHost ? staged.ghosts() : pendingBatch && liveView && pendingBatch.base === liveView.revision ? pendingBatch.ghosts : []);
const wasFigure = (id: string) => (isHost ? staged.was(id) : pendingBatch && liveView && pendingBatch.base === liveView.revision && pendingBatch.edits ? liveView.figures.find(f => f.id === id) : undefined);
/** Whether edits are staged and showing (the host's, or the host's as told to a guest). */
const stagedNow = () => (isHost ? staged.active : Boolean(pendingBatch?.edits && liveView && pendingBatch.base === liveView.revision));
/** Whether the host has the table paused: on the host it is GM mode, on a guest the pending batch says so. */
const tablePaused = () => (isHost ? ui.gm : paused(pendingBatch, liveView));
/** Wraps the host's own submit: in GM mode every edit is staged, not sent; outside it the hand edits are read-only. */
const gmGate = (send: (action: Action) => void) => (action: Action) => {
  if (action.type === 'rollback') dropStage();
  if (isHost && !ui.gm && HAND_EDITS.has(action.type) && !bench) { $('#message').textContent = 'Read-only. Open GM mode to edit the table by hand.'; return; }
  feedback().action(action);
  if (isHost && ui.gm && hosted && (!NOT_STAGED.has(action.type) || (action.type === 'short-rest' && action.gm))) stageEdit(action); else send(action);
};
function commitStage() {
  if (!hosted) return;
  const moved = staged.ghosts();
  const taken = staged.take();
  if (!taken) return;
  // The table goes back to how it was, then the commit plays out: figures glide to their new hexes, new ones appear, removed ones fade.
  for (const g of moved) { const f = view && figureById(view, g.figure); if (f) scene.hintPath(g.figure, [g.hex, f.hex]); }
  staged.note = '';
  snapNext = true;
  if (liveView) { view = liveView; show(view); }
  snapNext = false;
  commitSubmit?.({ type: 'gm-commit', actions: taken.actions, summary: taken.summary, ...(taken.note ? { note: taken.note } : {}) });
  publishPending();
  if (ui.gmReview) { ui.gmReview = false; setGm(false); }
}
function discardStage() {
  dropStage();
  staged.note = '';
  if (liveView) { view = liveView; show(view); }
  publishPending();
  if (ui.gmReview) { ui.gmReview = false; setGm(false); }
}
/** Takes back the last staged edit. */
function undoStaged() { staged.undoLast(); }
let commitSubmit: ((action: Action) => void) | null = null;
gmToggle.onclick = () => setGm(!ui.gm);

// ---- flows that end, and the clocks of a lost connection ------------------------------------------------------

/** A flow that cannot go on (a refused invitation, a table that will not open): a dialog in the middle of the page with the next step as a button. Passing notices stay in the toast. */
function endFlow(title: string, text: string, actions: { label: string; run: () => void; primary?: boolean }[]) {
  document.querySelector('#flow-end')?.remove();
  const dialog = h('dialog', { id: 'flow-end', className: 'flow-end', aria: { labelledby: 'flow-end-title', describedby: 'flow-end-text' } },
    h('h2', { id: 'flow-end-title', textContent: title }),
    h('p', { id: 'flow-end-text', textContent: text }),
    h('div', { className: 'row' }, ...actions.map(a => button(a.label, a.run, a.primary ? { className: 'primary' } : {}))));
  // Escape does not close it: the flow is over, and the buttons say what comes next.
  dialog.addEventListener('cancel', e => e.preventDefault());
  document.body.append(dialog);
  dialog.showModal();
  (dialog.querySelector<HTMLButtonElement>('button.primary') ?? dialog.querySelector<HTMLButtonElement>('button'))?.focus();
  $('#message').textContent = '';
}
/** The way out of a dead end: back to the lobby, or (on the bench) back to the start of the state. */
const leaveAction = () => bench
  ? { label: 'Reset this moment', run: () => location.reload(), primary: true }
  : { label: 'Open the lobby', run: () => { location.href = location.pathname + location.search; }, primary: true };
/** The two ways out of an invitation that cannot be used: the main menu, or a table of one's own (the camp's pitch page). */
const inviteExits = () => [
  { label: 'Back to the main menu', run: () => { location.href = './index.html'; } },
  { label: 'Host your own game', run: () => { location.href = `./camp.html${location.search}`; }, primary: true },
  // The bench toolbar sits behind the modal, so a bench state offers its own way back to the start.
  ...(bench && !/flight=1/.test(location.hash) ? [{ label: 'Reset this moment', run: () => location.reload() }] : []),
];
/** When a guest's connection went down (epoch ms), while the banner says so. */
let connLost: number | null = null;
let connText = '';
/** The guest's link, for the time the host was last heard. */
let guestLink: { lostSince(): number | null; retries(): { count: number; at: number } | null; mark?(mark: Mark): boolean; replay?(from: number, to: number): Promise<{ before: PlayView; after: PlayView } | null> } | null = null;
/** Marks (production annotate mode): the button, the trail and the way a guest's marks reach the host. */
let seatName: string | undefined;
const hostJournal = (): { name: string; value: Journal } | null => { try { const raw = hostCode ? savedGame(playKey(roomOf(hostCode))) : null; return raw ? { name: roomOf(hostCode), value: JSON.parse(raw) } : null; } catch { return null; } };
if (!/flight=1/.test(location.hash)) feedback().install({
  view: () => view, role: () => (isHost ? 'host' : guestLink ? 'guest' : 'solo'), seat: () => view?.seat ?? null, name: () => seatName,
  room: () => (hostCode ? roomOf(hostCode) : undefined),
  journal: hostJournal,
  game: () => { const j = view && isHost ? hostJournal() : null; return j ? gameId(j.name, j.value.seed) : null; },
  send: mark => Boolean(guestLink?.mark?.(mark)),
  pick: (x, y) => { const p = scene.pickAt(x, y); return p ? { hex: p.hex, figure: p.figure, prop: p.prop } : null; },
});
/** When each of the host's seats went away (epoch ms). */
const awaySince = new Map<number, number>();
function paintBanner() {
  if (connLost === null) { $('#message').textContent = connText; return; }
  const tries = guestLink?.retries();
  const retry = tries?.count ? `\nretry ${tries.count} · last try ${ago(Date.now() - tries.at)} ago` : '';
  $('#message').textContent = `${connText}\nconnection lost ${ago(Date.now() - connLost)} ago${retry}`;
}
setInterval(() => {
  if (connLost !== null) paintBanner();
  for (const span of Array.from(document.querySelectorAll<HTMLElement>('[data-away-since]'))) span.textContent = `away ${ago(Date.now() - Number(span.dataset.awaySince))}`;
}, 1000);

// ---- boot ---------------------------------------------------------------------
installTooltips();

/** The host's own table, for saving it as a fixture. */
let hosted: { content: Content; history: PlayState[]; rules: Rules } | null = null;

const params = new URLSearchParams(location.hash.slice(1));
const NOT_AN_INVITE_TITLE = 'This is a host’s own address, not an invitation';
const NOT_AN_INVITE = 'It opens only in the tab the game runs in. To join a friend, ask them to press “Copy room link”, beside the Players list, and send you that link. If this is your own game, open the camp page in the browser you started it in and press Continue.';

/** This page's host code, taken out of the address as soon as it is read. */
const hostArrival = takeHostAddress();
const fixtureParam = new URLSearchParams(location.search).get('fixture');
/** What the camp (src/camp) needs from this page: to draw the table's view, and to learn that a table opened or closed. */
/** True when this session came from a camp: its seat links open in the camp, and a finished scenario offers the way back to it. */
let inCamp = false;
let campBack: (() => void) | null = null;
const campHooks: PageHooks = {
  render: (v, message, ended) => render(v, message, ended),
  back(go) { inCamp = true; campBack = go; },
  people(players, you, io) { playersNow = players; youId = you; peopleBase = io; if (view) showSeats(view); },
  files(f) { partyFiles = f; },
  host(handle) {
    isHost = true; inCamp = true; seatName = undefined;
    if (!handle || !handle.table) { hostSubmit = null; hosted = null; return; }
    hostCode = handle.code;
    const table = handle.table;
    hosted = { content: table.content, history: table.history, rules: table.rules };
    attachHostStage();
    hostSubmit = action => handle.submit(action);
    commitSubmit = action => { handle.submit(action); };
    submit = gmGate(action => { handle.submit(action); });
    hostError = handle.error;
    mountMomentTools();
    Object.assign(window, { playHost: { journal: () => table.journal } });
  },
  guest(link) {
    guestLink = link;
    submit = action => { const why = guestRefusal(action); if (why) $('#message').textContent = why; else { feedback().action(action); if (!link.submit(action)) $('#message').textContent = 'Waiting for the host to confirm the last action…'; } };
  },
  mark: (seat, mark) => feedback().receive(seat, mark),
  markAck: id => feedback().ack(id),
  identity(identity) { hostIdentity = identity; if (view) show(view); },
  presence(away) {
    for (const seat of away) if (!awaySince.has(seat)) awaySince.set(seat, Date.now() - heartbeat.lostMs);
    for (const seat of [...awaySince.keys()]) if (!away.includes(seat)) awaySince.delete(seat);
    if (view) show(view);
  },
  edition(e) { hostEdition = e; if (e !== edition) get = browserFetch(importBase(e)); },
};
/** The open bench state: its fake network, and the flags to apply once the table has drawn. */
let bench: OpenBench | null = null;
if (params.get('bench')) void bootBench(params.get('bench')!);
else if (hostArrival) void openHost(hostArrival);
else if (hostArrival === '') { stage.dataset.ready = 'broken'; endFlow(NOT_AN_INVITE_TITLE, NOT_AN_INVITE, [leaveAction()]); }
else if (params.get('seat') && params.get('camp')) void joinCamp(params.get('seat')!, campHooks).catch(error => endFlow('That link is not an invitation', `${(error as Error).message} Ask the host for a new link.`, [leaveAction()]));
else if (params.get('seat')) bootGuest(params.get('seat')!);
else if (fixtureParam) fixtureLobby(fixtureParam);
else void lobby();

// ---- the state bench: play.html#bench=<id> opens a named moment (src/bench) ----------------------------------

let benchUiPending = false;
/** True while a state's lead-in plays: the engine waits so it does not play the same steps twice. */
let leadActive = false;
const benchHooks = {
  gm: (on: boolean) => setGm(on, false),
  drawer: (id: string) => { if (openDrawer !== id) setDrawer(id); },
  inspect: (id: string) => { ui.inspect = id; },
  actor: (id: string) => { ui.actor = id; },
  topView: (top: boolean) => { topView.setAttribute('aria-pressed', String(top)); scene.setTopView(top); },
};

async function bootBench(id: string) {
  try {
    const { openBench, mountOverlay } = await import('../bench/runtime');
    bench = await openBench(id);
    fixtureOpen = bench.ui.fixturePanel === 'open';
    benchUiPending = true;
    const open = bench;
    mountOverlay(open, { save: open.boot.kind === 'host' ? () => { setDrawer('history-panel'); $('#save-moment')?.scrollIntoView(); } : undefined });
    document.title = `Libregloom · ${open.state.title}`;
    const boot = open.boot;
    if (boot.kind === 'host') await bootHost(boot.code);
    else if (boot.kind === 'camp-host') await hostCamp(boot.code, campHooks);
    else if (boot.kind === 'camp-guest') await joinCamp(boot.invite, campHooks);
    else if (boot.kind === 'guest') bootGuest(boot.invite);
    else if (boot.kind === 'lobby') {
      if (boot.fault === 'import') get = () => Promise.reject(new Error('No import here.'));
      await lobby();
    } else if (boot.kind === 'assets') (await import('../bench/assets')).mountAssetsState();
    else $('#message').textContent = boot.text;
  } catch (error) {
    console.error(error);
    endFlow('That state did not open', (error as Error).message, [{ label: 'Open the bench', run: () => { location.href = './bench.html'; }, primary: true }]);
  }
}

/** Applies a bench state's interface flags once, after the first draw. */
function applyBenchUi(v: PlayView) {
  if (!benchUiPending || !bench) return;
  benchUiPending = false;
  const flags = bench.ui;
  if (flags.drawer) benchHooks.drawer(flags.drawer);
  if (flags.inspect && figureById(v, flags.inspect)) benchHooks.inspect(flags.inspect);
  if (flags.actor && figureById(v, flags.actor)) benchHooks.actor(flags.actor);
  if (flags.topView !== undefined) benchHooks.topView(flags.topView);
  if (flags.gm !== undefined) benchHooks.gm(flags.gm);
  if (flags.draw && !new URLSearchParams(location.search).get('draw')) setDrawVariant(flags.draw);
  if (flags.shortRest) ui.restConfirm[flags.shortRest] = 'short';
  if (flags.stage) for (const a of flags.stage) stageEdit(a);
  show(v);
  if (bench.lead.length && hostSubmit) playLeadIn([...bench.lead]);
}

/** Plays the commands a bench state held back, one by one with a pause, so their animations run in front of the player. */
function playLeadIn(actions: Action[]) {
  leadActive = true;
  const next = () => {
    const action = actions.shift();
    if (!action || !hostSubmit) { leadActive = false; if (view) tickMonsters(); return; }
    hostSubmit(action);
    setTimeout(next, 1100);
  };
  // A beat on the starting position first.
  setTimeout(next, 1200);
}

/** A fixture (the rules zoo, the Salt Vault or one saved in this browser) hosted on this table. */
function fixtureLobby(name: string) {
  const panel = $('#lobby');
  panel.hidden = false;
  stage.dataset.ready = 'lobby';
  const fixture = findFixture(name);
  if (!fixture) { $('#title').textContent = 'Unknown fixture'; panel.replaceChildren(h('p', { textContent: `No fixture named ${name}. See the rules zoo for the list.` })); return; }
  $('#title').textContent = fixture.title;
  const online = h('input', { type: 'checkbox', id: 'online' });
  const host = () => {
    const code = tableCode(online.checked);
    const journal = fixtureJournal(fixture, crypto.getRandomValues(new Uint32Array(1))[0]);
    journal.setup.monsters = newTableMonsters();
    if (!saveNow(playKey(roomOf(code)), journal)) { $('#message').textContent = NO_ROOM; return; }
    location.hash = `host=${code}`;
    location.reload();
  };
  panel.replaceChildren(
    h('div', { className: 'insp-eyebrow', textContent: fixture.category }),
    h('h2', { textContent: fixture.title }),
    h('p', { className: 'help', textContent: fixture.look }),
    h('label', { className: 'check' }, online, ' Online (friends on other networks)'),
    button('Host this table', host, { className: 'primary' }),
  );
  if (new URLSearchParams(location.search).has('host')) host();
}

async function lobby() {
  const panel = $('#lobby');
  panel.hidden = false;
  stage.dataset.ready = 'lobby';
  $('#title').textContent = 'Choose a scenario';
  try {
    const { manifest, index, party: imported } = await loadCatalog(get);
    const loadout = await loadParty().catch(() => null);
    const party = loadout?.members.length
      ? { campaign: loadout.campaign, members: loadout.members.map((m): SeatMember => ({
        campaignId: m.id, classId: m.classId, name: m.name, level: m.level, xp: m.xp, gold: m.gold, ownedCards: [], perks: [],
        handCards: m.hand.map(c => c.id), items: m.items.map(i => i.id), maxHp: m.maxHp, modifiers: m.modifierLabels, enhancements: m.enhancements })) }
      : imported ? { campaign: imported.campaign, members: imported.members as SeatMember[] } : null;
    const old = (manifest.importer ?? 1) < NEEDS_IMPORTER;
    const select = h('select', { id: 'scenario-choice' }, ...index.map(s => new Option(s.title, s.id)));
    const wanted = new URLSearchParams(location.search).get('scenario');
    select.value = wanted && index.some(s => s.id === wanted) ? wanted : index.find(s => /Hidden Tumor/.test(s.title))?.id ?? index[0].id;
    const editionPicker = h('select', { id: 'edition-choice', onchange: () => { const u = new URL(location.href); u.searchParams.set('edition', editionPicker.value); u.searchParams.delete('scenario'); location.href = u.href; } },
      ...EDITIONS.map(e => new Option(e.name, e.id)));
    editionPicker.value = edition;
    const members = (party?.members ?? []).map((m, i) => h('label', { className: 'check' },
      h('input', { type: 'checkbox', checked: true, value: String(i) }), ` ${m.name} · ${m.classId.replace(/ID$/, '')} ${m.level}`));
    // Without a campaign party, pick up to four classes for a quick level-1 party.
    const [classes, cards] = party ? [[], []] : await Promise.all([get<ImportedClass[]>('classes.json'), get<ImportedCard[]>('cards.json')]);
    const quick = classes.map(c => h('label', { className: 'check' }, h('input', { type: 'checkbox', value: c.id }), ` ${c.name}`));
    const quickMember = (c: ImportedClass): SeatMember => {
      const own = cards.filter(x => x.classId === c.id && (x.level === 1 || x.level === 'X' || x.level === '1'));
      return { classId: c.id, name: c.name, level: 1, xp: 0, gold: 0, ownedCards: own.map(x => x.id), handCards: own.slice(0, c.handSize).map(x => x.id), perks: [], items: [], maxHp: c.health[0] };
    };
    const online = h('input', { type: 'checkbox', id: 'online' });
    panel.replaceChildren(
      h('div', { className: 'insp-eyebrow', textContent: 'Tactical Embark' }),
      h('h2', { textContent: 'Host a scenario' }),
      h('p', { className: 'help', textContent: `Private import · ${editionName(edition)} · build ${manifest.buildId}${old ? ' · this import is older than the table: run the importer again' : ''}${manifest.layout === 'generated' ? ' · maps are generated placeholders until real layouts are imported' : ''}` }),
      h('label', {}, 'Game', editionPicker),
      h('label', {}, 'Scenario', select),
      party ? h('fieldset', {}, h('legend', { textContent: `Party · ${party.campaign}` }), ...members)
        : h('fieldset', { className: 'quick-party' }, h('legend', { textContent: 'Quick party (level 1, first cards of the class as the hand)' }), ...quick),
      h('label', { className: 'check' }, online, ' Online (friends on other networks)'),
      button('Host this scenario', () => {
        const chosen = party
          ? members.map((l, i) => (l.querySelector('input')!.checked ? party.members[i] : null)).filter(Boolean) as SeatMember[]
          : quick.filter(l => l.querySelector('input')!.checked).map(l => quickMember(classes.find(c => c.id === l.querySelector('input')!.value)!));
        if (!chosen.length) { $('#message').textContent = 'Choose at least one character.'; return; }
        const code = tableCode(online.checked);
        const journal: Journal = { seed: crypto.getRandomValues(new Uint32Array(1))[0], setup: { scenario: select.value, members: chosen.slice(0, 4), edition, monsters: newTableMonsters(), negate: true, ...(new URLSearchParams(location.search).get('heroes') === 'off' ? {} : { heroes: 'auto' as const }) }, commands: [] };
        if (!saveNow(playKey(roomOf(code)), journal)) { $('#message').textContent = NO_ROOM; return; }
        location.hash = `host=${code}`;
        location.reload();
      }, { className: 'primary' }),
    );
  } catch (error) {
    console.error(error);
    const picker = h('select', { onchange: () => { const u = new URL(location.href); u.searchParams.set('edition', picker.value); location.href = u.href; } }, ...EDITIONS.map(e => new Option(e.name, e.id)));
    picker.value = edition;
    panel.hidden = true;
    stage.dataset.ready = 'missing';
    endFlow(`No private import of ${editionName(edition)} found`, `This browser has no ${editionName(edition)} game files. Import the ones you own under "Game files" on the camp page (on a dev machine: run "${importCommand(edition)}"). To join a friend's table, use their link: you need nothing of your own. Or pick another game.`, [
      { label: 'Open Game files', run: () => { location.href = './camp.html'; }, primary: true },
      { label: 'Reload', run: () => location.reload() },
      { label: 'Copy the command', run: () => { void navigator.clipboard?.writeText(importCommand(edition)); } }]);
    document.querySelector('#flow-end .row')?.append(picker);
  }
}

/** A host's own address: a camp or a single table, at its last move also after a crash. */
async function openHost(code: string) {
  hostCode = code; // from the start: marks exported in camp come with the room's journals too
  if (!await catchUp(roomOf(code))) { endFlow('This game does not fit in the browser’s storage', NO_ROOM, [leaveAction()]); return; }
  if (!campSaveOf(code)) { await bootHost(code); return; }
  await hostCamp(code, campHooks).catch(error => endFlow('The camp did not open', (error as Error).message, [leaveAction()]));
}
async function bootHost(code: string) {
  isHost = true;
  hostCode = code;
  const raw = localStorage.getItem(playKey(roomOf(code)));
  if (!raw) { endFlow(NOT_AN_INVITE_TITLE, `${NOT_AN_INVITE} If it was your own table, it is no longer stored in this browser.`, [leaveAction()]); return; }
  const journal = JSON.parse(raw) as Journal;
  // The table keeps the edition it was set up with, whatever the lobby shows now.
  if (journal.setup.edition) get = browserFetch(importBase(journal.setup.edition));
  hostEdition = journal.setup.edition ?? edition;
  const content = journal.setup.fixture ? fixtureContent(journal.setup.fixture, zooDeck) : await loadContent(get, journal.setup.scenario);
  const rules = createRules(content);
  let history: PlayState[];
  try { history = rules.replay(journal); } catch (error) {
    // The journal stays untouched in this browser; nothing is written until a command is accepted.
    console.error(error);
    stage.dataset.ready = 'broken';
    $('#title').textContent = journal.setup.fixture?.title ?? 'A saved table';
    endFlow('This saved table cannot be opened', `It does not replay on this version (${(error as Error).message}). It has been left exactly as it was in this browser.`, [leaveAction()]);
    return;
  }
  hosted = { content, history, rules };
  attachHostStage();
  const table = hostTable(code, { apply: rules.apply, view: rules.view, allows: rules.allows }, history, journal, render,
    identity => { hostIdentity = identity; if (view) show(view); },
    away => {
      // The host marks a seat away after a stretch of silence, so it has been gone at least that long.
      for (const seat of away) if (!awaySince.has(seat)) awaySince.set(seat, Date.now() - heartbeat.lostMs);
      for (const seat of [...awaySince.keys()]) if (!away.includes(seat)) awaySince.delete(seat);
      if (view) show(view);
    }, {
      holds: id => Boolean(hosted?.history.at(-1)?.heroes.some(x => x.seat === id)),
      onInfo: info => { playersNow = info.players; youId = 0; peopleBase = hostPeople(code, table); if (view) showSeats(view); },
      // A removed player's characters wait for someone to take them.
      onRemoved: id => { for (const x of hosted?.history.at(-1)?.heroes ?? []) if (x.seat === id) table.submit({ type: 'release', hero: x.id }); },
      onMark: (seat, mark) => feedback().receive(seat, mark),
      ...hostAssets(),
    });
  commitSubmit = action => { table.submit(action); };
  submit = gmGate(action => { table.submit(action); });
  hostSubmit = action => table.submit(action);
  hostError = table.error;
  mountMomentTools();
  Object.assign(window, { playHost: { journal: () => JSON.parse(savedGame(playKey(roomOf(code)))!) } });
}

function bootGuest(invite: string) {
  void (async () => {
    try {
      const parsed = parseInvite(invite);
      // The room link asks for a name every time (each tab is a new player); a player's own link and an older seat link remember it.
      const who = parsed.kind === 'room' ? null : parsed.kind === 'player' ? `p${parsed.identity}` : String(parsed.seat);
      const key = `libregloom-name:${parsed.room}:${who}`;
      let name = who === null ? '' : localStorage.getItem(key) ?? '';
      if (!name && parsed.kind === 'room') {
        name = await askName({ title: 'Join the table', button: 'Join', note: 'Your friends see this name. Take a character from the Table drawer to play, or just watch.' });
        if (who !== null) remember(key, name);
      }
      const assets = guestAssets();
      const guest = joinSession<Action, PlayView>(invite, { render, name, onMarkAck: id => feedback().ack(id), ...assets.options,
        // The address becomes this player's own link: a reload, or another device, comes back as the same player.
        onWelcome: (_id, next) => { if (next) { try { localStorage.setItem(`libregloom-name:${parsed.room}:p${parseInvite(next).identity}`, name); } catch { /* the link is still good */ } location.replace(`${location.pathname}${location.search}#seat=${next}`); } },
        onInfo: info => { if (!info) return; playersNow = info.players; youId = info.you; peopleBase = { rename: next => { name = next; guest.rename(next); } }; if (view) showSeats(view); } });
      guestLink = guest;
      assets.attach(guest);
      submit = action => { const why = guestRefusal(action); if (why) $('#message').textContent = why; else { feedback().action(action); if (!guest.submit(action)) $('#message').textContent = 'Waiting for the host to confirm the last action…'; } };
      $('#message').textContent = 'Connecting to the host…';
    } catch (error) {
      endFlow('That link is not an invitation', `${(error as Error).message} Ask the host for a new link, or start a game of your own.`, inviteExits());
    }
  })();
}
function render(next: PlayView | null, message?: string, ended?: boolean) {
  if (ended) { flowEnded(message ?? ''); return; }
  connText = message ?? (next ? '' : LOST);
  feedback().message(message); feedback().view(next);
  connLost = /^(Lost the host|Reconnecting)/.test(connText) ? (connLost ?? guestLink?.lostSince() ?? Date.now()) : null;
  paintBanner();
  if (!next) return;
  gmToggle.hidden = !isHost; // it does nothing for anyone else
  // A guest who was shown the host's staged table plays the commit out: back to the checkpoint, then forward to the new table.
  const was = liveView, shown = stagedShown;
  liveView = next;
  // A replay keeps the screen: the live table is held until it ends (the host's engine runs on), and a restore ends it.
  if (replay.active()) { if (isRestoreView(next)) replay.stop(); else tickMonsters(); return; }
  stagedShown = !isHost && pendingBatch?.edits && pendingBatch.base === next.revision ? { base: next.revision, ghosts: pendingBatch.ghosts } : null;
  if (shown && was && !stagedShown && next.revision > shown.base) {
    for (const g of shown.ghosts) { const f = figureById(next, g.figure); if (f) scene.hintPath(g.figure, [g.hex, f.hex]); }
    snapNext = true; view = was; show(view); snapNext = false;
  }
  view = overlay(next);
  show(view);
  applyBenchUi(view);
  tickMonsters();
}

/** The messages the network layer marks as the end of a flow, each with what comes next. */
function flowEnded(message: string) {
  if (/no longer valid/.test(message)) endFlow('This invitation is no longer valid', 'The table it pointed to has been replaced or closed. Ask the host for a new link, or start a game of your own.', inviteExits());
  else if (/from another tab/.test(message)) endFlow('You joined from another tab', 'This player was opened in another tab, so this one has stopped. Close this tab, or take over here.', [{ label: 'Take over here', run: () => location.reload(), primary: true }]);
  else if (/already hosted/.test(message)) endFlow('This table is open in another tab', 'Only one tab can host a table at a time. Close the other tab, then try again.', [{ label: 'Try again', run: () => location.reload(), primary: true }]);
  else endFlow('This table has stopped', message, [leaveAction()]);
}

/**
 * The host's engine: after every command, asks what the monster group on turn would do next and
 * plays it after a short pause. Replaying a journal never runs this; the steps are in the journal.
 */
function tickMonsters() {
  clearTimeout(monsterTimer);
  if (!isHost || !hosted || !hostSubmit || leadActive || staged.active) return;
  const { content, rules, history } = hosted;
  const state = history.at(-1)!;
  let next: Action | null = null;
  try { next = nextMonsterAction(content, rules, state); } catch (error) { console.error(error); return; }
  if (!next) return;
  const step = next;
  monsterTimer = setTimeout(() => {
    if (hosted?.history.at(-1) !== state || !hostSubmit) return;
    if (!hostSubmit(step)) {
      // The table refused the engine's step: hand the turn to the players with the reason, never stall or skip it.
      hostSubmit({ type: 'monster', step: { kind: 'manual', lines: [`The engine's step was refused (${hostError() || 'no reason given'}).`] } });
    }
  }, monsterDelay);
}

/** Next: the host plays the engine's next step now, even in step mode or on hold. */
function nextStep() {
  if (!hosted || !hostSubmit) return;
  const step = nextMonsterAction(hosted.content, hosted.rules, hosted.history.at(-1)!, { force: true });
  if (step) hostSubmit(step);
}

// ---- derived helpers ---------------------------------------------------------

/** The characters this seat plays (one for a guest, often every one at a solo table). */
const controlled = (v: PlayView) => v.heroes.filter(x => v.controls.includes(x.id));
/** The character whose hand and panel show: the active one on its own turn, else the one picked, else the next that still has to choose. */
function me(v: PlayView) {
  const mine = controlled(v);
  const active = v.current?.kind === 'hero' ? mine.find(x => x.id === (v.current as { id: string }).id) : undefined;
  // Asked about a defensive item, or whether to lose cards: show the character it is about, not whoever is acting or open.
  const asked = v.pendingDefence && mine.find(x => x.id === v.pendingDefence!.target);
  if (asked) return asked;
  if (active && v.phase === 'turns') return active;
  return mine.find(x => x.id === ui.focus) ?? mine.find(x => !x.exhausted && !x.ready) ?? mine[0];
}
const figureById = (v: PlayView, id?: string) => v.figures.find(f => f.id === id);
const sideOf = (f: FigureView) => (f.kind === 'monster' || (f.kind === 'objective' && !f.ally) ? 'monster' : 'party');
const myTurn = (v: PlayView) => v.current?.kind === 'hero' && v.controls.includes((v.current as { id: string }).id);
function canControl(v: PlayView, f: FigureView) {
  return v.seat === 0 || (v.seat > 0 && v.controls.length > 0 && (f.kind === 'monster' || f.controller === v.seat));
}
function onTurn(v: PlayView, f: FigureView) {
  const c = v.current;
  if (!c) return false;
  return c.kind === 'hero' ? f.id === c.id || f.owner === c.id : f.kind === 'monster' && f.classId === c.classId;
}
function turnHero(v: PlayView) { return v.current?.kind === 'hero' ? v.heroes.find(x => x.id === (v.current as { id: string }).id) : undefined; }
function usedFaces(v: PlayView) {
  const hero = turnHero(v);
  if (!hero?.plan || !('cards' in hero.plan)) return [];
  const cards = hero.plan.cards;
  return hero.used.map(u => (u.card === 'basic' ? { attack: u.half === 'top' ? 2 : undefined, move: u.half === 'bottom' ? 2 : undefined, range: undefined } : cards.find(c => c.id === u.card)?.[u.half])).filter(Boolean);
}
function defaultAttack(v: PlayView, actor: FigureView) {
  if (actor.kind === 'monster' && actor.base) {
    const card = v.monsterClasses.find(c => c.classId === actor.classId)?.card;
    return Math.max(0, actor.base.attack + (onTurn(v, actor) ? card?.deltas.attack ?? 0 : 0));
  }
  const pending = v.pendingAttack && (v.pendingAttack.hero === actor.id || v.pendingAttack.hero === actor.owner) ? v.pendingAttack : null;
  if (pending) return pending.value;
  if (actor.kind === 'summon' && actor.base) return actor.base.attack;
  const faces = usedFaces(v);
  return [...faces].reverse().find(f => f?.attack !== undefined)?.attack ?? 2;
}
function moveBudget(v: PlayView, actor: FigureView) {
  if (actor.kind === 'monster' && actor.base) {
    const card = v.monsterClasses.find(c => c.classId === actor.classId)?.card;
    return card?.deltas.move === null || card?.deltas.move === undefined ? 0 : Math.max(0, actor.base.move + card.deltas.move);
  }
  return [...usedFaces(v)].reverse().find(f => f?.move !== undefined)?.move ?? 0;
}
function reach(v: PlayView, actor: FigureView, budget: number): Hex[] {
  if (!budget) return [];
  const floor = new Set(v.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(hexKey)));
  for (const p of v.board.props) if (p.kind === 'door' && p.open) floor.add(hexKey(p.hex));
  const blocked = new Set(v.board.props.filter(p => p.kind === 'obstacle').flatMap(p => p.hexes.map(hexKey)));
  const occupied = new Map(v.figures.map(f => [hexKey(f.hex), f]));
  const out: Hex[] = [];
  const seen = new Set([hexKey(actor.hex)]);
  let frontier = [actor.hex];
  for (let d = 1; d <= budget; d++) {
    const next: Hex[] = [];
    for (const hx of frontier) for (const [dq, dr] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) {
      const n = { q: hx.q + dq, r: hx.r + dr };
      const k = hexKey(n);
      if (seen.has(k) || !floor.has(k) || blocked.has(k)) continue;
      const o = occupied.get(k);
      if (o && sideOf(o) !== sideOf(actor)) continue;
      seen.add(k);
      next.push(n);
      if (!o) out.push(n);
    }
    frontier = next;
  }
  return out;
}


// ---- the character's card, one action at a time ---------------------------------------------------

type HeroView = NonNullable<PlayView['hero']>;
type HeroChoiceView = NonNullable<HeroView['choice']>;
type SeatHero = PlayView['heroes'][number];
const heroActs = (v: PlayView) => Boolean(v.hero && v.hero.choice && (isHost || (v.current?.kind === 'hero' && myTurn(v)) || v.hero.commanded?.seat === v.seat));
const countOf = (n: number | 'all', len: number) => (n === 'all' ? len : n);

/** The area as it would lie on the board with the current placement. */
function areaHexes(v: PlayView, c: Extract<HeroChoiceView, { kind: 'attack' }>): Hex[] {
  const hv = v.hero!;
  const me = figureById(v, hv.figure);
  if (!c.area || !me || !ui.area) return [];
  return placeArea({ hexes: c.area.pattern, melee: c.area.melee }, me.hex, ui.area.anchor, ui.area.orient);
}
/** A melee area has one anchor (the character); give it the first legal facing until the player turns it. */
function defaultArea(c: Extract<HeroChoiceView, { kind: 'attack' }>) {
  const first = c.area?.anchors[0];
  if (c.area?.melee && first && !ui.area) ui.area = { anchor: first.hex, orient: first.orients[0] };
}

/** The decision box's answer to "who is selected": the figures picked, in the order they were picked (the board numbers them the same way). */
function selectedLine(v: PlayView): string {
  const picked = ui.heroPick.map(id => figureById(v, id)).filter((f): f is FigureView => Boolean(f));
  return picked.length ? ` Selected: ${picked.map((f, i) => `${i + 1}. ${f.label}`).join(', ')}.` : ' Selected: nobody yet.';
}

/** The path rules of a move the table offers. */
const movePathRules = (c: { mode: string; value: number; ignoreDifficult?: boolean; jumpCountsDifficult?: boolean }): PathRules =>
  ({ mode: c.mode === 'jump' ? 'jump' : c.mode === 'fly' ? 'fly' : 'walk', budget: c.value, ignoreDifficult: c.ignoreDifficult, jumpCountsDifficult: c.jumpCountsDifficult });

/** What the board shows for the action in progress: legal hexes and targets, the chosen path, the area preview. */
function heroBoard(v: PlayView): { reach: Hex[]; plan: PlanMarks } | null {
  const hv = v.hero;
  if (!hv?.choice || !heroActs(v)) return null;
  const c = hv.choice;
  const legal: Hex[] = []; const targets: string[] = []; let route: Hex[] = []; const dest: Hex[] = []; let area: Hex[] = [];
  let ghost: PlanMarks['ghost']; let line: PlanMarks['line'];
  if (c.kind === 'move' && c.mode !== 'teleport') {
    for (const o of c.hexes) legal.push(o.hex);
    const d = ui.draw?.by === 'hero' && ui.draw.figure === hv.figure ? ui.draw : null;
    if (d) { const m = drawnPlan(d); route = m.route; dest.push(...m.destinations); ghost = m.ghost; line = m.line; }
  } else if (c.kind === 'move' || c.kind === 'force') {
    for (const o of c.hexes) legal.push(o.hex);
    const picked = ui.heroHex ? c.hexes.find(o => hexKey(o.hex) === hexKey(ui.heroHex!)) : undefined;
    if (picked) {
      route = picked.path.slice(1, -1); dest.push(picked.hex);
      // The proposal: a see-through figure where it would end, and the way it gets there.
      ghost = { figure: c.kind === 'move' ? hv.figure : c.target, hex: picked.hex };
      line = { path: picked.path, arrow: c.kind === 'force', color: c.kind === 'force' ? '#ff8a3d' : '#f0cf6e' };
    }
    if (c.kind === 'force') targets.push(c.target);
  } else if (c.kind === 'summon') legal.push(...c.hexes);
  else if (c.kind === 'hexes') { legal.push(...c.hexes); for (const k of ui.heroPick) { const o = c.hexes.find(x => hexKey(x) === k); if (o) dest.push(o); } }
  else if (c.kind === 'targets') targets.push(...c.targets.filter(id => !ui.heroPick.includes(id)));
  else if (c.kind === 'attack') {
    defaultArea(c);
    if (c.area) { for (const a of c.area.anchors) if (!c.area.melee) legal.push(a.hex); area = areaHexes(v, c); }
    else targets.push(...c.targets.filter(id => !ui.heroPick.includes(id)));
  }
  const picked = ui.heroPick.filter(id => figureById(v, id));
  return { reach: legal, plan: { route, destinations: dest, targets, area, ...(picked.length ? { picked } : {}), ...(ghost ? { ghost } : {}), ...(line ? { line } : {}) } };
}

/** Confirms the proposed move or forced move: the table commits it, and the figure then walks the path shown. */
function confirmStep(v: PlayView, kind: 'move' | 'force', o: { hex: Hex; path: Hex[] }) {
  const hv = v.hero!;
  // A path the player drew is the path played; a pick without one (a push, a teleport) is the table's own.
  const drawn = kind === 'move' && ui.draw?.by === 'hero' && ui.draw.figure === hv.figure && ui.draw.route.length > 1 ? ui.draw.route : undefined;
  if (drawn) { scene.hintPath(hv.figure, drawn); ui.draw = null; submit({ type: 'hero', step: { kind: 'move', hex: drawn.at(-1)!, route: drawn } }); return; }
  const who = kind === 'move' ? hv.figure : (hv.choice as Extract<HeroChoiceView, { kind: 'force' }>).target;
  scene.hintPath(who, o.path);
  submit({ type: 'hero', step: { kind, hex: o.hex } });
}

/** A click on the board while a card action waits. Returns whether it was taken. */
function heroPicked(v: PlayView, pick: Pick): boolean {
  const hv = v.hero;
  if (!hv?.choice || !heroActs(v)) return false;
  const c = hv.choice;
  const fig = pick.figure ? figureById(v, pick.figure) : undefined;
  const hex = pick.hex ?? fig?.hex;
  if (c.kind === 'move' || c.kind === 'force') {
    const o = hex ? c.hexes.find(x => hexKey(x.hex) === hexKey(hex)) : undefined;
    if (!o) return false;
    // A click only shows the table's own path to the hex (the fallback to dragging); the move happens when it is confirmed.
    if (c.kind === 'move' && c.mode !== 'teleport') ui.draw = { figure: hv.figure, route: o.path, rules: movePathRules(c), ground: groundOf(v), by: 'hero' };
    else ui.heroHex = o.hex;
    show(v);
    return true;
  }
  if (c.kind === 'summon') {
    if (!hex || !c.hexes.some(x => hexKey(x) === hexKey(hex))) return false;
    submit({ type: 'hero', step: { kind: 'summon', hex } });
    return true;
  }
  if (c.kind === 'hexes') {
    if (!hex || !c.hexes.some(x => hexKey(x) === hexKey(hex))) return false;
    const k = hexKey(hex);
    ui.heroPick = ui.heroPick.includes(k) ? ui.heroPick.filter(x => x !== k) : [...ui.heroPick, k].slice(-c.count);
    show(v);
    return true;
  }
  const toggle = (id: string, legal: string[], max: number) => {
    if (!legal.includes(id)) return false;
    ui.heroPick = ui.heroPick.includes(id) ? ui.heroPick.filter(x => x !== id) : [...ui.heroPick, id].slice(-max);
    show(v);
    return true;
  };
  if (c.kind === 'targets') return Boolean(fig) && toggle(fig!.id, c.targets, countOf(c.count, c.targets.length));
  if (c.kind === 'attack') {
    if (c.area) {
      const a = hex ? c.area.anchors.find(x => hexKey(x.hex) === hexKey(hex)) : undefined;
      if (c.area.melee || !a) return false;
      ui.area = { anchor: a.hex, orient: a.orients.includes(ui.area?.orient ?? -1) ? ui.area!.orient : a.orients[0] };
      show(v);
      return true;
    }
    if (!fig || c.every) return false;
    return toggle(fig.id, c.targets, countOf(c.count, c.targets.length));
  }
  return false;
}

/** The rows of the card half in progress, for the hand-resolve block. */
function heroHalfRows(v: PlayView): string[] {
  const x = turnHero(v);
  const used = x?.used.at(-1);
  if (!x?.plan || !('cards' in x.plan) || !used || used.card === 'basic') return [];
  const half = x.plan.cards.find(card => card.id === used.card)?.[used.half as 'top' | 'bottom'];
  return half?.rows ?? [];
}

/**
 * What the table shows when it cannot run a line: the card's own text with the unresolved line marked, and what to do. Done, Skip it
 * (with a reason) and the one click to GM mode are buttons in the decision bar, not here.
 */
function manualBlock(o: { lines: string[]; card: string[]; subject: string }) {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const open = new Set(o.lines.map(norm));
  const hit = (row: string) => [...open].some(l => l && (norm(row) === l || norm(row).includes(l) || l.includes(norm(row))));
  return h('div', { className: 'manual-block', role: 'group', aria: { label: 'Resolve by hand' } },
    h('strong', { className: 'manual-title', textContent: 'Resolve by hand' }),
    o.card.length ? h('div', { className: 'manual-card' }, h('div', { className: 'section-micro-label', textContent: o.subject ? `The card · ${o.subject}` : 'The card' }),
      h('ul', { className: 'card-lines' }, ...o.card.map(row => h('li', { className: hit(row) ? 'unresolved' : '' }, formatAbilityRow(row))))) : null,
    h('div', { className: 'manual-lines' }, h('div', { className: 'section-micro-label', textContent: o.lines.length === 1 ? 'The line the table cannot run' : 'The lines the table cannot run' }),
      h('ul', {}, ...o.lines.map(l => h('li', { className: 'unresolved', textContent: l })))),
    h('p', { className: 'manual-do', textContent: isHost ? "The table can't run this line. Apply it yourself, using GM mode if needed, then press Done." : "The table can't run this line. Ask the host to apply it to the table, then press Done." }));
}

// ---- rendering -----------------------------------------------------------------

/**
 * An attack that has just been resolved shows the modifier cards it drew above the attacker for a moment (advantage shows both
 * draws with the kept one lit, a rolling card chains into the next), so it is plain what was drawn and what it did.
 * A table opened on a finished attack, or a rollback, shows nothing: only a new attack pops.
 */
let drawSeen: string | undefined;
let drawTextSeen: string | undefined;
/** Names of the figures seen so far: the target of an attack may be gone from the view by the time its draw is shown. */
const seenNames = new Map<string, string>();
function popDraw(v: PlayView) {
  const d = v.lastDraw;
  for (const f of v.figures) seenNames.set(f.id, f.label);
  const last = v.log.at(-1);
  // A GM commit holds the draw the host staged: it plays when it is new, though the log's last line is the commit's.
  const fresh = d && last?.batchFrom !== undefined && last.revision === v.revision && d.text !== drawTextSeen;
  if (d && !(last as { pending?: boolean } | undefined)?.pending) drawTextSeen = d.text;
  const key = d && (last?.text.startsWith(d.text) || fresh) ? `${v.revision}|${d.text}` : '';
  if (replay.active()) return;
  const first = drawSeen === undefined;
  if (key === drawSeen) return;
  drawSeen = key;
  if (first || !key || !d) return;
  scene.plates.pop(d.attacker, drawPopEl(d, seenNames.get(d.target) ?? 'the target'), 3400);
}

function show(v: PlayView) {
  showTreasure(v.heroes);
  if (!ui.gmInit) { ui.gmInit = true; setGm(Boolean(v.fixture) && !bench, false, true); }
  if (ui.actor && !figureById(v, ui.actor)) ui.actor = undefined;
  if (ui.inspect && !figureById(v, ui.inspect)) ui.inspect = undefined;
  const turnFig = v.current?.kind === 'hero' ? figureById(v, v.current.id) : undefined;
  if (turnFig && myTurn(v) && (!ui.actor || !onTurn(v, figureById(v, ui.actor)!))) ui.actor = turnFig.id;
  if (v.current?.kind === 'monster' && ui.actor && !onTurn(v, figureById(v, ui.actor)!)) ui.actor = undefined;
  if (v.monsters.turn?.figure && (v.monsters.mode ?? 'off') !== 'off') ui.actor = v.monsters.turn.figure;
  if (v.phase === 'select') ui.zones = {};
  const stepKey = v.hero ? JSON.stringify([v.hero.source, v.hero.steps.map(s => s.state), v.hero.choice?.kind, v.hero.forces, v.hero.left]) : '';
  const pendingTie = v.monsters.turn?.pending;
  // The option shown for a tie stays while the question is the same, whatever else happens at the table.
  const tieKey = pendingTie ? `${v.round}|${v.monsters.turn?.figure}|${pendingTie.kind}|${pendingTie.options.map(o => o.value).join(',')}` : '';
  if (tieKey !== ui.tieKey) { ui.tieKey = tieKey; ui.tiePick = null; }
  if (stepKey !== ui.heroKey) { ui.heroKey = stepKey; ui.heroPick = []; ui.heroHex = null; ui.area = null; ui.skipReason = ''; if (!ui.draw?.live) ui.draw = null; }
  // A staged path is dropped when the ground changes under it, and stays through anything else that happens at the table.
  if (ui.draw && !ui.draw.live && ui.draw.ground !== groundOf(v)) ui.draw = null;
  // A push or pull with one place to end shows its arrow at once; the table only has to confirm.
  const lone = v.hero?.choice;
  if (lone?.kind === 'force' && lone.hexes.length === 1 && !ui.heroHex && heroActs(v)) ui.heroHex = lone.hexes[0].hex;

  document.title = `Libregloom · ${v.title}`;
  $('#title').textContent = v.title;
  const roundEl = $('#round');
  if (v.result) {
    roundEl.replaceChildren(`Scenario `, h('span', { textContent: v.result }));
  } else {
    roundEl.replaceChildren(`Round ${v.round} · `, h('span', { textContent: v.phase === 'select' ? 'choose cards' : `${v.current?.name ?? ''}'s turn` }));
  }

  const result = $('#result');
  result.hidden = !v.result;
  result.textContent = v.result === 'won' ? 'Scenario won' : v.result === 'lost' ? 'Scenario lost' : '';
  result.className = v.result ?? '';

  $('#elements-wrap').hidden = false;
  $('#hud-hero-cluster').hidden = false;

  showGoal(v);
  showElements(v);
  showOrder(v);
  showSeats(v);
  showYou(v);
  showEngine(v);
  showRulings(v);
  showInspect(v);
  popDraw(v);
  showMonsters(v);
  showParty(v);
  showTray(v);
  showDecision(v);
  showLog(v);
  showFixture(v);
  showPieceBox(v);
  showPause();

  const actor = figureById(v, ui.actor);
  const budget = actor && onTurn(v, actor) ? moveBudget(v, actor) : 0;

  stage.dataset.ready = 'loading';
  const engine = v.monsters.turn;
  const engineRuns = (v.monsters.mode ?? 'off') !== 'off' && Boolean(engine?.figure);
  const heroMarks = heroBoard(v);
  // The engine's route for the figure that is about to move, so its walk follows the path the table showed.
  const chosen = v.monsters.turn?.chosen;
  if (engineRuns && chosen && !chosen.moved && v.monsters.turn?.figure) scene.hintPath(v.monsters.turn.figure, chosen.path);
  const snap = snapNext;
  snapNext = false;
  void scene.show(v, { actor: v.phase === 'turns' ? ui.actor : undefined, target: ui.inspect, active: me(v)?.id, snap: snap || (!replay.active() && isRestoreView(v)), reach: heroMarks ? heroMarks.reach : actor && canControl(v, actor) && !engineRuns ? reach(v, actor, budget) : [], plan: heroMarks ? heroMarks.plan : ui.draw ? drawnPlan(ui.draw) : planMarks(v, ui.tiePick), batch: stagedNow() ? stagedGhosts() : [], batchLines: stagedNow() ? stagedGhosts().flatMap(g => { const f = figureById(v, g.figure); return f ? [{ path: [g.hex, f.hex], arrow: true }] : []; }) : [] })
    .then(() => {
      if (view !== v) return;
      // The figure whose turn it is must not sit behind a panel: pan once when the acting figure changes.
      // Heroes and monsters alike: the engine's figure (planning, tied, or waiting on the table) counts as acting.
      const engineFig = engine?.figure && (v.monsters.mode ?? 'off') !== 'off' ? figureById(v, engine.figure) : undefined;
      // Waiting on the table to resolve a card by hand names no one figure: every figure of the group is the table's to play, so bring each into view.
      const group = engine?.manual && v.current?.kind === 'monster' ? v.figures.filter(f => f.kind === 'monster' && f.alive && onTurn(v, f)) : [];
      let framing = group.length ? group : [engineFig ?? (actor && onTurn(v, actor) ? actor : undefined)].filter(f => f !== undefined);
      // Choosing cards: the cards lie over the left of the board, so the character whose hand is open comes into the clear once a round.
      const choosing = !framing.length && v.phase === 'select' ? me(v) : undefined;
      if (choosing) framing = [figureById(v, choosing.id)].filter(f => f !== undefined);
      const key = (choosing ? `select${v.round}:` : '') + framing.map(f => f.id).join('+') + (engine?.manual ? ':hand' : '');
      if (framing.length && key !== ui.framed) { ui.framed = key; for (const f of framing) scene.keepClear(f.hex, clearRect()); }
      // A card action that needs the board (a target to pick, a figure to draw a path with) must not have it behind the cards: pan it clear once per step.
      const stepFor = heroMarks && v.hero ? `${v.revision}:${ui.heroKey}` : '';
      if (stepFor && stepFor !== ui.framedStep) {
        ui.framedStep = stepFor;
        const need = [v.hero!.figure, ...heroMarks!.plan.targets];
        for (const id of need) { const f = figureById(v, id); if (f) scene.keepClear(f.hex, clearRect()); }
      }
      stage.dataset.ready = 'ready';
    });
}

/** The banner that says the table is paused: for the host (GM mode is on) and for everyone else (the host is adjusting the table). */
const pauseBanner = h('div', { id: 'pause-banner', role: 'status', hidden: true });
document.body.append(pauseBanner);
function showPause() {
  const guestPaused = !isHost && tablePaused();
  document.body.classList.toggle('table-paused', guestPaused);
  const on = isHost ? ui.gm : guestPaused;
  pauseBanner.hidden = !on;
  if (!on) return;
  const n = isHost ? staged.edits : pendingBatch?.edits ?? 0;
  const waiting = n ? ` · ${n} change${n === 1 ? '' : 's'} ${isHost ? 'staged' : 'waiting'}` : '';
  pauseBanner.dataset.role = isHost ? 'host' : 'guest';
  pauseBanner.textContent = isHost ? `GM mode · the table is paused for everyone${waiting}` : `The host is adjusting the table · pieces are locked${waiting}`;
}

/** The part of the screen the HUD panels leave clear, in viewport pixels: between the hand on the left, the elements on the right, the order above and the decision bar below. */
function clearRect() {
  const box = (sel: string) => { const e = document.querySelector<HTMLElement>(sel); return e && !e.hidden && e.getClientRects().length ? e.getBoundingClientRect() : null; };
  const margin = 40;
  const left = Math.max(0, ...['#hud-hero-cluster', '#zoo-panel'].map(sel => box(sel)?.right ?? 0));
  const top = Math.max(0, ...['#hud-timeline', '#order-wrap', '#hud-top-right'].map(sel => box(sel)?.bottom ?? 0));
  const bar = box('#decision-wrap');
  const rail = box('#elements-wrap');
  const side = box('#inspect');
  return {
    left: left + margin, top: top + margin,
    right: Math.min(rail?.left ?? innerWidth, side?.left ?? innerWidth) - margin,
    bottom: (bar && bar.height > 0 ? bar.top : innerHeight) - margin,
  };
}

function showElements(v: PlayView) {
  const states = ['inert', 'waning', 'strong'];
  /** The rail is a read-out: the host sets an element by hand only in GM mode. */
  const edits = isHost && ui.gm;
  $('#elements').classList.toggle('readonly', !edits);
  $('#elements').replaceChildren(...elementNames.map(e => {
    const level = v.elements[e];
    const state = states[level];
    const btn = h('button', {
      type: 'button',
      className: `element ${e} ${state}`,
      data: { tip: e },
      aria: { label: `${e}: ${state}.${edits ? ` Click to ${level ? 'consume' : 'infuse'}.` : ''}`, ...(edits ? {} : { disabled: 'true' }) },
      onclick: () => { if (edits) submit({ type: 'element', element: e, level: level ? 0 : 2 }); },
    },
      svgBox(iconHtml(e) ?? '', 'el-orb'),
      h('span', { className: 'el-state-label', textContent: state }),
    );
    return btn;
  }));
}

/** The scenario's goal, in a small panel: what wins, what loses, and the counters the table keeps. */
function showGoal(v: PlayView) {
  const panel = $('#goal-panel');
  const { win, lose } = v.objectives;
  const empty = !win.length && !lose.length && !v.counters.length;
  panel.hidden = !ui.goalOpen || empty;
  $('#goal-toggle').hidden = empty;
  $('#goal-toggle').setAttribute('aria-expanded', String(!panel.hidden));
  const list = (tag: string, items: string[], cls: string) => items.length ? h('div', { className: `goal-row ${cls}` }, h('span', { className: 'goal-tag', textContent: tag }), h('ul', {}, ...items.map(t => h('li', { textContent: t })))) : null;
  panel.replaceChildren(...nodes(list('Win', win, 'win'), list('Lose', lose, 'lose'),
    ...v.counters.map(c => h('div', { className: 'goal-row counter' }, h('span', { className: 'goal-tag', textContent: c.label }), h('span', { className: 'goal-count', textContent: `${c.progress}/${c.target}` })))));
}

/** The initiative order across the top centre: one portrait card per hero and monster type, the number first, the acting one raised. */
function showOrder(v: PlayView) {
  const list = $('#order');
  const wrap = $('#order-wrap');
  const currentIndex = v.current?.index ?? -1;
  list.replaceChildren(...v.order.map((e, i) => {
    const next = v.order[i + 1];
    const swap = isHost && next && e.index > currentIndex && v.phase === 'turns'
      ? button('⇄', () => submit({ type: 'swap-order', index: e.index, nextIndex: next.index, reason: next.initiative === e.initiative ? undefined : 'table ruling' }), {
        className: 'swap', title: next.initiative === e.initiative ? 'Break this tie' : 'Swap (table ruling)', aria: { label: `Swap ${e.name} and ${next.name}` } }) : null;
    const hero = e.kind === 'hero' ? v.heroes.find(x => x.id === e.id) : undefined;
    const classId = hero?.classId ?? (e as { classId?: string }).classId ?? e.name;
    const f = hero ? figureById(v, hero.id) : v.figures.find(x => x.kind === 'monster' && x.classId === (e as { classId?: string }).classId);
    const key = hero?.id ?? (e as { classId?: string }).classId ?? e.name;
    const enter = () => { ui.orderHover = key; showOrderPop(v); };
    const leave = () => closeOrderPop(v, key);
    return h('li', { className: `${e.kind} ${e.current ? 'current' : ''} ${e.done ? 'done' : ''}${ui.orderHover === key ? ' hover' : ''}`, tabIndex: 0, role: 'button', aria: { label: `${e.name}, initiative ${e.initiative}: show on the board` },
      data: { initiative: String(e.initiative), order: key },
      onmouseenter: enter, onmouseleave: leave, onfocus: enter, onblur: leave,
      onclick: () => orderClick(v, e),
      onkeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); orderClick(v, e); } } } as Partial<HTMLLIElement>,
      h('span', { className: 'init', textContent: String(e.initiative) }),
      svgBox(heroCrestSvg(String(classId)), 'order-portrait'),
      h('span', { className: 'order-name', textContent: e.name }),
      swap);
  }));
  wrap.hidden = !v.order.length;
  list.hidden = !v.order.length;
  showOrderPop(v);
}

/** The figures an initiative-bar entry stands for: the hero, or every monster of the group on the board. */
function orderFigures(v: PlayView, key: string): FigureView[] {
  const hero = v.heroes.find(x => x.id === key);
  return hero ? v.figures.filter(f => f.id === hero.id && f.alive) : v.figures.filter(f => f.kind === 'monster' && f.classId === key && f.alive);
}
const orderPop = h('div', { id: 'order-pop', className: 'order-pop', role: 'tooltip', hidden: true });
document.body.append(orderPop);
let orderPopClose: ReturnType<typeof setTimeout> | undefined;
let orderPopView: PlayView | null = null;
function closeOrderPop(v: PlayView, key = ui.orderHover) {
  clearTimeout(orderPopClose);
  // Let a pointer leaving the portrait enter the popup before deciding to hide
  // it. Its cards then behave like every other enlarged card in the UI.
  orderPopClose = setTimeout(() => {
    if (!ui.orderPopHover && ui.orderHover === key) {
      ui.orderHover = '';
      showOrderPop(v);
    }
  }, 0);
}
orderPop.addEventListener('pointerenter', () => {
  clearTimeout(orderPopClose);
  ui.orderPopHover = true;
});
orderPop.addEventListener('pointerleave', () => {
  ui.orderPopHover = false;
  if (orderPopView) closeOrderPop(orderPopView);
});
/** Pointing at an initiative portrait: its figures ring on the board and its turn card (a monster's ability card, or a hero's two) opens under it. */
function showOrderPop(v: PlayView) {
  orderPopView = v;
  const key = ui.orderHover;
  const li = key ? document.querySelector<HTMLElement>(`#order li[data-order="${CSS.escape(key)}"]`) : null;
  if (!key || !li) { orderPop.hidden = true; orderPop.replaceChildren(); scene.emphasize([]); return; }
  scene.emphasize(orderFigures(v, key).map(f => f.hex));
  const hero = v.heroes.find(x => x.id === key);
  const cls = v.monsterClasses.find(m => m.classId === key);
  const cards: HTMLElement[] = hero?.plan && 'cards' in hero.plan ? hero.plan.cards.map((c, i) => cardEl(c, { size: 'small', lead: c.id === (hero.plan as { lead: number }).lead }))
    : cls?.card ? [monsterCardEl(cls.name, cls.card)] : [];
  const entry = v.order.find(o => (o.kind === 'hero' ? o.id : (o as { classId: string }).classId) === key);
  orderPop.replaceChildren(h('div', { className: 'order-pop-title', textContent: `${entry?.name ?? ''} · initiative ${entry?.initiative ?? ''}` }),
    cards.length ? h('div', { className: 'order-pop-cards' }, ...cards) : h('p', { className: 'help', textContent: hero?.plan && 'rest' in hero.plan ? 'Long resting this round.' : 'No card shown yet.' }));
  orderPop.hidden = false;
  const box = li.getBoundingClientRect();
  const below = box.bottom + 8;
  const above = box.top - orderPop.offsetHeight - 8;
  orderPop.style.top = `${Math.round(below + orderPop.offsetHeight <= innerHeight - 8 ? below : Math.max(8, above))}px`;
  orderPop.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - orderPop.offsetWidth / 2, innerWidth - orderPop.offsetWidth - 8))}px`;
}
/** Clicking an initiative portrait: the camera centres on that figure and selects it (a monster group: the one whose turn it is, else the first). */
function orderClick(v: PlayView, e: PlayView['order'][number]) {
  const key = e.kind === 'hero' ? e.id : (e as { classId: string }).classId;
  const list = orderFigures(v, key);
  const f = list.find(x => onTurn(v, x) && x.id === ui.inspect) ?? list.find(x => x.id === ui.inspect) ?? list.sort((a, b) => Number(b.elite) - Number(a.elite) || (a.standee ?? 0) - (b.standee ?? 0))[0];
  if (!f) { $('#message').textContent = `${e.name} is not on the board.`; return; }
  const actor = figureById(v, ui.actor);
  ui.prop = undefined;
  if (canControl(v, f) && onTurn(v, f) && (!actor || sideOf(actor) === sideOf(f))) ui.actor = f.id;
  ui.inspect = f.id;
  scene.focusOn(f.hex);
  show(v);
}

/**
 * Invitations and seat claims live in the Table drawer. A guest with no character yet has nothing else to do, so it opens for them,
 * once, and closes again when they have claimed one. The host's Table button pulses until opened, and never opens by itself:
 * a drawer over the board would eat clicks.
 */
let seatsSeen = false, seatsAuto = false;
function offerSeats(v: PlayView) {
  const needs = isHost ? v.heroes.length > 1 : !v.heroes.some(x => x.seat === v.seat);
  document.querySelector('[data-drawer="table-panel"]')?.classList.toggle('attention', isHost && needs && !seatsSeen && openDrawer !== 'table-panel');
  if (openDrawer === 'table-panel') seatsSeen = true;
  if (!isHost && needs && !seatsSeen && !openDrawer) { seatsSeen = seatsAuto = true; setDrawer('table-panel'); }
  else if (!isHost && !needs && seatsAuto && openDrawer === 'table-panel') { seatsAuto = false; setDrawer(null); }
}

/** The host's scenario and party files. */
function fileParts(v: PlayView): Child[] {
  const row: Child[] = [button('Save scenario', () => saveScenario(v), { title: 'Download the exact state of this scenario, with its undo history' }),
    button('Load scenario…', () => pickScenarioFile(v), { title: 'Replace this table with a saved scenario' })];
  if (partyFiles) row.push(button('Save party…', () => openSaveDialog(partyFiles!), { title: 'Save the campaign or characters to a file' }), button('Load party…', () => openLoadDialog(partyFiles!), { title: 'Characters and campaign load in camp', disabled: true }));
  return [h('div', { className: 'seat-tools' }, h('div', { className: 'insp-eyebrow', textContent: 'Files' }), h('div', { className: 'row' }, ...row), h('p', { className: 'help', textContent: 'Every move is saved in this browser by itself. After a crash or a closed tab, open the camp page and press Continue.' }))];
}
function saveScenario(v: PlayView) {
  const raw = savedGame(playKey(roomOf(hostCode)));
  if (!raw) { $('#message').textContent = 'There is no table to save.'; return; }
  const journal = JSON.parse(raw) as Journal;
  const file = scenarioFile(journal, v.title, journal.commands.length);
  download({ name: scenarioFileName(v.title, v.revision), bytes: new TextEncoder().encode(JSON.stringify(file)), type: 'application/json' });
  $('#message').textContent = `Saved revision ${v.revision} of ${v.title}.`;
}
function pickScenarioFile(v: PlayView) {
  const input = h('input', { type: 'file', accept: '.json,application/json' }) as HTMLInputElement;
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const saved = readScenarioFile(await f.text());
      const get2 = browserFetch(importBase(saved.journal.setup.edition ?? edition));
      const content = saved.journal.setup.fixture ? fixtureContent(saved.journal.setup.fixture, zooDeck) : await loadContent(get2, saved.journal.setup.scenario);
      const history = createRules(content).replay(saved.journal);
      if (history[0].scenarioId !== v.scenarioId) throw Error(`That file is a different scenario (${history[0].title ?? history[0].scenarioId}); this table is ${v.title}.`);
      endFlow(`Load ${v.title}?`, `This replaces the current table with revision ${history.length - 1} from the file (${saved.savedAt.slice(0, 16).replace('T', ' ') || 'undated'}). The current game is lost unless you saved it. Friends reconnect by themselves.`, [
        { label: 'Keep the current table', run: () => document.querySelector('#flow-end')?.remove() },
        { label: 'Load it', primary: true, run: () => { if (!saveNow(playKey(roomOf(hostCode)), saved.journal)) { $('#message').textContent = NO_ROOM; return; } location.reload(); } }]);
    } catch (error) { $('#message').textContent = `Could not load: ${(error as Error).message}`; }
  };
  input.click();
}
/** What a table-only host can do about the room: its links, its name, removing people. (A camp host brings the same from src/camp/page.ts.) */
function hostPeople(code: string, net: { playerLink(id: number): string | null; invite(name?: string): { id: number }; kick(id: number): void; note(text: string): void; setHostName(name: string): void }): Partial<PeopleIO> {
  const href = (invite: string) => `${location.origin}${location.pathname}?edition=${currentEdition()}#seat=${invite}${inCamp ? '&camp=1' : ''}`;
  return {
    offline: !isOnline(code),
    roomLink: () => { const online = isOnline(code); const invite = online && !hostIdentity ? null : roomInvite(code, online ? hostIdentity : undefined); return invite ? href(invite) : null; },
    playerLink: id => { const link = net.playerLink(id); return link ? href(link) : null; },
    invite: name => { const made = net.invite(name); net.note(`${name || `Player ${made.id + 1}`} has a link.`); },
    kick: id => net.kick(id),
    rename: name => net.setHostName(name),
    copy: (text, what) => { void navigator.clipboard?.writeText(text).catch(() => {}); net.note(`${what} copied.`); },
  };
}
/** At the table control is the character's: taking, giving and giving up are table commands (src/play/rules.ts), whoever's links and names `peopleBase` carries. */
const tableIO = (): PeopleIO => ({
  copy: () => {}, rename: () => {}, ...peopleBase,
  take: id => submit({ type: 'claim', hero: id, keep: true }),
  give: (id, to) => submit({ type: 'claim', hero: id, seat: to, keep: true }),
  release: id => submit({ type: 'release', hero: id }),
});

/** The Table drawer: who is in the room and who controls what, the host's files, and the solo shortcut. */
function showSeats(v: PlayView) {
  offerSeats(v);
  const panel = $('#seats');
  // A name being typed is not wiped by the next view.
  const at = document.activeElement as HTMLElement | null;
  if (at && panel.contains(at) && at.matches('input')) return;
  const parts: Child[] = [];
  if (playersNow.length && peopleBase) parts.push(peoplePanel({ players: playersNow, you: v.seat, characters: v.heroes.map(x => ({ id: x.id, name: x.name, holder: x.seat, ready: x.ready && !x.exhausted })) }, tableIO()));
  if (isHost) parts.push(...fileParts(v));
  if (isHost && v.heroes.length > 1) {
    // Solo is the default until someone takes a character; one click brings it back after a table broke up.
    const mine = controlled(v);
    const all = mine.length === v.heroes.length;
    parts.push(h('p', { className: 'solo-line', textContent: all ? 'You play every character. Invite friends to hand some over.' : `You play ${mine.map(x => x.name).join(', ') || 'no one'}.` }));
    if (!all) parts.push(button('Play all heroes myself', () => submit({ type: 'claim-all' }), { className: 'solo-btn' }));
  }
  panel.replaceChildren(...parts.filter(Boolean) as Node[]);
}

function conditionChips(f: FigureView) {
  return f.conditions.length ? h('span', { className: 'conditions' }, ...f.conditions.map(c => h('span', { className: `cond ${c}`, ...(glossOf(c) ? { data: { tip: c }, tabIndex: 0 } : {}) },
    svgBox(iconHtml(c) ?? '', 'cond-ic'), h('span', { textContent: c })))) : null;
}
function fill(percent: number) {
  const el = h('span', { className: 'fill' });
  el.style.width = `${percent}%`;
  return el;
}
/** While GM edits are pending: the figure's old values beside the new ("HP 5 → 2"), for popups and the inspector. */
function pendingDiff(f: FigureView) {
  const was = wasFigure(f.id);
  if (!was) return stagedNow() ? h('span', { className: 'was-note', textContent: 'new on the table' }) : null;
  const notes: string[] = [];
  if (was.hp !== f.hp) notes.push(`HP ${was.hp} → ${f.hp}`);
  if (was.maxHp !== f.maxHp) notes.push(`max HP ${was.maxHp} → ${f.maxHp}`);
  if (was.hex.q !== f.hex.q || was.hex.r !== f.hex.r) notes.push(`(${was.hex.q}, ${was.hex.r}) → (${f.hex.q}, ${f.hex.r})`);
  const gained = f.conditions.filter(c => !was.conditions.includes(c)), lost = was.conditions.filter(c => !f.conditions.includes(c));
  if (gained.length) notes.push(`+ ${gained.join(', ')}`);
  if (lost.length) notes.push(`− ${lost.join(', ')}`);
  return notes.length ? h('span', { className: 'was-note', textContent: notes.join(' · ') }) : null;
}

function hpBar(f: { hp: number; maxHp: number }) {
  return h('span', { className: 'hp', aria: { label: `${f.hp} of ${f.maxHp} hit points` } },
    fill(Math.round(100 * f.hp / Math.max(1, f.maxHp))), h('span', { className: 'num', textContent: `${f.hp}/${f.maxHp}` }));
}

/** Turns to a character of your own (hand, panel and camera), or shows the stats of anyone else's. */
function openHero(v: PlayView, id: string) {
  if (v.controls.includes(id)) ui.focus = id; else ui.inspect = id;
  const f = figureById(v, id);
  if (f) scene.focusOn(f.hex);
  show(v);
}

/** Experience towards the next level: what the character came with, and what this scenario has added. */
function xpBar(x: SeatHero) {
  const from = XP_FOR_LEVEL[x.level] ?? 0, to = nextLevelXp(x.level);
  const share = (xp: number) => to === null ? 100 : Math.max(0, Math.min(100, 100 * (xp - from) / (to - from)));
  const had = share(x.careerXp), now = share(x.careerXp + x.xp);
  const bar = h('span', { className: 'xp', data: { tip: 'xp', tipName: 'Experience', tipText: `${x.xp} gained in this scenario. ${x.careerXp + x.xp} in all${to === null ? '.' : `, ${to} for level ${x.level + 1}.`}` }, aria: { label: `${x.xp} experience gained` } },
    fill(had), fill(now), h('span', { className: 'num', textContent: `${x.xp} XP` }));
  return bar;
}

/** The party at a glance: everyone's hit points and experience. Your own characters are tabs: one is open, with its hand under the panel. */
function showYou(v: PlayView) {
  const panel = $('#you');
  const open = me(v);
  const turnId = v.phase === 'turns' && v.current?.kind === 'hero' ? (v.current as { id: string }).id : undefined;
  const rows = v.heroes.map(x => {
    const f = figureById(v, x.id), own = v.controls.includes(x.id), on = x.id === open?.id;
    const state = x.exhausted ? 'exhausted' : x.id === turnId ? 'turn' : v.phase === 'select' && x.ready ? 'ready' : '';
    return h('button', {
      type: 'button', className: `party-row${own ? ' hero-tab' : ''}${on ? ' on' : ''}${x.id === turnId ? ' turn' : ''}${x.id === ui.inspect ? ' inspected' : ''}${x.exhausted ? ' out' : ''}`,
      ...(own ? { role: 'tab' } : {}), title: own ? (on ? `${x.name}: hand and turn below` : `Show ${x.name}'s hand`) : `Show ${x.name}'s stats`,
      aria: own ? { selected: String(on) } : {}, onclick: () => openHero(v, x.id),
    } as Partial<HTMLButtonElement>,
    svgBox(heroCrestSvg(x.classId), 'party-crest'),
    h('span', { className: 'party-name' }, x.name, state ? h('i', { className: `party-state ${state}`, textContent: state }) : null),
    hpBar({ hp: f?.hp ?? x.hp, maxHp: f?.maxHp ?? x.maxHp }), xpBar(x));
  });
  const parts: (Child | null)[] = [h('div', { className: 'hero-tabs', role: 'tablist', aria: { label: 'The party' } }, ...rows)];
  if (open) {
    const x = open, f = figureById(v, x.id);
    parts.push(h('div', { className: 'hero-line' },
      h('h2', {}, h('span', { className: 'sr-only', textContent: `${x.name} ` }), h('small', { textContent: `${x.className} · Lv ${x.level}` })),
      h('span', { className: 'hero-gold', textContent: `${x.coins} gold` }),
      ui.gm && isHost ? h('span', { className: 'xp-btns' }, 'XP ',
        button('+', () => submit({ type: 'xp', hero: x.id, delta: 1 }), { className: 'mini', aria: { label: 'Gain 1 XP' } }),
        button('−', () => submit({ type: 'xp', hero: x.id, delta: -1, reason: 'correction' }), { className: 'mini', aria: { label: 'Lose 1 XP' } })) : null,
      f && f.conditions.length ? conditionChips(f) : null,
      h('button', { type: 'button', className: 'deck-btn', data: { deck: `hero:${x.id}` }, aria: { label: `${x.name}'s modifier deck: ${x.modifiers.draw} to draw` } } as Partial<HTMLButtonElement>, 'Modifier deck')));
    if (v.heroMode && x.active.some(c => (x.uses[c.id] ?? 0) > 0)) parts.push(h('div', { className: 'hero-bonuses' }, ...x.active.filter(c => (x.uses[c.id] ?? 0) > 0).map(c =>
      button(`Use ${c.name} (${x.uses[c.id]} left)`, () => submit({ type: 'hero', step: { kind: 'bonus', card: c.id } }), { className: 'mini', aria: { label: `Spend a use of ${c.name}` } }))));
  }
  panel.replaceChildren(...nodes(...parts));
}

// ---- the decision bar ------------------------------------------------------------------------------------------------

/** The line above the buttons when nothing is being decided: what the acting figure can do, and how. */
function hintText(v: PlayView): string {
  const actor = figureById(v, ui.actor);
  if (!actor || v.hero || v.result || v.phase !== 'turns' || !onTurn(v, actor)) return '';
  const engineActs = (v.monsters.mode ?? 'off') !== 'off' && (Boolean(v.monsters.turn?.figure) || actor.kind === 'monster');
  if (engineActs) return '';
  const budget = moveBudget(v, actor);
  return `${actor.label}${budget ? ` · move ${budget}` : ''} · drag your figure along the path you want to move, click an enemy to attack${ui.gm ? ' · GM mode: any hex' : ''}`;
}

/** The "skip" reason field that goes with a skip button. */
function reasonInput(label = 'Reason (optional)') {
  const reason = h('input', { placeholder: label, value: ui.skipReason, aria: { label: 'Reason for skipping' }, oninput: () => { ui.skipReason = reason.value; } } as Partial<HTMLInputElement>);
  return h('span', { className: 'd-reason' }, reason);
}

/** What a tie in the engine's turn asks, as options the bar lists and the board lights. */
function tieDecision(v: PlayView): Decision | null {
  const mt = v.monsters.turn;
  const pending = mt?.pending;
  if (!mt || !pending) return null;
  const label = mt.figureLabel;
  const prompt = pending.kind === 'focus' ? `Tie: who is ${label}'s focus?` : pending.kind === 'destination' ? `Tie: where does ${label} move?` : pending.kind === 'effect' ? `Tie: ${pending.what ?? 'what the card does'}` : `Tie: whom does ${label} attack?`;
  const picked = pending.options.find(o => o.value === ui.tiePick);
  const confirm = (o: typeof pending.options[number]) => {
    scene.emphasize([]);
    const plan = o.hex ? mt.options.find(x => x.destination.q === o.hex!.q && x.destination.r === o.hex!.r) : undefined;
    if (plan && mt.figure) scene.hintPath(mt.figure, plan.path);
    ui.tiePick = null;
    submit({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: o.value } });
  };
  // Choosing an option shows it first (the ghost and the path, or the targets); the bar then asks to confirm, as for a player's move.
  const choose = (o: typeof pending.options[number]) => { ui.tiePick = o.value; show(v); };
  return { prompt: picked ? `${prompt} · ${picked.label}` : prompt, detail: picked ? 'Shown on the board. Confirm to play it, or pick another option.' : `${label}${mt.text ? ` · ${mt.text}` : ''}${mt.focus ? ` · focus ${mt.focus.picked ?? mt.focus.ids.join(' or ')}` : ''}`, tie: true,
    buttons: [
      ...pending.options.map(o => ({ label: o.label, primary: !picked, className: picked?.value === o.value ? 'selected' : undefined, aria: `Choose ${o.label}`, option: o.value,
        run: () => choose(o), hover: (on: boolean) => scene.emphasize(on ? optionHexes(v, o) : []) })),
      ...(picked ? [{ label: `Confirm: ${picked.label}`, primary: true, testid: 'confirm-tie', run: () => confirm(picked) }] : []),
    ] };
}
/** The hexes an option stands for on the board: its destination, or the hexes of the figures it names. */
function optionHexes(v: PlayView, o: { hex?: Hex; ids?: string[] }): Hex[] {
  return o.hex ? [o.hex] : (o.ids ?? []).flatMap(id => { const f = figureById(v, id); return f ? [f.hex] : []; });
}

function monsterDecision(v: PlayView, c: { classId: string; name: string; initiative: number }): Decision {
  const eng = v.monsters;
  const mt = eng.turn;
  const running = (eng.mode ?? 'off') !== 'off';
  const byHand = !running || Boolean(mt?.manual);
  const cls = v.monsterClasses.find(m => m.classId === c.classId);
  const tie = tieDecision(v);
  if (tie) return tie;
  const buttons: DecisionButton[] = [];
  const notes: Child[] = [];
  const extras: Child[] = [];
  let prompt = `${c.name} · ${c.initiative}`;
  let detail = mt?.figure ? `${mt.figureLabel}${mt.text ? ` · ${mt.text}` : ''}` : undefined;
  if (mt?.manual) {
    const card = cls?.card?.lines ?? [];
    prompt = `Resolve ${c.name}'s card by hand`;
    notes.push(h('div', { className: 'monster-manual', role: 'status' }, manualBlock({ lines: mt.manual, card: card.filter(l => l !== '(no card data)'), subject: c.name })));
    extras.push(reasonInput('Why skip it? (optional)'));
    buttons.push(
      ...(isHost ? [{ label: ui.gm ? 'GM mode is on' : 'Open GM mode', run: () => setGm(true), disabled: ui.gm, className: 'manual-gm' }] : []),
      { label: 'Done', primary: true, run: () => { ui.actor = undefined; submit({ type: 'end-turn' }); } },
      { label: 'Skip it', aria: 'Skip this line', run: () => { const reason = ui.skipReason.trim(); if (isHost && reason) submit({ type: 'note', text: `Skipped by hand: ${reason}` }); ui.actor = undefined; submit({ type: 'end-turn' }); } });
    return { prompt, detail, notes, extras, buttons };
  }
  if (eng.held && isHost) {
    return { prompt: 'The engine is paused after a rollback.', buttons: [{ label: 'Run next step', run: nextStep }, { label: 'Resume monsters', primary: true, run: () => submit({ type: 'monster', step: { kind: 'resume' } }) }] };
  }
  if (running && eng.mode === 'step' && isHost && !mt?.figure) buttons.push({ label: 'Next figure', primary: true, run: nextStep });
  if (!running || !mt?.figure) {
    if (cls?.card && !cls.card.lines.every(l => l === '(no card data)')) notes.push(h('div', { className: 'd-card' }, monsterCardEl(c.name, cls.card)));
  }
  if (byHand) {
    const standees = v.figures.filter(f => f.kind === 'monster' && f.classId === c.classId).sort((a, b) => Number(b.elite) - Number(a.elite) || a.standee - b.standee);
    extras.push(h('div', { className: 'standees' }, ...standees.map(f => button(`${f.elite ? '★ ' : ''}${f.label} · ${f.hp}/${f.maxHp}`, () => { ui.actor = f.id; ui.inspect = f.id; show(v); }, { className: ui.actor === f.id ? 'chosen' : '', aria: { label: `Act with ${f.label}` } }))));
  }
  const staged = byHand ? handDrawParts(v) : { buttons: [] as DecisionButton[] };
  buttons.push(...staged.buttons);
  if (staged.detail) detail = staged.detail;
  if (!mt?.manual) buttons.push({ label: `End ${c.name} turn`, primary: byHand && !staged.buttons.length, run: () => { ui.actor = undefined; submit({ type: 'end-turn' }); } });
  return { prompt: mt?.figure ? `${mt.figureLabel} is acting` : prompt, detail: mt?.figure ? mt.text ?? undefined : detail, buttons, extras, notes };
}

/** The steps of the half in play, as a short list above the bar. */
function stepList(hv: HeroView) {
  return h('div', { className: 'hero-step', role: 'group', aria: { label: 'Card in play' } },
    h('div', { className: 'hero-step-title', textContent: hv.source }),
    h('ol', { className: 'hero-steps', aria: { label: 'Actions of this half' } }, ...hv.steps.map(s => h('li', { className: s.state, textContent: `${s.state === 'done' ? '✓ ' : s.state === 'skipped' ? '– ' : s.state === 'now' ? '▶ ' : '· '}${s.text}` }))));
}

/** The character's card action in progress: what the table asks now, in one line, and the way to confirm, skip or rule. */
function heroStepDecision(v: PlayView): Decision {
  const hv = v.hero!;
  const mine = heroActs(v);
  const c = hv.choice;
  const notes: Child[] = [stepList(hv)];
  const buttons: DecisionButton[] = [];
  const extras: Child[] = [];
  if (!mine) return { prompt: 'Waiting for the player.', notes, buttons };
  let prompt = '';
  const payButtons: DecisionButton[] = [];
  for (const o of hv.pay) {
    for (const e of o.elements) payButtons.push({ label: `Consume ${e}: ${o.bonus || 'its bonus'}`, aria: `Consume ${e}`, className: 'element-pay', run: () => submit({ type: 'hero', step: { kind: 'pay', option: o.index, element: e as never } }) });
  }
  // A half with a consume it can pay for asks first, once: consuming is the player's choice (the rulebook says the acting figure chooses which consumptions to activate).
  const asked = `${turnHero(v)?.id}|${v.round}|${hv.source}`;
  if (payButtons.length && !ui.payAsked.has(asked)) {
    const first = hv.pay[0];
    return { prompt: hv.pay.length === 1 ? `${first.text}${first.bonus ? `: ${first.bonus}` : ''}?` : 'Consume an element for a bonus?', detail: 'Optional. The element is spent for this action only if you choose it.', notes,
      buttons: [...payButtons.map(b => ({ ...b, primary: true })), { label: 'Do not consume', run: () => { ui.payAsked.add(asked); show(v); } }] };
  }
  buttons.push(...payButtons);
  if (c?.kind === 'move' || c?.kind === 'force') {
    const o = ui.heroHex ? c.hexes.find(x => hexKey(x.hex) === hexKey(ui.heroHex!)) : undefined;
    const drawing = c.kind === 'move' && c.mode !== 'teleport' && ui.draw?.by === 'hero' && ui.draw.figure === hv.figure ? ui.draw : null;
    const head = c.kind === 'move' ? `${c.mode === 'walk' ? 'Move' : c.mode === 'jump' ? 'Jump' : c.mode === 'fly' ? 'Fly' : 'Teleport'} ${c.value}` : `${c.how === 'push' ? 'Push' : 'Pull'} ${v.figures.find(f => f.id === c.target)?.label ?? ''} ${c.amount}`;
    if (c.kind === 'move' && c.mode !== 'teleport') {
      const rd = drawing && drawing.route.length > 1 ? readout(v, drawing) : null;
      prompt = !c.hexes.length ? `${head}: nowhere to go.` : rd ? `${head}: ${readoutText(rd, drawing!)}. Confirm to walk it (the ghost shows where you would end up), or drag again to redraw.` : `${head}: drag your figure along the path you want, backing up by dragging back. A click on a green hex shows the shortest way.`;
      if (rd) buttons.push({ label: 'Confirm move', primary: true, disabled: !rd.legal, title: rd.problem ?? undefined, run: () => confirmStep(v, 'move', { hex: drawing!.route.at(-1)!, path: drawing!.route }) },
        { label: 'Clear path', run: () => { ui.draw = null; show(v); } });
      if (hv.left) buttons.push({ label: 'Stop here', run: () => submit({ type: 'hero', step: { kind: 'done' } }) });
    } else {
    prompt = c.hexes.length ? `${head}: ${o ? `the ghost shows where you would end up. Confirm to walk it, or click another green hex. Path of ${o.path.length - 1}${'cost' in o ? `, cost ${o.cost}` : ''}${o.notes.length ? `: ${o.notes.join('; ')}` : ''}.` : 'click a green hex to see where you would end up.'}` : `${head}: nowhere to go.${c.kind === 'move' && c.note ? ` ${c.note}` : ''}`;
    if (o) buttons.push({ label: c.kind === 'move' ? 'Confirm move' : `Confirm ${c.how}`, primary: true, run: () => confirmStep(v, c.kind, o) });
    }
  } else if (c?.kind === 'attack') {
    defaultArea(c);
    const need = c.area ? (c.area.melee ? 'Turn the area to face your targets' : 'Click a green hex to place the area') : c.every ? `Attack ${c.targets.length} target${c.targets.length === 1 ? '' : 's'}` : `Pick ${c.count === 'all' ? 'targets' : `up to ${c.count} target${c.count === 1 ? '' : 's'}`} on the board`;
    const modifier = c.mode === 'normal' ? '' : ` ${c.mode === 'advantage' ? 'Advantage' : 'Disadvantage'}: ${c.mode === 'disadvantage' && c.disadvantage ? 'an enemy is next to you.' : 'the card or a condition modifies this draw.'}`;
    prompt = `Attack ${c.value}${c.range > 1 ? `, range ${c.range}` : ''}: ${need}.${selectedLine(v)}${modifier}${c.note ? ` ${c.note}` : ''}`;
    if (c.area) {
      const legal = ui.area ? c.area.anchors.find(a => hexKey(a.hex) === hexKey(ui.area!.anchor))?.orients ?? [] : [];
      const rot = () => { if (!ui.area || legal.length < 2) return; ui.area = { ...ui.area, orient: legal[(legal.indexOf(ui.area.orient) + 1) % legal.length] }; show(v); };
      const hits = ui.area ? v.figures.filter(f => areaHexes(v, c).some(x => hexKey(x) === hexKey(f.hex)) && sideOf(f) === 'monster').length : 0;
      buttons.push({ label: 'Rotate area', aria: 'Rotate the area', disabled: legal.length < 2, run: rot },
        { label: `Attack ${hits} enem${hits === 1 ? 'y' : 'ies'}`, primary: true, disabled: !ui.area, run: () => ui.area && submit({ type: 'hero', step: { kind: 'attack', anchor: ui.area.anchor, orient: ui.area.orient } }) });
    } else buttons.push({ label: c.every ? `Attack ${c.targets.length}` : `Attack ${ui.heroPick.length || ''}`.trim(), primary: true, disabled: !c.targets.length || (!c.every && !ui.heroPick.length),
      run: () => submit({ type: 'hero', step: { kind: 'attack', ...(c.every ? {} : { targets: ui.heroPick }) } }) });
  } else if (c?.kind === 'targets') {
    const names = (ids: string[]) => ids.map(id => v.figures.find(f => f.id === id)?.label ?? id).join(', ');
    prompt = c.targets.length ? `Pick ${c.count === 'all' ? 'the targets' : `up to ${c.count}`} (${names(c.targets)}).${selectedLine(v)}` : 'No legal target.';
    buttons.push({ label: 'Confirm', primary: true, disabled: !c.targets.length || (c.count !== 'all' && !ui.heroPick.length), run: () => submit({ type: 'hero', step: { kind: 'targets', targets: c.count === 'all' ? c.targets : ui.heroPick } }) });
  } else if (c?.kind === 'hexes') {
    const verb = c.what === 'create' ? 'Place' : c.what === 'destroy' ? 'Destroy' : 'Designate';
    const picked = c.hexes.filter(x => ui.heroPick.includes(hexKey(x)));
    prompt = c.hexes.length ? `${verb} ${c.count === 1 ? 'one' : `up to ${c.count}`} ${c.tile}${c.count === 1 ? '' : 's'}: click a green hex (${picked.length} picked).` : (c.note ?? `No legal hex for the ${c.tile}.`);
    buttons.push({ label: `${verb} ${picked.length || ''}`.trim(), aria: `Confirm ${c.what}`, primary: true, disabled: !picked.length, run: () => submit({ type: 'hero', step: { kind: 'hexes', hexes: picked } }) });
    if (c.hurt) buttons.push({ label: `Suffer ${c.hurt} damage instead`, run: () => submit({ type: 'hero', step: { kind: 'hexes', hexes: [], instead: 'hurt' } }) });
  } else if (c?.kind === 'summon') {
    prompt = c.hexes.length ? 'Click a green hex next to you to place the summon.' : 'No empty hex beside you.';
  } else if (c?.kind === 'manual') {
    if (c.recover) {
      return { prompt: `${hv.source}: ${c.text}`, notes, extras, buttons: [
        { label: `Recover ${c.recover} lost card${c.recover === 1 ? '' : 's'}`, primary: true, run: () => submit({ type: 'hero', step: { kind: 'done', recover: true } }) },
        { label: 'Skip it', aria: 'Skip this line', run: () => submit({ type: 'hero', step: { kind: 'skip' } }) }] };
    }
    prompt = `Resolve by hand: ${hv.source}`;
    notes.push(manualBlock({ lines: [c.text], card: heroHalfRows(v), subject: hv.source }));
    extras.push(reasonInput('Why skip it? (optional)'));
    buttons.push(
      ...(isHost ? [{ label: ui.gm ? 'GM mode is on' : 'Open GM mode', run: () => setGm(true), disabled: ui.gm, className: 'manual-gm' }] : []),
      { label: 'Done', primary: true, run: () => submit({ type: 'hero', step: { kind: 'done', reason: ui.skipReason || undefined } }) },
      { label: 'Skip it', aria: 'Skip this line', run: () => submit({ type: 'hero', step: { kind: 'skip', reason: ui.skipReason || undefined } }) });
    return { prompt, notes, extras, buttons };
  }
  if (c) {
    extras.push(reasonInput());
    buttons.push({ label: c.kind === 'force' ? 'Do not move it' : 'Skip this action', aria: 'Skip this action', run: () => submit({ type: 'hero', step: { kind: 'skip', reason: ui.skipReason || undefined } }) });
  }
  return { prompt: prompt || hv.source, notes, extras, buttons };
}

/** The card a long rest will lose, once one is chosen this round. */
const restKey = (v: PlayView, x: SeatHero) => `${x.id}:${v.round}`;
const restLose = (v: PlayView, x: SeatHero) => x.discard.find(c => c.id === ui.restLose[restKey(v, x)])?.id;

/** Everything on a character's own turn that is not a half in play: long rest, the card zones, taking a half back, ending the turn. */
function heroTurnDecision(v: PlayView): Decision {
  const x = turnHero(v)!;
  const c = v.current as { initiative: number };
  const can = myTurn(v) || isHost;
  if (!can) return { prompt: `${x.name} is taking their turn.`, buttons: [] };
  if (x.plan && 'rest' in x.plan) {
    // A summon still acts after its summoner's rest; until it has, ending the turn is refused.
    if (v.hero) return heroStepDecision(v);
    if (x.rested) return { prompt: `${x.name}'s long rest is done.`, buttons: [{ label: 'End turn', primary: true, run: () => submit({ type: 'end-turn' }) }] };
    if (!x.discard.length) return { prompt: 'Long rest: your discard pile is empty, so no card is lost. Heal 2 and recover your spent items.', buttons: [{ label: 'Rest', primary: true, run: () => submit({ type: 'long-rest' }) }] };
    const chosen = restLose(v, x);
    const card = x.discard.find(c => c.id === chosen);
    // The card goes from the discard pile to the lost pile in the tray. For a character whose tray is not on this page (the host resting for someone away), a list.
    const list = v.controls.includes(x.id) ? null : h('select', { aria: { label: 'Card to lose' }, onchange: () => { ui.restLose[restKey(v, x)] = Number(list!.value); showDecision(v); } } as Partial<HTMLSelectElement>,
      new Option('Choose a card…', ''), ...x.discard.map(c => { const o = new Option(c.name, String(c.id)); o.selected = c.id === chosen; return o; }));
    return { prompt: 'Long rest: lose one card, heal 2, recover your spent items; the rest of the discard returns to your hand.', detail: card ? `You will lose ${card.name}.` : list ? undefined : 'Drag the card to lose from Discarded to Lost.', extras: [list],
      buttons: [{ label: 'Lose it and rest', primary: true, disabled: !card, run: () => submit({ type: 'long-rest', lose: card!.id }) }] };
  }
  // A half that can consume an element: asked before it is played (tables that resolve halves by hand).
  const pend = ui.pendingUse;
  if (pend && pend.hero === x.id && !x.used.some(u => u.card === pend.card && u.half === pend.half)) {
    const face = x.plan && 'cards' in x.plan ? x.plan.cards.find(c => c.id === pend.card) : undefined;
    const play = (consume: boolean) => { ui.pendingUse = null; submit({ type: 'use', card: pend.card, half: pend.half, consume }); };
    return { prompt: `Consume ${pend.elements.join(' and ')} for the ${pend.half} of ${face?.name ?? 'the card'}?`, detail: pend.text.replace(/\.$/, ''),
      buttons: [{ label: `Consume ${pend.elements.join(' and ')}`, primary: true, aria: `Consume ${pend.elements.join(' and ')}`, run: () => play(true) }, { label: 'Play without consuming', run: () => play(false) },
        { label: 'Cancel', run: () => { ui.pendingUse = null; showDecision(v); } }] };
  }
  ui.pendingUse = null;
  if (v.hero) return heroStepDecision(v);
  const plan = x.plan && 'cards' in x.plan ? x.plan.cards : [];
  const zoneFor = (card: CardFace) => {
    const u = x.used.find(e => e.card === card.id);
    const half = u ? card[u.half as 'top' | 'bottom'] : undefined;
    return ui.zones[card.id] ?? (half?.lost ? 'lost' : half?.active ? 'active' : 'discard');
  };
  const options = h('details', { className: 'd-options' }, h('summary', { textContent: 'Card options' }),
    h('div', { className: 'zones' }, ...plan.map(card => h('label', {}, `${card.name} → `, h('select', { aria: { label: `${card.name} goes to` }, onchange: (e: Event) => { ui.zones[card.id] = (e.target as HTMLSelectElement).value as Zone; } } as Partial<HTMLSelectElement>,
      ...(['discard', 'lost', 'active'] as Zone[]).map(z => { const o = new Option(z, z); o.selected = zoneFor(card) === z; return o; }))))));
  const buttons: DecisionButton[] = [];
  const staged = handDrawParts(v);
  buttons.push(...staged.buttons);
  // Only while the half has done nothing yet: after that the rules refuse it, and the way back is the game log.
  if (x.used.length && !x.used.at(-1)!.applied) buttons.push({ label: 'Take back last half', run: () => submit({ type: 'unuse' }) });
  buttons.push({ label: 'End turn', primary: true, run: () => { const zones: Record<string, Zone> = {}; for (const card of plan) zones[card.id] = zoneFor(card); submit({ type: 'end-turn', zones }); } });
  const hint = hintText(v);
  const prompt = x.used.length === 2 ? (v.heroMode ? 'Both halves played. End your turn.' : 'Both halves played. Resolve them on the board, then end your turn.') : `${x.name}'s turn · ${c.initiative}: play one top half and one bottom half from your cards.`;
  const drawn = v.lastDraw && v.lastDraw.attacker === x.id ? v.lastDraw.text : '';
  return { prompt, detail: [drawn, staged.detail ?? hint].filter(Boolean).join(' · ') || undefined, extras: [options], buttons };
}

/** The pick, ready and rest controls of card selection. */
function selectDecision(v: PlayView): Decision {
  const x = me(v);
  const waiting = v.heroes.filter(h2 => !h2.exhausted && !h2.ready).map(h2 => (h2.seat === null && v.heroes.length > 1 ? `${h2.name} (no player)` : h2.name));
  if (!x || x.exhausted) return { prompt: waiting.length ? `Waiting for ${waiting.join(', ')}.` : 'Revealing…', buttons: [] };
  if (x.ready && x.plan) {
    const plan = x.plan;
    // Ready can be taken back until the last player is ready and the round starts; nobody has to undo it for you.
    const resting = 'rest' in plan;
    return { prompt: resting ? 'Long resting (initiative 99).' : `Ready · leading with ${plan.cards.find(c => c.id === plan.lead)?.name}.`,
      detail: `${waiting.length ? `Waiting for ${waiting.join(', ')}. ` : ''}${resting ? 'You can still cancel the rest' : 'You can still change your cards'} until the round starts.`,
      buttons: [{ label: resting ? 'Cancel long rest' : 'Cancel Ready', aria: resting ? 'Cancel the long rest and choose again' : 'Cancel Ready and choose again', run: () => { ui.focus = x.id; submit({ type: 'plan', plan: null, hero: x.id, own: true }); } }] };
  }
  const restKey = `${x.id}|${v.round}`;
  if (ui.restConfirm[x.id] === 'long') {
    return { prompt: `${x.name}: declare a long rest?`, detail: 'A long rest is your whole turn this round, in place of playing two cards, at initiative 99. On your turn you lose one card from your discard pile (your choice), heal 2 and recover your spent items, and the rest of the discard returns to your hand.',
      buttons: [{ label: 'Confirm long rest', primary: true, run: () => { delete ui.restConfirm[x.id]; ui.focus = controlled(v).find(o => o.id !== x.id && !o.exhausted && !o.ready)?.id ?? x.id; submit({ type: 'plan', plan: { rest: true }, hero: x.id, own: true }); } },
        { label: 'Not now', run: () => { delete ui.restConfirm[x.id]; showDecision(v); } }] };
  }
  if (ui.restConfirm[x.id] === 'short' && !x.shortRest) {
    // The host in GM mode resolves the draw: random at commit, or the card named.
    const gmRest = isHost && ui.gm;
    const discards: DrawOption[] = x.discard.map(c => ({ id: String(c.id), label: `${c.name} · ${c.initiative}`, face: () => h('span', { className: 'draw-ability', textContent: c.name, title: `${c.name} · initiative ${c.initiative}` }) }));
    const picker = gmRest ? drawPicker({ key: `rest:${x.id}`, title: 'Card lost', options: discards, value: ui.restDraw[x.id] === undefined ? '' : String(ui.restDraw[x.id]),
      randomNote: 'A discard chosen at random when you commit.', onChange: value => { if (value) ui.restDraw[x.id] = Number(value); else delete ui.restDraw[x.id]; showDecision(v); } }, () => showDecision(v)) : null;
    return { prompt: `${x.name}: take a short rest?`, detail: 'A card chosen at random from your discard pile is lost, and the rest of the discard returns to your hand. You then see which card it was, and may suffer 1 damage once to lose a different random card instead. A rest is not undone: only confirm if you mean to rest.',
      ...(picker ? { extras: [picker] } : {}),
      buttons: [{ label: 'Confirm short rest', primary: true, run: () => { delete ui.restConfirm[x.id]; const lose = gmRest ? ui.restDraw[x.id] : undefined; delete ui.restDraw[x.id]; submit({ type: 'short-rest', hero: x.id, ...(gmRest ? { gm: true } : {}), ...(lose !== undefined ? { lose } : {}) }); } },
        { label: 'Not now', run: () => { delete ui.restConfirm[x.id]; showDecision(v); } }] };
  }
  if (x.shortRest && !ui.restAccepted.has(restKey)) {
    const lost = x.shortRest.lost;
    const accept = () => { ui.restAccepted.add(restKey); show(v); };
    return { prompt: `Short rest: ${lost.name} was lost${x.shortRest.redrawn ? ' (you took 1 damage and drew a different card)' : ' at random'}.`,
      detail: x.shortRest.redrawn ? 'You can change it only once per short rest.' : 'You can suffer 1 damage to lose a different random card from the discard instead, but only once per short rest.',
      notes: [cardEl(lost, { size: 'list' })],
      buttons: [{ label: `Accept: lose ${lost.name}`, primary: true, run: accept },
        ...(x.shortRest.redrawn ? [] : [{ label: 'Suffer 1 damage: lose a different random card', run: () => submit({ type: 'short-rest', redraw: true, hero: x.id }) }])] };
  }
  const hand = x.hand ?? [];
  const pick = pickOf(x, hand);
  const lead = hand.find(c => c.id === pick.primary);
  const picked = pickedIds(pick).length;
  const advance = () => { ui.focus = controlled(v).find(o => o.id !== x.id && !o.exhausted && !o.ready)?.id ?? x.id; };
  const buttons: DecisionButton[] = [
    { label: `Ready${lead && isComplete(pick) ? ` · initiative ${lead.initiative}` : ''}`, primary: true, disabled: !isComplete(pick),
      run: () => { advance(); submit({ type: 'plan', plan: { cards: [pick.primary!, pick.secondary!], lead: pick.primary! }, hero: x.id, own: true }); } },
  ];
  if (x.counts.discard >= 2) buttons.push({ label: 'Long rest', run: () => { ui.restConfirm[x.id] = 'long'; showDecision(v); } });
  // With two cards left in all, a short rest would leave one: no card to play and no rest to take.
  if (x.counts.discard >= 2 && x.counts.hand + x.counts.discard >= 3 && !x.shortRest) buttons.push({ label: 'Short rest', run: () => { ui.restConfirm[x.id] = 'short'; showDecision(v); } });
  return { prompt: `${controlled(v).length > 1 ? `${x.name}: ` : ''}${!isComplete(pick) ? `Drag two cards into the slots (${picked}/2).` : `Lead: ${lead?.name} (${lead?.initiative}).`}`, detail: waiting.length > 1 ? `Waiting for ${waiting.join(', ')}.` : undefined, buttons };
}

/** The seat's proposal to go back, which the host accepts or dismisses. */
function proposalDecision(v: PlayView): Decision | undefined {
  const p = v.proposal;
  if (!p) return undefined;
  return { prompt: `${playerName(p.seat)} proposes going back to revision ${p.to}${p.text ? `: ${p.text}` : ''}.`,
    buttons: [...(isHost ? [{ label: 'Accept and restore', primary: true, run: () => submit({ type: 'rollback', to: p.to }) }] : []), { label: 'Dismiss', run: () => submit({ type: 'dismiss' }) }] };
}

/** GM edits are pending: what changed in plain words (old → new), an optional note, then commit them as one ruling or discard them. */
function gmPendingDecision(v: PlayView): Decision | null {
  // A guest is shown what the host is arranging: the table is paused, pieces are locked, and the list says what would change.
  if (!isHost) {
    if (!stagedNow()) return null;
    const lines = stagedChanges();
    return {
      prompt: `The host is adjusting the table: ${lines.length || 'a few'} change${lines.length === 1 ? '' : 's'} waiting`,
      detail: 'Nothing is decided yet: the ghosts show where things stood. You can still pick your cards and look around.',
      notes: [h('ul', { className: 'batch-summary', aria: { label: 'What the host is changing' } }, ...(lines.length ? lines : ['Nothing visible changed.']).map(l => h('li', { textContent: l })),
        ...(pendingBatch?.note ? [h('li', { className: 'batch-note', textContent: `Note: ${pendingBatch.note}` })] : []))],
      buttons: [],
    };
  }
  if (!staged.active || !hosted) return null;
  const changes = stagedChanges();
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  const note = h('input', { placeholder: 'Note for the log (optional)', value: staged.note, aria: { label: 'Note for the GM commit' }, oninput: () => { staged.note = note.value; clearTimeout(noteTimer); noteTimer = setTimeout(() => publishPending(), 350); } } as Partial<HTMLInputElement>);
  return {
    prompt: `GM changes: ${changes.length || 'none'}`,
    detail: 'Nothing is in the log yet, and everyone sees these as ghosts while you decide. Commit plays them out for all as one moment. Discard puts the table back.',
    notes: [h('ul', { className: 'batch-summary', aria: { label: 'What changed' } }, ...(changes.length ? changes : ['Nothing visible changed.']).map(l => h('li', { textContent: l })))],
    extras: [h('span', { className: 'd-reason' }, note)],
    buttons: [
      { label: 'Commit changes', primary: true, run: commitStage },
      { label: 'Discard', run: discardStage },
      ...(ui.gmReview ? [{ label: 'Keep editing', run: () => { ui.gmReview = false; show(v); } }] : []),
    ],
  };
}

/** The character on screen may lose cards instead of suffering a hit: the cards that can go, and those chosen so far. */
function losing(v: PlayView, x: SeatHero | undefined) {
  if (!x || v.pendingDefence?.target !== x.id || v.pendingDefence.damage === undefined) return null;
  const key = `${v.revision}`;
  if (ui.negate?.key !== key) ui.negate = { key, cards: [] };
  // The two cards chosen for this round lie in front of the character: they cannot be lost.
  const planned = v.phase === 'turns' && x.plan && 'cards' in x.plan ? x.plan.cards.map(c => c.id) : [];
  return { spare: (x.hand ?? []).filter(c => !planned.includes(c.id)), chosen: ui.negate.cards, set: (cards: number[]) => { ui.negate = { key, cards }; showTray(v); showDecision(v); } };
}

/** The damage is known: suffer it, or lose one card from the hand or two from the discard pile. The cards are chosen in the tray, by moving them to the lost pile. */
function negateDecision(v: PlayView, x: SeatHero, attacker: string, damage: number): Decision {
  const { spare, chosen } = losing(v, x)!;
  const hp = figureById(v, x.id)?.hp ?? 0;
  const ready = chosen.length === 2 || (chosen.length === 1 && spare.some(c => c.id === chosen[0]));
  const names = [...spare, ...x.discard].filter(c => chosen.includes(c.id)).map(c => c.name).join(' and ');
  const ways = [spare.length ? '1 card from your hand' : '', x.discard.length > 1 ? '2 from your discard pile' : ''].filter(Boolean).join(', or ');
  return {
    prompt: `${x.name}: ${attacker} hits for ${damage} damage (${hp} HP${damage >= hp ? ', this exhausts you' : ` → ${hp - damage}`}).`,
    detail: !v.controls.includes(x.id) ? 'Its player can lose cards instead. To choose them yourself, take the character over in the party list.' : ready ? `Losing ${names} negates it.` : chosen.length ? `Drag one more discarded card to Lost, to go with ${names}.` : ways ? `Suffer it, or drag ${ways} to Lost to negate it.` : 'You have no card to lose instead.',
    buttons: [
      { label: `Suffer ${damage} damage`, primary: !ready, run: () => submit({ type: 'defend' }) },
      { label: chosen.length === 2 ? 'Lose 2 cards' : 'Lose card', primary: ready, disabled: !ready, run: () => submit({ type: 'defend', lose: chosen }) },
    ],
  };
}

function mainDecision(v: PlayView): Decision | null {
  const defence = v.pendingDefence;
  if (defence) {
    const target = v.heroes.find(h => h.id === defence.target);
    const attacker = figureById(v, defence.attacker);
    const canAnswer = Boolean(target && (isHost || target.seat === v.seat));
    if (!canAnswer) return { prompt: `${target?.name ?? 'The target'} is deciding ${defence.damage !== undefined ? `whether to lose cards instead of suffering ${defence.damage} damage` : 'whether to use a defensive item'}.`, buttons: [] };
    if (defence.damage !== undefined) return negateDecision(v, target!, attacker?.label ?? 'the attacker', defence.damage);
    return {
      prompt: `${target?.name ?? 'Target'}: use a defensive item before ${attacker?.label ?? 'the attacker'} attacks?`,
      detail: 'This choice is optional; the item is spent only if you choose it.',
      buttons: [
        ...defence.items.map(item => ({ label: `Use ${item.name}${item.shield ? ` · Shield ${item.shield}` : ''}${item.reduce ? ` · reduce ${item.reduce}` : ''}`, primary: true,
          run: () => submit({ type: 'defend', items: [item.index] }) })),
        { label: 'Skip defensive item', run: () => submit({ type: 'defend' }) },
      ],
    };
  }
  const pending = gmPendingDecision(v);
  if (pending) return pending;
  if (v.result) {
    const buttons: DecisionButton[] = [];
    if (campBack) buttons.push({ label: 'Return to camp', primary: true, testid: 'return-to-camp', run: campBack });
    if (isHost) {
      buttons.push({ label: 'Reopen scenario', run: () => submit({ type: 'result', result: null }) });
      if (!campBack && v.heroes.some(x => x.campaignId)) buttons.push({ label: 'Send results to the campaign', primary: true, run: () => sendResults(v) });
    }
    return { prompt: v.result === 'won' ? 'Scenario won.' : 'Scenario lost.', buttons };
  }
  if (v.phase === 'select') return selectDecision(v);
  const c = v.current;
  if (c?.kind === 'monster') return monsterDecision(v, c);
  if (c?.kind === 'hero') return heroTurnDecision(v);
  return null;
}

function decisionFor(v: PlayView): Decision | null {
  const main = mainDecision(v);
  const also = [proposalDecision(v)].filter((d): d is Decision => d !== undefined);
  const hint = main && !main.buttons.length && !main.detail ? hintText(v) : '';
  const base = main ?? (also.length ? { prompt: '', buttons: [] } : null);
  if (!base) return null;
  return { ...base, ...(hint ? { detail: hint } : {}), ...(also.length ? { also } : {}) };
}

function showDecision(v: PlayView) {
  // A pending "consume?" belongs to the turn it was asked on.
  if (ui.pendingUse && (v.phase !== 'turns' || turnHero(v)?.id !== ui.pendingUse.hero)) ui.pendingUse = null;
  paintDecision($('#decision'), $('#decision-notes'), decisionFor(v));
}

/** Hands a finished scenario's outcome to the campaign: XP (with the success bonus), gold, resources and treasures per character. */
function sendResults(v: PlayView) {
  savePlayResult({
    edition: hostEdition, scenario: v.scenarioId, title: v.title, success: v.result === 'won', level: v.level, at: new Date().toISOString(),
    heroes: v.heroes.map(x => ({ campaignId: x.campaignId, name: x.name, classId: x.classId, xp: x.xp + (v.result === 'won' ? successXp(v.level) : 0), gold: x.coins, ...(x.resources ? { resources: x.resources } : {}), treasures: x.treasures })),
  });
  window.open(`./party.html?edition=${encodeURIComponent(hostEdition)}#result`, '_blank');
}

/** The monster engine in the table drawer: how monsters play, what the figure plans, and the latest steps. */
function showEngine(v: PlayView) {
  const eng = v.monsters;
  const mt = eng.turn;
  const slot = $('#monster-engine');
  if (!v.monsterClasses.length) { slot.replaceChildren(); return; }
  const mode = h('select', { aria: { label: 'Monster turns' }, onchange: () => submit({ type: 'monster-mode', mode: mode.value as MonsterMode }) } as Partial<HTMLSelectElement>,
    ...([['run', 'Monsters play themselves'], ['step', 'One figure at a time'], ['off', 'Monsters by hand']] as const).map(([value, text]) => { const o = new Option(text, value); o.selected = (eng.mode ?? 'off') === value; return o; }));
  const parts: Child[] = [h('div', { className: 'section-micro-label', textContent: 'Monsters' }), mode];
  if ((eng.mode ?? 'off') !== 'off') {
    if (mt?.figure) parts.push(h('p', { className: 'monster-plan', textContent: `${mt.figureLabel}${mt.text ? ` · ${mt.text}` : ''}${mt.focus ? ` · focus ${mt.focus.picked ?? mt.focus.ids.join(' or ')}` : ''}` }));
    const steps = v.log.filter(l => l.active).slice(-5);
    parts.push(h('ol', { className: 'monster-feed', aria: { label: 'Latest steps' } }, ...steps.map(l => h('li', { textContent: l.text }))));
  }
  const panel = h('div', { className: 'monster-panel' }, ...parts);
  slot.replaceChildren(panel);
  const feed = panel.querySelector('.monster-feed');
  if (feed) queueMicrotask(() => { feed.scrollTop = feed.scrollHeight; });
}

/** Host rulings in the table drawer: a note, and declaring the scenario won or lost. */
function showRulings(v: PlayView) {
  const slot = $('#rulings');
  if (!isHost || v.result) { slot.replaceChildren(); return; }
  const note = h('input', { placeholder: 'Ruling or note…', aria: { label: 'Note' } });
  slot.replaceChildren(h('div', { className: 'host-tools' },
    h('div', { className: 'section-micro-label', textContent: 'Host rulings' }),
    h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (note.value.trim()) { submit({ type: 'note', text: note.value }); note.value = ''; } } } as Partial<HTMLFormElement>, note),
    h('div', { className: 'row' },
      button('Scenario won', () => submit({ type: 'result', result: 'won', reason: 'Declared by the table.' })),
      button('Scenario lost', () => submit({ type: 'result', result: 'lost', reason: 'Declared by the table.' })))));
}

/** Fires the manual attack staged in the stats popup (the numbers it holds), as a command. */
function fireAttack(v: PlayView, actor: FigureView, f: FigureView) {
  submit({ type: 'attack', attacker: actor.id, target: f.id, value: Number(ui.attack.value) || 0, pierce: Number(ui.attack.pierce) || 0,
    conditions: [...ui.attack.conditions], ...(ui.attack.mode ? { mode: ui.attack.mode as 'advantage' | 'disadvantage' } : {}), ...(ui.attack.curse ? { curse: true } : {}),
    ...(isHost && ui.gm && ui.atk.force.some(Boolean) ? { force: ui.atk.force.slice(0, ui.attack.mode ? 2 : 1).filter(Boolean) } : {}) });
}

/** Puts the popup beside the prop it is about, inside the clear part of the screen. */
function placePop() {
  const panel = $('#prop-pop');
  const v = view;
  if (panel.hidden || !v) return;
  const hex = v.board.props.find(p => p.id === ui.prop)?.hex;
  if (!hex) return;
  const at = scene.screenOf(hex);
  if (![at.x, at.y].every(Number.isFinite)) return;
  const w = panel.offsetWidth || 290, hgt = panel.offsetHeight || 300;
  const bar = $('#decision-wrap').getBoundingClientRect();
  const rail = $('#elements-wrap').getBoundingClientRect();
  const right = rail.width ? rail.left - 12 : innerWidth - 12;
  let left = at.x + 56;
  if (left + w > right) left = at.x - 56 - w;
  left = Math.min(Math.max(left, 8), right - w);
  const floor = (bar.height ? bar.top : innerHeight) - 12;
  const top = Math.min(Math.max(at.y - hgt / 2, 64), Math.max(64, floor - hgt));
  panel.style.left = `${Math.round(left)}px`; panel.style.top = `${Math.round(top)}px`;
}
scene.onFrame = () => { placePop(); placeTip(); };
/** Plates fade under the panels instead of showing in their gaps. */
scene.plates.avoid = () => Array.from(document.querySelectorAll<HTMLElement>('#hud-hero-cluster > *, #tray > *, #hud-timeline, #goal-panel, #zoo-panel, #order li, #decision-wrap > *, #hud-top-right, #elements-wrap, #hud-drawers > *, #inspect, #prop-pop, .piece-box, .chat.docked'))
  .filter(e => !e.hidden && e.getClientRects().length).map(e => e.getBoundingClientRect());

/** The lighter popup on the pointer: HP, conditions, shield and retaliate, and for a monster its ability card this round. */
let tipFigure: string | undefined;
/** The prop the pointer tip is about (a trap, coins, an obstacle...), when it is not a figure. */
let tipProp: string | undefined;

/** What a token on the board is and does, as short lines, for its tip and its popup. */
function propFacts(v: PlayView, prop: PlayView['board']['props'][number]): { title: string; lines: string[] } {
  const { trapDamage, goldPerCoin, lootCards } = v.board.tokens;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  switch (prop.kind) {
    case 'trap': {
      const damage = prop.value ?? trapDamage;
      const conds = (prop as { conditions?: string[] }).conditions ?? [];
      const effect = [damage ? `${damage} damage` : '', ...conds].filter(Boolean);
      const words = effect.length > 1 ? `${effect.slice(0, -1).join(', ')} and ${effect.at(-1)}` : effect[0] ?? 'nothing';
      return { title: 'Trap', lines: [`${words[0].toUpperCase()}${words.slice(1)} to the figure that springs it.`, 'Springs when a figure stops on it, or is pushed or pulled across it (summons and flyers moved by force do not); it is removed once sprung.'] };
    }
    case 'loot': {
      const coins = prop.value ?? 1;
      return { title: coins === 1 ? 'Coin' : `${coins} coins`, lines: [lootCards ? `${plural(coins, 'coin')}: looting draws ${plural(coins, 'loot card')}.` : `${plural(coins, 'coin')}, worth ${coins * goldPerCoin} gold at this level (${goldPerCoin} each).`, 'A character picks it up by ending a move on it, or by looting it.'] };
    }
    case 'obstacle': return { title: 'Obstacle', lines: ['Blocks movement: no figure can enter or cross this hex.'] };
    case 'difficult': return { title: 'Difficult terrain', lines: ['Entering the hex costs 2 movement.'] };
    case 'hazard': return { title: 'Hazardous terrain', lines: ['A figure that enters it takes 1 damage (not when flying or jumping).'] };
    case 'chest': return { title: 'Treasure chest', lines: ['A character opens it by ending a move on it, or by looting it.'] };
    case 'door': return { title: prop.open ? 'Open door' : 'Closed door', lines: [prop.open ? 'Open: figures can pass.' : 'A character opens it by moving onto it.'] };
    default: return { title: prop.prefab, lines: [] };
  }
}
function showTip(pick: Pick | null) {
  const tip = $('#figure-tip');
  const v = view;
  const id = pick?.figure;
  tipProp = undefined;
  if (v && pick && !id && pick.prop && pick.prop !== ui.prop) {
    const prop = v.board.props.find(p => p.id === pick.prop);
    if (prop) {
      const facts = propFacts(v, prop);
      tipFigure = undefined; tipProp = prop.id;
      tip.replaceChildren(...nodes(h('div', { className: 'tip-head' }, h('strong', { textContent: facts.title }), h('span', { className: 'tip-kind', textContent: `${prop.kind} · ${prop.hex.q},${prop.hex.r}` })),
        ...facts.lines.map(l => h('p', { className: 'tip-line', textContent: l }))));
      tip.hidden = false;
      placeTip();
      return;
    }
  }
  if (!v || !id || id === ui.inspect) { tipFigure = undefined; tip.hidden = true; return; }
  const f = figureById(v, id);
  if (!f) { tipFigure = undefined; tip.hidden = true; return; }
  tipFigure = id;
  const card = f.kind === 'monster' ? v.monsterClasses.find(m => m.classId === f.classId)?.card : undefined;
  tip.replaceChildren(...nodes(
    h('div', { className: 'tip-head' }, h('strong', { textContent: f.elite ? `${f.label} ★` : f.label }), h('span', { className: 'tip-kind', textContent: f.kind === 'monster' ? `${f.elite ? 'Elite' : 'Normal'} monster` : f.kind })),
    hpBar(f),
    pendingDiff(f),
    conditionChips(f),
    h('div', { className: 'tip-stats' },
      h('span', { textContent: `Shield ${f.defence.shield}` }), h('span', { textContent: `Retaliate ${f.defence.retaliate}` }),
      f.base ? h('span', { textContent: `Move ${f.base.move} · Atk ${f.base.attack}` }) : null),
    card && !card.lines.every(l => l === '(no card data)') ? monsterCardEl(monsterName(v, f.classId), card, 'mini') : null));
  tip.hidden = false;
  placeTip();
}
const monsterName = (v: PlayView, classId?: string) => v.monsterClasses.find(m => m.classId === classId)?.name ?? 'Monster';
function placeTip() {
  const tip = $('#figure-tip');
  const v = view;
  if (tip.hidden || !v || !(tipFigure || tipProp)) return;
  const hex = tipFigure ? figureById(v, tipFigure)?.hex : v.board.props.find(p => p.id === tipProp)?.hex;
  if (!hex) return;
  const at = scene.screenOf(hex);
  const w = tip.offsetWidth || 220, hgt = tip.offsetHeight || 120;
  let left = at.x + 50;
  if (left + w > innerWidth - 80) left = at.x - 50 - w;
  tip.style.left = `${Math.round(Math.max(8, left))}px`;
  tip.style.top = `${Math.round(Math.min(Math.max(at.y - hgt / 2, 64), innerHeight - hgt - 90))}px`;
}
scene.onHover = pick => {
  showTip(pick);
  // The pointer on a tie's hex lights its button in the decision bar.
  const pending = view?.monsters.turn?.pending;
  for (const b of Array.from(document.querySelectorAll<HTMLElement>('#decision [data-option]'))) b.classList.remove('linked');
  if (!pending || !pick) return;
  for (const o of pending.options) if ((pick.hex && o.hex && hexKey(o.hex) === hexKey(pick.hex)) || (pick.figure && o.ids?.includes(pick.figure))) {
    document.querySelector(`#decision [data-option="${CSS.escape(o.value)}"]`)?.classList.add('linked');
  }
};

/** The selected prop's popup (a door, trap or loot): beside the prop, with what can be done to it. */
function showProp(v: PlayView) {
  const panel = $('#prop-pop');
  const prop = v.board.props.find(p => p.id === ui.prop);
  if (!prop || ui.inspect) { panel.replaceChildren(); panel.hidden = true; return; }
  const closeBtn = button('×', () => { ui.prop = undefined; show(v); }, { className: 'insp-close', aria: { label: 'Close' } });
  panel.hidden = false;
  panel.replaceChildren(...nodes(
    h('div', { className: 'insp-header' },
      h('div', { className: 'insp-title-wrap' },
        h('div', { className: 'insp-eyebrow', textContent: `${prop.kind} · ${prop.hex.q},${prop.hex.r}` }),
        h('h2', { textContent: prop.prefab }),
      ),
      closeBtn,
    ),
    ...propFacts(v, prop).lines.map(l => h('p', { className: 'prop-line', textContent: l })),
    ui.gm ? h('div', { className: 'gm-tools' }, h('div', { className: 'section-micro-label', textContent: 'GM' }),
      ['obstacle', 'trap', 'hazard', 'difficult'].includes(prop.kind) ? button(`Remove ${prop.kind}`, () => submit({ type: 'gm', edit: { kind: 'terrain', hex: prop.hex, terrain: null } })) : null,
      prop.kind === 'trap' && figureById(v, ui.actor) ? button(`Spring trap on ${figureById(v, ui.actor)!.label}`, () => submit({ type: 'trap', figure: ui.actor!, prop: prop.id })) : null,
      (prop.kind === 'loot' || prop.kind === 'chest') && figureById(v, ui.actor)?.kind === 'hero' ? button(`Loot with ${figureById(v, ui.actor)!.label}`, () => submit({ type: 'loot', figure: ui.actor!, prop: prop.id, reason: 'looted by hand' })) : null,
      prop.kind === 'door' && !prop.open && isHost ? button('Open door', () => submit({ type: 'door', prop: prop.id, reason: 'opened by hand' })) : null,
      prop.kind === 'door' && prop.open ? button('Close door', () => submit({ type: 'gm', edit: { kind: 'door', hex: prop.hex, open: false } })) : null,
      prop.kind === 'loot' ? button('Remove coins', () => submit({ type: 'gm', edit: { kind: 'coins', hex: prop.hex, coins: 0 } })) : null) : null,
  ));
}

/** The modifier deck a figure draws from: the monsters' shared deck, or its character's (a summon uses its owner's). */
function deckOf(v: PlayView, f: FigureView): { key: string; title: string; deck: DeckView } | null {
  if (f.kind === 'monster') return { key: 'monster', title: 'Monster attack modifiers', deck: v.monsterModifiers };
  const hero = v.heroes.find(x => x.id === (f.kind === 'hero' ? f.id : f.owner));
  return hero ? { key: `hero:${hero.id}`, title: `${hero.name}'s attack modifiers`, deck: hero.modifiers } : null;
}
installDeckHover(key => {
  const v = view;
  if (!v) return null;
  if (key === 'monster') return { title: 'Monster attack modifiers', deck: v.monsterModifiers };
  const hero = v.heroes.find(x => `hero:${x.id}` === key);
  return hero ? { title: `${hero.name}'s attack modifiers`, deck: hero.modifiers } : null;
});

/** The cards to draw first, which only the host may name: what a GM picks to see how an attack resolves. */
const MOD_ORDER = ['null', '-2', '-1', '+0', '+1', '+2', 'x2', 'bless', 'curse'];
const modOrder = (card: string) => { const at = MOD_ORDER.indexOf(card); return at < 0 ? MOD_ORDER.length : at; };

/**
 * The attack by hand, in the figure's panel: who attacks whom, the numbers, and (for the host in GM mode) which modifier card
 * comes out. Shown in GM mode for any figure, characters included, and otherwise when an acting figure of yours faces an enemy.
 */
function attackSection(v: PlayView, f: FigureView): HTMLElement | null {
  if (v.result || !f.alive) return null;
  const actor = figureById(v, ui.actor);
  const facing = actor && actor.id !== f.id && sideOf(actor) !== sideOf(f) && canControl(v, actor);
  if (!ui.gm && (!facing || v.hero)) return null;
  const alive = v.figures.filter(x => x.alive && (x.kind !== 'objective' || !x.ally));
  // The pair: the acting figure against the selected enemy; or the selected figure against the nearest enemy; the selects change either.
  const pairKey = `${ui.actor ?? ''}>${f.id}`;
  if (ui.atk.for !== pairKey) ui.atk = { for: pairKey, attacker: undefined, target: undefined, force: ['', ''] };
  let attacker = alive.find(x => x.id === ui.atk.attacker && canControl(v, x)) ?? (facing ? actor! : canControl(v, f) ? f : actor && canControl(v, actor) ? actor : undefined);
  if (!attacker) return h('section', { className: 'fp-sec attack-sec' }, h('div', { className: 'section-micro-label', textContent: 'Attack by hand' }),
    h('p', { className: 'help', textContent: 'Select one of your figures first, then click the enemy it attacks.' }));
  const foes = alive.filter(x => sideOf(x) !== sideOf(attacker!) && x.kind !== 'objective' || (x.kind === 'objective' && !x.ally && sideOf(attacker!) === 'party'));
  const near = (a: FigureView, b: FigureView) => Math.max(Math.abs(a.hex.q - b.hex.q), Math.abs(a.hex.r - b.hex.r), Math.abs(a.hex.q + a.hex.r - b.hex.q - b.hex.r));
  const target = foes.find(x => x.id === ui.atk.target) ?? (sideOf(f) !== sideOf(attacker) ? f : [...foes].sort((a, b) => near(attacker!, a) - near(attacker!, b))[0]);
  if (!target) return h('section', { className: 'fp-sec attack-sec' }, h('div', { className: 'section-micro-label', textContent: 'Attack by hand' }), h('p', { className: 'help', textContent: 'No enemy on the table to attack.' }));
  const key = `${attacker.id}>${target.id}`;
  if (ui.attackFor !== key) {
    ui.attackFor = key;
    const pending = v.pendingAttack?.hero === attacker.id ? v.pendingAttack : null;
    ui.attack = { value: String(defaultAttack(v, attacker)), pierce: String(pending?.pierce ?? attacker.base?.pierce ?? 0), mode: '',
      conditions: new Set([...(attacker.base?.conditions ?? []), ...(pending?.conditions ?? [])].filter((c): c is Condition => conditionNames.includes(c as Condition))),
      curse: pending?.curse ?? false };
  }
  const who = (x: FigureView) => `${x.label}${x.elite ? ' ★' : ''} (${x.hp}/${x.maxHp})`;
  const attackerSel = h('select', { aria: { label: 'Attacker' }, onchange: () => { ui.atk.attacker = attackerSel.value; show(v); } } as Partial<HTMLSelectElement>,
    ...alive.filter(x => canControl(v, x)).map(x => { const o = new Option(who(x), x.id); o.selected = x.id === attacker!.id; return o; }));
  const targetSel = h('select', { aria: { label: 'Target' }, onchange: () => { ui.atk.target = targetSel.value; show(v); } } as Partial<HTMLSelectElement>,
    ...foes.map(x => { const o = new Option(who(x), x.id); o.selected = x.id === target.id; return o; }));
  const value = h('input', { type: 'number', min: '0', value: ui.attack.value, aria: { label: 'Attack value' }, oninput: () => { ui.attack.value = value.value; } } as Partial<HTMLInputElement>);
  const pierce = h('input', { type: 'number', min: '0', value: ui.attack.pierce, aria: { label: 'Pierce' }, oninput: () => { ui.attack.pierce = pierce.value; } } as Partial<HTMLInputElement>);
  const mode = h('select', { aria: { label: 'Advantage' }, onchange: () => { ui.attack.mode = mode.value; show(v); } } as Partial<HTMLSelectElement>,
    new Option('normal', ''), new Option('advantage', 'advantage'), new Option('disadvantage', 'disadvantage'));
  mode.value = ui.attack.mode;
  const curse = h('input', { type: 'checkbox', checked: ui.attack.curse, aria: { label: 'Add curse' }, onchange: () => { ui.attack.curse = curse.checked; } } as Partial<HTMLInputElement>);
  const naturalMode = attacker.conditions.includes('strengthen') === attacker.conditions.includes('muddle') ? 'normal' : attacker.conditions.includes('strengthen') ? 'advantage' : 'disadvantage';
  const previewMode = ui.attack.mode || naturalMode;
  const deck = deckOf(v, attacker);
  /** The cards still to be drawn: the pool as options, each with its face and how many are left. */
  const left: DrawOption[] = Object.entries(deck?.deck.pool ?? {}).filter(([, n]) => n > 0).sort((x, y) => modOrder(x[0]) - modOrder(y[0]))
    .map(([card, n]) => ({ id: card, label: card === 'bless' ? 'bless (×2)' : card === 'curse' ? 'curse (null)' : card.replace('-', '−'), count: n, face: () => modCardEl(card) }));
  const picks = [0, 1].slice(0, ui.attack.mode ? 2 : 1).map(i => {
    const repaint = () => show(v);
    return drawPicker({ key: `modifier${i}`, title: i ? 'Second modifier card' : 'Modifier card', options: left, value: ui.atk.force[i] ?? '',
      randomNote: 'Drawn from the deck when you commit.', onChange: value => { ui.atk.force[i] = value; repaint(); } }, repaint);
  });
  const fire = (e?: Event) => { e?.preventDefault(); fireAttack(v, attacker!, target); };
  const last = v.lastDraw && v.lastDraw.attacker === attacker.id ? v.lastDraw : null;
  return h('form', { className: 'fp-sec attack-sec attack', onsubmit: fire, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'number') fire(e); } } as Partial<HTMLFormElement>,
    h('div', { className: 'section-micro-label', textContent: 'Attack by hand' }),
    h('p', { className: 'help', textContent: 'Pick who attacks whom, set the numbers, and press the button: a modifier card is drawn and the damage applied.' }),
    h('div', { className: 'atk-pair' }, h('label', {}, 'Attacker', attackerSel), h('label', {}, 'Target', targetSel)),
    h('div', { className: 'row' }, h('label', {}, 'Atk', value), h('label', {}, 'Pierce', pierce), mode),
    previewMode !== 'normal' ? h('p', { className: 'help', textContent: `Attack preview: ${previewMode} modifier draw (${ui.attack.mode ? 'selected' : attacker.conditions.includes('strengthen') ? 'strengthened' : 'muddled'} attacker).` }) : null,
    isHost && ui.gm ? h('div', { className: 'atk-force' }, ...picks) : null,
    deck ? h('p', { className: 'help atk-deck', data: { deck: deck.key }, tabIndex: 0, textContent: `Draws from ${deck.title.replace(/^Monster/, "the monsters'")}: ${deck.deck.draw} of ${deck.deck.draw + deck.deck.discard.length} left (hover for the cards)` }) : null,
    h('button', { type: 'submit', className: 'primary atk-go', textContent: `Attack ${target.label}`, title: `${attacker.label} attacks ${target.label}` }),
    h('details', { className: 'attack-extra', open: ui.atkExtra, ontoggle: (e: Event) => { ui.atkExtra = (e.target as HTMLDetailsElement).open; } } as Partial<HTMLDetailsElement>, h('summary', { textContent: `Also inflicts${ui.attack.conditions.size || ui.attack.curse ? ` (${ui.attack.conditions.size + Number(ui.attack.curse)})` : ''}` }),
      h('div', { className: 'attack-conds' }, ...conditionNames.map(c => h('label', { className: 'check' },
        h('input', { type: 'checkbox', checked: ui.attack.conditions.has(c), aria: { label: `Add ${c}` }, onchange: (e: Event) => {
          if ((e.target as HTMLInputElement).checked) ui.attack.conditions.add(c); else ui.attack.conditions.delete(c);
        } } as Partial<HTMLInputElement>), c)),
        h('label', { className: 'check' }, curse, 'curse'))),
    last ? h('p', { className: 'atk-last', textContent: last.text }) : null);
}

/** The selected figure, as a panel down the right side of the table: stats, ability card, modifier deck, conditions and tools. */
function showInspect(v: PlayView) {
  showProp(v);
  const panel = $('#inspect');
  const f = figureById(v, ui.inspect);
  if (!f) { panel.replaceChildren(); panel.hidden = true; return; }
  panel.hidden = false;
  panel.dataset.figure = f.id;
  const hero = f.kind === 'hero' ? v.heroes.find(x => x.id === f.id) : undefined;
  const side = f.kind === 'monster' ? (f.elite ? 'elite' : 'monster') : f.kind === 'summon' ? 'summon' : f.kind === 'objective' && !f.ally ? 'monster' : 'hero';
  const eyebrow = f.kind === 'monster'
    ? `${f.elite ? 'Elite' : 'Normal'} · level ${v.level}`
    : f.kind === 'hero' ? `${hero?.className ?? 'Hero'} · level ${hero?.level ?? ''}` : f.kind === 'objective' ? (f.ally ? 'Escort' : 'Objective') : 'Summon';
  const card = f.kind === 'monster' ? v.monsterClasses.find(m => m.classId === f.classId)?.card : undefined;
  const deck = deckOf(v, f);
  const stat = (label: string, val: string) => h('div', { className: 'stat-box' }, h('div', { className: 'stat-box-label', textContent: label }), h('div', { className: 'stat-box-val', textContent: val }));
  const { shield, retaliate: retal } = f.defence;
  /** The shield in GM mode: the points the table gave it this round, one at a time (the base shield of its card stays). */
  const shieldBox = () => {
    const box = stat('Shield', String(shield));
    if (f.passive.shield) box.title = `Includes ${f.passive.shield} passive shield`;
    if (!(isHost && ui.gm) || !f.alive) return box;
    const set = (n: number) => submit({ type: 'bonus', figure: f.id, shield: Math.max(0, n), retaliate: f.retaliate, reason: 'set by hand' });
    box.classList.add('has-steps');
    box.append(h('span', { className: 'stat-steps' },
      button('−', () => set(f.shield - 1), { className: 'mini', disabled: f.shield <= 0, aria: { label: `Take 1 shield from ${f.label}` } }),
      button('+', () => set(f.shield + 1), { className: 'mini', aria: { label: `Give ${f.label} 1 shield` } })));
    return box;
  };

  panel.replaceChildren(...nodes(
    h('header', { className: 'fp-head' },
      f.kind === 'monster' ? h('span', { className: `fp-badge ${side}`, textContent: String(f.standee) }) : svgBox(heroCrestSvg(f.classId ?? hero?.classId ?? ''), `fp-badge ${side}`),
      h('div', { className: 'insp-title-wrap' },
        h('div', { className: 'insp-eyebrow', textContent: eyebrow }),
        h('h2', { textContent: f.elite ? `${f.label} ★` : f.label }))),
    h('div', { className: 'fp-hp' },
      hpTicksBar(f, `hp-ticks ${side}`),
      h('div', { className: 'fp-hp-row' },
        h('span', { className: 'hp-val-mono', textContent: `${f.hp} / ${f.maxHp}` }),
        pendingDiff(f),
        isHost && ui.gm ? h('span', { className: 'hp-control-btns' },
          button('−', () => submit({ type: 'hp', figure: f.id, delta: -1 }), { className: 'hp-step-btn', aria: { label: `Damage ${f.label} 1` } }),
          button('+', () => submit({ type: 'hp', figure: f.id, delta: 1 }), { className: 'hp-step-btn', aria: { label: `Heal ${f.label} 1` } })) : null)),
    f.base ? h('div', { className: 'insp-stats-grid fp-stats' }, stat('Move', String(f.base.move)), stat('Attack', String(f.base.attack)),
      ...(f.base.range ? [stat('Range', String(f.base.range))] : []), shieldBox(), stat('Retal', String(retal)),
      ...(f.flying ? [stat('Flying', '✓')] : [])) : h('div', { className: 'insp-stats-grid fp-stats' }, shieldBox(), stat('Retal', String(retal)),
      ...(hero ? [stat('XP', String(hero.xp)), stat('Gold', String(hero.coins))] : [])),
    f.passive.shield || f.passive.retaliate ? h('p', { className: 'help',
      textContent: 'Included from active cards · ' + [f.passive.shield && 'Shield ' + f.passive.shield,
        f.passive.retaliate && 'Retaliate ' + f.passive.retaliate].filter(Boolean).join(' · ') }) : null,
    f.stats && f.kind === 'summon' ? h('p', { className: 'help', textContent: f.stats }) : null,
    deck ? h('section', { className: 'fp-sec fp-mods' },
      h('div', { className: 'fp-sec-head' }, h('span', { className: 'section-micro-label', textContent: 'Attack modifiers' }),
        isHost && ui.gm ? h('span', { className: 'fp-sec-btns' },
          button('− Bless', () => submit({ type: 'modifier-card', figure: f.id, card: 'bless', remove: true }), { className: 'cond-toggle bless', disabled: !deck.deck.bless, aria: { label: `Remove a bless from ${f.label}` } }),
          button('+ Bless', () => submit({ type: 'modifier-card', figure: f.id, card: 'bless' }), { className: 'cond-toggle bless', aria: { label: `Bless ${f.label}` } }),
          button('− Curse', () => submit({ type: 'modifier-card', figure: f.id, card: 'curse', remove: true }), { className: 'cond-toggle curse', disabled: !deck.deck.curse, aria: { label: `Remove a curse from ${f.label}` } }),
          button('+ Curse', () => submit({ type: 'modifier-card', figure: f.id, card: 'curse' }), { className: 'cond-toggle curse', aria: { label: `Curse ${f.label}` } })) : null),
      h('div', { className: 'fp-mods-body', data: { deck: deck.key }, tabIndex: 0 }, deckPips(deck.deck, 'compact'))) : null,
    // Above the cards: at full size those fill the panel, and a condition must not need scrolling to.
    h('section', { className: 'fp-sec fp-conds' },
      h('div', { className: 'section-micro-label', textContent: 'Conditions and effects' }),
      f.conditions.length ? conditionChips(f) : h('p', { className: 'help', textContent: 'None.' }),
      f.notes?.length ? h('p', { className: 'help', textContent: f.notes.join(' · ') }) : null,
      isHost && ui.gm ? h('details', { className: 'fp-set-conds', open: true },
        h('summary', { textContent: 'Set by hand' }),
        h('div', { className: 'conds' }, ...conditionNames.map(c => button(c, () => submit({ type: 'condition', figure: f.id, condition: c, on: !f.conditions.includes(c), reason: 'set by hand' }), {
          className: `cond-toggle ${c}`, ...(glossOf(c) ? { data: { tip: c } } : { title: c }), aria: { pressed: String(f.conditions.includes(c)), label: `${c} on ${f.label}` } })))) : null),
    turnCards(v, f, hero, card),
    f.kind === 'monster' && card ? abilityPicker(v, f) : null,
    attackSection(v, f),
    summonButtons(v, f),
    gmFigure(v, f),
    itemList(v, f),
    h('p', { className: 'fp-hint', textContent: 'Esc or a click on the empty board puts this away.' }),
  ));
}

/** The ability card a monster group drew: in GM mode the host may name another of what is left in its deck (or have it drawn again at random). */
function abilityPicker(v: PlayView, f: FigureView): HTMLElement | null {
  if (!(isHost && ui.gm) || v.phase !== 'turns') return null;
  const cls = v.monsterClasses.find(m => m.classId === f.classId);
  if (!cls?.pool.length || cls.current === null) return null;
  const was = liveView?.monsterClasses.find(m => m.classId === f.classId)?.current ?? cls.current;
  const options: DrawOption[] = cls.pool.map(c => ({ id: String(c.id), label: `${c.initiative}${c.text ? ` · ${c.text}` : ''}`, face: () => h('span', { className: 'draw-ability', textContent: String(c.initiative), title: c.text }) }));
  const repaint = () => show(v);
  return drawPicker({ key: `ability:${f.classId}`, title: 'Ability card', options, value: cls.current !== was ? String(cls.current) : '',
    randomNote: `Drawn this round; ${cls.draw} left in the deck. Name another, or roll one.`,
    onChange: value => { submit({ type: 'gm', edit: { kind: 'ability', classId: f.classId!, card: value ? Number(value) : null }, reason: 'ability card' }); repaint(); } }, repaint);
}
/**
 * The figure's turn card or cards, one layout for every figure: a monster group's ability card, or the two cards a character chose
 * (the one that leads first), drawn by the same card component at the same size, in the same place in the panel.
 */
function turnCards(v: PlayView, f: FigureView, hero: SeatHero | undefined, card: { initiative: number; lines: string[] } | null | undefined) {
  let cards: HTMLElement[] = [], note = '', label = 'Turn card';
  if (f.kind === 'monster') {
    if (card) { cards = [monsterCardEl(monsterName(v, f.classId), card, 'full')]; label = `Ability card · initiative ${card.initiative}`; }
    else note = 'No ability card drawn this round.';
  } else if (hero) {
    label = 'Turn cards';
    if (hero.plan && 'cards' in hero.plan) { const lead = (hero.plan as { lead: number }).lead; cards = hero.plan.cards.map(c => cardEl(c, { size: 'small', lead: c.id === lead })); }
    else note = hero.plan ? 'Resting this round.' : hero.ready ? 'Chosen, face down.' : hero.exhausted ? 'Exhausted.' : 'Not chosen yet.';
  } else return null;
  return h('section', { className: 'fp-sec fp-cards', data: { cards: String(cards.length) } },
    h('div', { className: 'section-micro-label', textContent: label }),
    cards.length ? h('div', { className: 'fp-card-row' }, ...cards) : h('p', { className: 'help', textContent: note }));
}

/** A character's items: use one (counting use circles), or set it back to ready. */
function itemList(v: PlayView, f: FigureView) {
  const hero = f.kind === 'hero' ? v.heroes.find(x => x.id === f.id) : undefined;
  if (!hero?.items.length) return null;
  const mine = canControl(v, f);
  return h('div', {},
    h('div', { className: 'section-micro-label', textContent: 'Items' }),
    h('ul', { className: 'card-lines' }, ...hero.items.map(i => h('li', { title: i.rows.join(' ') },
      `${i.name} · ${i.slot} · ${i.state}${i.uses ? ` ${i.used}/${i.uses}` : ''} `,
      mine && (i.state === 'ready' || i.state === 'active') ? button('Use', () => submit({ type: 'item', hero: hero.id, index: i.index, to: 'use' }), { className: 'cond-toggle' }) : null,
      mine && i.state !== 'ready' ? button('Ready', () => submit({ type: 'item', hero: hero.id, index: i.index, to: 'ready', reason: 'refreshed' }), { className: 'cond-toggle' }) : null))));
}

/** A character's summons, placed in the first free revealed hex next to it (move it from there). */
function summonButtons(v: PlayView, f: FigureView) {
  const hero = f.kind === 'hero' ? v.heroes.find(x => x.id === f.id) : undefined;
  if (!hero?.summons.length || !canControl(v, f)) return null;
  const floor = new Set(v.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(hexKey)));
  const taken = new Set(v.figures.filter(x => x.alive).map(x => hexKey(x.hex)));
  const around = (c: Hex) => [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([q, r]) => ({ q: c.q + q, r: c.r + r }));
  const spot = () => {
    let ring = [f.hex]; const seen = new Set([hexKey(f.hex)]);
    for (let d = 0; d < 6; d++) {
      const nextRing: Hex[] = [];
      for (const hx of ring) for (const n of around(hx)) {
        const k = hexKey(n);
        if (seen.has(k)) continue; seen.add(k);
        if (!floor.has(k)) continue;
        if (!taken.has(k)) return n;
        nextRing.push(n);
      }
      ring = nextRing;
    }
    return null;
  };
  return h('div', {},
    h('div', { className: 'section-micro-label', textContent: 'Summons' }),
    h('div', { className: 'conds' }, ...hero.summons.map(x => button(x.name, () => {
      const hex = spot();
      if (!hex) { $('#message').textContent = 'No free hex near this character.'; return; }
      submit({ type: 'summon', owner: hero.id, summon: x.id, hex });
    }, { className: 'cond-toggle', title: x.cardId ? `Card ${x.cardId}` : '' }))));
}

/** The scenario-book page and the text of every section read so far; the newest section opens. */
function storyBlocks(v: PlayView) {
  if (!v.story) return [];
  // A whole printed page shows only the box for this part: scaled so the box fills the width.
  const pageImage = (p: BookPage, alt: string) => {
    const img = h('img', { className: 'story-page', src: p.src, alt, loading: 'lazy' });
    if (!p.crop) return img;
    const c = p.crop;
    img.className = 'story-page cropped';
    Object.assign(img.style, { width: `${(c.pw / c.w) * 100}%`, left: `${(-c.x / c.w) * 100}%`, top: `${(-c.y / c.w) * 100}cqw` });
    const box = h('div', { className: 'story-crop' }, img);
    box.style.aspectRatio = `${c.w} / ${c.h}`;
    return box;
  };
  const block = (title: string, text: string, images: BookPage[], open: boolean) => h('details', { className: 'story', open } as Partial<HTMLDetailsElement>,
    h('summary', { textContent: title }),
    text ? h('p', { className: 'story-text', textContent: text }) : null,
    ...images.map(p => pageImage(p, title)));
  return [
    ...(v.story.scenario || v.story.scenarioImages.length ? [block('Scenario book', v.story.scenario ?? '', v.story.scenarioImages, false)] : []),
    ...v.story.sections.map((s, i) => block(`Section ${s.id}`, s.text || (s.image ? '' : '(no text for this section)'), s.image ? [s.image] : [], i === v.story!.sections.length - 1 && !v.story!.conclusions.length)),
    ...v.story.conclusions.map((p, i) => block(v.story!.conclusions.length > 1 ? `Conclusion (${i + 1} of ${v.story!.conclusions.length}: read the one the book points to)` : 'Conclusion', '', [p], true)),
  ];
}

/** Reads a section the scenario book points to (a door, a trigger): reveals its rooms and its rules. */
function sectionPicker(v: PlayView) {
  const pick = h('select', { aria: { label: 'Section' } }, ...v.sectionChoices.map(id => new Option(`Section ${id}`, id)));
  return h('div', { className: 'row' }, pick, button('Read section', () => submit({ type: 'section', section: pick.value }), { className: 'cond-toggle' }));
}

function showMonsters(v: PlayView) {
  $('#monsters').replaceChildren(...nodes(
    ...v.monsterClasses.map(m => h('div', { className: 'monster-class' },
      h('h3', {}, m.name, m.card ? h('span', { className: 'init', textContent: ` · ${m.card.initiative}` }) : null),
      h('p', { className: 'help', textContent: `${m.hasNormal ? `Normal: ${m.normal}` : ''}${m.hasElite ? `${m.hasNormal ? ' | ' : ''}Elite: ${m.elite}` : ''}` }),
      m.card ? h('ul', { className: 'card-lines' }, ...m.card.lines.map(l => h('li', {}, formatAbilityRow(l)))) : h('p', { className: 'help', textContent: `Deck ${m.draw} cards · discard ${m.discard}` }))),
    h('div', { className: 'monster-class mod-deck-block', data: { deck: 'monster' }, tabIndex: 0 }, h('div', { className: 'section-micro-label', textContent: 'Monster attack modifiers' }), deckPips(v.monsterModifiers, 'compact')),
    h('p', { className: 'help', textContent: `${v.figures.filter(f => f.kind === 'monster').length} monsters on the board${v.hiddenMonsters ? `, ${v.hiddenMonsters} behind closed doors` : ''} · monster level ${v.level} · monster modifiers ${v.monsterModifiers.draw} left${v.monsterModifiers.bless ? ` (${v.monsterModifiers.bless} bless)` : ''}${v.monsterModifiers.curse ? ` (${v.monsterModifiers.curse} curse)` : ''}${v.lootDeck ? ` · loot deck ${v.lootDeck.draw} left` : ''}` }),
    ...v.notes.map(n => h('p', { className: 'help scenario-note', textContent: n })),
    ...storyBlocks(v),
    ...v.specialRules.map(n => h('p', { className: 'help scenario-note', textContent: `Rule: ${n}` })),
    v.sections.length ? h('p', { className: 'help', textContent: `Sections read: ${v.sections.join(', ')}` }) : null,
    v.sectionChoices.length ? sectionPicker(v) : null,
    v.generatedLayout ? h('p', { className: 'help', textContent: 'This map is a generated placeholder: rooms, doors and positions are not the printed layout. Set up from the scenario book and move figures as needed.' }) : null,
   ));
}

function showParty(v: PlayView) {
  $('#party').replaceChildren(...v.heroes.map(x => {
    const f = figureById(v, x.id);
    return h('div', { className: 'party-row' },
      h('strong', { textContent: `${x.name}` }), ` ${x.className === x.name ? '' : `${x.className} `}${x.level} · ${x.seat === null ? 'no player' : playerName(x.seat)}${x.exhausted ? ' · exhausted' : ''}`,
      f ? h('div', { className: 'row' }, hpBar(f), conditionChips(f)) : null,
      f ? pendingDiff(f) : null,
      h('div', { className: 'help', textContent: `hand ${x.counts.hand} · discard ${x.counts.discard} · lost ${x.counts.lost} · active ${x.counts.active} · ${x.xp} XP · ${x.coins} gold${x.resources && Object.keys(x.resources).length ? ` · ${Object.entries(x.resources).map(([k, n]) => `${n} ${k}`).join(', ')}` : ''}${x.modifiers.bless ? ` · ${x.modifiers.bless} bless` : ''}${x.modifiers.curse ? ` · ${x.modifiers.curse} curse` : ''}${v.phase === 'select' && !x.exhausted ? (x.ready ? ' · ready' : ' · choosing') : ''}` }));
  }), ...(isHost && ui.gm ? v.defeated.filter(f => f.kind === 'hero').map(f => {
    const hp = h('input', { type: 'number', min: '1', max: String(f.maxHp), value: '1', aria: { label: `${f.label} revival HP` } } as Partial<HTMLInputElement>);
    return h('div', { className: 'party-row defeated' }, h('strong', { textContent: `${f.label} · defeated` }),
      h('div', { className: 'row' }, hp, button('Revive', () => submit({ type: 'gm', edit: { kind: 'revive', figure: f.id, hp: Number(hp.value) || 1 } }), { aria: { label: `Revive ${f.label}` } })));
  }) : []));
}

/** The card choice of a character in card selection (kept while the hand is open). */
function pickOf(x: SeatHero, hand: CardFace[]) {
  const pick = (ui.picks[x.id] ??= emptyPick());
  const kept = within(pick, hand.map(c => c.id));
  pick.primary = kept.primary; pick.secondary = kept.secondary;
  return pick;
}

/** What the hand and the piles need from the table: the choice so far, and how a move or a change is sent. */
function handCtx(v: PlayView, x: SeatHero, extra: Partial<HandCtx> = {}): HandCtx {
  const pick = pickOf(x, x.hand ?? []);
  return {
    hero: x, pick, moveCards: ui.gm && isHost, gm: ui.gm && isHost,
    set: (p: CardPick) => { pick.primary = p.primary; pick.secondary = p.secondary; showTray(v); showDecision(v); },
    move: (card, to) => submit({ type: 'zone', hero: x.id, card, to, reason: 'moved by hand' }),
    repaint: () => showTray(v),
    ...extra,
  };
}

/** The element rows of a half that its elements being ready allows (a consume line whose elements are all strong or waning). */
function readyConsume(v: PlayView, half: CardFace['top']): { elements: string[]; text: string } | null {
  for (const line of readRows(half.rows)) {
    const part = line.parts.find(p => p.kind === 'consume');
    if (part?.kind !== 'consume' || !part.elements.length) continue;
    if (!part.elements.every(e => (v.elements as Record<string, number>)[e] > 0)) continue;
    return { elements: part.elements, text: half.rows.find(r => /^consume/i.test(r)) ?? `Consume ${part.elements.join(' and ')}` };
  }
  return null;
}

/**
 * The hand on the left. Choosing cards: two zones (primary, secondary) you drag cards into, the rest of the hand as a vertical list
 * you can reorder, the discard and lost piles under it; the pointer enlarges one. Once the cards are committed they stand there
 * larger, side by side, with the equipped items to their left, and a half is played by clicking it.
 */
function showTray(v: PlayView) {
  // Every player's move draws the hand anew: the card the keyboard is on stays the one it is on, or the next key would go nowhere.
  const at = document.activeElement as HTMLElement | null;
  const card = at?.dataset.card && $('#tray').contains(at) ? at.dataset.card : null;
  drawTray(v);
  if (card) document.querySelector<HTMLElement>(`#tray [data-card="${card}"]`)?.focus({ preventScroll: true });
}
function drawTray(v: PlayView) {
  const tray = $('#tray');
  const x = me(v);
  $('#card-peek').hidden = true;
  tray.dataset.mode = '';
  if (!x) { tray.replaceChildren(); return; }
  if (x.exhausted || v.result) { tray.replaceChildren(); return; }
  const lose = losing(v, x);
  if (lose) {
    tray.dataset.mode = 'lose';
    tray.replaceChildren(...loseParts({ ...handCtx(v, x), moveCards: false, gm: false, lose }));
    return;
  }
  if (v.phase === 'select') {
    tray.dataset.mode = 'pick';
    if (x.ready && x.plan) {
      // Ready, taken back with the button in the bar until the round starts: the chosen cards stand as the turn will show them.
      const plan = x.plan;
      const row = h('div', { className: 'ps-row' }, ...('cards' in plan ? plan.cards.map(c => h('div', { className: 'pick-zone filled' },
        cardEl(c, { size: 'small', lead: c.id === plan.lead, picked: c.id !== plan.lead, half: () => ({ state: 'preview' }), basic: () => ({ state: 'preview' }) }))) : []));
      linkHalves(row);
      tray.replaceChildren(...nodes('cards' in plan ? h('div', { className: 'pick-slots' }, row) : h('p', { className: 'tray-note', textContent: 'Long resting this round (initiative 99).' }), pilesEl(handCtx(v, x))));
      return;
    }
    tray.replaceChildren(...nodes(...selectParts(handCtx(v, x))));
    return;
  }
  tray.dataset.mode = 'played';
  const plan = x.plan;
  const mine = myTurn(v) && turnHero(v)?.id === x.id;
  if (!plan || 'rest' in plan) {
    if (plan && mine && !x.rested && x.discard.length) {
      tray.dataset.mode = 'lose';
      const chosen = restLose(v, x);
      const lose = { rest: true, spare: [], chosen: chosen === undefined ? [] : [chosen], set: ([id]: number[]) => { ui.restLose[restKey(v, x)] = id; showTray(v); showDecision(v); } };
      tray.replaceChildren(pilesEl({ ...handCtx(v, x), moveCards: false, gm: false, lose }));
      return;
    }
    tray.replaceChildren(...nodes(plan ? h('p', { className: 'tray-note', textContent: x.rested ? 'Long rested this round.' : 'Long resting this round (initiative 99).' }) : null, pilesEl(handCtx(v, x))));
    return;
  }
  const used = x.used;
  const halfState = (card: CardFace) => (half: 'top' | 'bottom') => {
    const done = used.find(u => u.card === card.id && u.half === half);
    if (done) return { state: 'played' as const };
    if (!mine) return null;
    const blocked = used.some(u => u.half === half) || used.some(u => u.card === card.id) || used.length >= 2;
    return { state: blocked ? 'blocked' as const : 'ready' as const, use: () => playHalf(v, x, card, half) };
  };
  const basicState = (which: 'top' | 'bottom') => {
    if (used.find(u => u.card === 'basic' && u.half === which)) return { state: 'played' as const };
    if (!mine) return null;
    return { state: used.some(u => u.half === which) || used.length >= 2 ? 'blocked' as const : 'ready' as const, use: () => submit({ type: 'use', card: 'basic', half: which }) };
  };
  const committed = h('div', { className: 'committed-cards', aria: { label: 'The cards in play this round' } }, ...plan.cards.map(c => cardEl(c, { size: 'small', lead: c.id === plan.lead, picked: c.id !== plan.lead, half: halfState(c), basic: basicState })));
  linkHalves(committed);
  const attack = v.hero?.figure === x.id && v.hero.choice?.kind === 'attack' ? v.hero.choice : null;
  const preview = attack ? [`Attack ${attack.value}`, attack.mode === 'normal' ? 'Normal draw' : attack.mode,
    ...ui.heroPick.flatMap(id => {
      const target = figureById(v, id);
      if (!target) return [];
      const effects = [target.conditions.includes('poison') ? '+1 poison' : '', target.defence.shield ? 'Shield ' + target.defence.shield : '',
        target.defence.retaliate ? 'Retaliate ' + target.defence.retaliate : ''].filter(Boolean);
      return effects.length ? [target.label + ' · ' + effects.join(', ')] : [];
    })].join(' · ') : '';
  tray.replaceChildren(...nodes(
    preview ? h('div', { className: 'tray-note', textContent: preview }) : null,
    h('div', { className: 'turn-cards' }, itemColumn(x, mine, index => submit({ type: 'item', hero: x.id, index, to: 'use' })), committed),
    pilesEl(handCtx(v, x))));
}

/** Plays a half. A table that resolves the half by hand asks first whether to consume an element the half can use; the engine's own steps ask as they come. */
function playHalf(v: PlayView, x: SeatHero, card: CardFace, half: 'top' | 'bottom') {
  const ask = v.heroMode ? null : readyConsume(v, card[half]);
  if (!ask) { submit({ type: 'use', card: card.id, half }); return; }
  ui.pendingUse = { hero: x.id, card: card.id, half, elements: ask.elements, text: ask.text };
  showDecision(v);
}

// ---- replay: any log entry, again, on this screen only ---------------------------------------------------------

/** The table as it was before and after a revision, for this seat: computed here on the host, asked of the host by a guest. */
async function replayViews(from: number, to: number): Promise<{ before: PlayView; after: PlayView } | null> {
  if (hosted) {
    const { history, rules } = hosted;
    if (!(from >= 0 && from < to && to < history.length)) return null;
    return { before: rules.view(history.slice(0, from + 1), 0), after: rules.view(history.slice(0, to + 1), 0) };
  }
  return (await guestLink?.replay?.(from, to)) ?? null;
}
/** Paints one view of a replay: the table as it was, with today's log, so the drawer does not shrink under the player. */
function paintReplay(v: PlayView, plan: StepPlan) {
  for (const f of v.figures) seenNames.set(f.id, f.label);
  for (const hint of plan.hints) scene.hintPath(hint.figure, hint.path);
  snapNext = plan.snap;
  view = liveView ? { ...v, log: liveView.log } : v;
  show(view);
  if (plan.pop) scene.plates.pop(plan.pop.attacker, drawPopEl(plan.pop, seenNames.get(plan.pop.target) ?? 'the target'), 3400);
}
/** Waits for the board to finish drawing and for walks and rises to end (at most a few seconds). */
async function boardSettled() {
  const until = Date.now() + 6000;
  await new Promise(r => setTimeout(r, 40));
  while (Date.now() < until && (stage.dataset.ready !== 'ready' || scene.moving())) await new Promise(r => setTimeout(r, 40));
}
function startReplay(entries: { revision: number; from?: number | null; text: string }[]) {
  const steps: ReplayStep[] = entries.filter(e => typeof e.from === 'number').map(e => ({ revision: e.revision, from: e.from as number, text: e.text }));
  if (!steps.length || replay.active()) { if (steps.length) { replay.stop(); replay.start(steps); } return; }
  replay.start(steps);
}
/** A button that stays usable while a replay plays (the replay guard lets `data-replay` through). */
function replayButton(text: string, id: string, run: () => void, props: Partial<HTMLButtonElement> & { aria?: Record<string, string> } = {}) {
  const b = button(text, run, props);
  b.dataset.replay = id;
  return b;
}
/** The host's reset to an earlier revision: the restore action, after a confirm that lists what it undoes. */
function askReset(v: PlayView, entry: PlayView['log'][number]) {
  confirmReset({ to: entry.revision, text: entry.text, undone: undoneBy(v.log, entry.revision), run: () => submit({ type: 'rollback', to: entry.revision }) });
}

function showLog(v: PlayView) {
  const list = $<HTMLOListElement>('#game-log');
  // Someone reading back keeps their place; a log at its end, or just opened, follows the newest entry.
  const reading = list.clientHeight > 0 && list.scrollHeight - list.clientHeight - list.scrollTop > 24 ? list.scrollTop : null;
  const logIcon = (name: string, label = name) => {
    const html = iconHtml(name);
    if (!html) return null;
    const icon = svgBox(html, 'log-icon');
    icon.title = label;
    icon.setAttribute('aria-label', label);
    return icon;
  };
  const flipText = (card: string) => card === 'null' ? '×0' : card === 'x2' ? '×2' : card;
  list.replaceChildren(...v.log.filter(entry => !entry.grouped).map(entry => h('li', { className: `${entry.active ? '' : 'undone'}${entry.batchFrom !== undefined ? ' batch' : ''}`.trim() },
    h('span', { className: 'log-revision', textContent: String(entry.revision) }),
    h('span', { className: 'log-icons', aria: { label: entry.icons.length ? `Actions: ${entry.icons.join(', ')}` : 'Journal entry' } }, ...entry.icons.map(icon => logIcon(icon))),
    h('span', { className: 'log-entry' },
      h('span', { className: 'log-text', textContent: playerText(entry.text) }),
      entry.flips.length ? h('span', { className: 'log-flips', aria: { label: `Modifier cards flipped: ${entry.flips.map(flip => `${flip.card}${flip.chosen ? ', chosen' : ''}`).join('; ')}` } },
        logIcon('discard', 'Modifier cards flipped'), h('span', { className: 'log-flip-label', textContent: 'Flipped' }),
        ...entry.flips.map(flip => h('span', { className: `log-flip${flip.chosen ? ' chosen' : ''}`, textContent: flipText(flip.card) }))) : null),
    h('span', { className: 'log-actions' },
      typeof entry.from === 'number' ? replayButton('Replay', String(entry.revision), () => startReplay([entry]), { title: 'Watch this happen again on your screen only', aria: { label: `Replay revision ${entry.revision}` } }) : null,
      entry.revision !== v.revision && entry.active ? (isHost
        ? button('Restore', () => askReset(v, entry), { aria: { label: `Restore revision ${entry.revision}` } })
        : button('Propose', () => submit({ type: 'propose', to: entry.revision, text: '' }), { aria: { label: `Propose going back to revision ${entry.revision}` } })) : null))));
  list.scrollTop = reading ?? list.scrollHeight;
  const back = undoTarget(v.log, v.revision);
  const previous = back === null ? undefined : { revision: back };
  const round = roundSteps(v.log, v.round);
  const roundButton = round.length > 1 && !replay.active() ? replayButton('Replay round', 'round', () => startReplay(round), { title: `Watch round ${v.round} again, step by step, on your screen only` }) : null;
  if (isHost && staged.active) { $('#log-tools').replaceChildren(button('Undo last', undoStaged, { title: 'Take back the last GM edit that is waiting to be committed' })); return; }
  $('#log-tools').replaceChildren(roundButton ?? '', previous ? (isHost
    ? button('Undo last', () => submit({ type: 'rollback', to: previous.revision }), { title: `Restore revision ${previous.revision}` })
    : button('Ask to undo last', () => submit({ type: 'propose', to: previous.revision, text: 'undo the last action' }))) : '');
}

/** "Save this moment as a bench state" under the game log: the host's journal as a state file, kept here and downloaded. */
function mountMomentTools() {
  const slot = $('#moment-tools');
  const title = h('input', { placeholder: 'Name this moment', aria: { label: 'Bench state name' } } as Partial<HTMLInputElement>);
  const label = h('input', { placeholder: 'One line: what is awkward here?', aria: { label: 'Bench state description' } } as Partial<HTMLInputElement>);
  const done = h('p', { className: 'help', role: 'status' });
  const save = () => {
    const journal = JSON.parse(savedGame(playKey(roomOf(hostCode))) ?? 'null') as Journal | null;
    if (!journal || !title.value.trim()) { done.textContent = journal ? 'Give the moment a name first.' : 'This table is not stored in this browser.'; return; }
    const state = saveMoment(journal, { title: title.value, label: label.value, ui: {
      ...(openDrawer ? { drawer: openDrawer as 'monsters-panel' | 'party-panel' | 'history-panel' | 'table-panel' } : {}),
      ...(ui.inspect ? { inspect: ui.inspect } : {}), ...(ui.actor ? { actor: ui.actor } : {}),
      ...(topView.getAttribute('aria-pressed') === 'true' ? { topView: true } : {}) } });
    done.textContent = `Saved as ${state.id} and downloaded. Open the bench page to find it under Saved.`;
  };
  slot.replaceChildren(h('details', { id: 'save-moment', className: 'zoo-save' }, h('summary', { textContent: 'Save this moment as a bench state' }),
    title, label, h('div', { className: 'row' }, button('Save and download', save, { className: 'primary' }), h('a', { href: './bench.html', target: '_blank', textContent: 'Open the bench' })), done));
}

// ---- fixtures and GM edits -------------------------------------------------------

/** GM edits for a figure: set HP, toggle elite, take it off the board. Each is a logged ruling. */
function gmFigure(v: PlayView, f: FigureView) {
  if (!ui.gm) return null;
  const hp = h('input', { type: 'number', min: '0', value: String(f.hp), aria: { label: `${f.label} HP` } } as Partial<HTMLInputElement>);
  return h('details', { className: 'gm-tools', open: Boolean(v.fixture) }, h('summary', { textContent: 'GM' }),
    h('div', { className: 'row' }, hp,
      button('Set HP', () => submit({ type: 'gm', edit: { kind: 'hp', figure: f.id, hp: Number(hp.value) || 0 } }), { aria: { label: `Set ${f.label} HP` } }),
      f.kind === 'monster' ? button(f.elite ? 'Make normal' : 'Make elite', () => submit({ type: 'gm', edit: { kind: 'elite', figure: f.id, elite: !f.elite } })) : null,
      button('Remove', () => submit({ type: 'gm', edit: { kind: 'remove', figure: f.id } }), { aria: { label: `Remove ${f.label}` } })));
}

const at = (hex: Hex) => `(${hex.q}, ${hex.r})`;
/** Whether the fixture panel is expanded (kept across redraws). */
let fixtureOpen = true;
let panelWatch: ResizeObserver | undefined;
/** The fixture panel: what to look at, the focus preview (forced-movement ends confirm as one command), counters and saving. */
function showFixture(v: PlayView) {
  const panel = $('#zoo-panel');
  if (!panelWatch) {
    // The hero panel sits below the fixture panel, whatever height that has.
    panelWatch = new ResizeObserver(() => document.documentElement.style.setProperty('--zoo-h', panel.hidden ? '0px' : `${Math.ceil(panel.getBoundingClientRect().height)}px`));
    panelWatch.observe(panel);
  }
  const fx = v.fixture;
  panel.hidden = !fx;
  if (!fx) return;
  const p = fx.preview;
  let preview: HTMLElement | null = null;
  if (p) {
    const lines: Child[] = [];
    if (p.tool === 'push' || p.tool === 'pull') {
      lines.push(h('p', { textContent: `${p.tool === 'push' ? 'Push' : 'Pull'} ${p.amount} on ${p.target ? figureById(v, p.target)?.label ?? p.target : 'a target'}: ${p.options.length} possible end${p.options.length === 1 ? '' : 's'}.` }),
        ...p.options.map(o => button(`${p.tool === 'push' ? 'Push' : 'Pull'} to ${at(o.hex)}${o.notes.length ? ` · ${o.notes.join('; ')}` : ''}`,
          () => { scene.hintPath(p.target!, o.path); submit({ type: 'move', figure: p.target!, hex: o.hex, forced: p.tool as 'push' | 'pull', path: o.path, by: p.figure, amount: p.amount, reason: `${p.tool} ${p.amount} by ${figureById(v, p.figure)?.label ?? p.figure}` }); },
          { className: 'preview-option', aria: { label: `Confirm ${p.tool} to ${at(o.hex)}` } })));
    } else if (p.tool === 'move' || p.tool === 'jump' || p.tool === 'fly') {
      lines.push(h('p', { textContent: `${p.tool === 'move' ? 'Move' : p.tool === 'jump' ? 'Jump' : 'Fly'} ${p.budget}: ${p.options.length} destination${p.options.length === 1 ? '' : 's'}.` }),
        ...[...new Set(p.options.flatMap(o => o.notes))].map(n => h('p', { className: 'help', textContent: n })));
    } else if (p.tool === 'attack') {
      lines.push(h('p', { textContent: `Range ${p.range}: ${p.targets.map(t => `${figureById(v, t.id)?.label ?? t.id} (${t.distance})`).join(', ') || 'no legal target'}.` }));
    } else if (p.tool === 'aoe') {
      lines.push(h('p', { textContent: `Area of ${p.hexes.length} hexes hits ${p.targets.map(t => figureById(v, t)?.label ?? t).join(', ') || 'nobody'}.` }));
    } else if (p.tool === 'measure') {
      lines.push(...p.sights.map(x => h('p', { className: x.sight ? 'sight-clear' : 'sight-blocked', textContent: `${figureById(v, x.id)?.label ?? x.id}: range ${x.distance}, ${x.sight ? 'in sight' : 'no line of sight'}` })));
    }
    preview = h('section', { id: 'zoo-preview', aria: { label: 'Rule preview' } }, h('div', { className: 'section-micro-label', textContent: `Preview · ${p.tool}` }), ...nodes(...lines));
  }
  const name = h('input', { id: 'zoo-save-name', placeholder: 'name', aria: { label: 'Fixture name' } });
  const saved = h('p', { id: 'zoo-saved', className: 'help', textContent: savedFixtures().map(n => `local/${n}`).join(' · ') });
  const save = isHost && hosted ? h('details', { className: 'zoo-save' }, h('summary', { textContent: 'Save as fixture' }), name,
    button('Save in this browser', () => {
      try {
        if (!fixtureName(name.value)) throw Error('Use lowercase letters, digits and dashes.');
        saveFixture(name.value, toFixture(hosted!.content, hosted!.history.at(-1)!, name.value, name.value, zooDeck));
        saved.textContent = savedFixtures().map(n => `local/${n}`).join(' · ');
        $('#message').textContent = `Saved as local/${name.value}. Open it with ?fixture=local/${name.value}.`;
      } catch (error) { $('#message').textContent = (error as Error).message; }
    }), saved) : null;
  const body = h('details', { open: fixtureOpen, ontoggle: () => { fixtureOpen = body.open; } } as Partial<HTMLDetailsElement>,
    h('summary', { className: 'insp-eyebrow', textContent: `Fixture · ${fx.category}` }),
    ...nodes(
    h('h2', { id: 'zoo-title', textContent: fx.title }),
    h('p', { id: 'zoo-look', textContent: fx.look }),
    preview,
    ...v.counters.map(c => h('p', { className: 'counter', textContent: `${c.label}: ${c.progress}/${c.target}` },
      button('+1', () => submit({ type: 'gm', edit: { kind: 'counter', id: c.id, progress: c.progress + 1 } }), { aria: { label: `${c.label} +1` } }))),
    ui.gm ? h('details', { className: 'gm-tools' }, h('summary', { textContent: 'GM: round' }),
      button('End round', () => submit({ type: 'gm', edit: { kind: 'end-round' } }))) : null,
    save,
  ));
  panel.replaceChildren(body);
}

// ---- board input ---------------------------------------------------------------

scene.onPick = (pick: Pick) => {
  const v = view;
  if (!v) return;
  feedback().board(pick);
  // A tie waits for the table: clicking a highlighted hex or figure chooses it.
  const pending = v.monsters.turn?.pending;
  if (pending) {
    const hits = pending.options.filter(o => (pick.hex && o.hex && hexKey(o.hex) === hexKey(pick.hex)) || (pick.figure && o.ids?.includes(pick.figure)));
    if (hits.length === 1) {
      // The first click shows the option (ghost, path); clicking it again confirms, like a player's move.
      if (ui.tiePick === hits[0].value) { document.querySelector<HTMLButtonElement>('#decision [data-testid="confirm-tie"]')?.click(); return; }
      ui.tiePick = hits[0].value; show(v); return;
    }
  }
  if (heroPicked(v, pick)) return;
  if (pick.figure) {
    const f = figureById(v, pick.figure)!;
    const actor = figureById(v, ui.actor);
    ui.prop = undefined;
    if (canControl(v, f) && onTurn(v, f) && (!actor || sideOf(actor) === sideOf(f))) ui.actor = f.id;
    else if (!actor && canControl(v, f)) ui.actor = f.id;
    ui.inspect = f.id;
    show(v);
    return;
  }
  const prop = v.board.props.find(p => p.id === pick.prop);
  const actor = figureById(v, ui.actor);
  if (!ui.gm && prop && ['obstacle', 'difficult', 'hazard'].includes(prop.kind)) {
    if (ui.prop || ui.inspect) { ui.prop = ui.inspect = undefined; show(v); }
    return;
  }
  if (pick.hex && actor && canControl(v, actor) && (!prop || prop.kind !== 'obstacle')) {
    // A click never moves a piece: a move is drawn by dragging the figure (a GM drags any piece anywhere).
    // A token on the hex is looked at instead: its popup says what it is.
    if (prop) { ui.prop = prop.id; ui.inspect = undefined; show(v); return; }
    if (!v.hero && onTurn(v, actor) && moveBudget(v, actor) && !ui.gm) $('#message').textContent = 'To move, drag your figure along the path you want, then confirm.';
    // A click on the empty board that moves nothing puts the figure panel away.
    if (ui.inspect) { ui.inspect = undefined; show(v); }
    return;
  }
  ui.prop = prop?.id;
  ui.inspect = undefined;
  show(v);
};
// ---- a drawn move: the figure that has a move to make is dragged along the path wanted; the ghost and the line follow the pointer ----
/** What a path may be drawn for now: the figure, its rules, and whether the table plays it as a card action or a plain move. */
function drawSubject(v: PlayView | null): { figure: string; rules: PathRules; by: 'hero' | 'hand' } | null {
  if (!v || ui.gm || v.result) return null;
  const hv = v.hero;
  if (hv?.choice?.kind === 'move' && heroActs(v) && hv.choice.mode !== 'teleport') return { figure: hv.figure, rules: movePathRules(hv.choice), by: 'hero' };
  if (v.hero || v.heroMode || v.phase !== 'turns') return null;
  const actor = figureById(v, ui.actor);
  if (!actor || !onTurn(v, actor) || !canControl(v, actor) || ((v.monsters.mode ?? 'off') !== 'off' && Boolean(v.monsters.turn?.figure))) return null;
  const budget = moveBudget(v, actor);
  return budget ? { figure: actor.id, rules: { mode: 'walk', budget }, by: 'hand' } : null;
}
/** What a drawn path rests on: whose turn it is and what they have played, where every figure stands and its conditions, and the board's pieces. */
const groundOf = (v: PlayView) => JSON.stringify([v.round, v.current?.index, v.heroes.map(h => h.used), v.figures.map(f => [f.id, f.hex, f.alive, f.conditions]), v.board.props.map(p => [p.id, p.hex, p.open])]);
let drawBoardMemo: { v: PlayView; board: ReturnType<typeof boardFromView> } | null = null;
const drawBoard = (v: PlayView) => (drawBoardMemo?.v === v ? drawBoardMemo.board : (drawBoardMemo = { v, board: boardFromView(v) }).board);
scene.canDraw = id => Boolean(drawSubject(view)?.figure === id);
scene.onPathStart = id => {
  const v = view, sub = drawSubject(v), f = v && figureById(v, id);
  if (!v || !sub || !f) return;
  showTip(null);
  ui.draw = { figure: id, route: [f.hex], rules: sub.rules, ground: groundOf(v), by: sub.by, live: true };
  ui.drawHex = hexKey(f.hex);
  document.body.classList.add('drawing-path');
  scene.setPlan(drawnPlan(ui.draw));
};
scene.onPath = (hex, x, y) => {
  const v = view, d = ui.draw;
  if (!v || !d?.live) return;
  if (!hex) { showDragNote('Off the board: the path stays as it was', x, y, 'off'); return; }
  const k = hexKey(hex);
  if (k !== ui.drawHex) {
    ui.drawHex = k;
    const r = drawTo(drawBoard(v), d.figure, d.rules, d.route, hex);
    d.route = r.route; d.why = r.why;
    scene.setPlan(drawnPlan(d));
  }
  const rd = readout(v, d);
  if (d.why) showDragNote(d.why, x, y, 'bad');
  else showDragNote(d.route.length > 1 ? `${rd.cost} of ${rd.budget} points · ${rd.left} left${rd.notes.length ? ` · ${rd.notes[rd.notes.length - 1]}` : ''}` : `${rd.budget} points`, x, y, 'ok');
};
scene.onPathEnd = () => {
  const v = view, d = ui.draw;
  clearDragNote();
  document.body.classList.remove('drawing-path');
  if (!v || !d) return;
  d.live = false; d.why = undefined;
  if (d.route.length < 2) ui.draw = null;
  else { const end = figureById(v, d.figure) && d.route.at(-1)!; if (end) scene.keepClear(end, clearRect()); }
  show(v);
};
/** Confirms a path drawn for a table that resolves by hand: the figure walks it as a plain move. */
function confirmHandDraw(v: PlayView) {
  const d = ui.draw;
  if (!d || d.by !== 'hand' || d.route.length < 2) return;
  const rd = readout(v, d);
  if (!rd.legal) return;
  scene.hintPath(d.figure, d.route);
  ui.draw = null;
  submit({ type: 'move', figure: d.figure, hex: d.route.at(-1)!, route: d.route, springs: rd.springs });
}
/** The buttons and line for a path staged on a table that resolves by hand. */
function handDrawParts(v: PlayView): { buttons: DecisionButton[]; detail?: string } {
  const d = ui.draw;
  if (!d || d.by !== 'hand' || d.live || d.route.length < 2) return { buttons: [] };
  const rd = readout(v, d);
  return { detail: `${figureById(v, d.figure)?.label ?? 'Figure'}: ${readoutText(rd, d)}.`,
    buttons: [{ label: 'Confirm move', primary: true, disabled: !rd.legal, title: rd.problem ?? undefined, testid: 'confirm-move', run: () => confirmHandDraw(v) }, { label: 'Clear path', run: () => { ui.draw = null; show(v); } }] };
}
scene.onDrag = (figure, hex) => {
  if (!view) return;
  const f = figureById(view, figure);
  if (f && canControl(view, f) && ui.gm) submit({ type: 'move', figure, hex });
};
// ---- GM drag: the piece lifts and follows the pointer, the hex it would land on lights, off the board removes it ----
scene.canDrag = id => Boolean(ui.gm && !replay.active() && view && figureById(view, id) && canControl(view, figureById(view, id)!));
/** Whether a hex is free for a piece: floor, no obstacle, nobody else standing there. */
function hexFree(v: PlayView, hex: Hex, except?: string, under = false) {
  const k = hexKey(hex);
  if (!under && v.figures.some(f => f.id !== except && f.alive && hexKey(f.hex) === k)) return false;
  return !v.board.props.some(p => !p.gone && p.kind === 'obstacle' && p.hexes.some(x => hexKey(x) === k));
}
scene.canDrop = (id, hex) => Boolean(view && hexFree(view, hex, id));
const dragNote = h('div', { id: 'drag-note', className: 'drag-note', hidden: true, role: 'status' });
document.body.append(dragNote);
function showDragNote(text: string, x: number, y: number, tone: 'ok' | 'bad' | 'off') {
  dragNote.hidden = false; dragNote.textContent = text; dragNote.dataset.tone = tone;
  dragNote.style.left = `${Math.min(x + 18, innerWidth - 220)}px`; dragNote.style.top = `${Math.max(y - 40, 8)}px`;
  stage.classList.toggle('drag-off', tone === 'off');
}
function clearDragNote() { dragNote.hidden = true; stage.classList.remove('drag-off'); }
// A token (a trap, coins, a placed obstacle) is dragged the same way: the GM edit that makes it is a remove plus a place, staged together.
const TOKEN_TERRAIN: Record<string, 'obstacle' | 'trap' | 'hazardous' | 'difficult'> = { obstacle: 'obstacle', trap: 'trap', hazard: 'hazardous', difficult: 'difficult' };
type BoardProp = PlayView['board']['props'][number];
/** Tokens a GM may move: traps and coins, and obstacles, rubble and hazards the table placed (a scenario's own multi-hex or named pieces keep their place; a trap a character set carries its own damage). */
function movableToken(p: BoardProp) {
  if (p.gone || p.hexes.length > 1) return false;
  if (p.kind === 'loot') return true;
  if (p.kind === 'trap') return p.value === undefined;
  return ['obstacle', 'difficult', 'hazard'].includes(p.kind) && p.prefab === p.kind;
}
const propById = (id: string) => view?.board.props.find(p => p.id === id);
scene.canDragProp = id => { const p = propById(id); return Boolean(ui.gm && !replay.active() && isHost && p && movableToken(p)); };
scene.canDropProp = (id, hex) => {
  const p = propById(id);
  if (!view || !p) return false;
  if (hexKey(hex) === hexKey(p.hex)) return true;
  const k = hexKey(hex);
  if (view.board.props.some(x => x.id !== p.id && !x.gone && x.kind === 'obstacle' && x.hexes.some(o => hexKey(o) === k))) return false;
  return p.kind !== 'obstacle' || !view.figures.some(f => f.alive && hexKey(f.hex) === k);
};
/** The GM edit that takes a token off its hex. */
function takeToken(p: BoardProp): Action {
  return p.kind === 'loot' ? { type: 'gm', edit: { kind: 'coins', hex: p.hex, coins: 0 } } : { type: 'gm', edit: { kind: 'terrain', hex: p.hex, terrain: null } };
}
scene.onDragProp = (id, hex) => {
  const p = propById(id);
  if (!p || !view || !ui.gm || hexKey(hex) === hexKey(p.hex)) return;
  const k = hexKey(hex);
  submit(takeToken(p));
  if (p.kind === 'loot') {
    // Coins dropped on coins add up.
    const there = view.board.props.find(x => x.id !== p.id && !x.gone && x.kind === 'loot' && x.hexes.some(o => hexKey(o) === k));
    submit({ type: 'gm', edit: { kind: 'coins', hex, coins: (p.value ?? 1) + (there?.value ?? 0) } });
  } else submit({ type: 'gm', edit: { kind: 'terrain', hex, terrain: TOKEN_TERRAIN[p.kind] } });
};
scene.onDragPropOff = id => { const p = propById(id); if (p && ui.gm) submit(takeToken(p)); };
scene.onDragState = state => {
  if (!state || !view) { clearDragNote(); return; }
  showTip(null);
  if (state.prop) {
    const p = propById(state.prop);
    const what = p ? propFacts(view, p).title.toLowerCase() : 'token';
    if (!state.hex) showDragNote(`Off the board: release to remove the ${what}`, state.x, state.y, 'off');
    else showDragNote(state.ok ? `Move the ${what} to (${state.hex.q}, ${state.hex.r})` : 'Not here: the hex is taken', state.x, state.y, state.ok ? 'ok' : 'bad');
    return;
  }
  const f = figureById(view, state.figure);
  if (!state.hex) showDragNote(f?.kind === 'hero' ? 'Off the board: a character cannot be removed' : 'Off the board: release to remove', state.x, state.y, 'off');
  else showDragNote(state.ok ? `Move to (${state.hex.q}, ${state.hex.r})` : 'Not here: the hex is taken', state.x, state.y, state.ok ? 'ok' : 'bad');
};
scene.onDragOff = figure => {
  const f = view && figureById(view, figure);
  if (f && f.kind !== 'hero' && ui.gm) submit({ type: 'gm', edit: { kind: 'remove', figure } });
};

// ---- the piece box: monsters of the scenario (normal and elite), obstacles, traps, coins and treasure, dragged onto the board ----
interface Piece { key: string; label: string; icon?: string; elite?: boolean; spawn: (hex: Hex) => Action; /** It may lie under a figure. */ under?: boolean }
function pieces(v: PlayView): Piece[] {
  const list: Piece[] = [];
  for (const m of v.monsterClasses) {
    list.push({ key: `monster:${m.classId}:n`, label: m.name, spawn: hex => ({ type: 'gm', edit: { kind: 'place', figure: { kind: 'monster', classId: m.classId, hex, elite: false } } }) });
    list.push({ key: `monster:${m.classId}:e`, label: m.name, elite: true, spawn: hex => ({ type: 'gm', edit: { kind: 'place', figure: { kind: 'monster', classId: m.classId, hex, elite: true } } }) });
  }
  list.push(
    { key: 'obstacle', label: 'Obstacle', spawn: hex => ({ type: 'gm', edit: { kind: 'terrain', hex, terrain: 'obstacle' } }) },
    { key: 'trap', label: 'Trap', icon: 'trap', spawn: hex => ({ type: 'gm', edit: { kind: 'terrain', hex, terrain: 'trap' } }) },
    { key: 'coin', label: 'Coin', icon: 'loot', under: true,
      // Coins dropped on coins add up.
      spawn: hex => ({ type: 'gm', edit: { kind: 'coins', hex, coins: 1 + (v.board.props.find(x => !x.gone && x.kind === 'loot' && x.hexes.some(o => hexKey(o) === hexKey(hex)))?.value ?? 0) } }) },
    { key: 'treasure', label: 'Treasure', spawn: hex => ({ type: 'gm', edit: { kind: 'chest', hex } }) });
  return list;
}
const pieceBox = h('aside', { id: 'piece-box', className: 'piece-box hud-panel', hidden: true, aria: { label: 'Piece box' } });
document.body.append(pieceBox);
let pieceKey = '';
function showPieceBox(v: PlayView) {
  pieceBox.hidden = !(ui.gm && isHost);
  if (pieceBox.hidden) { pieceKey = ''; return; }
  const list = pieces(v);
  const key = list.map(p => p.key).join('|');
  if (key === pieceKey) return;
  pieceKey = key;
  pieceBox.replaceChildren(
    h('div', { className: 'section-micro-label', textContent: 'Piece box · drag onto the board' }),
    h('div', { className: 'piece-grid' }, ...list.map(p => {
      const chip = h('div', { className: `piece${p.elite ? ' elite' : ''}`, tabIndex: 0, role: 'button', data: { piece: p.key }, aria: { label: `${p.elite ? 'Elite ' : ''}${p.label}: drag onto the board` } },
        h('span', { className: 'piece-name', textContent: p.label }), h('span', { className: 'piece-kind', textContent: p.elite ? 'elite' : p.key.startsWith('monster') ? 'normal' : '' }));
      chip.addEventListener('pointerdown', event => startPieceDrag(event, p, chip));
      return chip;
    })));
}
/** Dragging a piece out of the box: a card follows the pointer, the hex under it lights, and letting go on a free hex spawns it. */
function startPieceDrag(event: PointerEvent, piece: Piece, chip: HTMLElement) {
  if (event.button !== 0) return;
  event.preventDefault();
  const card = h('div', { className: `piece-drag${piece.elite ? ' elite' : ''}`, textContent: `${piece.elite ? '★ ' : ''}${piece.label}` });
  document.body.append(card);
  const move = (e: PointerEvent) => {
    card.style.left = `${e.clientX + 10}px`; card.style.top = `${e.clientY + 10}px`;
    const hex = scene.hexUnder(e.clientX, e.clientY);
    const ok = Boolean(hex && view && hexFree(view, hex, undefined, piece.under));
    scene.showDrop(hex, ok);
    if (hex) showDragNote(ok ? `Place at (${hex.q}, ${hex.r})` : 'Not here: the hex is taken', e.clientX, e.clientY, ok ? 'ok' : 'bad');
    else clearDragNote();
  };
  const end = (e: PointerEvent) => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
    card.remove(); scene.showDrop(null, true); clearDragNote();
    const hex = e.type === 'pointerup' ? scene.hexUnder(e.clientX, e.clientY) : null;
    if (hex && view && hexFree(view, hex, undefined, piece.under)) submit((pieces(view).find(p => p.key === piece.key) ?? piece).spawn(hex));
  };
  move(event);
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  chip.blur();
}
window.addEventListener('keydown', event => {
  if (document.querySelector('#guide[open]')) return;
  if (view && ui.draw && (event.key === 'Escape' || event.key === 'Enter' || event.key === 'Backspace') && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)) {
    // The keyboard's way with a staged path: Backspace takes the last hex off, Enter confirms, Escape clears it.
    if (event.key === 'Escape') ui.draw = null;
    else if (event.key === 'Backspace') { ui.draw.route = ui.draw.route.slice(0, -1); if (ui.draw.route.length < 2) ui.draw = null; }
    else if (!ui.draw.live) { const c = view.hero?.choice; const d = ui.draw; if (d.by === 'hand') confirmHandDraw(view); else if (c?.kind === 'move' && readout(view, d).legal) confirmStep(view, 'move', { hex: d.route.at(-1)!, path: d.route }); else return; event.preventDefault(); return; }
    event.preventDefault(); show(view); return;
  }
  if (event.key === 'Escape' && view) {
    if (openDrawer) { setDrawer(null); return; }
    ui.actor = undefined; ui.inspect = undefined; ui.prop = undefined; show(view);
  }
});
