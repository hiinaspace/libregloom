// Frosthaven's outpost phase and card enhancements, as campaign commands.
//
// The outpost keeps the calendar (weeks and seasons, with the sections the
// calendar schedules), morale, soldiers, inspiration, the Frosthaven supply of
// resources, buildings and their levels, and the event decks. Characters
// carry their own resources and craft items from them. Enhancements put
// stickers on ability cards for gold.
//
// Data comes from a Gloomhaven Secretariat import (tools/import-ghs.ts):
// buildings.json, campaign.json (weeks, event decks), events.json and the
// event and building labels. Costs follow Secretariat's
// EnhancementsManager and CampaignManager.
import type { ImportedCard, ImportedItem } from '../import/digital';
import type { EnhanceSlot } from '../import/ghs';
import type { CampaignRules } from './data';
import type { CampaignState, Member } from './state';

export const MATERIALS = ['lumber', 'metal', 'hide'] as const;
export const HERBS = ['arrowvine', 'axenut', 'corpsecap', 'flamefruit', 'rockroot', 'snowthistle'] as const;
export const RESOURCES: readonly string[] = [...MATERIALS, ...HERBS];

export interface Outpost {
  week: number; morale: number; soldiers: number; inspiration: number; defense: number;
  /** Buildings the story has unlocked (those without a prosperity unlock). */
  unlocked?: string[];
  supply: Record<string, number>;
  buildings: Record<string, { level: number; wrecked: boolean }>;
  /** Event deck contents, by deck name (summer-outpost, winter-road, ...). */
  decks: Record<string, string[]>;
  /** Sections the calendar has scheduled, by week. */
  scheduled: Record<string, string[]>;
}

export interface BuildingData {
  id?: string; name: string; costs: Record<string, number>; upgrades?: Record<string, number>[];
  requires?: string; prosperityUnlock?: boolean; effectNormal?: string[]; rewards?: Record<string, unknown>[];
}
export interface EventOutcome { condition?: { type: string; values?: unknown[] }; narrative?: string; effects?: (EventEffect | string)[]; returnToDeck?: boolean; removeFromDeck?: boolean }
export interface EventEffect { type: string; values?: unknown[]; alt?: string; condition?: { type: string; values?: unknown[] } }
export interface EventCard { cardId: string; type: string; narrative?: string; options?: { label: string; narrative?: string; outcomes?: EventOutcome[]; returnToDeck?: boolean; removeFromDeck?: boolean }[] }
export interface OutpostData {
  ruleset: string;
  buildings: BuildingData[];
  campaign: { events?: Record<string, string[]>; weeks?: Record<string, string[]> } | null;
  events: EventCard[];
  labels: { events: Record<string, unknown>; buildings: Record<string, unknown> };
}

/** Enhancement stickers recorded on a character's cards. */
export interface Enhancement { card: number; half: 'top' | 'bottom'; slot: string; sticker: string }

export type OutpostAction =
  | { type: 'resources'; member?: string; delta: Record<string, number>; note?: string }
  | { type: 'outpost'; field: 'morale' | 'soldiers' | 'inspiration' | 'defense'; delta: number; note?: string }
  | { type: 'build'; building: string }
  | { type: 'unlock-building'; building: string }
  | { type: 'party-gold'; member: string; amount: number }
  | { type: 'wreck'; building: string; wrecked: boolean }
  | { type: 'craft'; member: string; item: string }
  | { type: 'advance-week' }
  | { type: 'event'; deck: string; card: string; option: string; outcome: number }
  | { type: 'enhance'; member: string; card: number; half: 'top' | 'bottom'; slot: string; sticker: string };

export const outpostActions: readonly string[] = ['resources', 'outpost', 'build', 'unlock-building', 'party-gold', 'wreck', 'craft', 'advance-week', 'event', 'enhance'];

/** Prosperity checkmarks past which each level starts (Secretariat's EditionData). */
const PROSPERITY_STEPS: Record<string, number[]> = {
  gh: [3, 8, 14, 21, 29, 38, 49, 63],
  gh2e: [4, 11, 21, 32, 44, 58, 73, 88],
  fh: [5, 14, 26, 41, 59, 80, 104, 131],
};
export function prosperityFor(ruleset: string, checks: number) {
  const steps = PROSPERITY_STEPS[ruleset] ?? PROSPERITY_STEPS.gh;
  return 1 + steps.filter(step => checks > step).length;
}

