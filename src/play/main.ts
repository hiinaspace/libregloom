// Play an imported scenario at a three-seat table. The host loads the private
// import, owns the journal and sends each seat a filtered view; every seat
// (host included) renders only that view and sends commands back.
import { hexKey, type Hex } from '../hex';
import { browserFetch, loadCatalog, loadContent, NEEDS_IMPORTER, type BookPage } from './content';
import { hostTable, joinTable, playKey, roomOf, seatInvite, tableCode } from './net';
import { conditionNames, createRules, elementNames, type Action, type CardFace, type Condition, type FigureView, type Journal, type PlayView, type Rules, type SeatMember, type Zone } from './rules';
import { nextMonsterAction } from '../engine/monster-turn';
import { placeArea } from '../engine/hero-turn';
import type { MonsterMode } from './monster-state';
import { PlayScene, type PlanMarks, type Pick } from './scene';
import { loadParty } from '../campaign/api';
import { savePlayResult, successXp } from '../campaign/handoff';
import { EDITIONS, currentEdition, editionName, importBase, importCommand } from '../edition';
import type { ImportedCard, ImportedClass } from '../import/digital';
import { ELEMENT_SVG, heroCrestSvg } from '../ui/crests';
import { formatAbilityRow } from '../ui-tokens';
import { findFixture, fixtureName, saveFixture, savedFixtures, zooDeck } from '../debug/zoo';
import { fixtureContent, fixtureJournal, toFixture } from '../engine/table';
import { saveMoment } from '../bench/moment';
import type { OpenBench } from '../bench/runtime';
import type { Content } from './content';
import type { PlayState } from './rules';
import '../style.css';
import './play.css';

const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector<E>(s)!;
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { aria?: Record<string, string>; data?: Record<string, string> } = {}, ...children: (Child | Child[])[]) {
  const el = document.createElement(tag);
  const { aria, data, ...rest } = props;
  Object.assign(el, rest);
  for (const [k, v] of Object.entries(aria ?? {})) el.setAttribute(`aria-${k}`, v);
  for (const [k, v] of Object.entries(data ?? {})) el.dataset[k] = v;
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
const nodes = (...list: Child[]) => list.filter((c): c is Node | string => c !== null && c !== undefined && c !== false);
const button = (text: string, onclick: () => void, props: Partial<HTMLButtonElement> & { aria?: Record<string, string> } = {}) => h('button', { type: 'button', textContent: text, onclick, ...props });
const svgBox = (html: string, className: string) => {
  const wrap = h('span', { className });
  wrap.innerHTML = html;
  return wrap;
};

const edition = currentEdition();
let get = browserFetch(importBase(edition));
const stage = $('#stage');
const scene = new PlayScene(stage);
Object.assign(window, { playScene: scene, playView: () => view, playSubmit: (action: Action) => submit(action) });
const topView = $<HTMLButtonElement>('#top-view');
topView.onclick = () => {
  const top = topView.getAttribute('aria-pressed') !== 'true';
  topView.setAttribute('aria-pressed', String(top));
  scene.setTopView(top);
};

// Drawer toggles for secondary panels (Decks, Party, Log)
const drawerIds = ['monsters-panel', 'party-panel', 'history-panel'] as const;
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
let awaySeats: number[] = [];
// Local, per-seat interface state; never shared.
const ui = {
  /** Card choices per character (a seat may play several), and the character whose hand and panel show. */
  picks: {} as Record<string, { picked: number[]; lead: number | null }>, focus: undefined as string | undefined,
  actor: undefined as string | undefined, inspect: undefined as string | undefined, prop: undefined as string | undefined,
  zones: {} as Record<string, Zone>, attack: { value: '', pierce: '0', mode: '', conditions: new Set<Condition>(), curse: false }, attackFor: '',
  /** Spend elements a played half can consume (off: keep them for later). */
  consume: true,
  /** The character's card action in progress: the figures picked as targets, the hex picked for a move, the area placed. */
  heroPick: [] as string[], heroHex: null as Hex | null, area: null as { anchor: Hex; orient: number } | null, heroKey: '', skipReason: '',
  /** The figure the camera was last kept clear of the panels for. */
  framed: '',
};

// ---- boot ---------------------------------------------------------------------

/** The host's own table, for saving it as a fixture. */
let hosted: { content: Content; history: PlayState[]; rules: Rules } | null = null;

const params = new URLSearchParams(location.hash.slice(1));
const fixtureParam = new URLSearchParams(location.search).get('fixture');
if (params.get('bench')) void bootBench(params.get('bench')!);
else if (params.get('host')) void bootHost(params.get('host')!);
else if (params.get('seat')) bootGuest(params.get('seat')!);
else if (fixtureParam) fixtureLobby(fixtureParam);
else void lobby();

// ---- the state bench: play.html#bench=<id> opens a named moment (src/bench) ----------------------------------

/** The open bench state: its fake network, and the flags to apply once the table has drawn. */
let bench: OpenBench | null = null;
let benchUiPending = false;
const benchHooks = {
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
    else if (boot.kind === 'guest') bootGuest(boot.invite);
    else if (boot.kind === 'lobby') {
      if (boot.fault === 'import') get = () => Promise.reject(new Error('No import here.'));
      await lobby();
    } else $('#message').textContent = boot.text;
  } catch (error) {
    console.error(error);
    $('#message').textContent = (error as Error).message;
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
  show(v);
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
    localStorage.setItem(playKey(roomOf(code)), JSON.stringify(journal));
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
        const journal: Journal = { seed: crypto.getRandomValues(new Uint32Array(1))[0], setup: { scenario: select.value, members: chosen.slice(0, 4), edition, monsters: newTableMonsters(), ...(new URLSearchParams(location.search).get('heroes') === 'off' ? {} : { heroes: 'auto' as const }) }, commands: [] };
        localStorage.setItem(playKey(roomOf(code)), JSON.stringify(journal));
        location.hash = `host=${code}`;
        location.reload();
      }, { className: 'primary' }),
    );
  } catch (error) {
    console.error(error);
    const picker = h('select', { onchange: () => { const u = new URL(location.href); u.searchParams.set('edition', picker.value); location.href = u.href; } }, ...EDITIONS.map(e => new Option(e.name, e.id)));
    picker.value = edition;
    panel.replaceChildren(h('label', {}, 'Game', picker),
      h('p', { textContent: `No private import of ${editionName(edition)} found. Run "${importCommand(edition)}", then reload.` }));
    stage.dataset.ready = 'missing';
  }
}

async function bootHost(code: string) {
  isHost = true;
  hostCode = code;
  const raw = localStorage.getItem(playKey(roomOf(code)));
  if (!raw) { $('#message').textContent = 'This table is not stored in this browser.'; return; }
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
    $('#message').textContent = `This saved table does not replay on this version (${(error as Error).message}). It is left as it was in this browser.`;
    return;
  }
  hosted = { content, history, rules };
  const table = hostTable(code, { seats: journal.setup.fixture ? history[0].players : journal.setup.members.length, apply: rules.apply, view: rules.view }, history, journal, render,
    identity => { hostIdentity = identity; if (view) show(view); },
    away => { awaySeats = away; if (view) show(view); });
  submit = action => { table.submit(action); };
  hostSubmit = action => table.submit(action);
  hostError = table.error;
  mountMomentTools();
  Object.assign(window, { playHost: { journal: () => JSON.parse(localStorage.getItem(playKey(roomOf(code)))!) } });
}

function bootGuest(invite: string) {
  try {
    const guest = joinTable<Action, PlayView>(invite, render);
    submit = action => { if (!guest.submit(action)) $('#message').textContent = 'Waiting for the host to confirm the last action…'; };
    $('#message').textContent = 'Connecting to the host…';
  } catch (error) {
    $('#message').textContent = `${(error as Error).message} Ask the host for a new link.`;
  }
}

function render(next: PlayView | null, message?: string) {
  $('#message').textContent = message ?? (next ? '' : 'Reconnecting…');
  if (!next) return;
  view = next;
  show(next);
  applyBenchUi(next);
  tickMonsters();
}

