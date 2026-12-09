// Party page: character sheets and campaign state between scenarios.
import type { ImportedCard, ImportedPerk } from '../import/digital';
import { invitation, roomCode } from '../multiplayer';
import { showLog } from '../game-log';
import { buildRules, fetchImport, type CampaignRules, type ImportFiles } from './data';
import {
  XP_FOR_LEVEL, cardLevel, deckSummary, equipProblems, handProblems, levelUpChoices, maxHp, nextLevelXp,
  prosperityLevel, sellPrice, smallItemSlots,
} from './rules';
import {
  activeRevisions, seedFromImport, type CampaignAction, type CampaignJournal, type CampaignState, type Member,
} from './state';
import { exportFile, hostCampaign, importFile, joinCampaign, loadJournal, type CampaignView } from './store';
import {
  HERBS, MATERIALS, RESOURCES, craftable, enhancementCost, eventText, newOutpost, prosperityFor, season, stickerLabel, stickersFor, title,
} from './outpost';
import { heroCrestSvg } from '../ui/crests';
import { campaignSheet, characterProgress, recruitableClasses, type Ctx } from './progress-page';
import { inSupply, prosperityLevelOf, randomItemPool, randomScenarioPool, startingGold, tracksClasses, treasureText } from './progress';
import { clearPlayResult, loadPlayResult, type PlayResult } from './handoff';
import { currentEdition } from '../edition';
import { formatAbilityRow } from '../ui-tokens';
import '../style.css';
import './party.css';

const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector<E>(s)!;
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}
function crestEl(classId: string, className: string) {
  const el = h('span', { class: className });
  el.innerHTML = heroCrestSvg(classId);
  return el;
}

const status = $('#party-status');
const sheet = $('#sheet');
const layout = new URLSearchParams(location.search).get('layout') === 'b' ? 'b' : 'a';
document.body.dataset.layout = layout;
const route = new URLSearchParams(location.hash.slice(1));
const hosting = route.get('host');
const joining = route.get('join');

let rules: CampaignRules;
let files: ImportFiles;
let view: CampaignView | null = null;
let submit: (action: CampaignAction) => void = () => {};
let host: ReturnType<typeof hostCampaign> | undefined;
let hostIdentity: string | undefined;
let selected = sessionStorage.getItem('libregloom-party-selected') ?? '';
/** Hand being edited, per member; dropped once saved or on switching members. */
const drafts = new Map<string, number[]>();

const ctx = (): Ctx => ({ h, submit: a => submit(a), rules, state: state(), say });
const say = (text: string, error = false) => { status.textContent = text; status.classList.toggle('error', error); };
const state = () => view!.history[view!.history.length - 1].state;
const revision = () => view!.history.length - 1;
const member = () => state().members.find(m => m.id === selected) ?? state().members.find(m => m.active) ?? state().members[0];

async function start() {
  try {
    files = await fetchImport();
    rules = buildRules(files);
  } catch (error) {
    say((error as Error).message, true);
    return;
  }
  const render = (next: CampaignView | null, message?: string) => {
    view = next;
    if (message) say(message, !next);
    if (next) paint(next.error);
  };
  if (joining) {
    try {
      const guest = joinCampaign(joining, rules, render);
      submit = guest.submit;
      say('Joining the host’s campaign…');
      window.addEventListener('pagehide', () => guest.close(), { once: true });
    } catch (error) { say((error as Error).message, true); }
    return;
  }
  let journal = loadJournal();
  if (!journal) {
    if (!files.party) { say('No campaign save in the import. Import a campaign file instead.', true); }
    const base = files.party ? seedFromImport(files.party, files.campaign, files.importedAt) : emptyState();
    journal = { base, commands: [] };
  }
  try {
    host = hostCampaign(journal, rules, render);
  } catch (error) {
    say(`The saved campaign no longer replays (${(error as Error).message}). Export it, then start over.`, true);
    return;
  }
  submit = host.submit;
  if (hosting) {
    ($('#file-panel') as HTMLDetailsElement).open = true;
    host.share(hosting, identity => { hostIdentity = identity; paint(); });
    window.addEventListener('pagehide', () => host?.close(), { once: true });
  }
}

function emptyState(): CampaignState {
  return {
    format: 'libregloom-campaign', version: 1, name: 'New campaign', prosperityXp: 0, reputation: 0, donations: 0, partyGold: 0,
    // A new campaign opens its first scenario (scenario 0 where the box has one).
    scenarios: rules?.scenarios.has('0') ? { 0: 'available' } : rules?.scenarios.has('1') ? { 1: 'available' } : {},
    achievements: [], members: [], source: { kind: 'empty', campaign: '' }, notes: '',
    ...(rules && tracksClasses(rules) ? { unlockedClasses: [] } : {}),
  };
}

// ---- painting ----------------------------------------------------------------

function paint(error?: string) {
  if (!view) return;
  const s = state();
  $('#campaign-name').textContent = s.name;
  const level = rules.ruleset === 'gh' ? prosperityLevel(s.prosperityXp) : prosperityLevelOf(s, rules.ruleset);
  $('#campaign-summary').replaceChildren(
    h('span', {}, `Prosperity ${level} `, h('small', {}, `(${s.prosperityXp} ✓)`)), ' · ',
    rules.ruleset === 'gh2e' ? h('span', {}, Object.entries(s.factions ?? {}).map(([f, v]) => `${rules.progress?.labels.factions[f] ?? f} ${v}`).join(' · ') || 'Factions 0')
      : h('span', {}, `Reputation ${s.reputation > 0 ? '+' : ''}${s.reputation}`),
    h('span', { class: 'achievements' }, s.achievements.length ? ` · ${s.achievements.map(a => a.name).join(', ')}` : ''),
  );
  if (error) say(error, true);
  else if (view.seat) say(`Seat ${view.seat + 1} · revision ${revision()}`);
  else say(`Saved in this browser · revision ${revision()}`);
  paintMembers(s);
  paintScenarios(s);
  paintOutpost(s);
  paintProgress();
  paintPendingResult();
  paintLog();
  paintShare();
  paintSheet();
}