/** Buildings that cost nothing stand from the start at level 1 (Secretariat's BuildingsManager.initialBuilding). */
const initialBuilding = (b: BuildingData) => ['prosperity', 'lumber', 'metal', 'hide', 'gold'].every(k => !b.costs[k]);
/** A new outpost, starting from zero like Secretariat's campaign reset; set morale and soldiers from the rulebook's setup. */
export const newOutpost = (data: OutpostData | null): Outpost => ({
  week: 0, morale: 0, soldiers: 0, inspiration: 0, defense: 0, supply: {},
  buildings: Object.fromEntries((data?.buildings ?? []).filter(initialBuilding).map(b => [b.name, { level: 1, wrecked: false }])),
  decks: Object.fromEntries(Object.entries(data?.campaign?.events ?? {}).map(([deck, cards]) => [deck, [...cards]])),
  scheduled: {},
});

/** Summer and winter alternate every ten weeks, counting from week 0 (Secretariat's EventCardManager). */
export const season = (week: number) => (Math.max(week, 0) % 20 < 10 ? 'summer' : 'winter');

const add = (into: Record<string, number>, delta: Record<string, number>) => {
  const out = { ...into };
  for (const [k, v] of Object.entries(delta)) out[k] = (out[k] ?? 0) + v;
  return out;
};
const lacks = (have: Record<string, number>) => Object.entries(have).filter(([, v]) => v < 0).map(([k, v]) => `${-v} ${k}`);
const int = (v: unknown, what: string) => { if (!Number.isSafeInteger(v)) throw Error(`${what} must be a whole number.`); return v as number; };

function member(state: CampaignState, id: string) {
  const m = state.members.find(x => x.id === id);
  if (!m) throw Error('Unknown character.');
  return m;
}
const withMember = (state: CampaignState, id: string, change: (m: Member) => Member): CampaignState =>
  ({ ...state, members: state.members.map(m => (m.id === id ? change(m) : m)) });

// ---- enhancements -------------------------------------------------------------

/** Which stickers a slot shape takes. */
export function stickersFor(slot: EnhanceSlot, ruleset: string): string[] {
  const fh = ruleset === 'fh' || ruleset === 'gh2e';
  const out: string[] = [];
  const numeric = ['move', 'attack', 'range', 'target', 'shield', 'retaliate', 'pierce', 'heal', 'push', 'pull', 'teleport'];
  const base = slot.action.split(':')[0];
  if (numeric.includes(base) && slot.shapes.some(s => s !== 'hex')) out.push('plus1');
  if (base === 'move' && slot.shapes.some(s => s === 'square' || s === 'circle')) out.push('jump');
  const elements = ['fire', 'ice', 'air', 'earth', 'light', 'dark'];
  if (slot.shapes.includes('circle')) out.push(...elements.map(e => `element:${e}`), 'element:wild');
  const negative = fh ? ['poison', 'wound', 'muddle', 'immobilize', 'curse'] : ['poison', 'wound', 'muddle', 'immobilize', 'disarm', 'curse'];
  const positive = fh ? ['strengthen', 'bless', 'regenerate', 'ward'] : ['strengthen', 'bless', 'regenerate'];
  if (slot.shapes.includes('diamond')) out.push(...negative.map(c => `condition:${c}`));
  if (slot.shapes.includes('diamond_plus')) out.push(...positive.map(c => `condition:${c}`));
  if (slot.shapes.includes('hex')) out.push('area');
  return out;
}

/** Base cost of a sticker, before the multi-target, lost, level and repeat adjustments. */
function baseCost(slot: EnhanceSlot, sticker: string, fh: boolean): number {
  if (sticker === 'plus1' || sticker === 'jump') {
    const kind = sticker === 'jump' ? 'jump' : slot.action.split(':')[0];
    const costs: Record<string, [number, number]> = { // [first edition, Frosthaven / GH2E]
      move: [30, 30], attack: [50, 50], range: [30, 30], target: [50, 75], shield: [100, 80], retaliate: [100, 60],
      pierce: [30, 30], heal: [30, 30], push: [30, 30], pull: [30, 20], teleport: [40, 50], jump: [50, 60],
    };
    return (costs[kind] ?? [0, 0])[fh ? 1 : 0];
  }
  if (sticker.startsWith('element:')) return sticker === 'element:wild' ? 150 : 100;
  if (sticker.startsWith('condition:')) {
    const costs: Record<string, [number, number]> = {
      poison: [75, 50], wound: [75, 75], muddle: [50, 40], immobilize: [100, 150], disarm: [150, 0], curse: [75, 150],
      strengthen: [50, 100], bless: [50, 75], regenerate: [50, 40], ward: [0, 75],
    };
    return (costs[sticker.slice(10)] ?? [0, 0])[fh ? 1 : 0];
  }
  if (sticker === 'area') return Math.ceil(200 / Math.max(1, String(slot.value ?? '').split('|').filter(x => /target/.test(x)).length));
  return 0;
}

