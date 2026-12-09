// Play an imported scenario at a three-seat table. The host loads the private
// import, owns the journal and sends each seat a filtered view; every seat
// (host included) renders only that view and sends commands back.
import { hexKey, type Hex } from '../hex';
import { browserFetch, loadCatalog, loadContent, NEEDS_IMPORTER, type BookPage } from './content';
import { hostTable, joinTable, playKey, roomOf, seatInvite, tableCode } from './net';
import { conditionNames, createRules, elementNames, type Action, type CardFace, type Condition, type FigureView, type Journal, type PlayView, type SeatMember, type Zone } from './rules';
import { PlayScene, type Pick } from './scene';
import { loadParty } from '../campaign/api';
import { savePlayResult, successXp } from '../campaign/handoff';
import { EDITIONS, currentEdition, editionName, importBase } from '../edition';
import type { ImportedCard, ImportedClass } from '../import/digital';
import { ELEMENT_SVG, heroCrestSvg } from '../ui/crests';
import { formatAbilityRow } from '../ui-tokens';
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
Object.assign(window, { playScene: scene, playView: () => view });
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
let isHost = false;
let hostCode = '';
let hostEdition = edition;
let hostIdentity = '';
// Local, per-seat interface state; never shared.
const ui = {
  picked: [] as number[], lead: null as number | null,
  actor: undefined as string | undefined, inspect: undefined as string | undefined, prop: undefined as string | undefined,
  zones: {} as Record<string, Zone>, attack: { value: '', pierce: '0', mode: '', conditions: new Set<Condition>(), curse: false }, attackFor: '',
  /** Spend elements a played half can consume (off: keep them for later). */
  consume: true,
};

// ---- boot ---------------------------------------------------------------------

const params = new URLSearchParams(location.hash.slice(1));
if (params.get('host')) void bootHost(params.get('host')!);
else if (params.get('seat')) bootGuest(params.get('seat')!);
else void lobby();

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
        const journal: Journal = { seed: crypto.getRandomValues(new Uint32Array(1))[0], setup: { scenario: select.value, members: chosen.slice(0, 4), edition }, commands: [] };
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
      h('p', { textContent: `No private import of ${editionName(edition)} found. Run "npm run import-ghs" (Gloomhaven Secretariat data) or "npm run import-digital" (an owned Gloomhaven Digital install), then reload.` }));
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
  const content = await loadContent(get, journal.setup.scenario);
  const rules = createRules(content);
  const history = rules.replay(journal);
  const table = hostTable(code, { seats: journal.setup.members.length, apply: rules.apply, view: rules.view }, history, journal, render,
    identity => { hostIdentity = identity; if (view) show(view); });
  submit = action => table.submit(action);
  Object.assign(window, { playHost: { journal: () => JSON.parse(localStorage.getItem(playKey(roomOf(code)))!) } });
}

function bootGuest(invite: string) {
  try {
    const guest = joinTable<Action, PlayView>(invite, render);
    submit = action => { if (!guest.submit(action)) $('#message').textContent = 'Waiting for the host to confirm the last action…'; };
    $('#message').textContent = 'Connecting to the host…';
  } catch (error) {
    $('#message').textContent = (error as Error).message;
  }
}

function render(next: PlayView | null, message?: string) {
  $('#message').textContent = message ?? (next ? '' : 'Reconnecting…');
  if (!next) return;
  view = next;
  show(next);
}

// ---- derived helpers ---------------------------------------------------------