function paintMembers(s: CampaignState) {
  const nav = $('#members');
  const active = s.members.filter(m => m.active && !m.retired);
  const bench = s.members.filter(m => !m.active && !m.retired);
  const retired = s.members.filter(m => m.retired);
  const current = member();

  const tabFor = (m: Member) => {
    const ready = nextLevelXp(m.level) !== null && m.xp >= nextLevelXp(m.level)!;
    return h('button', {
      type: 'button',
      class: 'roster-tab member',
      'aria-pressed': String(m.id === current?.id),
      onclick: () => { selected = m.id; sessionStorage.setItem('libregloom-party-selected', m.id); paint(); },
    },
      crestEl(m.classId, 'roster-avatar'),
      h('span', { class: 'roster-info' },
        h('strong', {}, m.name),
        h('span', {}, `${rules.className(m.classId)} ${m.level}`),
      ),
      ready ? h('em', { class: 'badge' }, 'Level up') : null,
    );
  };

  const parts: Child[] = [];
  if (active.length) {
    parts.push(h('div', { class: 'member-group' }, h('h2', {}, 'Party'), ...active.map(tabFor)));
  }
  if (bench.length) {
    parts.push(h('details', { class: 'bench-dropdown' },
      h('summary', {}, `Bench (${bench.length})`),
      h('div', { class: 'bench-pop' }, ...bench.map(tabFor))));
  }
  if (retired.length) {
    parts.push(h('details', { class: 'bench-dropdown' },
      h('summary', {}, `Retired (${retired.length})`),
      h('div', { class: 'bench-pop' }, ...retired.map(tabFor))));
  }
  parts.push(recruitForm());
  nav.replaceChildren(...parts.filter((c): c is Node => Boolean(c)));
}

/** Starts a new level-1 character of any class in the import. */
function recruitForm() {
  const st = state();
  const name = h('input', { name: 'recruit-name', placeholder: 'Name', 'aria-label': 'New character name', maxlength: '40' }) as HTMLInputElement;
  const player = h('input', { name: 'recruit-player', placeholder: 'Player', 'aria-label': 'Player name', maxlength: '40', size: '10' }) as HTMLInputElement;
  // Only unlocked classes without a character in the party (rulebook p. 56).
  const classes = recruitableClasses(st, rules);
  const cls = h('select', { name: 'recruit-class', 'aria-label': 'Class' }, ...classes.map(c => h('option', { value: c.id }, c.name))) as HTMLSelectElement;
  const gold = h('input', { name: 'recruit-gold', type: 'number', min: '0', value: String(rules.progress ? startingGold(st, rules.ruleset) : 0), 'aria-label': 'Starting gold', style: 'width:5em' }) as HTMLInputElement;
  return h('details', { class: 'bench-dropdown recruit' },
    h('summary', {}, 'New character'),
    h('form', { class: 'bench-pop', onsubmit: (e: Event) => {
      e.preventDefault();
      submit({ type: 'recruit', name: name.value, classId: cls.value, gold: Number(gold.value) || 0, ...(player.value.trim() ? { player: player.value.trim() } : {}) });
    } }, name, player, cls, h('label', {}, 'Gold ', gold), h('button', { type: 'submit', disabled: !classes.length }, 'Recruit'),
    rules.progress ? h('small', { class: 'muted' }, 'Draw a personal quest on the new sheet. A player gains a perk mark per character they have retired.') : null));
}

function paintScenarios(s: CampaignState) {
  const list = $('#scenario-list');
  const available = Object.entries(s.scenarios).filter(([, st]) => st === 'available').map(([id]) => id)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!available.length) { list.replaceChildren(h('p', { class: 'muted' }, 'No scenario is open. Record an outcome to unlock one.')); return; }
  list.replaceChildren(h('ul', {}, ...available.map(id => h('li', {},
    h('span', {}, rules.scenarioTitle(id) ?? id),
    h('div', { class: 'scen-links' },
      h('a', { href: `./campaign.html?scenario=${encodeURIComponent(id)}` }, 'View'),
      h('a', { href: `./play.html?scenario=${encodeURIComponent(id)}`, class: 'play' }, 'Play'),
    ),
  ))));
}

function paintProgress() {
  const panel = $('#progress-panel');
  const parts = campaignSheet(ctx());
  panel.hidden = !parts.length;
  panel.replaceChildren(...parts);
}

function paintLog() {
  const active = activeRevisions(view!.history);
  showLog($<HTMLOListElement>('#campaign-log'), view!.history.map((r, i) => ({ revision: i, text: r.event, active: active.has(i) })), revision(),
    view!.seat === 0 ? to => { if (confirm(`Restore the campaign to revision ${to}? Later entries stay in the log.`)) submit({ type: 'rollback', to }); } : undefined);
}

function paintShare() {
  const box = $('#share');
  if (joining) { box.replaceChildren(h('p', { class: 'muted' }, 'You are a seat at someone else’s campaign. Their browser keeps the state.')); return; }
  if (!hosting) {
    const go = (online: boolean) => { location.hash = 'host=' + roomCode(online); location.reload(); };
    box.replaceChildren(h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => go(false) }, 'Share with seats on this computer'),
      h('button', { type: 'button', onclick: () => go(true) }, 'Share online')));
    return;
  }
  const online = hosting.split('.').length === 4;
  if (online && !hostIdentity) { box.replaceChildren(h('p', { class: 'muted' }, 'Preparing private seat invitations…')); return; }
  box.replaceChildren(...([1, 2] as const).map(seat => {
    const href = `${location.pathname}?edition=${currentEdition()}#join=${invitation(hosting, seat, hostIdentity)}`;
    return h('div', { class: 'row' },
      h('a', { href, target: '_blank', rel: 'noopener' }, `Open seat ${seat + 1}`),
      h('button', { type: 'button', onclick: () => void navigator.clipboard.writeText(new URL(href, location.href).href).then(() => say(`Seat ${seat + 1} invite copied.`)) }, 'Copy invite'));
  }));
}