/**
 * The gold an enhancement costs (Secretariat's EnhancementsManager.calculateCosts,
 * permanent enhancements): double for multi-target actions, halved on lost
 * halves (Frosthaven rules), tripled on persistent halves (Frosthaven only),
 * plus 25 per card level above 1 and 75 per sticker already on that half.
 * The Frosthaven enhancer building lowers these from level 2 up.
 */
export function enhancementCost(opts: { ruleset: string; slot: EnhanceSlot; sticker: string; cardLevel: number; lost: boolean; persistent: boolean; previous: number; enhancerLevel: number }): number {
  const fh = opts.ruleset === 'fh' || opts.ruleset === 'gh2e';
  let cost = baseCost(opts.slot, opts.sticker, fh);
  if (cost <= 0) return 0;
  const multiExempt = fh && (opts.slot.action === 'target' || opts.sticker === 'area' || opts.sticker.startsWith('element:'));
  if (opts.slot.multi && !multiExempt && opts.sticker !== 'area') cost *= 2;
  if (fh && opts.lost) cost = Math.ceil(cost / 2);
  if (opts.ruleset === 'fh' && opts.persistent) cost *= 3;
  const level = Math.max(1, Math.min(9, opts.cardLevel));
  cost += (level - 1) * (opts.enhancerLevel > 2 ? 15 : 25);
  cost += Math.max(0, opts.previous) * (opts.enhancerLevel > 3 ? 50 : 75);
  if (opts.enhancerLevel > 1) cost -= 10;
  return cost;
}

/** Card rows with a member's enhancements written in, for display. */
export function enhancedRows(card: ImportedCard, half: 'top' | 'bottom', enhancements: Enhancement[]) {
  const mine = enhancements.filter(e => e.card === card.id && e.half === half);
  return [...card[half].rows, ...mine.map(e => `Enhanced: ${stickerLabel(e.sticker)} on ${card[half].slots?.find(x => x.path === e.slot)?.action.replace(':', ' ') ?? 'ability'}`)];
}
export const stickerLabel = (sticker: string) => (sticker === 'plus1' ? '+1' : sticker.replace(':', ' '));

// ---- commands -----------------------------------------------------------------