const me = (v: PlayView) => v.heroes.find(x => x.seat === v.seat);
const figureById = (v: PlayView, id?: string) => v.figures.find(f => f.id === id);
const sideOf = (f: FigureView) => (f.kind === 'monster' || (f.kind === 'objective' && !f.ally) ? 'monster' : 'party');
const myTurn = (v: PlayView) => v.current?.kind === 'hero' && v.heroes.find(x => x.id === (v.current as { id: string }).id)?.seat === v.seat;
function canControl(v: PlayView, f: FigureView) {
  return v.seat === 0 || f.kind === 'monster' || f.controller === v.seat;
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

// ---- rendering -----------------------------------------------------------------

function show(v: PlayView) {
  if (ui.actor && !figureById(v, ui.actor)) ui.actor = undefined;
  if (ui.inspect && !figureById(v, ui.inspect)) ui.inspect = undefined;
  const turnFig = v.current?.kind === 'hero' ? figureById(v, v.current.id) : undefined;
  if (turnFig && myTurn(v) && (!ui.actor || !onTurn(v, figureById(v, ui.actor)!))) ui.actor = turnFig.id;
  if (v.current?.kind === 'monster' && ui.actor && !onTurn(v, figureById(v, ui.actor)!)) ui.actor = undefined;
  if (v.phase === 'select') ui.zones = {};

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

  const actor = figureById(v, ui.actor);
  const budget = actor && onTurn(v, actor) ? moveBudget(v, actor) : 0;
  $('#hint').textContent = actor ? `${actor.label}${budget ? ` · move ${budget}` : ''} · click a hex to move, click an enemy to attack` : '';

  stage.dataset.ready = 'loading';
  void scene.show(v, { actor: ui.actor, target: ui.inspect !== ui.actor ? ui.inspect : undefined, reach: actor && canControl(v, actor) ? reach(v, actor, budget) : [] })
    .then(() => { if (view === v) stage.dataset.ready = 'ready'; });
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
      return ready ? h('a', { href, target: '_blank', textContent: `Open seat ${i + 1}` }) : h('span', { textContent: `Seat ${i + 1}: waiting…` });
    });
    parts.push(h('div', { className: 'invites' }, 'Seats: ', ...links));
  }
  const mine = me(v);
  if (!mine) {
    parts.push(h('p', { textContent: `Seat ${v.seat + 1} · claim:` }),
      h('div', { className: 'claims' }, ...v.heroes.filter(x => x.seat === null || isHost).map(x => button(`Play ${x.name}`, () => submit({ type: 'claim', hero: x.id }), {
        title: `${x.className} level ${x.level}${x.seat !== null ? ` (seat ${x.seat + 1})` : ''}` }))));
  } else if (isHost && v.heroes.some(x => x.seat === null)) {
    parts.push(h('p', { textContent: `Unclaimed: ${v.heroes.filter(x => x.seat === null).map(x => x.name).join(', ')}` }));
  }
  if (isHost && v.players > 1) {
    parts.push(h('details', { className: 'assign' }, h('summary', { textContent: 'Assign' }),
      ...v.heroes.map(x => {
        const pick = h('select', { aria: { label: `Seat for ${x.name}` } },
          h('option', { value: '', textContent: 'nobody', selected: x.seat === null }),
          ...Array.from({ length: v.players }, (_, i) => h('option', { value: String(i), textContent: `seat ${i + 1}`, selected: x.seat === i })));
        pick.onchange = () => { if (pick.value) submit({ type: 'claim', hero: x.id, seat: Number(pick.value) }); };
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
    parts.push(h('h2', { textContent: `${c.name} · ${c.initiative}` }),
      cls?.card ? h('ul', { className: 'card-lines' }, ...cls.card.lines.map(l => h('li', { textContent: l }))) : null,
      h('div', { className: 'standees' }, ...standees.map(f => button(`${f.elite ? '★ ' : ''}${f.label} · ${f.hp}/${f.maxHp}`, () => { ui.actor = f.id; ui.inspect = f.id; show(v); }, {
        className: ui.actor === f.id ? 'chosen' : '', aria: { label: `Act with ${f.label}` } }))),
      button(`End ${c.name} turn`, () => { ui.actor = undefined; submit({ type: 'end-turn' }); }, { className: 'primary' }));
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
      parts.push(h('p', { className: 'help', textContent: x.used.length === 2 ? 'Both halves played. Resolve them on the board, then end your turn.'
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

function showTray(v: PlayView) {
  const tray = $('#tray');
  const x = me(v);
  if (!x || x.exhausted || v.result) { tray.replaceChildren(); return; }
  if (v.phase === 'select') {
    const hand = x.hand ?? [];
    if (x.ready && x.plan) {
      const plan = x.plan;
      tray.replaceChildren(h('div', { className: 'tray-bar' },
        h('span', { textContent: 'rest' in plan ? 'Long resting (initiative 99).' : `Ready · leading with ${plan.cards.find(c => c.id === plan.lead)?.name}.` }),
        button('Change cards', () => submit({ type: 'plan', plan: null }))),
      ...('cards' in plan ? plan.cards.map(c => faceEl(c, { picked: true, lead: c.id === plan.lead })) : []));
      return;
    }
    ui.picked = ui.picked.filter(id => hand.some(c => c.id === id));
    if (ui.lead !== null && !ui.picked.includes(ui.lead)) ui.lead = ui.picked[0] ?? null;
    const lead = hand.find(c => c.id === ui.lead);
    const bar = h('div', { className: 'tray-bar' },
      h('span', { textContent: ui.picked.length < 2 ? `Pick 2 cards (${ui.picked.length}/2).` : `Lead: ${lead?.name} (${lead?.initiative}).` }),
      button(`Ready${lead && ui.picked.length === 2 ? ` · initiative ${lead.initiative}` : ''}`, () => {
        submit({ type: 'plan', plan: { cards: [ui.picked[0], ui.picked[1]], lead: ui.lead ?? ui.picked[0] } });
      }, { className: 'primary', disabled: ui.picked.length !== 2 }),
      x.counts.discard >= 2 ? button('Long rest', () => submit({ type: 'plan', plan: { rest: true } })) : null,
      x.counts.discard >= 2 && !x.shortRest ? button('Short rest', () => submit({ type: 'short-rest' })) : null,
      x.shortRest && !x.shortRest.redrawn ? button(`Keep ${x.shortRest.lost.name}: take 1 damage, lose another`, () => submit({ type: 'short-rest', redraw: true })) : null);
    tray.replaceChildren(bar, ...hand.map(c => faceEl(c, {
      picked: ui.picked.includes(c.id), lead: ui.lead === c.id,
      pick: () => {
        if (!ui.picked.includes(c.id)) { ui.picked = [...ui.picked, c.id].slice(-2); if (ui.lead === null || !ui.picked.includes(ui.lead)) ui.lead = c.id; }
        else if (ui.lead !== c.id) ui.lead = c.id;
        else { ui.picked = ui.picked.filter(id => id !== c.id); ui.lead = ui.picked[0] ?? null; }
        showTray(v);
      },
    })));
    return;
  }
  const plan = x.plan;
  if (!plan || 'rest' in plan) { tray.replaceChildren(h('div', { className: 'tray-bar' }, h('span', { textContent: plan ? 'Long resting this round.' : '' }))); return; }
  const mine = myTurn(v);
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
  tray.replaceChildren(h('div', { className: 'tray-bar' }, h('span', { textContent: mine ? 'Your turn.' : `Your cards (init ${plan.cards.find(c => c.id === plan.lead)?.initiative}).` }), basics,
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

// ---- board input ---------------------------------------------------------------

scene.onPick = (pick: Pick) => {
  const v = view;
  if (!v) return;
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