function paintSheet() {
  const m = member();
  if (!m) { sheet.replaceChildren(h('p', { class: 'muted' }, 'No characters yet.')); return; }
  const cls = rules.classes.get(m.classId);
  const next = nextLevelXp(m.level);
  const canLevel = next !== null && (m.xp >= next || ((rules.ruleset === 'gh2e' || rules.ruleset === 'fh') && !m.retired && m.level < Math.ceil(prosperityLevelOf(state(), rules.ruleset) / 2)));
  const deck = rules.deckFor(m.classId, m.perks);
  const prev = XP_FOR_LEVEL[m.level] ?? 0;
  sheet.replaceChildren(
    h('header', { class: 'hud-panel sheet-head' },
      h('div', { class: 'hero-id-cluster' },
        crestEl(m.classId, 'hero-portrait-frame'),
        h('div', { class: 'hero-title-group' },
          h('p', { class: 'eyebrow' }, `${rules.className(m.classId)} · ${m.active ? 'in the party' : m.retired ? 'retired' : 'on the bench'}`),
          h('h2', { id: 'sheet-name' }, m.name)),
      ),
      h('dl', { class: 'stats' },
        stat('Level', String(m.level)),
        stat('XP', next === null ? `${m.xp}` : `${m.xp} / ${next}`, next === null ? null
          : h('progress', { max: String(next - prev), value: String(Math.max(0, Math.min(next - prev, m.xp - prev))), 'aria-label': 'XP to next level' })),
        stat('HP', String(cls ? maxHp(cls, m.level) : '?')),
        stat('Gold', String(m.gold)),
        stat('Checks', `${m.checks} / 3`),
        stat('Perks', String(m.perkPoints))),
      h('div', { class: 'head-actions' },
        h('button', { type: 'button', id: 'level-up', class: canLevel ? 'primary' : '', disabled: !canLevel,
          title: canLevel ? '' : next === null ? 'Level 9 is the top.' : `Needs ${next} XP.`, onclick: () => openLevelUp(m) },
        canLevel ? `Level up to ${m.level + 1}…` : next === null ? 'Max level' : `Level ${m.level + 1} at ${next} XP`))),
    handSection(m),
    h('div', { class: 'split' }, perkSection(m, deck), itemSection(m)),
    ...[rules.outpost?.buildings.length ? h('div', { class: 'split' }, resourceSection(m), craftSection(m)) : null, enhanceSection(m)].filter((c): c is HTMLElement => c !== null),
    ...[characterProgress(ctx(), m)].filter((c): c is HTMLElement => c !== null),
    overrideSection(m),
  );
}

// ---- outpost (Frosthaven) ------------------------------------------------------

const pm = (label: string, act: (d: number) => void, aria: string) => h('span', { class: 'pm' },
  h('button', { type: 'button', class: 'quiet', 'aria-label': `${aria} −1`, onclick: () => act(-1) }, '−'), label,
  h('button', { type: 'button', class: 'quiet', 'aria-label': `${aria} +1`, onclick: () => act(1) }, '+'));

function paintOutpost(s: CampaignState) {
  const panel = $('#outpost-panel');
  const data = rules.outpost;
  if (!data || !data.buildings.length) { panel.hidden = true; return; }
  panel.hidden = false;
  const o = s.outpost ?? newOutpost(data);
  const prosperity = prosperityFor(rules.ruleset, s.prosperityXp);
  const stat = (field: 'morale' | 'soldiers' | 'inspiration' | 'defense') =>
    pm(` ${title(field)} ${o[field]} `, d => submit({ type: 'outpost', field, delta: d }), title(field));
  const supply = h('div', { class: 'supply' }, ...RESOURCES.map(k => pm(` ${k} ${o.supply[k] ?? 0} `, d => submit({ type: 'resources', delta: { [k]: d } }), `Supply ${k}`)));
  const buildingRows = data.buildings.map(b => {
    const have = o.buildings[b.name];
    const level = have?.level ?? 0;
    const cost = level === 0 ? b.costs : b.upgrades?.[level - 1];
    // effectNormal lists each level's label, such as "%data.buildings.inn.1%".
    const ref = b.effectNormal?.[Math.max(0, level - 1)]?.match(/%data\.buildings\.([^.%]+)\.([^%]+)%/);
    const label = ref ? (data.labels.buildings[ref[1]] as Record<string, string> | undefined)?.[ref[2]] : undefined;
    const effect = label?.replace(/<[^>]+>/g, ' ').replace(/%[^%]+%/g, '…') ?? '';
    const costText = cost ? Object.entries(cost).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ') : '';
    const locked = level === 0 && !b.prosperityUnlock && !(o.unlocked ?? []).includes(b.name);
    const blocked = !cost || locked || (cost.prosperity ?? 0) > prosperity || (b.requires && !o.buildings[b.requires]?.level);
    return h('li', { title: effect },
      h('strong', {}, title(b.name)), ` ${level ? `level ${level}${have?.wrecked ? ' (wrecked)' : ''}` : 'not built'} `,
      locked ? h('button', { type: 'button', class: 'quiet', title: 'The story unlocks this building', onclick: () => submit({ type: 'unlock-building', building: b.name }) }, 'Unlock') : null,
      cost ? h('button', { type: 'button', disabled: Boolean(blocked), title: costText, onclick: () => submit({ type: 'build', building: b.name }) }, `${level ? 'Upgrade' : 'Build'} (${costText})`) : null,
      level ? h('button', { type: 'button', class: 'quiet', onclick: () => submit({ type: 'wreck', building: b.name, wrecked: !have!.wrecked }) }, have!.wrecked ? 'Rebuild' : 'Wreck') : null,
      effect ? h('small', { class: 'muted' }, ` ${effect}`) : null);
  });
  // Events: draw one at random from a deck, read it, pick an option and outcome.
  const decks = Object.keys(o.decks);
  const deckPick = h('select', { 'aria-label': 'Event deck' }, ...decks.map(d => h('option', { value: d }, `${title(d)} (${o.decks[d].length})`))) as HTMLSelectElement;
  const preferred = decks.find(d => d.startsWith(season(Math.max(1, o.week)))) ?? decks[0];
  if (preferred) deckPick.value = preferred;
  const eventBox = h('div', { class: 'event-box' });
  const draw = () => {
    const deck = o.decks[deckPick.value] ?? [];
    if (!deck.length) { eventBox.replaceChildren(h('p', { class: 'muted' }, 'That deck is empty.')); return; }
    const card = data.events.find(e => e.cardId === deck[Math.floor(Math.random() * deck.length)]);
    if (!card) return;
    eventBox.replaceChildren(
      h('h4', {}, `Event ${card.cardId}`), h('p', {}, eventText(data, card.narrative)),
      ...(card.options ?? []).map(opt => h('div', { class: 'event-option' },
        h('p', {}, h('strong', {}, `${opt.label}: `), eventText(data, opt.narrative)),
        ...(opt.outcomes ?? []).map((out, i) => h('div', { class: 'event-outcome' },
          h('p', {}, out.condition && out.condition.type !== 'otherwise' ? `If ${out.condition.type} ${(out.condition.values ?? []).join(', ')}: ` : '', eventText(data, out.narrative)),
          h('button', { type: 'button', onclick: () => { submit({ type: 'event', deck: deckPick.value, card: card.cardId, option: opt.label, outcome: i }); eventBox.replaceChildren(); } }, `Resolve ${opt.label}${(opt.outcomes ?? []).length > 1 ? ` · outcome ${i + 1}` : ''}`))))));
  };
  panel.replaceChildren(
    h('h2', {}, 'Outpost'),
    h('p', {}, `Week ${o.week} · ${season(Math.max(1, o.week))} · prosperity ${prosperity} · party gold ${s.partyGold} `,
      h('button', { type: 'button', onclick: () => submit({ type: 'advance-week' }) }, 'Next week')),
    h('p', {}, stat('morale'), stat('soldiers'), stat('inspiration'), stat('defense')),
    h('p', {}, 'Give gold to the party: ', ...s.members.filter(x => x.active && !x.retired).map(x =>
      pm(` ${x.name} (${x.gold}) `, d => submit({ type: 'party-gold', member: x.id, amount: d * 5 }), `${x.name} gold to party`))),
    h('h3', {}, 'Frosthaven supply'), supply,
    h('details', {}, h('summary', {}, 'Buildings'), h('ul', { class: 'buildings' }, ...buildingRows)),
    h('details', {}, h('summary', {}, 'Events'), h('p', {}, deckPick, h('button', { type: 'button', onclick: draw }, 'Draw an event')), eventBox),
  );
}