/**
 * The host's engine: after every command, asks what the monster group on turn would do next and
 * plays it after a short pause. Replaying a journal never runs this; the steps are in the journal.
 */
function tickMonsters() {
  clearTimeout(monsterTimer);
  if (!isHost || !hosted || !hostSubmit) return;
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
  if (active && v.phase === 'turns') return active;
  return mine.find(x => x.id === ui.focus) ?? mine.find(x => !x.exhausted && !x.ready) ?? mine[0];
}
const figureById = (v: PlayView, id?: string) => v.figures.find(f => f.id === id);
const sideOf = (f: FigureView) => (f.kind === 'monster' || (f.kind === 'objective' && !f.ally) ? 'monster' : 'party');
const myTurn = (v: PlayView) => v.current?.kind === 'hero' && v.controls.includes((v.current as { id: string }).id);
function canControl(v: PlayView, f: FigureView) {
  return v.seat === 0 || f.kind === 'monster' || f.controller === v.seat;
}
function onTurn(v: PlayView, f: FigureView) {
  const c = v.current;
  if (!c) return false;
  return c.kind === 'hero' ? f.id === c.id || f.owner === c.id : f.kind === 'monster' && f.classId === c.classId;
}
/** The engine's panel on a monster group's turn: mode, what the figure plans, the choice the table owes, and the latest steps. */
function monsterControls(v: PlayView): HTMLElement {
  const eng = v.monsters;
  const mt = eng.turn;
  const mode = h('select', { aria: { label: 'Monster turns' }, onchange: () => submit({ type: 'monster-mode', mode: mode.value as MonsterMode }) } as Partial<HTMLSelectElement>,
    ...([['run', 'Monsters play themselves'], ['step', 'One figure at a time'], ['off', 'Monsters by hand']] as const).map(([value, text]) => { const o = new Option(text, value); o.selected = (eng.mode ?? 'off') === value; return o; }));
  const parts: Child[] = [mode];
  if ((eng.mode ?? 'off') !== 'off') {
    if (mt?.figure) parts.push(h('p', { className: 'monster-plan', textContent: `${mt.figureLabel}${mt.text ? ` · ${mt.text}` : ''}${mt.focus ? ` · focus ${mt.focus.picked ?? mt.focus.ids.join(' or ')}` : ''}` }));
    if (mt?.manual) parts.push(h('div', { className: 'monster-manual', role: 'status' },
      h('strong', { textContent: 'Resolve by hand' }), h('ul', {}, ...mt.manual.map(l => h('li', { textContent: l }))),
      h('p', { textContent: 'Play the figures with the controls below, then end the turn.' })));
    if (mt?.pending) {
      const pending = mt.pending;
      parts.push(h('div', { className: 'monster-choice', role: 'group', aria: { label: 'The table chooses' } },
        h('strong', { textContent: pending.kind === 'focus' ? `Tie: who is ${mt.figureLabel}'s focus?` : pending.kind === 'destination' ? `Tie: where does ${mt.figureLabel} move?` : pending.kind === 'effect' ? `Tie: ${pending.what ?? 'what the card does'}` : `Tie: whom does ${mt.figureLabel} attack?` }),
        ...pending.options.map(o => button(o.label, () => submit({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: o.value } }), { className: 'primary', aria: { label: `Choose ${o.label}` } }))));
    }
    if (eng.held && isHost) parts.push(h('div', { className: 'monster-hold', role: 'status' },
      h('span', { textContent: 'The engine is paused after a rollback.' }),
      h('div', { className: 'row' }, button('Run next step', nextStep), button('Resume monsters', () => submit({ type: 'monster', step: { kind: 'resume' } }), { className: 'primary' }))));
    else if (eng.mode === 'step' && isHost && !mt?.pending && !mt?.manual && !mt?.figure) parts.push(button('Next figure', nextStep, { className: 'primary' }));
    const steps = v.log.filter(l => l.active).slice(-5);
    parts.push(h('ol', { className: 'monster-feed', aria: { label: 'Latest steps' } }, ...steps.map(l => h('li', { textContent: l.text }))));
  }
  const panel = h('div', { className: 'monster-panel' }, ...parts);
  const feed = panel.querySelector('.monster-feed');
  if (feed) queueMicrotask(() => { feed.scrollTop = feed.scrollHeight; });
  return panel;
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
const heroActs = (v: PlayView) => Boolean(v.hero && v.hero.choice && (isHost || (v.current?.kind === 'hero' && myTurn(v))) );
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