/** Applies an outpost or enhancement command. Throws with a player-facing message when it breaks a rule. */
export function applyOutpost(state: CampaignState, action: OutpostAction, rules: CampaignRules): { state: CampaignState; event: string } {
  const data = rules.outpost;
  const o: Outpost = state.outpost ?? newOutpost(data);
  const next = (outpost: Outpost, extra: Partial<CampaignState> = {}) => ({ ...state, ...extra, outpost });
  switch (action.type) {
    case 'resources': {
      if (!action.delta || typeof action.delta !== 'object') throw Error('Give resource changes.');
      for (const [k, v] of Object.entries(action.delta)) { if (!RESOURCES.includes(k)) throw Error(`Unknown resource ${k}.`); int(v, k); }
      const text = Object.entries(action.delta).map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${k}`).join(', ');
      if (action.member) {
        const m = member(state, action.member);
        const after = add(m.resources ?? {}, action.delta);
        if (lacks(after).length) throw Error(`${m.name} does not have ${lacks(after).join(', ')}.`);
        return { state: withMember({ ...state, outpost: o }, m.id, x => ({ ...x, resources: after })), event: `${m.name}: ${text}${action.note ? ` (${action.note})` : ''}.` };
      }
      const supply = add(o.supply, action.delta);
      if (lacks(supply).length) throw Error(`The Frosthaven supply lacks ${lacks(supply).join(', ')}.`);
      return { state: next({ ...o, supply }), event: `Frosthaven supply: ${text}${action.note ? ` (${action.note})` : ''}.` };
    }
    case 'outpost': {
      const delta = int(action.delta, 'Change');
      const value = Math.max(0, (o[action.field] ?? 0) + delta);
      const capped = action.field === 'morale' ? Math.min(20, value) : value;
      return { state: next({ ...o, [action.field]: capped }), event: `${action.field[0].toUpperCase()}${action.field.slice(1)} ${delta >= 0 ? '+' : ''}${delta} → ${capped}${action.note ? ` (${action.note})` : ''}.` };
    }
    case 'build': {
      const b = data?.buildings.find(x => x.name === action.building);
      if (!b) throw Error('Unknown building.');
      const current = o.buildings[b.name]?.level ?? 0;
      const cost = current === 0 ? b.costs : b.upgrades?.[current - 1];
      if (!cost) throw Error(`${title(b.name)} is at its highest level.`);
      if (o.buildings[b.name]?.wrecked) throw Error(`Rebuild ${title(b.name)} before upgrading it.`);
      if (b.requires && !(o.buildings[b.requires]?.level)) throw Error(`${title(b.name)} needs the ${title(b.requires)} first.`);
      // New buildings need a prosperity unlock or a story unlock (Secretariat's availableBuilding).
      if (current === 0 && !b.prosperityUnlock && !(o.unlocked ?? []).includes(b.name)) throw Error(`${title(b.name)} is not unlocked yet.`);
      const prosperity = prosperityFor(rules.ruleset, state.prosperityXp);
      if ((cost.prosperity ?? 0) > prosperity) throw Error(`${title(b.name)} needs prosperity ${cost.prosperity}.`);
      const materials = Object.fromEntries(Object.entries(cost).filter(([k, v]) => RESOURCES.includes(k) && v > 0).map(([k, v]) => [k, -v]));
      const supply = add(o.supply, materials);
      if (lacks(supply).length) throw Error(`The supply lacks ${lacks(supply).join(', ')} for ${title(b.name)}.`);
      const gold = cost.gold ?? 0;
      if (gold > state.partyGold) throw Error(`${title(b.name)} costs ${gold} gold; the party has ${state.partyGold}. Move gold to the party first.`);
      const level = current + 1;
      const reward = b.rewards?.[level - 1] as { prosperity?: number; section?: string } | undefined;
      const buildings = { ...o.buildings, [b.name]: { level, wrecked: false } };
      return {
        state: next({ ...o, supply, buildings }, { partyGold: state.partyGold - gold, prosperityXp: state.prosperityXp + (reward?.prosperity ?? 0) }),
        event: `${current ? 'Upgraded' : 'Built'} ${title(b.name)} to level ${level}${gold ? ` for ${gold} gold` : ''}${Object.keys(materials).length ? ` and ${Object.entries(materials).map(([k, v]) => `${-v} ${k}`).join(', ')}` : ''}.${reward?.prosperity ? ` Prosperity +${reward.prosperity}.` : ''}${reward?.section ? ` Read section ${reward.section}.` : ''}`,
      };
    }
    case 'unlock-building': {
      if (!data?.buildings.some(x => x.name === action.building)) throw Error('Unknown building.');
      return { state: next({ ...o, unlocked: [...new Set([...(o.unlocked ?? []), action.building])] }), event: `${title(action.building)} is unlocked.` };
    }
    case 'party-gold': {
      const m = member(state, action.member);
      const amount = int(action.amount, 'Gold');
      if (amount > m.gold) throw Error(`${m.name} has ${m.gold} gold.`);
      if (-amount > state.partyGold) throw Error(`The party has ${state.partyGold} gold.`);
      return {
        state: withMember({ ...state, outpost: o, partyGold: state.partyGold + amount }, m.id, x => ({ ...x, gold: x.gold - amount })),
        event: amount >= 0 ? `${m.name} gives ${amount} gold to the party.` : `${m.name} takes ${-amount} gold from the party.`,
      };
    }
    case 'wreck': {
      const b = o.buildings[action.building];
      if (!b) throw Error('That building is not built.');
      return { state: next({ ...o, buildings: { ...o.buildings, [action.building]: { ...b, wrecked: action.wrecked } } }), event: `${title(action.building)} is ${action.wrecked ? 'wrecked' : 'rebuilt'}.` };
    }
    case 'craft': {
      const m = member(state, action.member);
      const item = rules.items.get(action.item);
      if (!item) throw Error('Unknown item.');
      if (!item.resources && !item.requiredItems) throw Error(`${item.name} is not crafted.`);
      if (item.requiredBuilding) {
        const have = o.buildings[item.requiredBuilding];
        if (!have || have.wrecked || have.level < (item.requiredBuildingLevel ?? 1)) throw Error(`${item.name} needs ${title(item.requiredBuilding)} level ${item.requiredBuildingLevel ?? 1}.`);
      }
      if (m.items.includes(item.id)) throw Error(`${m.name} already owns ${item.name}.`);
      if (state.members.reduce((n, x) => n + x.items.filter(i => i === item.id).length, 0) >= item.count) throw Error(`All copies of ${item.name} are owned.`);
      // Materials come from the character; herbs from the character, then the supply
      // (Secretariat's ItemManager.craftItemResources).
      let own = { ...(m.resources ?? {}) }; let supply = { ...o.supply };
      for (const [k, need] of Object.entries(item.resources ?? {})) {
        if ((HERBS as readonly string[]).includes(k) && (own[k] ?? 0) < need) supply = add(supply, { [k]: -need });
        else own = add(own, { [k]: -need });
      }
      if (lacks(own).length) throw Error(`${m.name} lacks ${lacks(own).join(', ')} for ${item.name}.`);
      if (lacks(supply).length) throw Error(`${m.name} and the supply lack ${lacks(supply).join(', ')} for ${item.name}.`);
      const parts = item.requiredItems ?? [];
      const items = [...m.items];
      for (const id of parts) {
        const at = items.indexOf(id);
        if (at < 0) throw Error(`${item.name} needs ${rules.items.get(id)?.name ?? id}.`);
        items.splice(at, 1);
      }
      const equipped = m.equipped.filter(id => items.includes(id));
      return {
        state: withMember({ ...state, outpost: { ...o, supply } }, m.id, x => ({ ...x, resources: own, items: [...items, item.id], equipped })),
        event: `${m.name} crafts ${item.name}${item.resources ? ` from ${Object.entries(item.resources).map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}${parts.length ? ` and ${parts.map(id => rules.items.get(id)?.name ?? id).join(', ')}` : ''}.`,
      };
    }
    case 'advance-week': {
      const week = o.week + 1;
      const due = [...(data?.campaign?.weeks?.[String(week)] ?? []), ...(o.scheduled[String(week)] ?? [])];
      const turned = season(week) !== season(o.week);
      return {
        state: next({ ...o, week }),
        event: `Week ${week} (${season(week)})${turned ? `: ${season(week)} begins` : ''}.${due.length ? ` Read section${due.length > 1 ? 's' : ''} ${due.join(', ')}.` : ''}`,
      };
    }
    case 'event': {
      const deck = o.decks[action.deck];
      if (!deck?.includes(action.card)) throw Error('That event is not in the deck.');
      const card = data?.events.find(e => e.cardId === action.card);
      const option = card?.options?.find(x => x.label === action.option);
      const outcome = option?.outcomes?.[action.outcome];
      if (!card || !option || !outcome) throw Error('Choose an option and its outcome.');
      // Resolved events leave the deck unless the option or outcome returns it (Secretariat's applyEvent).
      const back = !option.removeFromDeck && !outcome.removeFromDeck && (option.returnToDeck || outcome.returnToDeck);
      let s: CampaignState = { ...state, outpost: { ...o, decks: { ...o.decks, [action.deck]: back ? [...deck.filter(c => c !== action.card), action.card] : deck.filter(c => c !== action.card) } } };
      const notes: string[] = [];
      for (const e of outcome.effects ?? []) {
        if (typeof e === 'string') continue;
        const r = applyEventEffect(s, e, rules);
        s = r.state;
        if (r.text) notes.push(r.text);
      }
      return { state: s, event: `Event ${action.card}, option ${action.option}: ${notes.join('; ') || 'no automatic effect'}${back ? '; the card returns to the deck' : ''}.` };
    }
    case 'enhance': {
      const m = member(state, action.member);
      const card = rules.cards.get(action.card);
      if (!card || !m.ownedCards.includes(card.id)) throw Error(`${m.name} does not own that card.`);
      const half = card[action.half];
      const slot = half.slots?.find(x => x.path === action.slot);
      if (!slot) throw Error('That action takes no enhancement.');
      const done = m.enhancements ?? [];
      if (done.some(e => e.card === card.id && e.half === action.half && e.slot === action.slot)) throw Error('That slot is already enhanced.');
      if (!stickersFor(slot, rules.ruleset).includes(action.sticker)) throw Error('That sticker does not fit this slot.');
      const fh = rules.ruleset === 'fh' || rules.ruleset === 'gh2e';
      const enhancer = o.buildings.enhancer;
      if (rules.ruleset === 'fh' && (!enhancer || enhancer.wrecked || !enhancer.level)) throw Error('Build the enhancer first.');
      if (!fh) {
        const cards = new Set(done.map(e => e.card));
        if (!cards.has(card.id) && cards.size >= prosperityFor(rules.ruleset, state.prosperityXp)) throw Error('Prosperity limits how many cards can be enhanced.');
      }
      const cost = enhancementCost({
        ruleset: rules.ruleset, slot, sticker: action.sticker, cardLevel: typeof card.level === 'number' ? card.level : 1,
        lost: half.lost, persistent: half.active === 'Persistent', previous: done.filter(e => e.card === card.id && e.half === action.half).length,
        enhancerLevel: rules.ruleset === 'fh' ? enhancer?.level ?? 0 : 0,
      });
      if (cost <= 0) throw Error('That enhancement is not available in this edition.');
      if (cost > m.gold) throw Error(`${m.name} needs ${cost} gold for this enhancement.`);
      return {
        state: withMember({ ...state, outpost: o }, m.id, x => ({ ...x, gold: x.gold - cost, enhancements: [...done, { card: card.id, half: action.half, slot: action.slot, sticker: action.sticker }] })),
        event: `${m.name} enhances ${card.name} (${action.half}) with ${stickerLabel(action.sticker)} for ${cost} gold.`,
      };
    }
  }
}