function resourceSection(m: Member) {
  return h('section', { class: 'resources' },
    h('h3', {}, 'Resources'),
    h('p', { class: 'muted' }, 'Materials and herbs this character carries. Loot from a scenario goes here.'),
    ...[MATERIALS, HERBS].map(group => h('p', {}, ...group.map(k => pm(` ${k} ${m.resources?.[k] ?? 0} `, d => submit({ type: 'resources', member: m.id, delta: { [k]: d } }), `${m.name} ${k}`)))));
}

function craftSection(m: Member) {
  const list = craftable(state(), m, rules).filter(x => !m.items.includes(x.item.id));
  const ready = list.filter(x => !x.missing.length);
  const pick = h('select', { 'aria-label': 'Item to craft or brew' }, ...ready.map(x => h('option', { value: x.item.id },
    `${x.item.name} (${Object.entries(x.item.resources ?? {}).map(([k, v]) => `${v} ${k}`).join(', ')})`))) as HTMLSelectElement;
  return h('section', { class: 'craft' },
    h('h3', {}, 'Craft and brew'),
    ready.length ? h('p', {}, pick, h('button', { type: 'button', onclick: () => submit({ type: 'craft', member: m.id, item: pick.value }) }, 'Craft')) : h('p', { class: 'muted' }, 'Nothing craftable with these resources and buildings.'),
    h('p', { class: 'muted' }, `${list.length - ready.length} more need resources or buildings.`));
}

function enhanceSection(m: Member) {
  const fh = rules.ruleset !== 'gh';
  const cards = m.ownedCards.map(id => rules.cards.get(id)).filter((c): c is ImportedCard => Boolean(c?.top.slots?.length || c?.bottom.slots?.length));
  if (!cards.length) return null;
  const o = state().outpost ?? newOutpost(rules.outpost);
  const options = cards.flatMap(c => (['top', 'bottom'] as const).flatMap(half => (c[half].slots ?? [])
    .filter(slot => !(m.enhancements ?? []).some(e => e.card === c.id && e.half === half && e.slot === slot.path))
    .flatMap(slot => stickersFor(slot, rules.ruleset).map(sticker => {
      const cost = enhancementCost({ ruleset: rules.ruleset, slot, sticker, cardLevel: typeof c.level === 'number' ? c.level : 1, lost: c[half].lost,
        persistent: c[half].active === 'Persistent', previous: (m.enhancements ?? []).filter(e => e.card === c.id && e.half === half).length,
        enhancerLevel: rules.ruleset === 'fh' ? o.buildings.enhancer?.level ?? 0 : 0 });
      return { c, half, slot, sticker, cost };
    })))).filter(x => x.cost > 0);
  const pick = h('select', { 'aria-label': 'Enhancement' }, ...options.map((x, i) => h('option', { value: String(i) },
    `${x.c.name} ${x.half} · ${x.slot.action.replace(':', ' ')} · ${stickerLabel(x.sticker)} · ${x.cost} gold`))) as HTMLSelectElement;
  return h('section', { class: 'enhance' },
    h('h3', {}, 'Enhancements'),
    ...(m.enhancements ?? []).map(e => h('p', { class: 'muted' }, `${rules.cards.get(e.card)?.name} ${e.half}: ${stickerLabel(e.sticker)}`)),
    options.length ? h('p', {}, pick, h('button', { type: 'button', onclick: () => { const x = options[Number(pick.value)]; submit({ type: 'enhance', member: m.id, card: x.c.id, half: x.half, slot: x.slot.path, sticker: x.sticker }); } }, 'Enhance'))
      : h('p', { class: 'muted' }, 'No enhancement slots left.'),
    h('p', { class: 'muted' }, fh ? 'Costs follow the Frosthaven / Second Edition table (the enhancer building lowers them).' : 'Costs follow the first-edition table; prosperity limits how many cards can be enhanced.'));
}

const stat = (label: string, value: string, extra?: Child) => h('div', {}, h('dt', {}, label), h('dd', {}, value, extra ?? null));