/** What the board shows for the action in progress: legal hexes and targets, the chosen path, the area preview. */
function heroBoard(v: PlayView): { reach: Hex[]; plan: PlanMarks } | null {
  const hv = v.hero;
  if (!hv?.choice || !heroActs(v)) return null;
  const c = hv.choice;
  const legal: Hex[] = []; const targets: string[] = []; let route: Hex[] = []; const dest: Hex[] = []; let area: Hex[] = [];
  if (c.kind === 'move' || c.kind === 'force') {
    for (const o of c.hexes) legal.push(o.hex);
    const picked = ui.heroHex ? c.hexes.find(o => hexKey(o.hex) === hexKey(ui.heroHex!)) : undefined;
    if (picked) { route = picked.path.slice(1, -1); dest.push(picked.hex); }
    if (c.kind === 'force') targets.push(c.target);
  } else if (c.kind === 'summon') legal.push(...c.hexes);
  else if (c.kind === 'targets') targets.push(...c.targets.filter(id => !ui.heroPick.includes(id)));
  else if (c.kind === 'attack') {
    defaultArea(c);
    if (c.area) { for (const a of c.area.anchors) if (!c.area.melee) legal.push(a.hex); area = areaHexes(v, c); }
    else targets.push(...c.targets.filter(id => !ui.heroPick.includes(id)));
  }
  for (const id of ui.heroPick) { const f = figureById(v, id); if (f) area.push(f.hex); }
  return { reach: legal, plan: { route, destinations: dest, targets, area } };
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
    if (ui.heroHex && hexKey(ui.heroHex) === hexKey(o.hex)) submit({ type: 'hero', step: { kind: c.kind, hex: o.hex } });
    else { ui.heroHex = o.hex; show(v); }
    return true;
  }
  if (c.kind === 'summon') {
    if (!hex || !c.hexes.some(x => hexKey(x) === hexKey(hex))) return false;
    submit({ type: 'hero', step: { kind: 'summon', hex } });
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

/** The stepper: the half in progress as a list of actions, what the table asks now, and the way to skip or rule. */
function heroPanel(v: PlayView): Node | null {
  const hv = v.hero;
  if (!hv) return null;
  const mine = heroActs(v);
  const c = hv.choice;
  const parts: Child[] = [
    h('div', { className: 'hero-step-title', textContent: hv.source }),
    h('ol', { className: 'hero-steps', aria: { label: 'Actions of this half' } }, ...hv.steps.map(s => h('li', { className: s.state, textContent: `${s.state === 'done' ? '✓ ' : s.state === 'skipped' ? '– ' : s.state === 'now' ? '▶ ' : '· '}${s.text}` }))),
  ];
  if (!mine) { parts.push(h('p', { className: 'help', textContent: 'Waiting for the player.' })); return h('div', { className: 'hero-step', role: 'group', aria: { label: 'Card in play' } }, ...parts.filter(Boolean) as Node[]); }
  for (const o of hv.pay) {
    parts.push(h('div', { className: 'hero-pay' },
      ...o.elements.map(e => button(`Consume ${e}: ${o.bonus || 'its bonus'}`, () => submit({ type: 'hero', step: { kind: 'pay', option: o.index, element: e as never } }), { className: 'element-pay', aria: { label: `Consume ${e}` } }))));
  }
  const stepOf = (kind: 'move' | 'force') => () => ui.heroHex && submit({ type: 'hero', step: { kind, hex: ui.heroHex } });
  if (c?.kind === 'move' || c?.kind === 'force') {
    const o = ui.heroHex ? c.hexes.find(x => hexKey(x.hex) === hexKey(ui.heroHex!)) : undefined;
    const head = c.kind === 'move' ? `${c.mode === 'walk' ? 'Move' : c.mode === 'jump' ? 'Jump' : c.mode === 'fly' ? 'Fly' : 'Teleport'} ${c.value}` : `${c.how === 'push' ? 'Push' : 'Pull'} ${v.figures.find(f => f.id === c.target)?.label ?? ''} ${c.amount}`;
    parts.push(h('p', { className: 'hero-prompt', textContent: c.hexes.length ? `${head}: click a green hex${o ? '' : '.'}${o ? `, then Go (or click it again). Path of ${o.path.length - 1}${'cost' in o ? `, cost ${o.cost}` : ''}${o.notes.length ? `: ${o.notes.join('; ')}` : ''}.` : ''}` : `${head}: nowhere to go.` }));
    parts.push(h('div', { className: 'row' }, o ? button('Go', stepOf(c.kind), { className: 'primary' }) : null, c.kind === 'move' && hv.left ? button('Stop here', () => submit({ type: 'hero', step: { kind: 'done' } })) : null));
  } else if (c?.kind === 'attack') {
    defaultArea(c);
    const need = c.area ? (c.area.melee ? 'Turn the area to face your targets' : 'Click a green hex to place the area') : c.every ? `Attack ${c.targets.length} target${c.targets.length === 1 ? '' : 's'}` : `Pick ${c.count === 'all' ? 'targets' : `up to ${c.count} target${c.count === 1 ? '' : 's'}`} on the board`;
    parts.push(h('p', { className: 'hero-prompt', textContent: `Attack ${c.value}${c.range > 1 ? `, range ${c.range}` : ''}: ${need}.${c.disadvantage ? ' Disadvantage: an enemy is next to you.' : ''}${c.note ? ` ${c.note}` : ''}` }));
    if (c.area) {
      const legal = ui.area ? c.area.anchors.find(a => hexKey(a.hex) === hexKey(ui.area!.anchor))?.orients ?? [] : [];
      const rot = () => { if (!ui.area || legal.length < 2) return; ui.area = { ...ui.area, orient: legal[(legal.indexOf(ui.area.orient) + 1) % legal.length] }; show(v); };
      const hits = ui.area ? v.figures.filter(f => areaHexes(v, c).some(x => hexKey(x) === hexKey(f.hex)) && sideOf(f) === 'monster').length : 0;
      parts.push(h('div', { className: 'row' },
        button('Rotate area', rot, { disabled: legal.length < 2, aria: { label: 'Rotate the area' } }),
        button(`Attack ${hits} enem${hits === 1 ? 'y' : 'ies'}`, () => ui.area && submit({ type: 'hero', step: { kind: 'attack', anchor: ui.area.anchor, orient: ui.area.orient } }), { className: 'primary', disabled: !ui.area })));
    } else parts.push(h('div', { className: 'row' }, button(c.every ? `Attack ${c.targets.length}` : `Attack ${ui.heroPick.length || ''}`.trim(), () => submit({ type: 'hero', step: { kind: 'attack', ...(c.every ? {} : { targets: ui.heroPick }) } }), { className: 'primary', disabled: !c.targets.length || (!c.every && !ui.heroPick.length) })));
  } else if (c?.kind === 'targets') {
    const names = (ids: string[]) => ids.map(id => v.figures.find(f => f.id === id)?.label ?? id).join(', ');
    parts.push(h('p', { className: 'hero-prompt', textContent: c.targets.length ? `Pick ${c.count === 'all' ? 'the targets' : `up to ${c.count}`} (${names(c.targets)}).` : 'No legal target.' }));
    parts.push(h('div', { className: 'row' }, button('Confirm', () => submit({ type: 'hero', step: { kind: 'targets', targets: c.count === 'all' ? c.targets : ui.heroPick } }), { className: 'primary', disabled: !c.targets.length || (c.count !== 'all' && !ui.heroPick.length) })));
  } else if (c?.kind === 'summon') {
    parts.push(h('p', { className: 'hero-prompt', textContent: c.hexes.length ? 'Click a green hex next to you to place the summon.' : 'No empty hex beside you.' }));
  } else if (c?.kind === 'manual') {
    parts.push(h('p', { className: 'hero-prompt manual', textContent: `Resolve by hand: ${c.text}` }), h('div', { className: 'row' }, button('Done by hand', () => submit({ type: 'hero', step: { kind: 'done', reason: ui.skipReason || undefined } }), { className: 'primary' })));
  }
  if (c) {
    const reason = h('input', { placeholder: 'Reason (optional)', value: ui.skipReason, aria: { label: 'Reason for skipping' }, oninput: () => { ui.skipReason = reason.value; } } as Partial<HTMLInputElement>);
    parts.push(h('div', { className: 'row hero-skip' }, reason, button(c.kind === 'force' ? 'Do not move it' : 'Skip this action', () => submit({ type: 'hero', step: { kind: 'skip', reason: ui.skipReason || undefined } }), { aria: { label: 'Skip this action' } })));
  }
  return h('div', { className: 'hero-step', role: 'group', aria: { label: 'Card in play' } }, ...parts.filter(Boolean) as Node[]);
}

// ---- rendering -----------------------------------------------------------------

function show(v: PlayView) {
  if (ui.actor && !figureById(v, ui.actor)) ui.actor = undefined;
  if (ui.inspect && !figureById(v, ui.inspect)) ui.inspect = undefined;
  const turnFig = v.current?.kind === 'hero' ? figureById(v, v.current.id) : undefined;
  if (turnFig && myTurn(v) && (!ui.actor || !onTurn(v, figureById(v, ui.actor)!))) ui.actor = turnFig.id;
  if (v.current?.kind === 'monster' && ui.actor && !onTurn(v, figureById(v, ui.actor)!)) ui.actor = undefined;
  if (v.monsters.turn?.figure && (v.monsters.mode ?? 'off') !== 'off') ui.actor = v.monsters.turn.figure;
  if (v.phase === 'select') ui.zones = {};
  const stepKey = v.hero ? JSON.stringify([v.hero.source, v.hero.steps.map(s => s.state), v.hero.choice?.kind, v.hero.forces, v.hero.left]) : '';
  if (stepKey !== ui.heroKey) { ui.heroKey = stepKey; ui.heroPick = []; ui.heroHex = null; ui.area = null; ui.skipReason = ''; }

  document.title = `Libregloom · ${v.title}`;
  $('#title').textContent = v.title;
  $('#goal-line').textContent = v.objectives.win.length ? `Goal: ${v.objectives.win.join('; ')}` : '';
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

  showElements(v);
  showOrder(v);
  showSeats(v);
  showYou(v);
  showTurn(v);
  showInspect(v);
  showMonsters(v);
  showParty(v);
  showTray(v);
  showLog(v);
  showFixture(v);

  const actor = figureById(v, ui.actor);
  const budget = actor && onTurn(v, actor) ? moveBudget(v, actor) : 0;
  const engineActs = (v.monsters.mode ?? 'off') !== 'off' && (Boolean(v.monsters.turn?.figure) || actor?.kind === 'monster');
  $('#hint').textContent = actor && !engineActs && !v.hero && v.phase === 'turns' && onTurn(v, actor) ? `${actor.label}${budget ? ` · move ${budget}` : ''} · click a hex to move, click an enemy to attack` : '';

  stage.dataset.ready = 'loading';
  const engine = v.monsters.turn;
  const engineRuns = (v.monsters.mode ?? 'off') !== 'off' && Boolean(engine?.figure);
  const heroMarks = heroBoard(v);
  void scene.show(v, { actor: ui.actor, target: ui.inspect !== ui.actor ? ui.inspect : undefined, reach: heroMarks ? heroMarks.reach : actor && canControl(v, actor) && !engineRuns ? reach(v, actor, budget) : [], plan: heroMarks ? heroMarks.plan : planMarks(v) })
    .then(() => {
      if (view !== v) return;
      // The figure whose turn it is must not sit behind a panel: pan once when the acting figure changes.
      const key = actor && onTurn(v, actor) ? actor.id : '';
      if (key && key !== ui.framed) { ui.framed = key; scene.keepClear(actor!.hex, clearRect()); }
      stage.dataset.ready = 'ready';
    });
}

/** The part of the screen the HUD panels leave clear, in viewport pixels. */
function clearRect() {
  const box = (sel: string) => { const e = document.querySelector<HTMLElement>(sel); return e && !e.hidden && e.getClientRects().length ? e.getBoundingClientRect() : null; };
  const margin = 56;
  const left = Math.max(0, ...['#hud-hero-cluster', '#zoo-panel'].map(s => box(s)?.right ?? 0));
  const top = Math.max(0, ...['#hud-timeline', '#hud-top-center', '#hud-top-right'].map(s => box(s)?.bottom ?? 0));
  const tray = box('#tray');
  const inspect = box('#inspect');
  return {
    left: left + margin, top: top + margin,
    right: (inspect?.left ?? innerWidth) - margin,
    bottom: (tray && tray.height > 0 ? tray.top : innerHeight) - margin,
  };
}

/** What the board shows of the engine's plan: its route, the hexes a tie leaves open, and whom it may attack. */
function planMarks(v: PlayView): PlanMarks | undefined {
  const mt = v.monsters.turn;
  if (!mt?.figure) return undefined;
  if (mt.pending) {
    const p = mt.pending;
    return { route: [], destinations: p.kind === 'destination' || p.kind === 'effect' ? p.options.flatMap(o => (o.hex ? [o.hex] : [])) : mt.options.map(o => o.destination), targets: p.options.flatMap(o => o.ids ?? []) };
  }
  if (!mt.chosen) return undefined;
  return { route: mt.chosen.moved ? [] : mt.chosen.path.slice(1, -1), destinations: mt.chosen.moved ? [] : [mt.chosen.destination], targets: mt.chosen.attacks.filter(id => !mt.chosen!.attacked.includes(id)) };
}

function showElements(v: PlayView) {
  const states = ['inert', 'waning', 'strong'];
  $('#elements').replaceChildren(...elementNames.map(e => {
    const level = v.elements[e];
    const state = states[level];
    const btn = h('button', {
      type: 'button',
      className: `element ${e} ${state}`,
      title: `${e}: ${state}. Click to ${level ? 'consume' : 'infuse'}.`,
      aria: { label: `${e}: ${state}` },
      onclick: () => submit({ type: 'element', element: e, level: level ? 0 : 2 }),
    },
      svgBox(ELEMENT_SVG[e] ?? '', 'el-orb'),
      h('span', { className: 'el-state-label', textContent: state }),
    );
    return btn;
  }));
}

function showOrder(v: PlayView) {
  const list = $('#order');
  const wrap = $('#order-wrap');
  list.replaceChildren(...v.order.map((e, i) => {
    const next = v.order[i + 1];
    const swap = next && i > v.order.findIndex(x => x.current) && v.phase === 'turns'
      ? button('⇄', () => submit({ type: 'swap-order', index: i, reason: next.initiative === e.initiative ? undefined : 'table ruling' }), {
        className: 'swap', title: next.initiative === e.initiative ? 'Break this tie' : 'Swap (table ruling)', aria: { label: `Swap ${e.name} and ${next.name}` } }) : null;
    return h('li', { className: `${e.kind} ${e.current ? 'current' : ''} ${e.done ? 'done' : ''}` },
      h('span', { className: 'init', textContent: String(e.initiative) }), ` ${e.name}`, swap);
  }));
  wrap.hidden = !v.order.length;
  list.hidden = !v.order.length;
}

function showSeats(v: PlayView) {
  const panel = $('#seats');
  const parts: Child[] = [];
  if (isHost && v.heroes.length > 1) {
    const links = v.heroes.map((_, i) => i).filter(i => i > 0).map(i => {
      const online = hostCode.split('.').length > 4;
      const invite = seatInvite(hostCode, i, online ? hostIdentity : undefined);
      const ready = !online || hostIdentity;
      const href = `${location.pathname}?edition=${currentEdition()}#seat=${invite}`;
      if (ready && awaySeats.includes(i)) return h('span', { className: 'seat-away' }, h('a', { href, target: '_blank', textContent: `Open seat ${i + 1}` }), ' (away)');
      return ready ? h('a', { href, target: '_blank', textContent: `Open seat ${i + 1}` }) : h('span', { textContent: `Seat ${i + 1}: waiting…` });
    });
    parts.push(h('div', { className: 'invites' }, 'Seats: ', ...links));
  }
  const mine = controlled(v);
  const unclaimed = v.heroes.filter(x => x.seat === null);
  const explicit = v.heroes.some(x => x.seat === v.seat);
  if (isHost && v.heroes.length > 1) {
    // Solo is the default until someone takes a character; one click brings it back after a table broke up.
    const all = mine.length === v.heroes.length;
    parts.push(h('p', { className: 'solo-line', textContent: all ? 'You play every character. Invite friends to hand some over.' : `You play ${mine.map(x => x.name).join(', ') || 'no one'}.` }));
    if (!all) parts.push(button('Play all heroes myself', () => submit({ type: 'claim-all' }), { className: 'solo-btn' }));
  }
  if (!explicit && (!isHost || v.heroes.length > 1)) {
    parts.push(h('p', { textContent: isHost ? 'Or take just one:' : `Seat ${v.seat + 1} · claim:` }),
      h('div', { className: 'claims' }, ...v.heroes.filter(x => x.seat === null || isHost).map(x => button(`Play ${x.name}`, () => submit({ type: 'claim', hero: x.id }), {
        title: `${x.className} level ${x.level}${x.seat !== null ? ` (seat ${x.seat + 1})` : ''}` }))));
  } else if (!isHost && unclaimed.length) {
    parts.push(h('div', { className: 'claims' }, ...unclaimed.map(x => button(`Also play ${x.name}`, () => submit({ type: 'claim', hero: x.id, keep: true }), { title: `${x.className} level ${x.level}` }))));
  } else if (isHost && unclaimed.length && !mine.length) {
    parts.push(h('p', { textContent: `Unclaimed: ${unclaimed.map(x => x.name).join(', ')}` }));
  }
  if (isHost && v.players > 1) {
    parts.push(h('details', { className: 'assign' }, h('summary', { textContent: 'Assign' }),
      ...v.heroes.map(x => {
        const pick = h('select', { aria: { label: `Seat for ${x.name}` } },
          h('option', { value: '', textContent: 'nobody', selected: x.seat === null }),
          ...Array.from({ length: v.players }, (_, i) => h('option', { value: String(i), textContent: `seat ${i + 1}`, selected: x.seat === i })));
        pick.onchange = () => { if (pick.value) submit({ type: 'claim', hero: x.id, seat: Number(pick.value), keep: true }); };
        return h('label', { className: 'row' }, `${x.name} → `, pick);
      })));
  }
  panel.replaceChildren(...parts.filter(Boolean) as Node[]);
}

function conditionChips(f: FigureView) {
  return f.conditions.length ? h('span', { className: 'conditions' }, ...f.conditions.map(c => h('span', { className: `cond ${c}`, textContent: c }))) : null;
}
function fill(percent: number) {
  const el = h('span', { className: 'fill' });
  el.style.width = `${percent}%`;
  return el;
}
function hpBar(f: { hp: number; maxHp: number }) {
  return h('span', { className: 'hp', aria: { label: `${f.hp} of ${f.maxHp} hit points` } },
    fill(Math.round(100 * f.hp / Math.max(1, f.maxHp))), h('span', { className: 'num', textContent: `${f.hp}/${f.maxHp}` }));
}

function showYou(v: PlayView) {
  const panel = $('#you');
  const x = me(v);
  if (!x) { panel.replaceChildren(); return; }
  const f = figureById(v, x.id);
  const modTotal = x.modifiers.draw + x.modifiers.discard.length;
  const zoneList = (name: 'discard' | 'lost' | 'active') => {
    const cards = x[name];
    if (!cards.length) return null;
    return h('details', { className: 'zone' }, h('summary', { textContent: `${name} (${cards.length})` }),
      ...cards.map(c => h('div', { className: 'zone-card' }, h('span', { textContent: `${c.name} (${c.initiative})` }),
        h('select', { aria: { label: `Move ${c.name}` }, onchange: (e: Event) => {
          const to = (e.target as HTMLSelectElement).value as Zone;
          if (to) submit({ type: 'zone', hero: x.id, card: c.id, to, reason: 'manual card move' });
        } } as Partial<HTMLSelectElement>, new Option('move to…', ''), ...(['hand', 'discard', 'lost', 'active'] as Zone[]).filter(z => z !== name).map(z => new Option(z, z))))));
  };
  const zoneDetails = [zoneList('discard'), zoneList('lost'), zoneList('active')].filter(Boolean) as Node[];

  panel.replaceChildren(...nodes(
    h('div', { className: 'hero-id-row' },
      svgBox(heroCrestSvg(f?.classId ?? x.className), 'hero-portrait-frame'),
      h('div', { className: 'hero-name-block' },
        h('h2', {}, `${x.name} `, h('small', { textContent: `${x.className} · Lv ${x.level}` })),
        x.exhausted ? h('span', { className: 'warn', textContent: 'Exhausted' }) : null,
      ),
    ),
    h('div', { className: 'hero-vitals' },
      h('div', { className: 'vital-pill' },
        h('span', { className: 'vital-label', textContent: 'HP' }),
        h('span', { className: 'vital-val hp-text', textContent: f ? `${f.hp}/${f.maxHp}` : '—' }),
      ),
      h('div', { className: 'vital-pill' },
        h('span', { className: 'vital-label', textContent: 'XP' }),
        h('span', { className: 'vital-val xp-text', textContent: String(x.xp) }),
        h('span', { className: 'xp-btns' },
          button('+', () => submit({ type: 'xp', hero: x.id, delta: 1 }), { className: 'mini', aria: { label: 'Gain 1 XP' } }),
          button('−', () => submit({ type: 'xp', hero: x.id, delta: -1, reason: 'correction' }), { className: 'mini', aria: { label: 'Lose 1 XP' } }),
        ),
      ),
      h('div', { className: 'vital-pill' },
        h('span', { className: 'vital-label', textContent: 'Gold' }),
        h('span', { className: 'vital-val gold-text', textContent: String(x.coins) }),
      ),
    ),
    f && f.conditions.length ? conditionChips(f) : null,
    h('div', { className: 'deck-zones' },
      h('div', { className: 'zone-chip' }, h('div', { className: 'zone-num', textContent: String(x.counts.hand) }), h('div', { className: 'zone-lbl', textContent: 'Hand' })),
      h('div', { className: 'zone-chip' }, h('div', { className: 'zone-num', textContent: String(x.counts.discard) }), h('div', { className: 'zone-lbl', textContent: 'Disc' })),
      h('div', { className: 'zone-chip' }, h('div', { className: 'zone-num', textContent: String(x.counts.lost) }), h('div', { className: 'zone-lbl', textContent: 'Lost' })),
      h('div', { className: 'zone-chip' }, h('div', { className: 'zone-num', textContent: String(x.counts.active) }), h('div', { className: 'zone-lbl', textContent: 'Active' })),
      h('div', { className: 'zone-chip', title: `Modifier deck: ${x.modifiers.draw} to draw; discarded ${x.modifiers.discard.join(' ') || 'none'}${x.modifiers.reshuffle ? ' (reshuffle at round end)' : ''}` },
        h('div', { className: 'zone-num', textContent: `${x.modifiers.draw}/${modTotal}` }),
        h('div', { className: 'zone-lbl', textContent: 'Mods' }),
      ),
    ),
    v.heroMode && x.active.some(c => (x.uses[c.id] ?? 0) > 0) ? h('div', { className: 'hero-bonuses' }, ...x.active.filter(c => (x.uses[c.id] ?? 0) > 0).map(c =>
      button(`Use ${c.name} (${x.uses[c.id]} left)`, () => submit({ type: 'hero', step: { kind: 'bonus', card: c.id } }), { className: 'mini', aria: { label: `Spend a use of ${c.name}` } }))) : null,
    zoneDetails.length ? h('div', { className: 'zone-details-wrap' }, ...zoneDetails) : null,
  ));
}

function showTurn(v: PlayView) {
  const panel = $('#turn');
  const parts: Child[] = [];
  if (v.lastDraw) parts.push(h('p', { className: 'draw', textContent: v.lastDraw.text }));
  if (v.proposal) {
    parts.push(h('div', { className: 'proposal' },
      h('p', { textContent: `Seat ${v.proposal.seat + 1} proposes going back to revision ${v.proposal.to}${v.proposal.text ? `: ${v.proposal.text}` : ''}.` }),
      h('div', { className: 'row' },
        isHost ? button('Accept and restore', () => submit({ type: 'rollback', to: v.proposal!.to }), { className: 'primary' }) : null,
        button('Dismiss', () => submit({ type: 'dismiss' }))),
    ));
  }
  if (v.phase === 'select' && !v.result) {
    const waiting = v.heroes.filter(x => !x.exhausted && !x.ready).map(x => x.name);
    parts.push(h('p', { textContent: waiting.length ? `Waiting for ${waiting.join(', ')}.` : 'Revealing…' }));
  }
  const c = v.result ? null : v.current;
  if (c?.kind === 'monster') {
    const cls = v.monsterClasses.find(m => m.classId === c.classId);
    const standees = v.figures.filter(f => f.kind === 'monster' && f.classId === c.classId).sort((a, b) => Number(b.elite) - Number(a.elite) || a.standee - b.standee);
    const eng = v.monsters;
    const running = (eng.mode ?? 'off') !== 'off';
    const byHand = !running || Boolean(eng.turn?.manual);
    parts.push(h('h2', { textContent: `${c.name} · ${c.initiative}` }),
      monsterControls(v),
      cls?.card && !cls.card.lines.every(l => l === '(no card data)') ? h('ul', { className: 'card-lines' }, ...cls.card.lines.map(l => h('li', { textContent: l }))) : null,
      byHand ? h('div', { className: 'standees' }, ...standees.map(f => button(`${f.elite ? '★ ' : ''}${f.label} · ${f.hp}/${f.maxHp}`, () => { ui.actor = f.id; ui.inspect = f.id; show(v); }, {
        className: ui.actor === f.id ? 'chosen' : '', aria: { label: `Act with ${f.label}` } }))) : null,
      button(`End ${c.name} turn`, () => { ui.actor = undefined; submit({ type: 'end-turn' }); }, { className: byHand ? 'primary' : '' }));
  } else if (c?.kind === 'hero') {
    const x = turnHero(v)!;
    parts.push(h('h2', { textContent: `${x.name}'s turn · ${c.initiative}` }));
    if (x.plan && 'rest' in x.plan) {
      if (myTurn(v) || isHost) {
        if (!x.rested) {
          const choose = h('select', { aria: { label: 'Card to lose' } }, ...x.discard.map(card => new Option(card.name, String(card.id))));
          parts.push(h('p', { textContent: 'Long rest: lose one card from discard, heal 2, recover the rest.' }), choose,
            button('Lose it and rest', () => submit({ type: 'long-rest', lose: Number(choose.value) }), { className: 'primary' }));
        } else parts.push(button('End turn', () => submit({ type: 'end-turn' }), { className: 'primary' }));
      } else parts.push(h('p', { textContent: `${x.name} is long resting.` }));
    } else if (myTurn(v) || isHost) {
      const plan = x.plan && 'cards' in x.plan ? x.plan.cards : [];
      const zoneFor = (card: CardFace) => {
        const u = x.used.find(e => e.card === card.id);
        const half = u ? card[u.half as 'top' | 'bottom'] : undefined;
        return ui.zones[card.id] ?? (half?.lost ? 'lost' : half?.active ? 'active' : 'discard');
      };
      parts.push(heroPanel(v), h('p', { className: 'help', textContent: v.hero ? '' : x.used.length === 2 ? (v.heroMode ? 'Both halves played. End your turn.' : 'Both halves played. Resolve them on the board, then end your turn.')
        : 'Play one top half and one bottom half from your cards.' }),
        h('div', { className: 'zones' }, ...plan.map(card => h('label', {}, `${card.name} → `, h('select', { aria: { label: `${card.name} goes to` }, onchange: (e: Event) => { ui.zones[card.id] = (e.target as HTMLSelectElement).value as Zone; } } as Partial<HTMLSelectElement>,
          ...(['discard', 'lost', 'active'] as Zone[]).map(z => { const o = new Option(z, z); o.selected = zoneFor(card) === z; return o; }))))),
        h('div', { className: 'row' },
          x.used.length ? button('Take back last half', () => submit({ type: 'unuse' })) : null,
          button('End turn', () => { const zones: Record<string, Zone> = {}; for (const card of plan) zones[card.id] = zoneFor(card); submit({ type: 'end-turn', zones }); }, { className: 'primary' })));
    } else parts.push(h('p', { textContent: `${x.name} is taking their turn.` }));
  }
  if (isHost && !v.result) {
    const note = h('input', { placeholder: 'Ruling or note…', aria: { label: 'Note' } });
    parts.push(h('details', { className: 'host-tools' },
      h('summary', { textContent: 'Host rulings' }),
      h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (note.value.trim()) submit({ type: 'note', text: note.value }); } } as Partial<HTMLFormElement>, note),
      h('div', { className: 'row' },
        button('Scenario won', () => submit({ type: 'result', result: 'won', reason: 'Declared by the table.' })),
        button('Scenario lost', () => submit({ type: 'result', result: 'lost', reason: 'Declared by the table.' })))));
  } else if (isHost && v.result) {
    parts.push(button('Reopen scenario', () => submit({ type: 'result', result: null })));
    // Hand the outcome to the campaign: XP (with the success bonus), gold, resources and treasures per character.
    if (v.heroes.some(x => x.campaignId)) parts.push(button('Send results to the campaign', () => {
      savePlayResult({
        edition: hostEdition, scenario: v.scenarioId, title: v.title, success: v.result === 'won', level: v.level, at: new Date().toISOString(),
        heroes: v.heroes.map(x => ({ campaignId: x.campaignId, name: x.name, classId: x.classId, xp: x.xp + (v.result === 'won' ? successXp(v.level) : 0), gold: x.coins, ...(x.resources ? { resources: x.resources } : {}), treasures: x.treasures })),
      });
      window.open(`./party.html?edition=${encodeURIComponent(hostEdition)}#result`, '_blank');
    }, { className: 'primary' }));
  }
  panel.replaceChildren(...parts.filter(Boolean) as Node[]);
}