/** The event effects the outpost can apply; the rest are listed for the table to resolve. */
function applyEventEffect(state: CampaignState, e: EventEffect, rules: CampaignRules): { state: CampaignState; text: string } {
  const o = state.outpost!;
  const v = e.values ?? [];
  const n = Number(v[0]) || 0;
  const set = (patch: Partial<Outpost>, extra: Partial<CampaignState> = {}) => ({ ...state, ...extra, outpost: { ...o, ...patch } });
  switch (e.type) {
    case 'morale': return { state: set({ morale: Math.min(20, o.morale + n) }), text: `morale +${n}` };
    case 'loseMorale': return { state: set({ morale: Math.max(0, o.morale - n) }), text: `morale −${n}` };
    case 'inspiration': return { state: set({ inspiration: o.inspiration + n }), text: `inspiration +${n}` };
    case 'soldier': case 'soldiers': return { state: set({ soldiers: o.soldiers + n }), text: `soldiers +${n}` };
    case 'prosperity': return { state: { ...state, prosperityXp: state.prosperityXp + n }, text: `prosperity +${n}` };
    case 'loseProsperity': return { state: { ...state, prosperityXp: Math.max(0, state.prosperityXp - n) }, text: `prosperity −${n}` };
    case 'collectiveGold': return { state: { ...state, partyGold: state.partyGold + n }, text: `${n} collective gold` };
    case 'loseCollectiveGold': return { state: { ...state, partyGold: Math.max(0, state.partyGold - n) }, text: `lose ${n} collective gold` };
    case 'collectiveResource': case 'loseCollectiveResource': {
      const kind = String(v[1] ?? '');
      if (!RESOURCES.includes(kind)) return { state, text: `${e.type} ${v.join(' ')} (resolve by hand)` };
      const delta = e.type === 'collectiveResource' ? n : -Math.min(n, o.supply[kind] ?? 0);
      return { state: set({ supply: add(o.supply, { [kind]: delta }) }), text: `${delta >= 0 ? '+' : ''}${delta} ${kind} to the supply` };
    }
    case 'event': {
      const [deck, card] = v.map(String);
      if (!deck || !card) return { state, text: '' };
      return { state: set({ decks: { ...o.decks, [deck]: [...(o.decks[deck] ?? []), card] } }), text: `add event ${card} to ${deck}` };
    }
    case 'sectionWeek': case 'sectionWeeks': {
      const [section, weeks] = [String(v[0]), Number(v[1]) || 1];
      const at = String(o.week + weeks);
      return { state: set({ scheduled: { ...o.scheduled, [at]: [...(o.scheduled[at] ?? []), section] } }), text: `read section ${section} in week ${at}` };
    }
    case 'wreckBuilding': {
      const name = String(v[0] ?? '');
      const b = o.buildings[name];
      if (!b) return { state, text: `wreck ${name} (resolve by hand)` };
      return { state: set({ buildings: { ...o.buildings, [name]: { ...b, wrecked: true } } }), text: `${title(name)} wrecked` };
    }
    case 'unlockScenario': {
      const id = String(v[0] ?? '');
      if (!rules.scenarioTitle(id)) return { state, text: `unlock scenario ${id} (resolve by hand)` };
      return { state: { ...state, scenarios: { ...state.scenarios, [id]: state.scenarios[id] === 'completed' ? 'completed' : 'available' } }, text: `unlocked ${rules.scenarioTitle(id)}` };
    }
    case 'reputationFaction': case 'loseReputationFaction': {
      // GH2E faction reputation: -10 to 12, or 20 once the faction's envelope opens.
      const faction = String(v[0] ?? '');
      const d = (Number(v[1]) || 0) * (e.type === 'loseReputationFaction' ? -1 : 1);
      const now = state.factions?.[faction] ?? 0;
      const max = (state.factionUnlocks ?? []).includes(faction) ? 20 : Math.max(12, now);
      return { state: { ...state, factions: { ...state.factions, [faction]: Math.max(-10, Math.min(max, now + d)) } }, text: `${title(faction)} reputation ${d > 0 ? '+' : ''}${d}` };
    }
    case 'gold': case 'loseGold': case 'experience': case 'battleGoal': {
      // Each character in the party.
      const field = e.type === 'experience' ? 'xp' : e.type === 'battleGoal' ? 'checks' : 'gold';
      const d = e.type === 'loseGold' ? -n : n;
      const members = state.members.map(m => {
        if (!m.active || m.retired) return m;
        if (field === 'checks') { const t = m.checks + d; return { ...m, checks: t % 3, perkPoints: m.perkPoints + Math.floor(t / 3) }; }
        return { ...m, [field]: Math.max(0, m[field] + d) };
      });
      return { state: { ...state, members }, text: `each character ${d > 0 ? '+' : ''}${d} ${field === 'checks' ? '✓' : field === 'xp' ? 'XP' : 'gold'}` };
    }
    case 'removeEvent': {
      const [deck, card] = v.map(String);
      if (!deck || !card || !o.decks[deck]) return { state, text: '' };
      return { state: set({ decks: { ...o.decks, [deck]: o.decks[deck].filter(c => c !== card) } }), text: `remove event ${card}` };
    }
    case 'scenarioCondition': case 'traitScenarioCondition': return { state, text: `next scenario: start with ${v.join(' ')}` };
    case 'scenarioDamage': return { state, text: `next scenario: suffer ${n} damage` };
    case 'noEffect': case 'outcome': return { state, text: '' };
    default: return { state, text: `${e.type}${v.length ? ` ${v.join(' ')}` : ''} (resolve by hand)` };
  }
}