function cardFace(card: ImportedCard, opts: { chosen?: boolean; onclick?: () => void; disabled?: boolean; radio?: string } = {}) {
  const half = (rows: string[], lost: boolean, label: string, tag: string) => h('div', { class: `half${lost ? ' lost' : ''}`, 'aria-label': label },
    h('div', { class: 'half-head' },
      h('span', { class: 'half-tag' }, tag),
      lost ? h('span', { class: 'lost-mark' }, 'Lost') : null,
    ),
    ...rows.map(r => h('p', {}, ...formatAbilityRow(r))));
  const body = [
    h('header', {}, h('strong', {}, card.name), h('span', { class: 'meta' }, `L${card.level} · ${card.initiative}`)),
    h('div', { class: 'card-halves' },
      half(card.top.rows, card.top.lost, 'Top action', 'Top'),
      half(card.bottom.rows, card.bottom.lost, 'Bottom action', 'Bottom'),
    ),
  ];
  if (opts.radio) {
    return h('label', { class: 'card pickable' }, h('input', { type: 'radio', name: opts.radio, value: String(card.id), class: 'visually-hidden' }), ...body);
  }
  return h('button', {
    type: 'button', class: 'card', 'data-card': String(card.id), 'aria-pressed': String(!!opts.chosen),
    disabled: opts.disabled, onclick: opts.onclick,
  }, ...body);
}

function handSection(m: Member) {
  const cls = rules.classes.get(m.classId);
  const size = cls?.handSize ?? 0;
  const draft = drafts.get(m.id) ?? m.hand;
  const owned = m.ownedCards.map(id => rules.cards.get(id)).filter((c): c is ImportedCard => !!c)
    .sort((a, b) => cardLevel(a) - cardLevel(b) || String(a.level).localeCompare(String(b.level)) || a.initiative - b.initiative);
  const problems = handProblems(draft, m.ownedCards, rules.cards, size, m.level);
  const dirty = draft.join() !== m.hand.join();
  const toggle = (id: number) => {
    const now = drafts.get(m.id) ?? [...m.hand];
    drafts.set(m.id, now.includes(id) ? now.filter(x => x !== id) : [...now, id]);
    paintSheet();
  };
  return h('section', { class: 'hud-panel hand', 'aria-labelledby': 'hand-heading' },
    h('div', { class: 'section-head' },
      h('div', { class: 'panel-title-wrap' },
        h('div', {},
          h('div', { class: 'panel-eyebrow' }, 'Active Ability Loadout'),
          h('h3', { id: 'hand-heading' }, 'Deck & Hand Builder'),
        ),
        h('p', { class: `count${draft.length === size ? ' ok' : ''}`, id: 'hand-count' }, `${draft.length} / ${size} in hand`),
      ),
      h('div', { class: 'section-actions' },
        dirty && problems.length ? h('p', { class: 'warn' }, problems[0]) : null,
        dirty ? h('button', { type: 'button', onclick: () => { drafts.delete(m.id); paintSheet(); } }, 'Discard changes') : null,
        h('button', { type: 'button', id: 'save-hand', class: 'primary', disabled: !dirty || problems.length > 0,
          onclick: () => { drafts.delete(m.id); submit({ type: 'set-hand', member: m.id, cards: draft }); } }, 'Save hand'),
      )),
    h('div', { class: 'cards' }, ...owned.map(card => cardFace(card, {
      chosen: draft.includes(card.id), disabled: cardLevel(card) > m.level, onclick: () => toggle(card.id),
    }))));
}

function perkSection(m: Member, deck: ReturnType<CampaignRules['deckFor']>) {
  const perks = rules.classPerks(m.classId);
  const ticks = Object.values(m.perks).reduce((a, b) => a + b, 0);
  return h('section', { class: 'hud-panel perks', 'aria-labelledby': 'perk-heading' },
    h('div', { class: 'section-head' },
      h('div', { class: 'panel-title-wrap' },
        h('div', {},
          h('div', { class: 'panel-eyebrow' }, 'Character Sheet'),
          h('h3', { id: 'perk-heading' }, 'Perks & Attack Modifier Deck'),
        ),
      ),
      h('p', { class: 'count' }, `${ticks} ticked · ${m.perkPoints} to spend`),
    ),
    h('div', { class: 'perks-mod-split' },
      h('ul', { class: 'perk-list' }, ...perks.map(p => perkRow(m, p))),
      h('div', { class: 'mod-deck-box' },
        h('h4', {}, `Modifier Deck · ${deck.cards.length} cards`),
        deckList(deck.cards),
        deck.problems.length ? h('p', { class: 'warn' }, ...deck.problems) : null,
        deck.ignoreScenarioEffects ? h('p', { class: 'muted' }, 'Ignores negative scenario effects.') : null,
        deck.ignoreItemEffects ? h('p', { class: 'muted' }, 'Ignores negative item effects.') : null,
      ),
    ),
  );
}

function deckList(cards: string[]) {
  return h('ul', { class: 'deck', 'aria-label': 'Attack modifier deck' },
    ...deckSummary(cards, rules.modifiers).map(({ label, count }) => h('li', {}, h('span', { class: 'n' }, `${count}×`), ' ', label)));
}

function perkRow(m: Member, p: ImportedPerk) {
  const ticked = m.perks[p.id] ?? 0;
  const boxes = Array.from({ length: p.available }, (_, i) => h('span', { class: `box${i < ticked ? ' on' : ''}`, 'aria-hidden': 'true' }));
  const canTick = ticked < p.available && m.perkPoints > 0;
  return h('li', { 'data-perk': p.id },
    h('span', { class: 'boxes', 'aria-label': `${ticked} of ${p.available} ticked` }, ...boxes),
    h('span', { class: 'perk-text' }, p.text),
    canTick ? h('button', { type: 'button', class: 'small', onclick: () => submit({ type: 'tick-perk', member: m.id, perk: p.id }) }, 'Tick') : null,
    ticked ? h('button', { type: 'button', class: 'small quiet', title: 'Correction: refunds the perk',
      onclick: () => submit({ type: 'untick-perk', member: m.id, perk: p.id }) }, 'Untick') : null);
}