function showInspect(v: PlayView) {
  const panel = $('#inspect');
  const closeBtn = button('×', () => { ui.inspect = undefined; ui.prop = undefined; show(v); }, { className: 'insp-close', aria: { label: 'Close inspector' } });
  const prop = v.board.props.find(p => p.id === ui.prop);
  if (prop && !ui.inspect) {
    panel.hidden = false;
    panel.replaceChildren(...nodes(
      h('div', { className: 'insp-header' },
        h('div', { className: 'insp-title-wrap' },
          h('div', { className: 'insp-eyebrow', textContent: `${prop.kind} · ${prop.hex.q},${prop.hex.r}` }),
          h('h2', { textContent: prop.prefab }),
        ),
        closeBtn,
      ),
      prop.kind === 'door' && !prop.open ? button('Open door', () => submit({ type: 'door', prop: prop.id, reason: 'opened by hand' }), { className: 'primary' }) : null,
      prop.kind === 'trap' && figureById(v, ui.actor) ? button(`Spring trap on ${figureById(v, ui.actor)!.label}`, () => submit({ type: 'trap', figure: ui.actor!, prop: prop.id }), { className: 'primary' }) : null,
      (prop.kind === 'loot' || prop.kind === 'chest') && figureById(v, ui.actor)?.kind === 'hero' ? button(`Loot with ${figureById(v, ui.actor)!.label}`, () => submit({ type: 'loot', figure: ui.actor!, prop: prop.id, reason: 'looted by hand' }), { className: 'primary' }) : null,
      h('div', { className: 'gm-tools' }, h('div', { className: 'section-micro-label', textContent: 'GM' }),
        ['obstacle', 'trap', 'hazard', 'difficult'].includes(prop.kind) ? button(`Remove ${prop.kind}`, () => submit({ type: 'gm', edit: { kind: 'terrain', hex: prop.hex, terrain: null } })) : null,
        prop.kind === 'door' && prop.open ? button('Close door', () => submit({ type: 'gm', edit: { kind: 'door', hex: prop.hex, open: false } })) : null,
        prop.kind === 'loot' ? button('Remove coins', () => submit({ type: 'gm', edit: { kind: 'coins', hex: prop.hex, coins: 0 } })) : null),
    ));
    return;
  }
  const f = figureById(v, ui.inspect);
  if (!f) { panel.replaceChildren(); panel.hidden = true; return; }
  panel.hidden = false;
  const actor = figureById(v, ui.actor);
  const eyebrow = f.kind === 'monster'
    ? `${f.elite ? 'Elite' : 'Normal'} Monster · Lv ${v.level}`
    : f.kind === 'hero' ? 'Hero' : f.kind === 'objective' ? (f.ally ? 'Escort' : 'Objective') : 'Summon';

  const attackForm = () => {
    if (!actor || actor.id === f.id || sideOf(actor) === sideOf(f) || !canControl(v, actor)) return null;
    const key = `${actor.id}>${f.id}@${v.revision}`;
    if (ui.attackFor !== key.split('@')[0]) {
      ui.attackFor = key.split('@')[0];
      const pending = v.pendingAttack?.hero === actor.id ? v.pendingAttack : null;
      ui.attack = { value: String(defaultAttack(v, actor)), pierce: String(pending?.pierce ?? actor.base?.pierce ?? 0), mode: '',
        conditions: new Set([...(actor.base?.conditions ?? []), ...(pending?.conditions ?? [])].filter((c): c is Condition => conditionNames.includes(c as Condition))),
        curse: pending?.curse ?? false };
    }
    const value = h('input', { type: 'number', min: '0', value: ui.attack.value, aria: { label: 'Attack value' }, oninput: () => { ui.attack.value = value.value; } } as Partial<HTMLInputElement>);
    const pierce = h('input', { type: 'number', min: '0', value: ui.attack.pierce, aria: { label: 'Pierce' }, oninput: () => { ui.attack.pierce = pierce.value; } } as Partial<HTMLInputElement>);
    const mode = h('select', { aria: { label: 'Advantage' }, onchange: () => { ui.attack.mode = mode.value; } } as Partial<HTMLSelectElement>,
      new Option('normal', ''), new Option('advantage', 'advantage'), new Option('disadvantage', 'disadvantage'));
    mode.value = ui.attack.mode;
    const curse = h('input', { type: 'checkbox', checked: ui.attack.curse, aria: { label: 'Add curse' }, onchange: () => { ui.attack.curse = curse.checked; } } as Partial<HTMLInputElement>);
    return h('form', { className: 'attack', onsubmit: (e: Event) => {
      e.preventDefault();
      submit({ type: 'attack', attacker: actor.id, target: f.id, value: Number(value.value) || 0, pierce: Number(pierce.value) || 0,
        conditions: [...ui.attack.conditions], ...(mode.value ? { mode: mode.value as 'advantage' | 'disadvantage' } : {}), ...(curse.checked ? { curse: true } : {}) });
    } } as Partial<HTMLFormElement>,
      h('h3', { textContent: `Attack Resolver · ${actor.label}` }),
      h('div', { className: 'row' }, h('label', {}, 'Atk', value), h('label', {}, 'Pierce', pierce), mode),
      h('div', { className: 'attack-conds' }, ...conditionNames.map(c => h('label', { className: 'check' },
        h('input', { type: 'checkbox', checked: ui.attack.conditions.has(c), aria: { label: `Add ${c}` }, onchange: (e: Event) => {
          if ((e.target as HTMLInputElement).checked) ui.attack.conditions.add(c); else ui.attack.conditions.delete(c);
        } } as Partial<HTMLInputElement>), c)),
        h('label', { className: 'check' }, curse, 'curse')),
      h('button', { type: 'submit', className: 'primary', textContent: `Attack ${f.label}` }));
  };

  const moveVal = f.base ? String(f.base.move) : '—';
  const atkVal = f.base ? String(f.base.attack) : '—';
  const shieldVal = String((f.base?.shield ?? 0) + f.shield);
  const retalVal = String((f.base?.retaliate ?? 0) + f.retaliate);

  panel.replaceChildren(...nodes(
    h('div', { className: 'insp-header' },
      h('div', { className: 'insp-title-wrap' },
        h('div', { className: 'insp-eyebrow', textContent: eyebrow }),
        h('h2', { textContent: f.elite ? `${f.label} ★` : f.label }),
      ),
      closeBtn,
    ),
    h('div', { className: 'hp-control-row' },
      h('span', { className: 'hp-control-label', textContent: 'Hit Points' }),
      h('div', { className: 'hp-control-btns' },
        button('−', () => submit({ type: 'hp', figure: f.id, delta: -1 }), { className: 'hp-step-btn', aria: { label: `Damage ${f.label} 1` } }),
        h('span', { className: 'hp-val-mono', textContent: `${f.hp} / ${f.maxHp}` }),
        button('+', () => submit({ type: 'hp', figure: f.id, delta: 1 }), { className: 'hp-step-btn', aria: { label: `Heal ${f.label} 1` } }),
      ),
    ),
    h('div', { className: 'insp-stats-grid' },
      h('div', { className: 'stat-box' }, h('div', { className: 'stat-box-label', textContent: 'Move' }), h('div', { className: 'stat-box-val', textContent: moveVal })),
      h('div', { className: 'stat-box' }, h('div', { className: 'stat-box-label', textContent: 'Atk' }), h('div', { className: 'stat-box-val', textContent: atkVal })),
      h('div', { className: 'stat-box' }, h('div', { className: 'stat-box-label', textContent: 'Shield' }), h('div', { className: 'stat-box-val', textContent: shieldVal })),
      h('div', { className: 'stat-box' }, h('div', { className: 'stat-box-label', textContent: 'Retal' }), h('div', { className: 'stat-box-val', textContent: retalVal })),
    ),
    h('div', {},
      h('div', { className: 'section-micro-label', textContent: 'Conditions' }),
      h('div', { className: 'conds' }, ...conditionNames.map(c => button(c.slice(0, 6), () => submit({ type: 'condition', figure: f.id, condition: c, on: !f.conditions.includes(c), reason: 'set by hand' }), {
        className: `cond-toggle ${c}`, title: c, aria: { pressed: String(f.conditions.includes(c)), label: `${c} on ${f.label}` } }))),
      h('div', { className: 'conds' },
        button('Bless', () => submit({ type: 'modifier-card', figure: f.id, card: 'bless' }), { className: 'cond-toggle bless', aria: { label: `Bless ${f.label}` } }),
        button('Curse', () => submit({ type: 'modifier-card', figure: f.id, card: 'curse' }), { className: 'cond-toggle curse', aria: { label: `Curse ${f.label}` } })),
    ),
    summonButtons(v, f),
    gmFigure(v, f),
    itemList(v, f),
    f.notes?.length ? h('p', { className: 'help', textContent: f.notes.join(' · ') }) : null,
    attackForm(),
  ));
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
      h('strong', { textContent: `${x.name}` }), ` ${x.className} ${x.level} · seat ${x.seat === null ? '—' : x.seat + 1}${x.exhausted ? ' · exhausted' : ''}`,
      f ? h('div', { className: 'row' }, hpBar(f), conditionChips(f)) : null,
      h('div', { className: 'help', textContent: `hand ${x.counts.hand} · discard ${x.counts.discard} · lost ${x.counts.lost} · active ${x.counts.active} · ${x.xp} XP · ${x.coins} gold${x.resources && Object.keys(x.resources).length ? ` · ${Object.entries(x.resources).map(([k, n]) => `${n} ${k}`).join(', ')}` : ''}${x.modifiers.bless ? ` · ${x.modifiers.bless} bless` : ''}${x.modifiers.curse ? ` · ${x.modifiers.curse} curse` : ''}${v.phase === 'select' ? (x.ready ? ' · ready' : ' · choosing') : ''}` }));
  }));
}

