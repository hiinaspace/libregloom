// An assisted tabletop for imported scenarios. The reducer keeps the
// bookkeeping (initiative, card zones, decks, modifier draws, damage,
// conditions, elements, doors, loot, rests, the round) and leaves judgment
// (focus, paths, most card effects) to the players, through commands that are
// logged like any other and can be rewound.
import { hexKey, type Hex } from '../hex';
import type { PartyMember } from '../import/digital';
import type { BookPage, Content } from './content';
import type { Enhancement } from '../campaign/outpost';
import { cardFace, monsterCardDeltas, monsterCardLines, monsterStats, statLine, type CardFace, type Stats } from './text';
import { evalExpr, evalFormula, FH_LOOT_CARDS, type HalfEffect, type ImportedObjective, type RuleIdentifier, type ScenarioRule } from '../import/ghs';

export const conditionNames = ['poison', 'wound', 'immobilize', 'disarm', 'stun', 'muddle', 'invisible', 'strengthen',
  // Frosthaven and Gloomhaven Second Edition.
  'regenerate', 'ward', 'brittle', 'bane', 'impair', 'safeguard',
  // Crimson Scales and other boxes (tracked; their effects are applied by hand).
  'infect', 'rupture', 'dodge', 'empower', 'enfeeble', 'chill'] as const;
export type Condition = typeof conditionNames[number];
/** Conditions removed at the end of the figure's next turn. */
const expiring: Condition[] = ['immobilize', 'disarm', 'stun', 'muddle', 'invisible', 'strengthen', 'impair'];
/** Negative conditions: what safeguard blocks and what immunity lists refer to. */
const negative: readonly string[] = ['poison', 'wound', 'immobilize', 'disarm', 'stun', 'muddle', 'brittle', 'bane', 'impair', 'infect', 'rupture', 'enfeeble', 'chill', 'curse'];
/** Conditions a heal removes, and those that stop it restoring HP (Secretariat's Condition.ts: clearHeal, preventHeal). */
const cleared: readonly string[] = ['wound', 'poison', 'brittle', 'bane', 'infect', 'rupture'];
const preventsHeal: readonly string[] = ['poison', 'infect'];
/** Bless and curse are modifier cards, at most ten of each in play. */
export const MAX_BLESS = 10;
export const elementNames = ['fire', 'ice', 'air', 'earth', 'light', 'dark'] as const;
export type Element = typeof elementNames[number];
export type Zone = 'hand' | 'discard' | 'lost' | 'active';
const cardZones: readonly string[] = ['hand', 'discard', 'lost', 'active'];
export type Half = 'top' | 'bottom';

export interface Figure {
  id: string; kind: 'hero' | 'monster' | 'summon' | 'objective'; classId: string; name: string; hex: Hex; room: string;
  hp: number; maxHp: number; elite: boolean; standee: number; alive: boolean;
  conditions: Condition[]; expiring: Condition[]; shield: number; retaliate: number; owner?: string;
  /** A monster placed above or below the scenario level ("living-corpse:+1"). */
  levelOffset?: number;
  /** A summon's printed stats. */
  summon?: { attack: number; move: number; range: number; flying: boolean; notes: string[] };
  /** Objectives: escorts fight on the party's side. */
  ally?: boolean;
  /** Taken off the board by a scenario rule rather than killed. */
  removed?: boolean;
  notes?: string[];
}
/** An item a character brought: ready, spent, consumed or active, with use circles counted. */
export interface TableItem { id: string; name: string; slot: string; usage: string; state: 'ready' | 'spent' | 'consumed' | 'active'; used: number; uses: number; rows: string[] }
/** The attack a played card half sets up, so the resolver opens with its values. */
export interface PendingAttack { hero: string; value: number; range: number; target: number; pierce: number; conditions: string[]; push: number; pull: number; area: boolean; curse: boolean; source: string }
export interface Deck { draw: string[]; discard: string[]; reshuffle: boolean }
export interface MonsterDeck { draw: number[]; discard: number[]; current: number | null }
export type Plan = { cards: [number, number]; lead: number } | { rest: true };
/** A played half; `applied` when the table already resolved effects from it (it can then only be undone from the log). */
export interface Used { card: number | 'basic'; half: Half; applied?: boolean }
export interface Hero {
  id: string; seat: number | null; member: SeatMember; className: string; level: number;
  hand: number[]; discard: number[]; lost: number[]; active: number[];
  xp: number; coins: number; exhausted: boolean; plan: Plan | null; used: Used[]; rested: boolean;
  shortRest: { lost: number; redrawn: boolean; returned?: number[] } | null; deck: Deck;
  /** Frosthaven loot: materials and herbs drawn from the loot deck. */
  resources?: Record<string, number>;
  items?: TableItem[];
  /** Persistent card halves in play whose shield or retaliate keeps applying. */
  persistent?: Record<string, Half>;
  /** Which half put each card in the active area. */
  activeHalves?: Record<string, Half>;
  /** Elements enhancement stickers infuse at the end of this turn. */
  infuse?: Element[];
  /** Loot X from a played half, resolved at the end of the turn from where the character stands. */
  loot?: number;
  /** Treasure chests this character opened (their numbers, "G" for goal treasure, "?" when unnumbered). */
  treasures?: string[];
}
/** A Frosthaven loot card: type and amount for 4 / 3 / 2 characters. */
export interface LootCard { type: string; values: [number, number, number] }
export interface Prop { id: string; kind: string; prefab: string; hex: Hex; hexes: Hex[]; room: string; rotation: number; gone: boolean; open: boolean; value?: number; section?: string; treasure?: string }
export type OrderEntry = { kind: 'hero'; id: string; initiative: number; second: number } | { kind: 'monster'; classId: string; initiative: number };
export interface Draw { attacker: string; target: string; cards: string[]; chosen: string; value: number; result: number; damage: number; text: string }
export interface Proposal { seat: number; to: number; text: string }

export interface PlayState {
  scenarioId: string; title: string; players: number; level: number; round: number;
  phase: 'select' | 'turns'; result: 'won' | 'lost' | null;
  heroes: Hero[]; figures: Figure[]; props: Prop[]; revealed: string[];
  elements: Record<Element, 0 | 1 | 2>;
  monsterDecks: Record<string, MonsterDeck>; monsterModifiers: Deck;
  order: OrderEntry[]; turn: number; rng: number;
  lastDraw: Draw | null; proposal: Proposal | null;
  event?: string; branchStart?: number; parentRevision?: number;
  /** Frosthaven: loot tokens draw from this deck instead of giving gold. */
  lootDeck?: { draw: LootCard[]; drawn: number };
  /** Scenario sections read so far (their rooms and rules are in play). */
  sections?: string[];
  /** Special rules already fired (once rules, and always rules per round), and rules turned off. */
  rulesFired?: string[]; rulesDisabled?: string[];
  pendingAttack?: PendingAttack | null;
}

export type PlanView = { rest: true } | { cards: CardFace[]; lead: number };
/** A character as the host seated it: the imported member plus the campaign's loadout when there is one. */
export type SeatMember = PartyMember & { maxHp?: number; modifiers?: string[]; enhancements?: Enhancement[]; /** The campaign character this seat plays, for handing results back. */ campaignId?: string };
export interface Setup { scenario: string; members: SeatMember[]; edition?: string }
export interface Journal { seed: number; setup: Setup; commands: Command[] }
export interface Command { id: string; revision: number; seat: number; action: Action }

export type Action =
  | { type: 'claim'; hero: string; seat?: number }
  | { type: 'plan'; plan: Plan | null; hero?: string }
  | { type: 'short-rest'; redraw?: boolean; hero?: string }
  | { type: 'swap-order'; index: number; reason?: string }
  | { type: 'use'; card: number | 'basic'; half: Half; consume?: boolean }
  | { type: 'unuse' }
  | { type: 'move'; figure: string; hex: Hex; reason?: string }
  | { type: 'attack'; attacker: string; target: string; value: number; pierce?: number; conditions?: Condition[]; mode?: 'advantage' | 'disadvantage'; curse?: boolean }
  | { type: 'hp'; figure: string; delta: number; reason?: string }
  | { type: 'condition'; figure: string; condition: Condition; on: boolean; reason?: string }
  | { type: 'bonus'; figure: string; shield: number; retaliate: number; reason?: string }
  | { type: 'element'; element: Element; level: 0 | 1 | 2; reason?: string }
  | { type: 'zone'; hero: string; card: number; to: Zone; reason?: string }
  | { type: 'xp'; hero: string; delta: number; reason?: string }
  | { type: 'door'; prop: string; reason?: string }
  | { type: 'loot'; figure: string; prop: string; reason?: string }
  | { type: 'trap'; figure: string; prop: string; reason?: string }
  | { type: 'long-rest'; lose: number }
  | { type: 'end-turn'; zones?: Record<string, Zone> }
  | { type: 'result'; result: 'won' | 'lost' | null; reason?: string }
  | { type: 'note'; text: string }
  | { type: 'propose'; to: number; text: string }
  | { type: 'dismiss' }
  | { type: 'rollback'; to: number }
  | { type: 'modifier-card'; figure: string; card: 'bless' | 'curse'; reason?: string }
  | { type: 'summon'; owner: string; summon: string; hex: Hex; reason?: string }
  | { type: 'item'; hero: string; index: number; to: 'use' | 'ready' | 'spent' | 'consumed'; reason?: string }
  | { type: 'section'; section: string; reason?: string };

// ---- helpers --------------------------------------------------------------

const BASE_DECK = ['+0', '+0', '+0', '+0', '+0', '+0', '+1', '+1', '+1', '+1', '+1', '-1', '-1', '-1', '-1', '-1', '+2', '-2', 'x2', 'null'];
const GOLD_PER_COIN = [2, 2, 3, 3, 4, 4, 5, 6];
const near: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];
export const distance = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
const clone = <V>(v: V): V => structuredClone(v);

function next(rng: number) {
  // mulberry32: small, seedable and identical on every client.
  let t = (rng + 0x6d2b79f5) >>> 0;
  let r = Math.imul(t ^ (t >>> 15), t | 1);
  r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
  t = ((r ^ (r >>> 14)) >>> 0);
  return { rng: (rng + 0x6d2b79f5) >>> 0, value: t / 4294967296 };
}
function shuffle<V>(s: { rng: number }, list: V[]) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const step = next(s.rng); s.rng = step.rng;
    const j = Math.floor(step.value * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Reads a modifier card label as the import writes it: "+1", "x2", "null",
 * "+1 Wound", "Rolling Fire", "+0 Push 1". Conditions and elements on the card
 * are applied automatically; anything else is left to the table.
 */
export function parseModifier(card: string) {
  const rolling = /^Rolling\b/i.test(card);
  const rest = card.replace(/^Rolling\s*/i, '');
  const m = rest.match(/^(x2|null|bless|curse|[+-]\d+)\s*(.*)$/i);
  const value = m ? (({ bless: 'x2', curse: 'null' } as Record<string, string>)[m[1].toLowerCase()] ?? m[1].toLowerCase()) : '+0';
  // Card prose is quoted (“…”) by the importer: it is shown, never applied.
  const prose: string[] = [];
  const unquoted = (m ? m[2] : rest).replace(/“([^”]*)”/g, (_, text: string) => { prose.push(text); return ' '; });
  const words = unquoted.trim().split(/\s+/).filter(Boolean);
  const conditions: Condition[] = [];
  const infuse: Element[] = [];
  const manual: string[] = [];
  let bless = false; let curse = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i].toLowerCase().replace(/[^a-z]/g, '');
    if (w === 'bless') bless = true;
    else if (w === 'curse') curse = true;
    else if ((conditionNames as readonly string[]).includes(w) && negative.includes(w)) conditions.push(w as Condition);
    else if ((elementNames as readonly string[]).includes(w)) infuse.push(w as Element);
    else if (/^\d+$/.test(words[i + 1] ?? '')) { manual.push(`${words[i]} ${words[i + 1]}`); i++; }
    else manual.push(words[i]);
  }
  manual.push(...prose);
  return { rolling, value, conditions, infuse, bless, curse, manual: manual.length ? manual.join(' ') : '' };
}