function itemSection(m: Member) {
  const owned = m.items.map(id => rules.items.get(id)).filter((i): i is NonNullable<typeof i> => !!i);
  const equipped = owned.filter(i => m.equipped.includes(i.id));
  const problems = equipProblems(equipped, m.level);
  const slotName: Record<string, string> = { Head: 'Head', Body: 'Body', Legs: 'Legs', OneHand: 'One hand', TwoHand: 'Two hands', SmallItem: 'Small', QuestItem: 'Quest' };
  const input = h('input', { list: 'item-options', id: 'item-search', placeholder: 'Find an item by name or number', autocomplete: 'off' }) as HTMLInputElement;
  const st = state();
  const options = h('datalist', { id: 'item-options' }, ...[...rules.items.values()].map(i => h('option', { value: `${i.name} (#${i.id})` }, inSupply(st, rules, i.id) ? 'in the shop' : 'not in the shop')));
  const pick = () => {
    const text = input.value.trim();
    const byNumber = text.match(/#?(\d+)\)?$/)?.[1];
    return [...rules.items.values()].find(i => i.id === byNumber) ?? [...rules.items.values()].find(i => i.name.toLowerCase() === text.toLowerCase());
  };
  const act = (type: 'buy' | 'add-item') => {
    const item = pick();
    if (!item) { say('Pick an item from the list.', true); return; }
    submit({ type, member: m.id, item: item.id });
  };
  const goldInput = h('input', { type: 'number', id: 'gold-delta', value: '0', step: '1', 'aria-label': 'Gold change' }) as HTMLInputElement;
  return h('section', { class: 'hud-panel items', 'aria-labelledby': 'item-heading' },
    h('div', { class: 'section-head' },
      h('div', { class: 'panel-title-wrap' },
        h('div', {},
          h('div', { class: 'panel-eyebrow' }, 'Gear Loadout'),
          h('h3', { id: 'item-heading' }, 'Equipped Items'),
        ),
      ),
      h('p', { class: 'count' }, `${equipped.length} equipped · ${smallItemSlots(m.level)} small`),
    ),
    owned.length ? h('table', { class: 'item-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Slot'), h('th', {}, 'Item'), h('th', {}, 'Use'), h('th', {}, 'Eq'), h('th', {}, ''))),
      h('tbody', {}, ...owned.map(i => h('tr', { 'data-item': i.id },
        h('td', {}, h('span', { class: 'slot-badge' }, slotName[i.slot] ?? i.slot)),
        h('td', {}, h('strong', {}, i.name), h('small', { class: 'muted' }, ` #${i.id} · ${i.cost}g`), h('p', {}, ...formatAbilityRow(i.rows.join(' ')))),
        h('td', {}, i.usage),
        h('td', {}, h('input', { type: 'checkbox', checked: m.equipped.includes(i.id), 'aria-label': `Equip ${i.name}`,
          onchange: (e: Event) => submit({ type: 'equip', member: m.id, item: i.id, on: (e.target as HTMLInputElement).checked }) })),
        h('td', { class: 'item-actions' },
          h('button', { type: 'button', class: 'small', onclick: () => submit({ type: 'sell', member: m.id, item: i.id }) }, `Sell ${sellPrice(i)}g`),
          h('button', { type: 'button', class: 'small quiet', title: 'Remove without gold', onclick: () => submit({ type: 'remove-item', member: m.id, item: i.id }) }, 'Remove')))))) : h('p', { class: 'muted' }, 'No items.'),
    problems.length ? h('p', { class: 'warn' }, ...problems) : null,
    h('div', { class: 'row add-item' }, input, options,
      h('button', { type: 'button', onclick: () => act('buy') }, 'Buy'),
      h('button', { type: 'button', class: 'quiet', title: 'Add without paying', onclick: () => act('add-item') }, 'Add')),
    h('div', { class: 'row gold' }, h('label', { for: 'gold-delta' }, 'Gold ±'), goldInput,
      h('button', { type: 'button', onclick: () => { const d = Number(goldInput.value); if (d) submit({ type: 'gold', member: m.id, delta: d }); } }, 'Apply')));
}

function overrideSection(m: Member) {
  const index = state().members.indexOf(m);
  const path = h('input', { id: 'override-path', value: `members/${index}/`, 'aria-label': 'Field path' }) as HTMLInputElement;
  const value = h('input', { id: 'override-value', placeholder: 'JSON value, e.g. 12 or "text"', 'aria-label': 'New value' }) as HTMLInputElement;
  return h('details', { class: 'hud-panel override' },
    h('summary', {}, 'Manual override'),
    h('p', { class: 'muted' }, 'For anything the sheet does not model: set any field of the campaign state. It is logged and can be restored like any other change.'),
    h('div', { class: 'row' }, path, value, h('button', { type: 'button', onclick: () => {
      let parsed: unknown;
      try { parsed = JSON.parse(value.value); } catch { parsed = value.value; }
      submit({ type: 'override', path: path.value, value: parsed });
    } }, 'Set')),
    h('details', {}, h('summary', {}, 'Current fields'), h('pre', {}, JSON.stringify({ ...m, ownedCards: m.ownedCards.length + ' cards' }, null, 1))));
}

// ---- level up -------------------------------------------------------------------

function openLevelUp(m: Member) {
  const dialog = $<HTMLDialogElement>('#level-dialog');
  const level = m.level + 1;
  const cls = rules.classes.get(m.classId)!;
  const choices = levelUpChoices([...rules.cards.values()], m.classId, m.ownedCards, level)
    .sort((a, b) => cardLevel(b) - cardLevel(a) || a.initiative - b.initiative);
  const perks = rules.classPerks(m.classId).filter(p => (m.perks[p.id] ?? 0) < p.available
    && !rules.deckFor(m.classId, { ...m.perks, [p.id]: (m.perks[p.id] ?? 0) + 1 }).problems.length);
  const preview = h('div', { class: 'deck-preview' });
  const confirmButton = h('button', { type: 'submit', class: 'primary', id: 'level-confirm', disabled: true }, `Reach level ${level}`) as HTMLButtonElement;
  const form = h('form', { method: 'dialog' },
    h('h2', { id: 'level-title' }, `${m.name} reaches level ${level}`),
    h('p', {}, `Max HP ${maxHp(cls, m.level)} → ${maxHp(cls, level)}. Add one card of level ${level} or lower, and tick one perk.`),
    h('h3', {}, 'New card'),
    h('div', { class: 'cards choices' }, ...choices.map(c => cardFace(c, { radio: 'card' }))),
    h('h3', {}, 'Perk'),
    h('div', { class: 'perk-pick' },
      h('ul', { class: 'perk-list' }, ...perks.map(p => h('li', {}, h('label', {}, h('input', { type: 'radio', name: 'perk', value: p.id }), ' ', p.text)))),
      preview),
    h('div', { class: 'row end' },
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), confirmButton));
  const update = () => {
    const data = new FormData(form);
    const perk = data.get('perk') as string | null;
    const deck = rules.deckFor(m.classId, perk ? { ...m.perks, [perk]: (m.perks[perk] ?? 0) + 1 } : m.perks);
    preview.replaceChildren(h('h4', {}, perk ? 'Deck with this perk' : 'Current deck'), deckList(deck.cards));
    confirmButton.disabled = !data.get('card') || (!perk && perks.length > 0);
  };
  form.addEventListener('change', update);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(form);
    submit({ type: 'level-up', member: m.id, card: Number(data.get('card')), perk: (data.get('perk') as string | null) ?? null });
    dialog.close();
  });
  dialog.replaceChildren(form);
  update();
  dialog.showModal();
}