function faceEl(card: CardFace, opts: { pick?: () => void; picked?: boolean; lead?: boolean; halves?: (half: 'top' | 'bottom') => HTMLElement | null } = {}) {
  const half = (which: 'top' | 'bottom') => {
    const x = card[which];
    return h('div', { className: `half ${which}` },
      h('div', { className: 'card-half-head' },
        h('span', { className: 'card-half-tag', textContent: which === 'top' ? 'Top Action' : 'Bottom Action' }),
        x.lost ? h('span', { className: 'card-icon-badge lost', textContent: 'Lost' }) : null,
        x.active ? h('span', { className: 'card-icon-badge persist', textContent: x.active.toLowerCase() }) : null,
      ),
      ...x.rows.map(r => h('div', { className: 'ability-row' }, formatAbilityRow(r))),
      opts.halves?.(which) ?? null);
  };
  const badge = opts.lead
    ? h('span', { className: 'card-pick-badge', textContent: `LEAD · ${card.initiative}` })
    : opts.picked
      ? h('span', { className: 'card-pick-badge secondary', textContent: '2ND' })
      : null;

  const face = h('article', {
    className: `card-face${opts.picked ? ' picked' : ''}${opts.lead ? ' lead' : ''}`,
    onclick: opts.pick,
    aria: opts.pick ? { label: `Select ${card.name}`, pressed: String(Boolean(opts.picked)) } : {},
    tabIndex: opts.pick ? 0 : -1,
  } as Partial<HTMLElement>,
    badge,
    h('div', { className: 'card-top-bar' },
      h('h3', {}, h('span', { className: 'card-title-text', textContent: card.name }), h('span', { className: 'init', textContent: String(card.initiative) }))),
    h('div', { className: 'card-body' }, half('top'), half('bottom')));
  if (opts.pick) {
    const pick = opts.pick;
    face.setAttribute('role', 'button');
    face.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } };
  }
  return face;
}