export const title = (name: string) => name.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

/** A Frosthaven label path such as "data.events.fh.boat.B-01.narrative" in the imported event labels. */
export function eventText(data: OutpostData | null, key: string | undefined) {
  if (!key || !data) return '';
  const parts = key.replace(/^data\.events\.[a-z0-9]+\./, '').split('.');
  let node: unknown = data.labels.events;
  for (const p of parts) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[p] : undefined;
  return typeof node === 'string' ? node.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/%[^%]+%/g, '…') : '';
}

/** Items a character could craft now, with what they lack. */
export function craftable(state: CampaignState, m: Member, rules: CampaignRules): { item: ImportedItem; missing: string[] }[] {
  const o = state.outpost ?? newOutpost(rules.outpost);
  return [...rules.items.values()].filter(i => i.resources || i.requiredItems).map(item => {
    const missing: string[] = [];
    if (item.requiredBuilding) {
      const b = o.buildings[item.requiredBuilding];
      if (!b || b.wrecked || b.level < (item.requiredBuildingLevel ?? 1)) missing.push(`${title(item.requiredBuilding)} ${item.requiredBuildingLevel ?? 1}`);
    }
    for (const [k, need] of Object.entries(item.resources ?? {})) {
      const own = m.resources?.[k] ?? 0;
      const have = (HERBS as readonly string[]).includes(k) && own < need ? o.supply[k] ?? 0 : own;
      if (have < need) missing.push(`${need - have} ${k}`);
    }
    for (const id of item.requiredItems ?? []) if (!m.items.includes(id)) missing.push(rules.items.get(id)?.name ?? id);
    return { item, missing };
  });
}