// ---- record a scenario --------------------------------------------------------------

/** Treasures the table looted, with random draws made here so the command replays the same. */
function fromTable(result: PlayResult) {
  const st = state();
  const treasures = result.heroes.flatMap(x => (x.campaignId && st.members.some(m => m.id === x.campaignId) ? x.treasures : [])
    .filter(t => /^\d+$/.test(t) && !(st.treasures ?? []).includes(t))
    .map(t => {
      const reward = rules.progress?.treasures[Number(t) - 1] ?? '';
      const any = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
      return {
        treasure: t, member: x.campaignId!,
        ...(/randomScenario/.test(reward) ? { scenario: any(randomScenarioPool(st, rules)) } : {}),
        ...(/randomItem(Design|Blueprint)/.test(reward) ? { item: any(randomItemPool(st, rules, /Blueprint/.test(reward))) } : {}),
      };
    }));
  return treasures.length && rules.progress ? { treasures } : {};
}

/** A table's results waiting to be recorded. */
function paintPendingResult() {
  const result = loadPlayResult(currentEdition());
  const box = $('#pending-result');
  if (!result) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren(
    h('p', {}, h('strong', {}, `${result.success ? 'Won' : 'Lost'}: ${result.title}`), ` — results from the table (${new Date(result.at).toLocaleString()}).`),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', onclick: () => openRecord(result) }, 'Record them'),
      h('button', { type: 'button', class: 'quiet', onclick: () => { if (confirm('Discard the table’s results?')) { clearPlayResult(currentEdition()); paintPendingResult(); } } }, 'Discard')));
}