/** Tabs for a seat that plays several characters: one hand at a time, in one place; a tick marks who has chosen. */
function heroTabs(v: PlayView, current: SeatHero) {
  const mine = controlled(v);
  if (mine.length < 2) return null;
  const turnId = v.phase === 'turns' && v.current?.kind === 'hero' ? (v.current as { id: string }).id : undefined;
  return h('div', { className: 'hero-tabs', role: 'tablist', aria: { label: 'Your characters' } }, ...mine.map(x => h('button', {
    type: 'button', role: 'tab', className: `hero-tab${x.id === current.id ? ' on' : ''}${x.id === turnId ? ' turn' : ''}`,
    aria: { selected: String(x.id === current.id) }, textContent: `${x.name}${x.exhausted ? ' · exhausted' : v.phase === 'select' ? (x.ready ? ' · ready' : '') : x.id === turnId ? ' · turn' : ''}`,
    onclick: () => { ui.focus = x.id; show(v); },
  } as Partial<HTMLButtonElement>)));
}

function showTray(v: PlayView) {
  const tray = $('#tray');
  const x = me(v);
  if (!x || x.exhausted || v.result) { tray.replaceChildren(); return; }
  if (v.phase === 'select') {
    const hand = x.hand ?? [];
    if (x.ready && x.plan) {
      const plan = x.plan;
      tray.replaceChildren(...nodes(heroTabs(v, x), h('div', { className: 'tray-bar' },
        h('span', { textContent: 'rest' in plan ? 'Long resting (initiative 99).' : `Ready · leading with ${plan.cards.find(c => c.id === plan.lead)?.name}.` }),
        button('Change cards', () => { ui.focus = x.id; submit({ type: 'plan', plan: null, hero: x.id, own: true }); })),
      ), ...('cards' in plan ? plan.cards.map(c => faceEl(c, { picked: true, lead: c.id === plan.lead })) : []));
      return;
    }
    const pick = (ui.picks[x.id] ??= { picked: [], lead: null });
    pick.picked = pick.picked.filter(id => hand.some(c => c.id === id));
    if (pick.lead !== null && !pick.picked.includes(pick.lead)) pick.lead = pick.picked[0] ?? null;
    const lead = hand.find(c => c.id === pick.lead);
    /** After a character is ready, the next one that still has to choose comes up. */
    const advance = () => { ui.focus = controlled(v).find(o => o.id !== x.id && !o.exhausted && !o.ready)?.id ?? x.id; };
    const bar = h('div', { className: 'tray-bar' },
      h('span', { textContent: `${controlled(v).length > 1 ? `${x.name}: ` : ''}${pick.picked.length < 2 ? `Pick 2 cards (${pick.picked.length}/2).` : `Lead: ${lead?.name} (${lead?.initiative}).`}` }),
      button(`Ready${lead && pick.picked.length === 2 ? ` · initiative ${lead.initiative}` : ''}`, () => {
        advance();
        submit({ type: 'plan', plan: { cards: [pick.picked[0], pick.picked[1]], lead: pick.lead ?? pick.picked[0] }, hero: x.id, own: true });
      }, { className: 'primary', disabled: pick.picked.length !== 2 }),
      x.counts.discard >= 2 ? button('Long rest', () => { advance(); submit({ type: 'plan', plan: { rest: true }, hero: x.id, own: true }); }) : null,
      x.counts.discard >= 2 && !x.shortRest ? button('Short rest', () => submit({ type: 'short-rest', hero: x.id })) : null,
      x.shortRest && !x.shortRest.redrawn ? button(`Keep ${x.shortRest.lost.name}: take 1 damage, lose another`, () => submit({ type: 'short-rest', redraw: true, hero: x.id })) : null);
    tray.replaceChildren(...nodes(heroTabs(v, x), bar), ...hand.map(c => faceEl(c, {
      picked: pick.picked.includes(c.id), lead: pick.lead === c.id,
      pick: () => {
        if (!pick.picked.includes(c.id)) { pick.picked = [...pick.picked, c.id].slice(-2); if (pick.lead === null || !pick.picked.includes(pick.lead)) pick.lead = c.id; }
        else if (pick.lead !== c.id) pick.lead = c.id;
        else { pick.picked = pick.picked.filter(id => id !== c.id); pick.lead = pick.picked[0] ?? null; }
        showTray(v);
      },
    })));
    return;
  }
  const plan = x.plan;
  if (!plan || 'rest' in plan) { tray.replaceChildren(...nodes(heroTabs(v, x), h('div', { className: 'tray-bar' }, h('span', { textContent: plan ? 'Long resting this round.' : '' })))); return; }
  const mine = myTurn(v) && turnHero(v)?.id === x.id;
  const used = x.used;
  const halfButton = (card: CardFace) => (half: 'top' | 'bottom') => {
    if (!mine) return null;
    const done = used.find(u => u.card === card.id && u.half === half);
    const blocked = used.some(u => u.half === half) || used.some(u => u.card === card.id) || used.length >= 2;
    return done ? h('div', { className: 'played', textContent: 'played' })
      : button(`Use ${half}`, () => submit({ type: 'use', card: card.id, half, consume: ui.consume }), { disabled: blocked, className: 'use', aria: { label: `Use ${half} of ${card.name}` } });
  };
  const basics = mine && used.length < 2 ? h('div', { className: 'basics' },
    button('Basic Attack 2 (top)', () => submit({ type: 'use', card: 'basic', half: 'top' }), { disabled: used.some(u => u.half === 'top') }),
    button('Basic Move 2 (bottom)', () => submit({ type: 'use', card: 'basic', half: 'bottom' }), { disabled: used.some(u => u.half === 'bottom') })) : null;
  const consume = h('input', { type: 'checkbox', checked: ui.consume, onchange: () => { ui.consume = consume.checked; } } as Partial<HTMLInputElement>);
  tray.replaceChildren(...nodes(heroTabs(v, x)), h('div', { className: 'tray-bar' }, h('span', { textContent: mine ? 'Your turn.' : `Your cards (init ${plan.cards.find(c => c.id === plan.lead)?.initiative}).` }), basics,
    mine ? h('label', { className: 'check', title: 'Spend elements the half can consume' }, consume, ' consume elements') : null),
    ...plan.cards.map(c => faceEl(c, { lead: c.id === plan.lead, halves: halfButton(c) })));
}