/** Applies a chain of drawn modifiers (rolling cards, then one that ends it) to an attack value. */
const isBlessOrCurse = (card: string) => card === 'bless' || card === 'curse';
function modifierValue(chain: string[], value: number) {
  let total = value;
  for (const card of chain) {
    const { value: v } = parseModifier(card);
    if (v === 'null') return 0;
    total = v === 'x2' ? total * 2 : total + Number(v);
  }
  return Math.max(0, total);
}

export function createRules(content: Content) {
  const { scenario } = content;
  const floor = new Map<string, string[]>();
  for (const room of scenario.rooms) for (const t of room.tiles) floor.set(hexKey(t), [...(floor.get(hexKey(t)) ?? []), room.id]);
  const className = (id: string) => content.classes.get(id)?.name ?? id.replace(/ID$/, '');
  const monsterName = (id: string) => content.monsters.get(id)?.name ?? id.replace(/ID$/, '');
  // Rules that differ between boxes. Digital and Secretariat's "gh" are first-edition Gloomhaven.
  const ruleset = content.ruleset ?? 'gh';
  /** Digital and fixture tables keep their original heal, modifier and zone rules so saved journals replay unchanged. */
  const modern = content.modernRules === true;
  /** Frosthaven monsters leave no money token when they die (loot comes from the loot deck). */
  const dropsCoins = ruleset !== 'fh';
  const statsCache = new Map<string, Stats>();
  const stats = (s: PlayState, classId: string, elite: boolean, offset = 0) => {
    const level = Math.max(0, Math.min(7, s.level + offset));
    const key = `${classId}:${elite}:${level}:${s.players}`;
    if (!statsCache.has(key)) {
      const base = content.monsters.get(classId);
      const m = elite ? content.monsters.get(base?.eliteId ?? classId.replace(/ID$/, 'EliteID')) ?? base : base;
      statsCache.set(key, monsterStats(m, level, s.players));
    }
    return statsCache.get(key)!;
  };
  const figureStats = (s: PlayState, f: Figure) => (f.kind === 'monster' ? stats(s, f.classId, f.elite, f.levelOffset ?? 0) : null);

  const rules: ScenarioRule[] = (scenario as { rules?: ScenarioRule[] }).rules ?? [];
  const objectives: ImportedObjective[] = (scenario as { objectives?: ImportedObjective[] }).objectives ?? [];
  const sectionRooms: Record<string, string[]> = (scenario as { sectionRooms?: Record<string, string[]> }).sectionRooms ?? {};

  function initial(journal: Journal): PlayState {
    const members = journal.setup.members;
    const players = Math.max(1, Math.min(4, members.length));
    const level = Math.ceil(members.reduce((a, m) => a + m.level, 0) / players / 2);
    const s = { rng: journal.seed >>> 0 };
    const starts = scenario.starts;
    const heroes: Hero[] = members.map((member, i) => {
      const items: TableItem[] = (member.items ?? []).flatMap(id => {
        const it = content.items?.get(id);
        return it ? [{ id, name: it.name, slot: it.slot, usage: it.usage, state: 'ready' as const, used: 0, uses: it.uses ?? 0, rows: it.rows }] : [];
      });
      // Items marked with -1 icons add that many -1 cards to the modifier deck.
      const minus = (member.items ?? []).reduce((n, id) => n + (content.items?.get(id)?.minusOne ?? 0), 0);
      const deck = [...(member.modifiers?.length ? member.modifiers : BASE_DECK), ...Array(minus).fill('-1') as string[]];
      return {
        id: `h${i}`, seat: null, member, className: className(member.classId), level: member.level,
        hand: [...member.handCards], discard: [], lost: [], active: [], xp: 0, coins: 0, exhausted: false,
        plan: null, used: [], rested: false, shortRest: null, deck: { draw: shuffle(s, deck), discard: [], reshuffle: false },
        ...(items.length ? { items } : {}),
      };
    });
    const figures: Figure[] = heroes.map((h, i) => {
      const hp = h.member.maxHp || (content.classes.get(h.member.classId)?.health[h.level - 1] ?? 8);
      return { id: h.id, kind: 'hero', classId: h.member.classId, name: h.member.name, hex: starts[i] ?? starts[0], room: scenario.rooms.find(r => r.revealed)?.id ?? '',
        hp, maxHp: hp, elite: false, standee: 0, alive: true, conditions: [], expiring: [], shield: 0, retaliate: 0 };
    });
    const standees = new Map<string, number>();
    const state: PlayState = {
      scenarioId: scenario.id, title: scenario.title, players, level, round: 1, phase: 'select', result: null,
      heroes, figures, props: [], revealed: scenario.rooms.filter(r => r.revealed).map(r => r.id),
      elements: { fire: 0, ice: 0, air: 0, earth: 0, light: 0, dark: 0 },
      monsterDecks: {}, monsterModifiers: { draw: [], discard: [], reshuffle: false },
      order: [], turn: 0, rng: 0, lastDraw: null, proposal: null,
    };
    for (const [i, m] of scenario.monsters.entries()) {
      const placement = m.byPartySize[players - 1];
      if (!placement) continue;
      const n = (standees.get(m.classId) ?? 0) + 1;
      standees.set(m.classId, n);
      const elite = placement === 'elite';
      const offset = m.levelOffset ?? 0;
      const hp = stats(state, m.classId, elite, offset).health;
      figures.push({ id: `m${i}`, kind: 'monster', classId: m.classId, name: `${monsterName(m.classId)} ${n}`, hex: m.hex, room: m.room,
        hp, maxHp: hp, elite, standee: n, alive: true, conditions: [], expiring: [], shield: 0, retaliate: 0, ...(offset ? { levelOffset: offset } : {}) });
    }
    for (const classId of new Set(figures.filter(f => f.kind === 'monster').map(f => f.classId))) {
      state.monsterDecks[classId] = { draw: shuffle(s, content.monsters.get(classId)?.deck ?? []), discard: [], current: null };
    }
    state.monsterModifiers = { draw: shuffle(s, BASE_DECK), discard: [], reshuffle: false };
    // Objective tokens and escorts: health and count may depend on the party.
    for (const [i, o] of objectives.entries()) {
      const count = Math.max(0, Math.min(o.hexes.length, evalFormula(o.count, players, level)));
      for (let k = 0; k < count; k++) {
        const hp = Math.max(1, evalFormula(o.health, players, level));
        figures.push({ id: `o${i}-${k}`, kind: 'objective', classId: o.name, name: count > 1 ? `${o.name} ${k + 1}` : o.name, hex: o.hexes[k], room: o.room,
          hp, maxHp: hp, elite: false, standee: k + 1, alive: true, conditions: [], expiring: [], shield: 0, retaliate: 0, ally: o.escort, notes: o.notes });
      }
    }
    state.props = scenario.props.flatMap((p, i) => (p.byPartySize[players - 1] ? [{
      id: `p${i}`, kind: p.kind, prefab: p.prefab, hex: p.hex, hexes: p.hexes, room: p.room, rotation: p.rotation, gone: false, open: false,
      ...(p.kind === 'loot' ? { value: 1 } : {}), ...(p.section ? { section: p.section } : {}), ...(p.treasure ? { treasure: p.treasure } : {}),
    }] : []));
    // Frosthaven: the scenario's loot deck, built from its loot card counts.
    const lootConfig = (scenario as { lootDeck?: Record<string, number> | null }).lootDeck;
    if (ruleset === 'fh' && lootConfig) {
      const cards: LootCard[] = [];
      for (const [type, count] of Object.entries(lootConfig)) {
        const pool = shuffle(s, FH_LOOT_CARDS.filter(c => c[0] === type));
        cards.push(...pool.slice(0, count).map(([t, a, b, c]) => ({ type: t, values: [a, b, c] as [number, number, number] })));
      }
      state.lootDeck = { draw: shuffle(s, cards), drawn: 0 };
      for (const h of heroes) h.resources = {};
    }
    state.rng = s.rng;
    state.event = `${scenario.title} set up for ${players} at monster level ${level}.`;
    state.event += runRules(state, 'start');
    const waiting = rules.filter(r => r.requires.length && !r.section);
    if (waiting.length) state.event += ` ${waiting.length} special rule${waiting.length === 1 ? '' : 's'} depend on campaign achievements (${[...new Set(waiting.flatMap(r => r.requires))].join(', ')}); apply by hand if they hold.`;
    return state;
  }

  // ---- queries -------------------------------------------------------------
  const fig = (s: PlayState, id: string) => s.figures.find(f => f.id === id);
  const heroOf = (s: PlayState, id: string) => s.heroes.find(h => h.id === id);
  const shown = (s: PlayState, room: string) => s.revealed.includes(room);
  const visible = (s: PlayState, f: Figure) => f.alive && ((f.kind !== 'monster' && f.kind !== 'objective') || shown(s, f.room));
  const current = (s: PlayState) => (s.phase === 'turns' ? s.order[s.turn] : undefined);
  const blocking = (s: PlayState, hex: Hex) => s.props.some(p => !p.gone && p.kind === 'obstacle' && p.hexes.some(h => hexKey(h) === hexKey(hex)));
  const occupant = (s: PlayState, hex: Hex) => s.figures.find(f => f.alive && hexKey(f.hex) === hexKey(hex));
  const roomsAt = (hex: Hex) => floor.get(hexKey(hex)) ?? [];
  const label = (s: PlayState, id: string) => {
    const f = fig(s, id);
    return f ? (f.kind === 'monster' ? `${f.elite ? 'Elite ' : ''}${f.name}` : f.name) : id;
  };
  /** Shortest walking distance on revealed floor, around obstacles and figures of the other side. */
  function steps(s: PlayState, f: Figure, to: Hex) {
    const goal = hexKey(to);
    const seen = new Set([hexKey(f.hex)]);
    let frontier = [f.hex];
    for (let d = 1; d <= 30 && frontier.length; d++) {
      const nextFrontier: Hex[] = [];
      for (const h of frontier) for (const n of near) {
        const hex = { q: h.q + n.q, r: h.r + n.r };
        const key = hexKey(hex);
        if (seen.has(key) || !roomsAt(hex).some(r => shown(s, r)) || blocking(s, hex)) continue;
        if (key === goal) return d;
        const other = occupant(s, hex);
        if (other && (other.kind === 'monster') !== (f.kind === 'monster')) continue;
        seen.add(key);
        nextFrontier.push(hex);
      }
      frontier = nextFrontier;
    }
    return null;
  }

  // ---- reducer -------------------------------------------------------------
  function controls(s: PlayState, seat: number, f: Figure) {
    if (seat === 0) return true;
    if (f.kind === 'monster' || f.kind === 'objective') return true; // Any player may run the monsters and objectives.
    const owner = f.kind === 'hero' ? heroOf(s, f.id) : heroOf(s, f.owner ?? '');
    return owner?.seat === seat;
  }
  const seatHero = (s: PlayState, seat: number) => s.heroes.find(h => h.seat === seat);
  const ruling = (seat: number, reason?: string) => ` (ruling by seat ${seat + 1}${reason ? `: ${reason}` : ''})`;

  function drawModifier(s: PlayState, deck: Deck) {
    if (!deck.draw.length) { deck.draw = shuffle(s, deck.discard); deck.discard = []; }
    const card = deck.draw.shift() ?? '+0';
    // Drawn bless and curse cards go back to the supply, not the discard pile, and do not force a reshuffle.
    if (isBlessOrCurse(card)) return card;
    deck.discard.push(card);
    const { value } = parseModifier(card);
    if (value === 'x2' || value === 'null') deck.reshuffle = true;
    return card;
  }
  /** Draws rolling modifiers until one that is not rolling (at most a whole deck). */
  function drawChain(s: PlayState, deck: Deck) {
    const chain = [drawModifier(s, deck)];
    while (parseModifier(chain[chain.length - 1]).rolling && chain.length < 40) chain.push(drawModifier(s, deck));
    return chain;
  }

  const hasCondition = (f: Figure, c: Condition) => f.conditions.includes(c);
  const dropCondition = (f: Figure, c: Condition) => { f.conditions = f.conditions.filter(x => x !== c); f.expiring = f.expiring.filter(x => x !== c); };
  /**
   * Suffering damage from any source. Ward halves it (rounded down) and
   * brittle doubles it, each then removed; with both they cancel and both
   * are removed. Any damage ends regenerate. (Frosthaven rulebook, conditions.)
   */
  function damage(s: PlayState, f: Figure, amount: number, why: string): string {
    if (amount <= 0) return '';
    let text = '';
    if (hasCondition(f, 'ward') && hasCondition(f, 'brittle')) { dropCondition(f, 'ward'); dropCondition(f, 'brittle'); text += ` ${label(s, f.id)}'s ward and brittle cancel out.`; }
    else if (hasCondition(f, 'ward')) { amount = Math.floor(amount / 2); dropCondition(f, 'ward'); text += ` Ward halves the damage to ${label(s, f.id)}.`; }
    else if (hasCondition(f, 'brittle')) { amount *= 2; dropCondition(f, 'brittle'); text += ` Brittle doubles the damage to ${label(s, f.id)}.`; }
    if (amount <= 0) return `${text} ${label(s, f.id)} suffers no damage.`;
    if (hasCondition(f, 'regenerate')) { dropCondition(f, 'regenerate'); text += ` ${label(s, f.id)} loses regenerate.`; }
    f.hp = Math.max(0, f.hp - amount);
    text += ` ${label(s, f.id)} suffers ${amount} (${why}), ${f.hp}/${f.maxHp} HP.`;
    if (f.hp === 0) text += kill(s, f);
    return text;
  }
  function kill(s: PlayState, f: Figure) {
    f.alive = false;
    if (f.kind === 'hero') {
      const h = heroOf(s, f.id)!;
      h.exhausted = true;
      // An exhausted character's summons leave the board with them.
      const gone = s.figures.filter(x => x.alive && x.kind === 'summon' && x.owner === f.id);
      for (const x of gone) x.alive = false;
      return ` ${f.name} is exhausted.${gone.length ? ` ${gone.map(x => x.name).join(', ')} ${gone.length === 1 ? 'is' : 'are'} removed.` : ''}`;
    }
    if (f.kind === 'monster') {
      if (!dropsCoins) return ` ${label(s, f.id)} dies.`;
      s.props.push({ id: `c${s.props.length}`, kind: 'loot', prefab: 'Coin', hex: f.hex, hexes: [f.hex], room: f.room, rotation: 0, gone: false, open: false, value: 1 });
      return ` ${label(s, f.id)} dies and drops a coin.`;
    }
    return ` ${f.name} is destroyed.`;
  }

  function reveal(s: PlayState, rooms: string[]): string {
    const fresh = rooms.filter(r => !s.revealed.includes(r));
    if (!fresh.length) return '';
    s.revealed.push(...fresh);
    // Generated doors do not know which section the book reads behind them: suggest it instead of reading it.
    const hinted = Object.entries(sectionRooms).filter(([id, list]) => list.some(r => fresh.includes(r)) && !(s.sections ?? []).includes(id)).map(([id]) => id);
    const appeared = s.figures.filter(f => f.alive && f.kind === 'monster' && fresh.includes(f.room));
    let text = ` Revealed ${fresh.map(r => scenario.rooms.find(x => x.id === r)?.name ?? r).join(', ')}: ${appeared.length ? appeared.map(f => label(s, f.id)).join(', ') : 'no monsters'}.`;
    if (hinted.length) text += ` If the book reads section ${hinted.join(' or ')} here, use Read section for its rules.`;
    // Newly revealed monsters act this round if their initiative has not passed.
    if (s.phase === 'turns') {
      const now = s.order[s.turn]?.initiative ?? 0;
      const heroNow = s.order[s.turn]?.kind === 'hero';
      for (const classId of new Set(appeared.map(f => f.classId))) {
        if (s.order.some(e => e.kind === 'monster' && e.classId === classId)) continue;
        const card = drawMonsterCard(s, classId);
        if (card === null) continue;
        const initiative = content.monsterCards.get(card)?.initiative ?? 99;
        // Characters win initiative ties, so a monster tied with the current character still acts.
        if (initiative < now || (initiative === now && !heroNow)) { text += ` ${monsterName(classId)} drew ${initiative} and waits for next round.`; continue; }
        const at = s.order.findIndex((e, i) => i > s.turn && (e.initiative > initiative || (e.initiative === initiative && e.kind === 'monster')));
        s.order.splice(at < 0 ? s.order.length : at, 0, { kind: 'monster', classId, initiative });
        text += ` ${monsterName(classId)} acts at ${initiative} this round.`;
      }
    }
    return text;
  }
  function drawMonsterCard(s: PlayState, classId: string) {
    const deck = s.monsterDecks[classId];
    if (!deck) return null;
    if (deck.current !== null) return deck.current;
    if (!deck.draw.length) { deck.draw = shuffle(s, deck.discard); deck.discard = []; }
    deck.current = deck.draw.shift() ?? null;
    return deck.current;
  }

  function openDoor(s: PlayState, door: Prop) {
    door.open = true;
    // A door that names a section reads it: its rooms and rules come into play.
    if (door.section && !(s.sections ?? []).includes(door.section)) return ` Door opened.${readSection(s, door.section)}${reveal(s, roomsAt(door.hex))}`;
    return ` Door opened.${reveal(s, roomsAt(door.hex))}`;
  }

  /** A heal: on a poisoned figure it only removes poison; otherwise it restores HP and removes wound. */
  /** A heal removes wound, poison, brittle, bane, infect and rupture; poison and infect also stop it restoring HP. */
  /** A monster id no figure has had: setup numbers monsters by scenario slot and skips absent ones, so the figure count can collide. */
  function nextMonsterId(s: PlayState) {
    const used = s.figures.map(f => /^m(\d+)$/.exec(f.id)).filter(Boolean).map(m => Number(m![1]));
    return `m${Math.max(content.scenario.monsters.length - 1, ...used) + 1}`;
  }

  function heal(s: PlayState, f: Figure, amount: number) {
    if (!modern) {
      if (f.conditions.includes('poison')) {
        f.conditions = f.conditions.filter(c => c !== 'poison');
        return ` ${label(s, f.id)} is healed; the heal only removes poison.`;
      }
      const healed = Math.min(f.maxHp - f.hp, amount);
      f.hp += healed;
      const wound = f.conditions.includes('wound');
      f.conditions = f.conditions.filter(c => c !== 'wound');
      return ` ${label(s, f.id)} heals ${healed}${wound ? ' and is no longer wounded' : ''}, ${f.hp}/${f.maxHp} HP.`;
    }
    const removed = f.conditions.filter(c => cleared.includes(c));
    for (const c of removed) dropCondition(f, c);
    const blocked = removed.filter(c => preventsHeal.includes(c));
    const also = removed.filter(c => !preventsHeal.includes(c));
    const suffix = also.length ? ` and is no longer ${also.join(', ')}` : '';
    if (blocked.length) return ` ${label(s, f.id)} is healed; the heal only removes ${blocked.join(' and ')}${suffix}.`;
    const healed = Math.min(f.maxHp - f.hp, amount);
    f.hp += healed;
    return ` ${label(s, f.id)} heals ${healed}${suffix}, ${f.hp}/${f.maxHp} HP.`;
  }

  /** Gives a figure a condition, honouring immunities and safeguard. */
  function inflict(s: PlayState, t: Figure, c: Condition, immune: string[]): string {
    if (immune.includes(c)) return ` ${label(s, t.id)} is immune to ${c}.`;
    if (negative.includes(c) && hasCondition(t, 'safeguard')) { dropCondition(t, 'safeguard'); return ` ${label(s, t.id)}'s safeguard prevents ${c}.`; }
    if (!t.conditions.includes(c)) t.conditions.push(c);
    t.expiring = t.expiring.filter(x => x !== c);
    const past: Record<string, string> = { poison: 'poisoned', wound: 'wounded', stun: 'stunned', muddle: 'muddled', disarm: 'disarmed', immobilize: 'immobilized', impair: 'impaired', strengthen: 'strengthened', infect: 'infected', empower: 'empowered', enfeeble: 'enfeebled', chill: 'chilled', ward: 'warded', bane: 'baned' };
    return ` ${label(s, t.id)} is ${past[c] ?? c}.`;
  }

  /** The modifier deck a figure draws from: its own, its summoner's, or the monsters'. */
  const deckOf = (s: PlayState, f: Figure) => (f.kind === 'monster' ? s.monsterModifiers : heroOf(s, f.kind === 'hero' ? f.id : f.owner ?? '')?.deck ?? s.monsterModifiers);
  /**
   * Shuffles a bless or curse card into a figure's modifier deck. Ten blesses
   * in all decks together; ten monster curses and, separately, ten curses
   * across the characters' decks (Secretariat's AttackModifierManager).
   */
  function addModifierCard(s: PlayState, f: Figure, card: 'bless' | 'curse'): string {
    const decks = card === 'bless' ? [s.monsterModifiers, ...s.heroes.map(h => h.deck)]
      : f.kind === 'monster' ? [s.monsterModifiers] : s.heroes.map(h => h.deck);
    const inPlay = decks.reduce((n, d) => n + d.draw.filter(c => c === card).length, 0);
    if (inPlay >= MAX_BLESS) return ` No ${card} cards are left to give ${label(s, f.id)}.`;
    if (card === 'curse' && hasCondition(f, 'safeguard')) { dropCondition(f, 'safeguard'); return ` ${label(s, f.id)}'s safeguard prevents the curse.`; }
    if (card === 'curse' && f.kind === 'monster' && figureStats(s, f)?.immunities.map(i => i.toLowerCase()).includes('curse')) return ` ${label(s, f.id)} is immune to curse.`;
    const deck = deckOf(s, f);
    const step = next(s.rng); s.rng = step.rng;
    deck.draw.splice(Math.floor(step.value * (deck.draw.length + 1)), 0, card);
    return ` A ${card} card is shuffled into ${f.kind === 'monster' ? 'the monster' : `${label(s, f.id)}'s`} modifier deck.`;
  }

  /** Frosthaven: each loot token draws a loot card. Money is worth gold by scenario level; materials and herbs depend on party size. */
  function drawLoot(s: PlayState, f: Figure, tokens: number): string {
    const deck = s.lootDeck!;
    const h = heroOf(s, f.id);
    let text = '';
    for (let i = 0; i < tokens; i++) {
      const card = deck.draw.shift();
      if (!card) { text += ' The loot deck is empty.'; break; }
      deck.drawn++;
      const amount = card.values[s.players >= 4 ? 0 : s.players === 3 ? 1 : 2];
      if (card.type === 'money') {
        const gold = amount * GOLD_PER_COIN[Math.min(7, s.level)];
        if (h) h.coins += gold;
        text += ` ${f.name} loots ${gold} gold.`;
      } else if (card.type === 'random_item' || card.type.startsWith('special')) {
        text += ` ${f.name} draws a ${card.type === 'random_item' ? 'random item' : 'special'} loot card (resolve it from the book).`;
      } else {
        if (h) h.resources = { ...(h.resources ?? {}), [card.type]: (h.resources?.[card.type] ?? 0) + amount };
        text += ` ${f.name} loots ${amount} ${card.type}.`;
      }
    }
    return text;
  }

  function lootHex(s: PlayState, f: Figure) {
    let text = '';
    for (const p of s.props) if (!p.gone && hexKey(p.hex) === hexKey(f.hex)) text += lootProp(s, f, p);
    return text;
  }
  /** Picks up one money token or treasure for a character. */
  function lootProp(s: PlayState, f: Figure, p: Prop) {
    const h = heroOf(s, f.id);
    let text = '';
    {
      if (p.kind === 'loot' && s.lootDeck) {
        p.gone = true;
        text += drawLoot(s, f, p.value ?? 1);
      } else if (p.kind === 'loot') {
        p.gone = true;
        const gold = (p.value ?? 1) * GOLD_PER_COIN[Math.min(7, s.level)];
        if (h) h.coins += gold;
        text += ` ${f.name} loots ${gold} gold.`;
      } else if (p.kind === 'chest') {
        p.gone = true;
        if (h) h.treasures = [...(h.treasures ?? []), p.treasure ?? '?'];
        text += p.treasure && p.treasure !== 'G' ? ` ${f.name} opens treasure ${p.treasure} (its reward goes to the campaign with the results).` : ` ${f.name} opens a treasure chest (resolve its reward from the book).`;
      }
    }
    return text;
  }

  // ---- scenario special rules ---------------------------------------------
  const ruleVars = (s: PlayState) => ({ R: s.round, C: s.players, L: s.level });
  function matches(f: Figure, id: RuleIdentifier) {
    let re: RegExp;
    try { re = new RegExp(`^(?:${id.name ?? '.*'})$`); } catch { return false; }
    switch (id.type) {
      case 'character': return f.kind === 'hero' && re.test(f.classId);
      case 'characterWithSummon': return (f.kind === 'hero' || f.kind === 'summon') && re.test(f.kind === 'hero' ? f.classId : f.owner ?? '');
      case 'monster': return f.kind === 'monster' && re.test(f.classId) && (!id.number || evalExpr(id.number, { N: f.standee }) !== 0);
      case 'objective': return f.kind === 'objective' && re.test(f.classId);
      case 'enemies': return f.kind === 'monster' || (f.kind === 'objective' && !f.ally);
      case 'all': return f.kind !== 'objective' || re.test(f.classId);
      default: return false;
    }
  }
  const CHECKS = ['dead', 'killed', 'present', 'exhausted'];
  /** Whether a rule's conditions on the board hold (a dead escort, two graves destroyed, ...). */
  function checksHold(s: PlayState, r: ScenarioRule) {
    return r.figures.filter(x => CHECKS.includes(x.type)).every(x => {
      // Only figures on the board: objectives behind closed doors are not there yet.
      const all = s.figures.filter(f => shown(s, f.room) && matches(f, x.identifier));
      switch (x.type) {
        case 'dead': return all.length > 0 && all.every(f => !f.alive && !f.removed);
        case 'killed': {
          const dead = all.filter(f => !f.alive && !f.removed).length;
          return x.value === 'all' ? all.length > 0 && dead === all.length : dead >= evalFormula(x.value ?? 1, s.players, s.level);
        }
        case 'present': return all.some(f => f.alive);
        case 'exhausted': { const hs = s.heroes.filter(h => matches(fig(s, h.id)!, x.identifier)); return hs.length > 0 && hs.every(h => h.exhausted); }
        default: return true;
      }
    });
  }
  function ruleLive(s: PlayState, r: ScenarioRule, key: string) {
    if (r.requires.length || (s.rulesDisabled ?? []).includes(r.id) || (s.rulesFired ?? []).includes(key)) return false;
    if (r.section && !(s.sections ?? []).includes(r.section)) return false;
    return evalExpr(r.round, ruleVars(s)) !== 0 && checksHold(s, r);
  }
  /** Fires the rules of one kind: at the start of a round, at its end, or whenever their checks hold. */
  function runRules(s: PlayState, when: 'start' | 'end' | 'always'): string {
    let text = '';
    for (const r of rules) {
      if (s.result) break;
      const kind = r.always ? 'always' : r.start ? 'start' : 'end';
      if (kind !== when) continue;
      // Once rules fire a single time; repeating always-rules at most once a round.
      const key = r.once ? r.id : `${r.id}@${s.round}`;
      if (!ruleLive(s, r, key)) continue;
      if (r.once || kind === 'always') s.rulesFired = [...(s.rulesFired ?? []), key];
      text += fireRule(s, r);
    }
    return text;
  }
  function fireRule(s: PlayState, r: ScenarioRule): string {
    let text = r.note ? ` Scenario rule: ${r.note}` : ' Scenario rule applies.';
    if (!/[.!?]$/.test(text)) text += '.';
    for (const e of r.elements) {
      const el = e.type as Element;
      if (!(el in s.elements)) continue;
      s.elements[el] = e.state === 'strong' ? 2 : e.state === 'waning' ? 1 : 0;
      text += ` ${el} is ${e.state === 'strong' ? 'strong' : e.state === 'waning' ? 'waning' : 'inert'}.`;
    }
    for (const x of r.figures.filter(f => !CHECKS.includes(f.type))) {
      const targets = s.figures.filter(f => f.alive && matches(f, x.identifier));
      const value = x.value ?? '';
      for (const f of targets) {
        const ignores = x.scenarioEffect && f.kind === 'hero' && (heroOf(s, f.id)?.member as { ignoreScenarioEffects?: boolean }).ignoreScenarioEffects;
        if (ignores) { text += ` ${label(s, f.id)} ignores the scenario effect.`; continue; }
        switch (x.type) {
          case 'damage': text += damage(s, f, evalFormula(value, s.players, s.level, { H: f.maxHp }), 'scenario rule'); break;
          case 'heal': text += heal(s, f, evalFormula(value, s.players, s.level, { H: f.maxHp })); break;
          case 'gainCondition': case 'permanentCondition':
            if ((conditionNames as readonly string[]).includes(String(value))) text += inflict(s, f, String(value) as Condition, (figureStats(s, f)?.immunities ?? []).map(i => i.toLowerCase()));
            break;
          case 'loseCondition': case 'losePermanentCondition':
            if ((conditionNames as readonly string[]).includes(String(value))) { dropCondition(f, String(value) as Condition); text += ` ${label(s, f.id)} loses ${value}.`; }
            break;
          case 'amAdd': {
            const [card, n] = String(value).split(':');
            if (card === 'bless' || card === 'curse') for (let k = 0; k < (Number(n) || 1); k++) text += addModifierCard(s, f, card);
            break;
          }
          case 'setHp': {
            f.hp = Math.max(0, Math.min(f.maxHp, evalFormula(value, s.players, s.level, { H: f.maxHp })));
            text += ` ${label(s, f.id)} is set to ${f.hp} HP.`;
            if (f.hp === 0) text += kill(s, f);
            break;
          }
          case 'remove': f.alive = false; f.removed = true; text += ` ${label(s, f.id)} is removed.`; break;
          case 'discard': text += ` ${label(s, f.id)} must discard ${value || 'a'} card${value === '1' ? '' : 's'} (do it by hand).`; break;
          default: text += ` (${x.type} for ${label(s, f.id)}: apply by hand.)`;
        }
      }
    }
    // F in a spawn count: figures the rule's "present" check sees, or the ones its "dead" check is missing (Secretariat's spawnCount).
    const watch = r.figures.find(x => x.type === 'present' || x.type === 'dead');
    const alive = watch ? s.figures.filter(f => f.alive && shown(s, f.room) && matches(f, watch.identifier)).length : 0;
    const most = watch && String(watch.value ?? '').includes(':') ? evalFormula(String(watch.value).split(':')[1], s.players, s.level) : 0;
    const F = watch?.type === 'present' ? alive : Math.max(0, most - alive);
    for (const sp of r.spawns) {
      if ((sp as { manual?: boolean }).manual && sp.count === undefined) { text += ` Spawn ${String(sp.monster?.name ?? 'monster').split(':')[0]} by hand.`; continue; }
      text += spawn(s, sp.monster, sp.count ?? 1, F);
    }
    for (const id of r.sections) text += readSection(s, id);
    if (r.disable.length) s.rulesDisabled = [...(s.rulesDisabled ?? []), ...r.disable];
    if (r.finish) { s.result = r.finish; text += ` Scenario ${r.finish}.`; }
    return text;
  }
  /** Places spawned monsters in the newest revealed room, on the free hexes nearest its centre. */
  function spawn(s: PlayState, monster: Record<string, unknown>, countExpr: string | number, F = 0) {
    const [classId, offset] = String(monster.name ?? '').split(':');
    if (!content.monsters.has(classId)) return ` (Spawn ${classId}: not in this import.)`;
    const type = monster.type ?? monster[`player${Math.max(2, s.players)}`];
    if (type !== 'normal' && type !== 'elite' && type !== 'boss') return '';
    const count = Math.max(0, evalFormula(countExpr, s.players, s.level, { F }));
    if (!count) return '';
    const roomId = s.revealed[s.revealed.length - 1];
    const room = scenario.rooms.find(r => r.id === roomId);
    if (!room) return '';
    const cq = room.tiles.reduce((a, h) => a + h.q, 0) / room.tiles.length; const cr = room.tiles.reduce((a, h) => a + h.r, 0) / room.tiles.length;
    const free = room.tiles.filter(h => !occupant(s, h) && !blocking(s, h)).sort((a, b) => distance(a, { q: Math.round(cq), r: Math.round(cr) }) - distance(b, { q: Math.round(cq), r: Math.round(cr) }));
    let text = '';
    for (let k = 0; k < count && free.length; k++) {
      const hex = free.shift()!;
      const elite = type === 'elite';
      const off = Number(offset) || 0;
      const n = s.figures.filter(f => f.kind === 'monster' && f.classId === classId).length + 1;
      const hp = stats(s, classId, elite, off).health;
      s.figures.push({ id: nextMonsterId(s), kind: 'monster', classId, name: `${monsterName(classId)} ${n}`, hex, room: room.id,
        hp, maxHp: hp, elite, standee: n, alive: true, conditions: [], expiring: [], shield: 0, retaliate: 0, ...(off ? { levelOffset: off } : {}) });
      text += ` ${elite ? 'Elite ' : ''}${monsterName(classId)} ${n} spawns.`;
    }
    if (!s.monsterDecks[classId]) s.monsterDecks[classId] = { draw: shuffle(s, content.monsters.get(classId)?.deck ?? []), discard: [], current: null };
    return text;
  }
  /** Reads a scenario section: its rooms are revealed and its rules come into play. */
  function readSection(s: PlayState, id: string) {
    if ((s.sections ?? []).includes(id)) return '';
    s.sections = [...(s.sections ?? []), id];
    return ` Section ${id} is read.${reveal(s, sectionRooms[id] ?? []).replace(/ If the book reads section [^.]*\./, '')}`;
  }

  // ---- card effects ------------------------------------------------------
  /** Shield and retaliate from persistent card halves still in play. */
  function persistentBonus(s: PlayState, f: Figure) {
    const h = f.kind === 'hero' ? heroOf(s, f.id) : undefined;
    let shield = 0; let retaliate = 0;
    for (const [id, half] of Object.entries(h?.persistent ?? {})) {
      const card = Number(id);
      if (!h!.active.includes(card) && !h!.used.some(u => u.card === card)) continue;
      for (const e of content.cards.get(card)?.[half].effects ?? []) {
        if (e.type === 'shield' && e.self) shield += e.value;
        if (e.type === 'retaliate' && e.self) retaliate += e.value;
      }
    }
    return { shield, retaliate };
  }
  /**
   * Applies what a played half does to the character itself (shield,
   * retaliate, heals and conditions on self, bless, loot, element
   * consumption) and sets up its attack for the resolver. Effects on other
   * figures, moves and summons stay with the player.
   */
  function applyHalf(s: PlayState, h: Hero, card: number, half: Half, consume: boolean): string {
    const raw = content.cards.get(card)?.[half];
    const f = fig(s, h.id)!;
    if (!raw?.effects?.length || !f.alive) return '';
    const data = { ...raw, effects: enhanced(raw, h.member.enhancements?.filter(e => e.card === card && e.half === half) ?? [], h) };
    let text = '';
    const persistent = data.active === 'Persistent';
    let attack: PendingAttack | null = null;
    const self = (e: HalfEffect) => {
      switch (e.type) {
        case 'shield': case 'retaliate':
          if (!e.self) { text += ` ${e.type === 'shield' ? 'Shield' : 'Retaliate'} ${e.value} for allies: apply with the bonus control.`; break; }
          if (persistent) h.persistent = { ...(h.persistent ?? {}), [card]: half };
          else if (e.type === 'shield') f.shield += e.value; else f.retaliate += e.value;
          text += ` ${f.name} gains ${e.type} ${e.value}${persistent ? ' while the card is active' : ' this round'}.`;
          break;
        case 'heal': if (e.self) text += heal(s, f, e.value); break;
        case 'condition':
          if (!e.self) break;
          if (e.name === 'bless') text += addModifierCard(s, f, 'bless');
          else if ((conditionNames as readonly string[]).includes(e.name)) text += inflict(s, f, e.name as Condition, []);
          break;
        case 'loot':
          h.loot = Math.max(h.loot ?? 0, e.value);
          text += ` Loot ${e.value} at the end of the turn.`;
          break;
        case 'attack':
          attack = { hero: h.id, value: e.value, range: e.range, target: e.target, pierce: e.pierce, conditions: e.conditions.filter(c => c !== 'curse'),
            push: e.push, pull: e.pull, area: e.area, curse: e.conditions.includes('curse'), source: content.cards.get(card)?.name ?? '' };
          break;
        default: break;
      }
    };
    for (const e of data.effects) {
      if (e.type !== 'consume') { self(e); continue; }
      const els = e.elements.filter(x => x in s.elements) as Element[];
      if (!consume || !els.length || els.some(x => !s.elements[x])) continue;
      for (const x of els) s.elements[x] = 0;
      text += ` Consumed ${els.join(' and ')}.`;
      const b = e.bonus;
      if (attack) {
        const a: PendingAttack = attack;
        a.value += b.attack ?? 0; a.range += b.range ?? 0; a.target += b.target ?? 0; a.pierce += b.pierce ?? 0; a.push += b.push ?? 0; a.pull += b.pull ?? 0;
        a.conditions = [...a.conditions, ...(b.conditions ?? []).filter(c => c !== 'curse' && !['strengthen', 'invisible', 'regenerate', 'ward', 'bless', 'safeguard'].includes(c))];
        if (b.conditions?.includes('curse')) a.curse = true;
      }
      if (b.heal) text += heal(s, f, b.heal);
      if (b.shield) { f.shield += b.shield; text += ` ${f.name} gains shield ${b.shield} this round.`; }
      for (const c of b.conditions ?? []) if (['strengthen', 'invisible', 'regenerate', 'ward', 'safeguard'].includes(c)) text += inflict(s, f, c as Condition, []);
      for (const x of e.effects) self(x);
    }
    if (attack) {
      const a: PendingAttack = attack;
      s.pendingAttack = a;
      text += ` Attack ${a.value}${a.range ? `, range ${a.range}` : ''}${a.target > 1 ? `, target ${a.target}` : ''}${a.pierce ? `, pierce ${a.pierce}` : ''}${a.conditions.length ? `, ${a.conditions.join(', ')}` : ''}${a.curse ? ', curse' : ''}${a.push ? `, push ${a.push}` : ''}${a.pull ? `, pull ${a.pull}` : ''} is ready in the resolver.`;
    }
    return text;
  }

  /**
   * A half's effects with this character's enhancement stickers applied: +1 to
   * the value (or to a sub-action such as range on an attack), an added
   * condition, jump, or an element to infuse at the end of the turn.
   */
  function enhanced(half: { effects?: HalfEffect[]; slots?: { path: string; action: string }[] }, stickers: Enhancement[], h: Hero): HalfEffect[] {
    const effects = structuredClone(half.effects ?? []);
    for (const e of stickers) {
      const slot = half.slots?.find(x => x.path === e.slot);
      if (!slot) continue;
      const base = slot.action.split(':')[0];
      const top = !e.slot.includes('.');
      // The effect the sticker sits on: same type, in the same order among the half's top-level slots.
      const nth = (type: string) => {
        const order = (half.slots ?? []).filter(x => !x.path.includes('.') && x.action.split(':')[0] === type).findIndex(x => x.path === slot.path);
        return effects.filter(x => x.type === type)[Math.max(0, order)];
      };
      const parent = top ? nth(base) : effects.find(x => x.type === 'attack') ?? effects.find(x => x.type === 'heal') ?? effects[0];
      if (!parent) continue;
      if (e.sticker === 'plus1') {
        const p = parent as Record<string, unknown>;
        const key = top ? 'value' : base;
        if (typeof p[key] === 'number') p[key] = (p[key] as number) + 1;
      } else if (e.sticker === 'jump' && parent.type === 'move') parent.jump = true;
      else if (e.sticker.startsWith('condition:')) {
        const c = e.sticker.slice(10);
        if (parent.type === 'attack') parent.conditions = [...parent.conditions, c];
        else if (parent.type === 'heal' || parent.type === 'shield' || parent.type === 'retaliate') effects.push({ type: 'condition', name: c, self: parent.self, range: parent.range });
      } else if (e.sticker.startsWith('element:')) {
        const el = e.sticker.slice(8);
        if ((elementNames as readonly string[]).includes(el)) h.infuse = [...(h.infuse ?? []), el as Element];
      }
    }
    return effects;
  }

  function startTurn(s: PlayState): string {
    const entry = current(s);
    if (!entry) return '';
    if (entry.kind === 'hero' && heroOf(s, entry.id)?.exhausted) return finishTurn(s);
    const actors = entry.kind === 'hero' ? s.figures.filter(f => f.alive && (f.id === entry.id || f.owner === entry.id))
      : s.figures.filter(f => visible(s, f) && f.kind === 'monster' && f.classId === entry.classId);
    let text = '';
    for (const f of actors) {
      // Snapshot what ends with this turn; bane counts only if the figure had it when the turn began.
      f.expiring = f.conditions.filter(c => expiring.includes(c) || c === 'bane');
      // Regenerate heals first, so it removes a wound before the wound bites.
      if (f.conditions.includes('regenerate')) text += ` Regenerate:${heal(s, f, 1)}`;
      if (f.alive && f.conditions.includes('wound')) text += damage(s, f, 1, 'wound');
    }
    // A character the wound just exhausted has no turn to take.
    if (entry.kind === 'hero' && heroOf(s, entry.id)?.exhausted) return text + finishTurn(s);
    if (entry.kind === 'monster') {
      const deltas = monsterCardDeltas(content.monsterCards.get(s.monsterDecks[entry.classId]?.current ?? -1));
      for (const f of actors) { f.shield += deltas.shield; f.retaliate += deltas.retaliate; }
      if (!actors.some(f => f.alive)) return text;
    }
    return text;
  }

  function finishTurn(s: PlayState): string {
    const entry = current(s);
    let text = '';
    if (entry) {
      const actors = s.figures.filter(f => f.alive && (entry.kind === 'hero' ? f.id === entry.id || f.owner === entry.id : f.kind === 'monster' && f.classId === entry.classId));
      for (const f of actors) {
        // Bane: 10 damage at the end of the figure's next turn, then removed.
        if (f.conditions.includes('bane') && f.expiring.includes('bane')) { dropCondition(f, 'bane'); text += damage(s, f, 10, 'bane'); }
        f.conditions = f.conditions.filter(c => !f.expiring.includes(c));
        f.expiring = [];
      }
      if (entry.kind === 'monster') {
        const card = content.monsterCards.get(s.monsterDecks[entry.classId]?.current ?? -1);
        for (const e of [card?.data?.Infuse ?? []].flat()) {
          const el = String(e).toLowerCase() as Element;
          if (el in s.elements) { s.elements[el] = 2; text += ` ${monsterName(entry.classId)} infuses ${el}.`; }
        }
      }
    }
    s.turn++;
    // Skip entries whose figures are all gone.
    while (s.turn < s.order.length) {
      const e = s.order[s.turn];
      const live = e.kind === 'hero' ? !heroOf(s, e.id)?.exhausted
        : s.figures.some(f => visible(s, f) && f.kind === 'monster' && f.classId === e.classId);
      if (live) break;
      s.turn++;
    }
    if (s.turn >= s.order.length) return text + endRound(s);
    const e = s.order[s.turn];
    return text + ` Next: ${e.kind === 'hero' ? heroOf(s, e.id)!.member.name : monsterName(e.classId)} (${e.initiative}).` + startTurn(s);
  }

  function endRound(s: PlayState) {
    let text = runRules(s, 'end') + ` Round ${s.round} ends.`;
    for (const el of elementNames) if (s.elements[el]) s.elements[el]--;
    for (const f of s.figures) { f.shield = 0; f.retaliate = 0; }
    for (const h of s.heroes) {
      for (const id of [...h.active]) {
        const card = content.cards.get(id);
        const played = h.activeHalves?.[id];
        const half = played ? card?.[played] : card?.top.active === 'Round' ? card.top : card?.bottom.active === 'Round' ? card.bottom : undefined;
        const round = half?.active === 'Round' ? half : null;
        if (round) {
          h.active = h.active.filter(c => c !== id);
          (round.lost ? h.lost : h.discard).push(id);
        }
      }
      if (h.deck.reshuffle) { h.deck = { draw: shuffle(s, [...h.deck.draw, ...h.deck.discard]), discard: [], reshuffle: false }; text += ` ${h.member.name}'s modifiers reshuffled.`; }
      h.plan = null; h.used = []; h.rested = false; h.shortRest = null;
    }
    for (const [classId, deck] of Object.entries(s.monsterDecks)) {
      if (deck.current === null) continue;
      const card = content.monsterCards.get(deck.current);
      if (card?.shuffle) { deck.draw = shuffle(s, [...deck.draw, ...deck.discard, deck.current]); deck.discard = []; text += ` ${monsterName(classId)} deck reshuffled.`; }
      else deck.discard.push(deck.current);
      deck.current = null;
    }
    const mods = s.monsterModifiers;
    if (mods.reshuffle) { s.monsterModifiers = { draw: shuffle(s, [...mods.draw, ...mods.discard]), discard: [], reshuffle: false }; text += ' Monster modifiers reshuffled.'; }
    s.order = []; s.turn = 0; s.phase = 'select'; s.round++;
    for (const h of s.heroes) {
      if (!h.exhausted && h.hand.length < 2 && h.discard.length < 2) {
        h.exhausted = true; const f = fig(s, h.id); if (f) f.alive = false;
        text += ` ${h.member.name} cannot play or rest and is exhausted.`;
      }
    }
    s.pendingAttack = null;
    return text + ` Round ${s.round} begins.` + runRules(s, 'start') + checkResult(s);
  }

  function revealOrder(s: PlayState) {
    const entries: OrderEntry[] = [];
    for (const h of s.heroes) {
      if (h.exhausted || !h.plan) continue;
      if ('rest' in h.plan) entries.push({ kind: 'hero', id: h.id, initiative: 99, second: 99 });
      else {
        const { cards, lead } = h.plan;
        const other = cards.find(c => c !== lead) ?? lead;
        entries.push({ kind: 'hero', id: h.id, initiative: content.cards.get(lead)?.initiative ?? 99, second: content.cards.get(other)?.initiative ?? 99 });
      }
    }
    const classes = new Set(s.figures.filter(f => visible(s, f) && f.kind === 'monster').map(f => f.classId));
    for (const classId of classes) {
      const card = drawMonsterCard(s, classId);
      if (card !== null) entries.push({ kind: 'monster', classId, initiative: content.monsterCards.get(card)?.initiative ?? 99 });
    }
    // Lower initiative first; characters before monsters on a tie; between
    // characters, the second card breaks the tie. Remaining ties are the
    // table's call (swap-order).
    entries.sort((a, b) => a.initiative - b.initiative || (a.kind === b.kind ? 0 : a.kind === 'hero' ? -1 : 1)
      || (a.kind === 'hero' && b.kind === 'hero' ? a.second - b.second : 0));
    s.order = entries; s.turn = 0; s.phase = 'turns';
    const text = ` Initiative: ${entries.map(e => `${e.kind === 'hero' ? heroOf(s, e.id)!.member.name : monsterName(e.classId)} ${e.initiative}`).join(', ')}.`;
    return text + startTurn(s);
  }

  /** Closes card selection once every character still standing is ready. */
  function settleSelect(s: PlayState): string {
    if (s.phase !== 'select' || s.result) return '';
    const standing = s.heroes.filter(h => !h.exhausted);
    if (!standing.length || standing.some(h => !h.plan)) return '';
    return revealOrder(s);
  }

  function checkResult(s: PlayState): string {
    if (s.result) return '';
    if (s.heroes.every(h => h.exhausted)) { s.result = 'lost'; return ' Every character is exhausted: scenario lost.'; }
    for (const goal of scenario.winObjectives) {
      if (/^kill all enemies$/i.test(goal)) {
        if (s.revealed.length === scenario.rooms.length && !s.figures.some(f => f.alive && f.kind === 'monster')) { s.result = 'won'; return ' All enemies are dead: scenario won.'; }
      }
      const named = goal.match(/^kill the (.+)$/i)?.[1];
      if (named) {
        const targets = s.figures.filter(f => f.kind === 'monster' && monsterName(f.classId).toLowerCase() === named.toLowerCase());
        if (targets.length && targets.every(f => !f.alive)) { s.result = 'won'; return ` The ${named} is dead: scenario won.`; }
      }
    }
    return '';
  }

  function act(state: PlayState, seat: number, action: Action): PlayState {
    const s = clone(state);
    s.lastDraw = action.type === 'attack' ? null : s.lastDraw;
    const hero = seatHero(s, seat);
    const entry = current(s);
    const turnHero = entry?.kind === 'hero' ? heroOf(s, entry.id) : undefined;
    const need = (ok: unknown, message: string) => { if (!ok) throw Error(message); };
    const forHero = (id?: string) => (id && seat === 0 ? heroOf(s, id) : hero);
    const actor = seat === 0 ? 'Host' : `Seat ${seat + 1}`;
    if (s.result && !['result', 'note', 'propose', 'dismiss', 'hp', 'condition', 'zone', 'xp', 'item'].includes(action.type)) throw Error('The scenario is over.');
    switch (action.type) {
      case 'claim': {
        const target = heroOf(s, action.hero);
        const who = action.seat ?? seat;
        need(target && who >= 0 && who < s.players, 'Choose a character.');
        need(seat === 0 || (who === seat && (target!.seat === null || target!.seat === seat)), 'Only the host can reassign a taken character.');
        for (const h of s.heroes) if (h.seat === who) h.seat = null;
        target!.seat = who;
        s.event = `Seat ${who + 1} plays ${target!.member.name} the ${target!.className}.`;
        return s;
      }
      case 'plan': {
        // The host may choose for a character whose player has dropped out.
        const hero = forHero(action.hero);
        need(hero && !hero.exhausted, 'Take a character first.');
        need(s.phase === 'select', 'Card selection has closed.');
        const plan = action.plan;
        if (plan && 'cards' in plan) {
          const [a, b] = plan.cards;
          need(a !== b && hero!.hand.includes(a) && hero!.hand.includes(b) && plan.cards.includes(plan.lead), 'Choose two different cards from your hand and a leading card.');
        } else if (plan) need(hero!.discard.length >= 2, 'A long rest needs two cards in your discard pile.');
        hero!.plan = plan;
        s.event = plan ? `${hero!.member.name} is ready.` : `${hero!.member.name} changed their mind.`;
        if (hero!.seat !== seat) s.event += ruling(seat, 'chosen for an absent player');
        s.event += settleSelect(s) + checkResult(s);
        return s;
      }
      case 'short-rest': {
        const hero = forHero(action.hero);
        need(hero && s.phase === 'select' && !hero.plan, 'Short rest happens before you choose cards.');
        if (action.redraw) {
          // Keep the card the rest lost; lose another of the returned cards at random instead.
          const returned = (hero!.shortRest?.returned ?? []).filter(c => hero!.hand.includes(c));
          need(hero!.shortRest && !hero!.shortRest.redrawn && returned.length >= 1, 'You can redraw once, right after a short rest.');
          const f = fig(s, hero!.id)!;
          const keep = hero!.shortRest!.lost;
          hero!.lost = hero!.lost.filter(c => c !== keep);
          const step = next(s.rng); s.rng = step.rng;
          const lose = returned[Math.floor(step.value * returned.length)];
          hero!.hand = hero!.hand.filter(c => c !== lose).concat(keep);
          hero!.lost.push(lose);
          hero!.shortRest = { lost: lose, redrawn: true };
          s.event = `${hero!.member.name} keeps ${content.cards.get(keep)?.name} and loses ${content.cards.get(lose)?.name} instead.${damage(s, f, 1, 'short rest redraw')}`;
          s.event += settleSelect(s) + checkResult(s);
          return s;
        }
        need(hero!.discard.length >= 2 && !hero!.shortRest, 'A short rest needs two cards in your discard pile.');
        const step = next(s.rng); s.rng = step.rng;
        const lose = hero!.discard[Math.floor(step.value * hero!.discard.length)];
        const returned = hero!.discard.filter(c => c !== lose);
        hero!.hand.push(...returned);
        hero!.discard = [];
        hero!.lost.push(lose);
        hero!.shortRest = { lost: lose, redrawn: false, returned };
        s.event = `${hero!.member.name} short rests and loses ${content.cards.get(lose)?.name} at random.`;
        return s;
      }
      case 'swap-order': {
        need(s.phase === 'turns' && action.index > s.turn && action.index + 1 < s.order.length, 'Choose two upcoming turns.');
        const [a, b] = [s.order[action.index], s.order[action.index + 1]];
        [s.order[action.index], s.order[action.index + 1]] = [b, a];
        const name = (e: OrderEntry) => (e.kind === 'hero' ? heroOf(s, e.id)!.member.name : monsterName(e.classId));
        s.event = `${name(b)} now acts before ${name(a)}.${a.initiative !== b.initiative ? ruling(seat, action.reason) : ` Tie broken by seat ${seat + 1}.`}`;
        return s;
      }
      case 'use': {
        need(turnHero && (turnHero.seat === seat || seat === 0), 'It is not your turn.');
        const plan = turnHero!.plan;
        need(plan && 'cards' in plan, 'A long-resting character plays no cards.');
        const cards = (plan as { cards: number[] }).cards;
        const used = turnHero!.used;
        need(used.length < 2 && !used.some(u => u.half === action.half), `You already played a ${action.half} half.`);
        if (action.card === 'basic') {
          need(used.filter(u => u.card !== 'basic').length < 2, 'Both cards are used.');
        } else {
          need(cards.includes(action.card) && !used.some(u => u.card === action.card), 'That card is not available.');
        }
        used.push({ card: action.card, half: action.half });
        const face = action.card === 'basic' ? null : content.cards.get(action.card);
        const xp = face?.[action.half].xp ?? 0;
        turnHero!.xp += xp;
        s.event = `${turnHero!.member.name} plays ${face ? `the ${action.half} of ${face.name}` : action.half === 'top' ? 'a basic Attack 2' : 'a basic Move 2'}${xp ? ` (+${xp} XP)` : ''}.`;
        if (action.card === 'basic' && action.half === 'top') s.pendingAttack = { hero: turnHero!.id, value: 2, range: 0, target: 1, pierce: 0, conditions: [], push: 0, pull: 0, area: false, curse: false, source: 'basic attack' };
        else if (action.card !== 'basic') {
          const snapshot = () => JSON.stringify([fig(s, turnHero!.id), s.elements, turnHero!.persistent, turnHero!.deck.draw.length, turnHero!.loot, turnHero!.infuse]);
          const before = snapshot();
          s.event += applyHalf(s, turnHero!, action.card, action.half, action.consume !== false);
          if (before !== snapshot()) used[used.length - 1].applied = true;
        }
        return s;
      }
      case 'unuse': {
        need(turnHero && (turnHero.seat === seat || seat === 0) && turnHero.used.length, 'Nothing to take back.');
        need(!turnHero!.used[turnHero!.used.length - 1].applied, 'That half already took effect. Restore an earlier revision from the game log to undo it.');
        const u = turnHero!.used.pop()!;
        const xp = u.card === 'basic' ? 0 : content.cards.get(u.card)?.[u.half].xp ?? 0;
        turnHero!.xp -= xp;
        s.event = `${turnHero!.member.name} takes back a ${u.half} half.`;
        return s;
      }
      case 'move': {
        const f = fig(s, action.figure);
        need(f && visible(s, f) && controls(s, seat, f), 'You cannot move that figure.');
        const key = hexKey(action.hex);
        const rooms = roomsAt(action.hex);
        need(rooms.length, 'That hex is not floor.');
        const door = s.props.find(p => p.kind === 'door' && hexKey(p.hex) === key);
        need(rooms.some(r => shown(s, r)) || door, 'That room is not revealed.');
        need(!blocking(s, action.hex), 'An obstacle fills that hex.');
        need(!occupant(s, action.hex), 'Another figure is there.');
        const d = steps(s, f!, action.hex);
        const from = f!.hex;
        f!.hex = { q: action.hex.q, r: action.hex.r };
        if (rooms.some(r => shown(s, r))) f!.room = rooms.find(r => shown(s, r))!;
        const outOfTurn = entry && !(entry.kind === 'hero' ? f!.id === entry.id || f!.owner === entry.id : f!.kind === 'monster' && f!.classId === entry.classId);
        s.event = `${label(s, f!.id)} moves ${d === null ? `from ${from.q},${from.r}` : `${d} hex${d === 1 ? '' : 'es'}`}.${outOfTurn || action.reason ? ruling(seat, action.reason) : ''}`;
        if (door && !door.open && f!.kind === 'hero') s.event += openDoor(s, door);
        const trap = s.props.find(p => !p.gone && p.kind === 'trap' && hexKey(p.hex) === key);
        if (trap && f!.kind !== 'summon') { trap.gone = true; s.event += ` Trap sprung.${damage(s, f!, 2 + s.level, 'trap')}`; }
        s.event += checkResult(s);
        return s;
      }
      case 'attack': {
        const a = fig(s, action.attacker); const t = fig(s, action.target);
        need(a && t && visible(s, a) && visible(s, t) && a.id !== t.id, 'Choose a visible attacker and target.');
        need(controls(s, seat, a!), 'You cannot attack with that figure.');
        need(Number.isInteger(action.value) && action.value >= 0 && action.value < 100, 'Attack value must be a whole number.');
        const deck = deckOf(s, a!);
        let value = action.value + (t!.conditions.includes('poison') ? 1 : 0);
        const mode = action.mode ?? (a!.conditions.includes('strengthen') && !a!.conditions.includes('muddle') ? 'advantage'
          : a!.conditions.includes('muddle') && !a!.conditions.includes('strengthen') ? 'disadvantage' : undefined);
        // Advantage and disadvantage draw two chains and keep one; rolling
        // cards add up within a chain (a simplification the table can correct).
        const chains = [drawChain(s, deck)];
        if (mode) chains.push(drawChain(s, deck));
        const results = chains.map(c => modifierValue(c, value));
        const pickIndex = !mode ? 0 : mode === 'advantage' ? (results[1] > results[0] ? 1 : 0) : (results[1] < results[0] ? 1 : 0);
        const kept = chains[pickIndex];
        const cards = chains.map(c => c.join(' then '));
        const chosen = cards[pickIndex];
        value = results[pickIndex];
        const effects = kept.map(parseModifier);
        const nulled = effects.some(e => e.value === 'null');
        const st = figureStats(s, t!);
        const bonus = persistentBonus(s, t!);
        const shield = Math.max(0, (st?.shield ?? 0) + t!.shield + bonus.shield - (action.pierce ?? 0));
        const dealt = Math.max(0, value - shield);
        let text = `${label(s, a!.id)} attacks ${label(s, t!.id)}: ${action.value}${t!.conditions.includes('poison') ? ' +1 poison' : ''}, draws ${cards.join(' and ')}${mode ? ` (${mode}, uses ${chosen})` : ''} = ${value}${shield ? `, shield ${shield}` : ''}.`;
        text += damage(s, t!, dealt, 'attack') || ` No damage.`;
        for (const e of effects.flatMap(x => x.infuse)) { s.elements[e] = 2; text += ` Infused ${e}.`; }
        // Digital tables resolve Bless/Curse modifier icons by hand, as before.
        const notes = effects.map(x => (modern ? x.manual : [x.manual, x.bless ? 'Bless' : '', x.curse ? 'Curse' : ''].filter(Boolean).join(' '))).filter(Boolean);
        if (notes.length) text += ` Modifier effect to resolve: ${notes.join(', ')}.`;
        if (t!.alive && !nulled) {
          const immune = (st?.immunities ?? []).map(i => i.toLowerCase());
          for (const c of new Set([...(action.conditions ?? []), ...effects.flatMap(x => x.conditions)])) {
            if (!conditionNames.includes(c)) continue;
            text += inflict(s, t!, c, immune);
          }
          if (action.curse || (modern && effects.some(x => x.curse))) text += addModifierCard(s, t!, 'curse');
        }
        // A "Bless" modifier blesses the attacker (rolling cards keep their effects).
        if (modern && a!.alive && effects.some(x => x.bless)) text += addModifierCard(s, a!, 'bless');
        const retaliate = (st?.retaliate ?? 0) + t!.retaliate + bonus.retaliate;
        if (retaliate && a!.alive && t!.alive && distance(a!.hex, t!.hex) <= (st?.retaliateRange ?? 1)) text += damage(s, a!, retaliate, 'retaliate');
        s.lastDraw = { attacker: a!.id, target: t!.id, cards, chosen, value: action.value, result: value, damage: dealt, text };
        s.event = text + checkResult(s);
        return s;
      }
      case 'hp': {
        const f = fig(s, action.figure);
        need(f && f.alive && Number.isInteger(action.delta) && action.delta !== 0, 'Choose a figure and an amount.');
        if (action.delta > 0) {
          s.event = heal(s, f!, action.delta).trim();
        } else {
          f!.hp = Math.max(0, f!.hp + action.delta);
          s.event = `${label(s, f!.id)} loses ${-action.delta} HP, ${f!.hp}/${f!.maxHp} HP.`;
          if (f!.hp === 0) s.event += kill(s, f!);
        }
        s.event += (action.reason || seat !== 0 ? ruling(seat, action.reason) : '') + checkResult(s);
        return s;
      }
      case 'condition': {
        const f = fig(s, action.figure);
        need(f && f.alive && conditionNames.includes(action.condition), 'Choose a figure and a condition.');
        f!.conditions = f!.conditions.filter(c => c !== action.condition);
        if (action.on) f!.conditions.push(action.condition);
        else f!.expiring = f!.expiring.filter(c => c !== action.condition);
        s.event = `${label(s, f!.id)} ${action.on ? 'gains' : 'loses'} ${action.condition}.${action.reason ? ruling(seat, action.reason) : ''}`;
        return s;
      }
      case 'bonus': {
        const f = fig(s, action.figure);
        need(f && f.alive && action.shield >= 0 && action.retaliate >= 0, 'Choose a figure.');
        f!.shield = action.shield; f!.retaliate = action.retaliate;
        s.event = `${label(s, f!.id)} has shield ${action.shield} and retaliate ${action.retaliate} this round.${action.reason ? ruling(seat, action.reason) : ''}`;
        return s;
      }
      case 'element': {
        need(elementNames.includes(action.element) && [0, 1, 2].includes(action.level), 'Unknown element.');
        const was = s.elements[action.element];
        s.elements[action.element] = action.level;
        s.event = action.level === 2 ? `${actor} infuses ${action.element}.` : action.level === 0 && was ? `${actor} consumes ${action.element}.` : `${action.element} is waning.`;
        if (action.reason) s.event += ruling(seat, action.reason);
        return s;
      }
      case 'zone': {
        const h = heroOf(s, action.hero);
        need(h && (h.seat === seat || seat === 0), 'Only that character\'s player or the host can move its cards.');
        const zones: Zone[] = ['hand', 'discard', 'lost', 'active'];
        need(zones.includes(action.to) && zones.some(z => h![z].includes(action.card)), 'That card is not in play.');
        for (const z of zones) h![z] = h![z].filter(c => c !== action.card);
        h![action.to].push(action.card);
        s.event = `${h!.member.name} moves ${content.cards.get(action.card)?.name} to ${action.to}.${ruling(seat, action.reason)}`;
        return s;
      }
      case 'xp': {
        const h = heroOf(s, action.hero);
        need(h && Number.isInteger(action.delta) && (h.seat === seat || seat === 0), 'Choose your character.');
        h!.xp = Math.max(0, h!.xp + action.delta);
        s.event = `${h!.member.name} ${action.delta > 0 ? 'gains' : 'loses'} ${Math.abs(action.delta)} XP (${h!.xp}).${action.reason ? ruling(seat, action.reason) : ''}`;
        return s;
      }
      case 'door': {
        const door = s.props.find(p => p.id === action.prop && p.kind === 'door');
        need(door && !door.open, 'That door is already open.');
        s.event = `${actor} opens a door.${openDoor(s, door!)}${ruling(seat, action.reason)}`;
        return s;
      }
      case 'loot': {
        const f = fig(s, action.figure); const p = s.props.find(x => x.id === action.prop);
        need(f && p && !p.gone && (p.kind === 'loot' || p.kind === 'chest'), 'Nothing to loot there.');
        const at = f!.hex; f!.hex = p!.hex;
        const text = lootHex(s, f!);
        f!.hex = at;
        s.event = `${text.trim()}${ruling(seat, action.reason)}`;
        return s;
      }
      case 'trap': {
        const f = fig(s, action.figure); const p = s.props.find(x => x.id === action.prop);
        need(f && p && !p.gone && p.kind === 'trap', 'No trap there.');
        p!.gone = true;
        s.event = `Trap sprung on ${label(s, f!.id)}.${damage(s, f!, 2 + s.level, 'trap')}${ruling(seat, action.reason)}${checkResult(s)}`;
        return s;
      }
      case 'long-rest': {
        need(turnHero && (turnHero.seat === seat || seat === 0) && turnHero.plan && 'rest' in turnHero.plan && !turnHero.rested, 'Long rest on your own turn.');
        need(turnHero!.discard.includes(action.lose), 'Lose a card from your discard pile.');
        const h = turnHero!;
        const f = fig(s, h.id)!;
        h.discard = h.discard.filter(c => c !== action.lose);
        h.lost.push(action.lose);
        h.hand.push(...h.discard);
        h.discard = [];
        h.rested = true;
        s.event = `${h.member.name} long rests and loses ${content.cards.get(action.lose)?.name}.${heal(s, f, 2)}`;
        const refreshed = (h.items ?? []).filter(i => i.state === 'spent');
        for (const i of refreshed) { i.state = 'ready'; i.used = 0; }
        if (refreshed.length) s.event += ` Refreshed ${refreshed.map(i => i.name).join(', ')}.`;
        return s;
      }
      case 'end-turn': {
        need(entry, 'No turn is in progress.');
        if (entry!.kind === 'hero') {
          const h = turnHero!;
          need(h.seat === seat || seat === 0, 'It is not your turn.');
          const f = fig(s, h.id)!;
          let text = '';
          if (h.plan && 'cards' in h.plan) {
            for (const card of h.plan.cards) {
              if (!h.hand.includes(card)) continue;
              const u = h.used.find(x => x.card === card);
              const half = u ? content.cards.get(card)?.[u.half] : undefined;
              const asked = action.zones?.[String(card)];
              need(asked === undefined || cardZones.includes(asked), 'Unknown card zone.');
              // An active bonus stays in play first; a lost one goes to the lost pile when it ends.
              const zone: Zone = asked ?? (modern
                ? (half?.active ? 'active' : half?.lost ? 'lost' : 'discard')
                : (half?.lost ? 'lost' : half?.active ? 'active' : 'discard'));
              h.hand = h.hand.filter(c => c !== card);
              h[zone].push(card);
              if (zone === 'active' && u) h.activeHalves = { ...(h.activeHalves ?? {}), [card]: u.half };
              text += ` ${content.cards.get(card)?.name} → ${zone}.`;
              for (const e of half?.infuse ?? []) { const el = e.toLowerCase() as Element; if (el in s.elements) { s.elements[el] = 2; text += ` Infused ${el}.`; } }
            }
          } else need(h.rested, 'Long rest first: lose a card from your discard pile.');
          if (f.alive && h.loot) {
            for (const p of s.props) if (!p.gone && (p.kind === 'loot' || p.kind === 'chest') && distance(p.hex, f.hex) <= h.loot && roomsAt(p.hex).some(r => shown(s, r))) text += lootProp(s, f, p);
          }
          h.loot = 0;
          if (f.alive) text += lootHex(s, f);
          s.event = `${h.member.name} ends their turn.${text}`;
          s.pendingAttack = null;
          for (const id of Object.keys(h.persistent ?? {})) if (!h.active.includes(Number(id))) delete h.persistent![id];
          for (const el of h.infuse ?? []) { s.elements[el] = 2; s.event += ` Infused ${el}.`; }
          h.infuse = [];
        } else {
          s.event = `${monsterName(entry!.classId)} turn ends.`;
        }
        s.event += finishTurn(s) + checkResult(s);
        return s;
      }
      case 'result': {
        need(seat === 0, 'The host declares the result.');
        s.result = action.result;
        s.event = action.result ? `Host declares the scenario ${action.result}.${action.reason ? ` ${action.reason}` : ''}` : 'Host reopens the scenario.';
        return s;
      }
      case 'modifier-card': {
        const f = fig(s, action.figure);
        need(f && f.alive && (action.card === 'bless' || action.card === 'curse'), 'Choose a figure to bless or curse.');
        s.event = `${actor} ${action.card === 'bless' ? 'blesses' : 'curses'} ${label(s, f!.id)}.${addModifierCard(s, f!, action.card)}${action.reason ? ruling(seat, action.reason) : ''}`;
        return s;
      }
      case 'summon': {
        const h = heroOf(s, action.owner);
        need(h && !h.exhausted && (h.seat === seat || seat === 0), 'Summon with your own character.');
        const def = content.summons.get(action.summon);
        need(def && def.classId === h!.member.classId, 'That summon belongs to another class.');
        need(Number.isInteger(action.hex?.q) && Number.isInteger(action.hex?.r), 'Summon into a hex.');
        const rooms = roomsAt(action.hex);
        need(rooms.some(r => shown(s, r)) && !occupant(s, action.hex) && !blocking(s, action.hex), 'Summon into an empty, revealed hex.');
        const L = h!.level;
        const hp = Math.max(1, evalFormula(def!.health, s.players, L));
        const n = s.figures.filter(x => x.kind === 'summon').length;
        s.figures.push({
          id: `s${n}`, kind: 'summon', classId: def!.id, name: def!.name, hex: { q: action.hex.q, r: action.hex.r }, room: rooms.find(r => shown(s, r))!,
          hp, maxHp: hp, elite: false, standee: 0, alive: true, conditions: [], expiring: [], shield: 0, retaliate: 0, owner: h!.id,
          summon: { attack: evalFormula(def!.attack, s.players, L), move: def!.movement, range: def!.range, flying: def!.flying, notes: def!.notes },
        });
        s.event = `${h!.member.name} summons ${def!.name} (${hp} HP).${action.reason ? ruling(seat, action.reason) : ''}`;
        return s;
      }
      case 'item': {
        const h = heroOf(s, action.hero);
        need(h && (h.seat === seat || seat === 0), 'Only that character\'s player or the host can use its items.');
        need(Number.isInteger(action.index) && action.index >= 0, 'Unknown item.');
        need(['use', 'ready', 'spent', 'consumed', 'active'].includes(action.to as string), 'Unknown item state.');
        const it = h!.items?.[action.index];
        need(it, 'Unknown item.');
        if (action.to === 'use') {
          need(it!.state === 'ready' || it!.state === 'active', `${it!.name} is ${it!.state}.`);
          need(!fig(s, h!.id)?.conditions.includes('impair'), 'An impaired character cannot use items.');
          it!.used++;
          const done = !it!.uses || it!.used >= it!.uses;
          if (done) it!.state = it!.usage === 'Consumed' || it!.usage === 'Lost' ? 'consumed' : it!.usage === 'Spent' ? 'spent' : it!.usage === 'Persistent' ? 'active' : 'ready';
          s.event = `${h!.member.name} uses ${it!.name}${it!.uses ? ` (${Math.min(it!.used, it!.uses)}/${it!.uses})` : ''}${it!.state !== 'ready' ? `; it is ${it!.state}` : ''}. ${it!.rows.join(' ')}`.trim();
        } else {
          it!.state = action.to; if (action.to === 'ready') it!.used = 0;
          s.event = `${h!.member.name}'s ${it!.name} is now ${action.to}.${ruling(seat, action.reason)}`;
        }
        return s;
      }
      case 'section': {
        need(/^[\w.-]+$/.test(action.section), 'Name a section.');
        need(!(s.sections ?? []).includes(action.section), 'That section is already read.');
        s.event = `${actor} reads section ${action.section}.${readSection(s, action.section)}${action.reason ? ruling(seat, action.reason) : ''}`;
        return s;
      }
      case 'note':
        need(action.text.trim().length > 0 && action.text.length < 400, 'Write a short note.');
        s.event = `${actor}: ${action.text.trim()}`;
        return s;
      case 'dismiss':
        need(s.proposal, 'No correction is proposed.');
        s.proposal = null;
        s.event = `${actor} dismissed the proposed correction.`;
        return s;
      default:
        throw Error('Unknown action.');
    }
  }

  function apply(history: readonly PlayState[], command: Command): PlayState {
    const revision = history.length - 1;
    const state = history[revision];
    const { action, seat } = command;
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players) throw Error('Unknown seat.');
    if (action.type === 'rollback') {
      const prior = history[action.to];
      if (seat !== 0 || command.revision !== revision || !Number.isSafeInteger(action.to) || !prior || action.to >= revision) {
        throw Error('Choose an earlier point in the game log.');
      }
      return { ...clone(prior), proposal: null, branchStart: revision + 1, parentRevision: action.to,
        event: `Host restored revision ${action.to}${state.proposal?.to === action.to ? ` as seat ${state.proposal.seat + 1} proposed` : ''}.` };
    }
    if (action.type === 'propose') {
      if (!history[action.to] || action.to >= revision || typeof action.text !== 'string' || action.text.length > 300) throw Error('Choose an earlier point in the game log.');
      return { ...state, proposal: { seat, to: action.to, text: action.text }, parentRevision: revision,
        event: `Seat ${seat + 1} proposes going back to revision ${action.to}${action.text ? `: ${action.text}` : ''}.` };
    }
    // Card choices are private and simultaneous, so they may answer an older
    // revision of the same selection phase. Everything else must be current.
    const concurrent = action.type === 'plan' || action.type === 'claim' || action.type === 'short-rest';
    if (concurrent) {
      const known = history[command.revision];
      if (!known || command.revision < (state.branchStart ?? 0) || known.round !== state.round || known.phase !== state.phase) throw Error('The table has advanced. Try again.');
    } else if (command.revision !== revision) throw Error('The table has advanced. Try again.');
    const out = act(state, seat, action);
    // Any change during selection (a correction that exhausts the last
    // unready character, say) may leave everyone standing ready.
    if (action.type !== 'plan') out.event = (out.event ?? '') + settleSelect(out) + checkResult(out);
    out.event = (out.event ?? '') + runRules(out, 'always');
    return { ...out, parentRevision: revision };
  }

  function replay(journal: Journal) {
    const history = [initial(journal)];
    for (const command of journal.commands) history.push(apply(history, command));
    return history;
  }

  // ---- seat views -----------------------------------------------------------
  function view(history: readonly PlayState[], seat: number) {
    const revision = history.length - 1;
    const s = history[revision];
    const active = new Set<number>();
    for (let i = revision; i >= 0; i = history[i].parentRevision ?? i - 1) { active.add(i); if (i === 0) break; }
    const faces = (ids: number[], h?: Hero) => ids.map(id => {
      const face = cardFace(content.cards.get(id), id);
      for (const e of h?.member.enhancements ?? []) if (e.card === id) {
        const slot = content.cards.get(id)?.[e.half].slots?.find(x => x.path === e.slot);
        face[e.half].rows = [...face[e.half].rows, `Enhanced: ${e.sticker === 'plus1' ? '+1' : e.sticker.replace(':', ' ')} on ${slot?.action.replace(':', ' ') ?? 'ability'}`];
      }
      return face;
    });
    const revealedPlans = s.phase === 'turns';
    const entry = current(s);
    const heroes = s.heroes.map(h => {
      const f = fig(s, h.id)!;
      const own = h.seat === seat;
      const plan: PlanView | null = h.plan && (own || revealedPlans) ? ('rest' in h.plan ? { rest: true } : { cards: faces(h.plan.cards, h), lead: h.plan.lead }) : null;
      return {
        id: h.id, seat: h.seat, name: h.member.name, classId: h.member.classId, className: h.className, level: h.level,
        hp: f.hp, maxHp: f.maxHp, xp: h.xp, coins: h.coins, exhausted: h.exhausted, ready: Boolean(h.plan), plan,
        used: h.used, rested: h.rested, shortRest: h.shortRest && own ? { lost: cardFace(content.cards.get(h.shortRest.lost), h.shortRest.lost), redrawn: h.shortRest.redrawn } : null,
        counts: { hand: h.hand.length, discard: h.discard.length, lost: h.lost.length, active: h.active.length },
        hand: own ? faces(h.hand, h) : null,
        discard: faces(h.discard, h), lost: faces(h.lost, h), active: faces(h.active, h),
        modifiers: { draw: h.deck.draw.length, discard: h.deck.discard, reshuffle: h.deck.reshuffle, bless: h.deck.draw.filter(c => c === 'bless').length, curse: h.deck.draw.filter(c => c === 'curse').length },
        resources: h.resources ?? null, treasures: h.treasures ?? [], campaignId: h.member.campaignId,
        items: (h.items ?? []).map((i, index) => ({ ...i, index })),
        persistentBonus: persistentBonus(s, f),
        summons: [...content.summons.values()].filter(x => x.classId === h.member.classId).map(x => ({ id: x.id, name: x.name, cardId: x.cardId })),
      };
    });
    const figures = s.figures.filter(f => visible(s, f)).map(f => {
      const st = figureStats(s, f);
      const sm = f.summon;
      return { ...f, label: label(s, f.id),
        stats: st ? statLine(st) : sm ? [`${f.maxHp} HP`, `Move ${sm.move}${sm.flying ? ' (flying)' : ''}`, `Attack ${sm.attack}`, sm.range ? `Range ${sm.range}` : '', ...sm.notes].filter(Boolean).join(' · ') : null,
        base: st ? { move: st.move, attack: st.attack, range: st.range, shield: st.shield, retaliate: st.retaliate, pierce: st.pierce, conditions: st.conditions.map(c => c.toLowerCase()) }
          : sm ? { move: sm.move, attack: sm.attack, range: sm.range, shield: 0, retaliate: 0, pierce: 0, conditions: [] as string[] } : null,
        controller: f.kind === 'monster' ? null : (heroOf(s, f.kind === 'hero' ? f.id : f.owner ?? '')?.seat ?? null) };
    });
    const monsterClasses = Object.entries(s.monsterDecks)
      .filter(([classId]) => s.figures.some(f => f.kind === 'monster' && f.classId === classId && visible(s, f)))
      .map(([classId, deck]) => {
        const card = deck.current !== null ? content.monsterCards.get(deck.current) : undefined;
        const normal = stats(s, classId, false); const elite = stats(s, classId, true);
        const hasElite = s.figures.some(f => f.kind === 'monster' && f.classId === classId && f.elite);
        const hasNormal = s.figures.some(f => f.kind === 'monster' && f.classId === classId && !f.elite);
        return {
          classId, name: monsterName(classId), normal: statLine(normal), elite: statLine(elite), hasElite, hasNormal,
          card: card ? { initiative: card.initiative, lines: monsterCardLines(card, hasNormal ? normal : elite, hasNormal && hasElite ? elite : null), deltas: monsterCardDeltas(card), shuffle: card.shuffle } : null,
          draw: deck.draw.length, discard: deck.discard.length,
        };
      });
    const hiddenMonsters = s.figures.filter(f => f.alive && f.kind === 'monster' && !shown(s, f.room)).length;
    const name = (e: OrderEntry) => (e.kind === 'hero' ? heroOf(s, e.id)!.member.name : monsterName(e.classId));
    return {
      revision, seat, scenarioId: s.scenarioId, title: s.title, players: s.players, level: s.level, round: s.round, phase: s.phase, result: s.result,
      objectives: { win: scenario.winObjectives, lose: scenario.loseObjectives },
      ruleset, notes: (scenario as { notes?: string[] }).notes ?? [], generatedLayout: (scenario as { layout?: string }).layout === 'generated',
      lootDeck: s.lootDeck ? { draw: s.lootDeck.draw.length, drawn: s.lootDeck.drawn } : null,
      pendingAttack: s.pendingAttack ?? null,
      sections: s.sections ?? [],
      story: content.story ? (() => {
        // Solo scenarios share campaign numbers: only their own book entry (bookIndex) applies.
        const sc = scenario as { bookIndex?: string; index?: string };
        const index = sc.bookIndex ?? (s.scenarioId.startsWith('solo-') ? '' : sc.index ?? '');
        const site = content.story!.site?.[index];
        const img = (p: BookPage | string): BookPage => {
          const page = typeof p === 'string' ? { src: p } : p;
          return { ...page, src: `/private-books/${content.edition ?? 'gh2e'}/${page.src}` };
        };
        return {
          scenario: content.story!.scenarios[index] ?? site?.goal ?? null,
          scenarioImages: (site?.scenarioPages ?? []).map(img),
          sections: (s.sections ?? []).map(id => ({ id, text: content.story!.sections[id] ?? '', image: site?.sectionPages[id] ? img(site.sectionPages[id]) : null })),
          // The ending is read once the scenario is won (a scenario with several endings lists each).
          conclusions: s.result === 'won' ? (site?.conclusions ?? []).map(img) : [],
        };
      })() : null,
      sectionChoices: [...new Set([...Object.keys(sectionRooms), ...rules.flatMap(r => (r.section ? [r.section] : []))])].filter(id => !(s.sections ?? []).includes(id)),
      specialRules: rules.filter(r => r.note && (!r.section || (s.sections ?? []).includes(r.section)) && !(s.rulesDisabled ?? []).includes(r.id)).map(r => r.note),
      board: {
        rooms: scenario.rooms.map(r => ({ id: r.id, name: r.name, revealed: shown(s, r.id), tiles: r.tiles, walls: r.walls })),
        props: s.props.filter(p => !p.gone && (shown(s, p.room) || p.kind === 'door' || roomsAt(p.hex).some(r => shown(s, r)))),
        starts: s.round === 1 && s.phase === 'select' ? scenario.starts.slice(0, s.players) : [],
      },
      figures, heroes, monsterClasses, hiddenMonsters,
      order: s.order.map((e, i) => ({ ...e, name: name(e), current: s.phase === 'turns' && i === s.turn, done: s.phase === 'turns' && i < s.turn })),
      current: entry ? { ...entry, name: name(entry) } : null,
      elements: s.elements,
      monsterModifiers: { draw: s.monsterModifiers.draw.length, discard: s.monsterModifiers.discard, reshuffle: s.monsterModifiers.reshuffle, bless: s.monsterModifiers.draw.filter(c => c === 'bless').length, curse: s.monsterModifiers.draw.filter(c => c === 'curse').length },
      lastDraw: s.lastDraw, proposal: s.proposal,
      log: history.map((h, i) => ({ revision: i, text: h.event ?? '', active: active.has(i) })),
    };
  }

  return { initial, apply, replay, view, steps };
}

export type Rules = ReturnType<typeof createRules>;
export type PlayView = ReturnType<Rules['view']>;
export type HeroView = PlayView['heroes'][number];
export type FigureView = PlayView['figures'][number];
export type { CardFace };