function openRecord(result: PlayResult | null = null) {
  const dialog = $<HTMLDialogElement>('#record-dialog');
  const s = state();
  const party = s.members.filter(m => m.active && !m.retired);
  const scenarios = [...rules.scenarios].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
  const open = scenarios.filter(([id]) => s.scenarios[id] === 'available');
  const select = h('select', { name: 'scenario', id: 'record-scenario' },
    h('optgroup', { label: 'Open' }, ...open.map(([id, title]) => h('option', { value: id }, title))),
    h('optgroup', { label: 'Every scenario' }, ...scenarios.filter(([id]) => s.scenarios[id] !== 'available').map(([id, title]) => h('option', { value: id }, `${title}${s.scenarios[id] === 'completed' ? ' ✓' : ''}`))));
  const num = (name: string, label: string, value = 0) => h('label', {}, label, h('input', { type: 'number', name, value: String(value), step: '1', min: name.includes('.') ? '0' : undefined }));
  const unlockList = h('datalist', { id: 'unlock-options' }, ...scenarios.map(([id, title]) => h('option', { value: title, 'data-id': id })));
  const unlock = h('input', { name: 'unlock', list: 'unlock-options', placeholder: 'Scenario names, comma separated', autocomplete: 'off' });
  // The scenario's rewards and unlocks from the import, shown and prefilled for the chosen scenario.
  const rewardNote = h('small', { class: 'muted' });
  const endings = h('div', {});
  const showRewards = () => {
    // Conclusion sections that end this scenario; with several, the table ticks the one it reached.
    const ends = [...(rules.progress?.sections.values() ?? [])].filter(x => x.conclusion && x.parent === select.value);
    const items = (rules.progress?.scenarioRewards.get(select.value)?.rewards?.items ?? []) as string[];
    endings.replaceChildren(
      ...ends.map(x => h('label', { class: 'inline-check' }, h('input', { type: 'checkbox', name: 'conclusion', value: x.index, checked: ends.length === 1 }), ` Read conclusion ${x.index}${x.title ? ` (${x.title})` : ''}`)),
      items.length && party.length ? h('label', {}, 'Reward items go to ', h('select', { name: 'itemsTo' }, ...party.map(m => h('option', { value: m.id }, m.name)))) : '');
    const info = rules.progress?.scenarioRewards.get(select.value);
    const r = info?.rewards ?? {};
    rewardNote.textContent = Object.keys(r).filter(k => !['hints', 'valueMapping', 'ignoredBonus'].includes(k)).map(k => `${k} ${typeof r[k] === 'object' ? JSON.stringify(r[k]).replace(/["{}[\]]/g, '') : r[k]}`).join('; ') || 'none listed';
    (unlock as HTMLInputElement).value = (info?.unlocks ?? []).map(id => rules.scenarioTitle(id) ?? id).join(', ');
  };
  select.addEventListener('change', showRewards);
  // Battle goals kept for this scenario: ticking one fills in its checkmarks.
  const goalBoxes = h('div', { class: 'row' }, ...party.filter(m => m.battleGoal).map(m => {
    const goal = rules.progress?.battleGoals.find(g => g.cardId === m.battleGoal);
    const name = rules.progress?.labels.battleGoals[m.battleGoal!]?.name ?? 'battle goal';
    return h('label', { class: 'inline-check' }, h('input', { type: 'checkbox', onchange: (e: Event) => {
      const box = form.querySelector<HTMLInputElement>(`input[name="${m.id}.checks"]`);
      if (box) box.value = String((Number(box.value) || 0) + ((e.target as HTMLInputElement).checked ? 1 : -1) * (goal?.checks ?? 1));
    } }), ` ${m.name} achieved “${name}”`);
  }));
  const form = h('form', { method: 'dialog' },
    h('h2', { id: 'record-title' }, 'Record a scenario outcome'),
    h('label', {}, 'Scenario', select),
    h('fieldset', { class: 'row' }, h('legend', {}, 'Result'),
      h('label', {}, h('input', { type: 'radio', name: 'success', value: '1', checked: true }), ' Won'),
      h('label', {}, h('input', { type: 'radio', name: 'success', value: '0' }), ' Lost')),
    h('table', { class: 'rewards' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'XP'), h('th', {}, 'Gold'), h('th', {}, 'Battle-goal ✓'))),
      h('tbody', {}, ...party.map(m => h('tr', {}, h('th', {}, m.name),
        ...(['xp', 'gold', 'checks'] as const).map(k => h('td', {}, h('input', { type: 'number', min: '0', step: '1', value: '0', name: `${m.id}.${k}`, 'aria-label': `${m.name} ${k}` }))))))),
    h('p', { class: 'muted' }, 'Enter totals from the table: XP from cards plus the success bonus (4 + 2 × scenario level), and gold from looted coins.'),
    rules.progress ? h('label', { class: 'inline-check' }, h('input', { type: 'checkbox', name: 'apply', checked: true }), ' Apply the scenario’s own rewards on a win: ', rewardNote) : null,
    endings,
    goalBoxes,
    h('label', {}, 'Unlocked scenarios', unlock, unlockList),
    h('div', { class: 'row' }, num('prosperity', 'Prosperity ±'), rules.ruleset === 'gh' ? num('reputation', 'Reputation ±') : null),
    h('div', { class: 'row end' }, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), h('button', { type: 'submit', class: 'primary', id: 'record-confirm' }, 'Record')));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(form);
    const byTitle = new Map(scenarios.map(([id, title]) => [title.toLowerCase(), id]));
    const unlockIds = String(data.get('unlock') ?? '').split(',').map(x => x.trim()).filter(Boolean)
      .map(x => byTitle.get(x.toLowerCase()) ?? (rules.scenarios.has(x) ? x : `?${x}`));
    const unknown = unlockIds.filter(x => x.startsWith('?'));
    if (unknown.length) { say(`Unknown scenario: ${unknown[0].slice(1)}`, true); return; }
    const results = Object.fromEntries(party.map(m => [m.id, {
      xp: Number(data.get(`${m.id}.xp`)) || 0, gold: Number(data.get(`${m.id}.gold`)) || 0, checks: Number(data.get(`${m.id}.checks`)) || 0,
      ...(result?.heroes.find(x => x.campaignId === m.id)?.resources ? { resources: result.heroes.find(x => x.campaignId === m.id)!.resources } : {}),
    }]));
    submit({ type: 'record-scenario', scenario: String(data.get('scenario')), success: data.get('success') === '1', results,
      unlock: unlockIds, prosperity: Number(data.get('prosperity')) || 0, reputation: Number(data.get('reputation')) || 0,
      ...(rules.progress && data.get('apply') ? { applyRewards: true, ...(data.get('itemsTo') ? { itemsTo: String(data.get('itemsTo')) } : {}) } : {}),
      ...(data.getAll('conclusion').length ? { conclusions: data.getAll('conclusion').map(String) } : {}),
      ...(result ? fromTable(result) : {}) });
    if (result) { clearPlayResult(currentEdition()); paint(); }
    dialog.close();
  });
  dialog.replaceChildren(form);
  if (result && rules.scenarios.has(result.scenario)) select.value = result.scenario;
  if (rules.progress) showRewards();
  if (result) {
    // Prefill from the table: each character's XP (with the success bonus) and gold, and the treasures they opened.
    form.querySelector<HTMLInputElement>(`input[name="success"][value="${result.success ? '1' : '0'}"]`)!.checked = true;
    for (const hero of result.heroes) {
      const m = party.find(x => x.id === hero.campaignId);
      if (!m) continue;
      form.querySelector<HTMLInputElement>(`input[name="${m.id}.xp"]`)!.value = String(hero.xp);
      form.querySelector<HTMLInputElement>(`input[name="${m.id}.gold"]`)!.value = String(hero.gold);
    }
    const looted = result.heroes.flatMap(x => x.treasures.filter(t => /^\d+$/.test(t)).map(t => ({ t, id: x.campaignId })));
    if (looted.length) endings.after(h('p', {}, `Treasures: ${looted.map(l => `${l.t} (${party.find(x => x.id === l.id)?.name ?? '?'}): ${treasureText(rules, l.t)}`).join('; ')}`));
    const unnumbered = result.heroes.reduce((n, x) => n + x.treasures.filter(t => !/^\d+$/.test(t)).length, 0);
    if (unnumbered) endings.after(h('p', { class: 'muted' }, `${unnumbered} chest${unnumbered > 1 ? 's' : ''} without a number (goal treasure or unknown): loot ${unnumbered > 1 ? 'them' : 'it'} from the campaign sheet.`));
  }
  dialog.showModal();
}

$('#record-open').addEventListener('click', () => { if (view) openRecord(); });
// The table opens this page with #result after sending its results.
window.addEventListener('storage', e => { if (e.key?.startsWith('libregloom-play-result:') && view) paintPendingResult(); });
$('#export').addEventListener('click', () => {
  if (!view) return;
  const blob = new Blob([exportFile(view.journal)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${state().name.replace(/\W+/g, '-').toLowerCase()}-campaign.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$<HTMLInputElement>('#import').addEventListener('change', async event => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || !host) return;
  try {
    const journal: CampaignJournal = importFile(await file.text(), rules);
    if (confirm(`Replace this browser’s campaign with ${journal.base.name} (${journal.commands.length} logged changes)? Export first if you want a copy.`)) host.replace(journal);
  } catch (error) { say((error as Error).message, true); }
  (event.target as HTMLInputElement).value = '';
});
$('#reseed').addEventListener('click', () => {
  if (!host || !files.party) return;
  if (confirm('Start over from the Digital import? This browser’s campaign log is replaced. Export first if you want a copy.')) {
    host.replace({ base: seedFromImport(files.party, files.campaign, files.importedAt), commands: [] });
  }
});

void start();