function showLog(v: PlayView) {
  const list = $<HTMLOListElement>('#game-log');
  const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
  list.replaceChildren(...v.log.map(entry => h('li', { className: entry.active ? '' : 'undone' },
    h('span', { className: 'log-revision', textContent: String(entry.revision) }),
    h('span', { textContent: entry.text }),
    entry.revision !== v.revision && entry.active ? (isHost
      ? button('Restore', () => submit({ type: 'rollback', to: entry.revision }), { aria: { label: `Restore revision ${entry.revision}` } })
      : button('Propose', () => submit({ type: 'propose', to: entry.revision, text: '' }), { aria: { label: `Propose going back to revision ${entry.revision}` } })) : null)));
  if (follow) list.scrollTop = list.scrollHeight;
  const previous = v.log.filter(e => e.active && e.revision < v.revision).at(-1);
  $('#log-tools').replaceChildren(previous ? (isHost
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
    const journal = JSON.parse(localStorage.getItem(playKey(roomOf(hostCode))) ?? 'null') as Journal | null;
    if (!journal || !title.value.trim()) { done.textContent = journal ? 'Give the moment a name first.' : 'This table is not stored in this browser.'; return; }
    const state = saveMoment(journal, { title: title.value, label: label.value, ui: {
      ...(openDrawer ? { drawer: openDrawer as 'monsters-panel' | 'party-panel' | 'history-panel' } : {}),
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
          () => submit({ type: 'move', figure: p.target!, hex: o.hex, forced: p.tool as 'push' | 'pull', path: o.path, by: p.figure, amount: p.amount, reason: `${p.tool} ${p.amount} by ${figureById(v, p.figure)?.label ?? p.figure}` }),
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
    h('details', { className: 'gm-tools' }, h('summary', { textContent: 'GM: round' }),
      button('End round', () => submit({ type: 'gm', edit: { kind: 'end-round' } }))),
    save,
  ));
  panel.replaceChildren(body);
}

// ---- board input ---------------------------------------------------------------

scene.onPick = (pick: Pick) => {
  const v = view;
  if (!v) return;
  // A tie waits for the table: clicking a highlighted hex or figure chooses it.
  const pending = v.monsters.turn?.pending;
  if (pending) {
    const hits = pending.options.filter(o => (pick.hex && o.hex && hexKey(o.hex) === hexKey(pick.hex)) || (pick.figure && o.ids?.includes(pick.figure)));
    if (hits.length === 1) { submit({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: hits[0].value } }); return; }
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
  if (pick.hex && actor && canControl(v, actor) && (!prop || prop.kind !== 'obstacle')) {
    submit({ type: 'move', figure: actor.id, hex: pick.hex });
    return;
  }
  ui.prop = prop?.id;
  ui.inspect = undefined;
  show(v);
};
scene.onDrag = (figure, hex) => {
  if (!view) return;
  const f = figureById(view, figure);
  if (f && canControl(view, f)) submit({ type: 'move', figure, hex });
};
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && view) {
    if (openDrawer) { setDrawer(null); return; }
    ui.actor = undefined; ui.inspect = undefined; ui.prop = undefined; show(view);
  }
});
