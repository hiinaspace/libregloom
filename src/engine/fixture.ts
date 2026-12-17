// Fixtures describe a whole board state in a small, hand-written JSON format.
// They load into the play engine as a table's starting state (see
// src/engine/table.ts). The map is a list of rows of hex tokens; odd rows sit
// half a hex to the right (odd-r offset). A token is one terrain character,
// optionally prefixed with a room letter (default room A):
//   .  floor     #  obstacle   ^  trap        ~  hazardous
//   :  difficult |  closed door $  one coin    -  no hex (wall)
//   *  icy       =  wall hex (blocks movement and sight)
// A coin token may carry a count: $3 is three coins on the hex.
// Thin walls between two hexes go in `walls`; monster-AI cases go in `ai`.
// This module has no DOM, three.js or network dependencies.
import type { Hex } from '../hex';

export const fixtureConditions = ['poison', 'wound', 'immobilize', 'disarm', 'stun', 'muddle', 'invisible', 'strengthen',
  'regenerate', 'ward', 'brittle', 'bane', 'impair', 'safeguard'] as const;
export type FixtureCondition = typeof fixtureConditions[number];
export const fixtureElements = ['fire', 'ice', 'air', 'earth', 'light', 'dark'] as const;
export type ElementName = typeof fixtureElements[number];
export type ElementState = 'inert' | 'waning' | 'strong';
export type Terrain = 'obstacle' | 'trap' | 'hazardous' | 'difficult' | 'icy' | 'wall';
export type Tile = Hex & { room: string; terrain?: Terrain; door?: 'closed' | 'open'; loot?: number };
export type Kind = 'hero' | 'monster' | 'summon';

/** An area pattern: hexes relative to the anchor (ranged) or to the attacker (melee). */
export type AreaPattern = { hexes: Hex[]; melee?: boolean };
export type HalfAction = {
  move?: number; jump?: boolean; fly?: boolean; attack?: number; range?: number; targets?: number;
  aoe?: AreaPattern; push?: number; pull?: number; pierce?: number; conditions?: FixtureCondition[];
  infuse?: ElementName[]; consume?: (ElementName | 'any')[]; shield?: number; retaliate?: number; heal?: number;
  loot?: number; summon?: { name: string; hp: number; look?: string; move?: number; attack?: number; range?: number };
  /** XP the half earns when played. */ xp?: number;
  /** What consuming the element adds: more attack, and XP. */ bonus?: { attack?: number; xp?: number };
  /** A heal, shield or retaliate that goes to allies within the range (and to self) rather than to self alone. */ ally?: boolean;
  /** A persistent bonus's use circles: the XP each use earns. */ slots?: number[];
};
export type CardHalfSpec = { text: string; lost?: boolean; persistent?: boolean; uses?: number; action?: HalfAction };
export type Card = { id: string; name: string; initiative: number; top: CardHalfSpec; bottom: CardHalfSpec };
export type ActiveCard = { card: string; half: 'top' | 'bottom'; uses?: number };
export type Zones = { hand: string[]; active: ActiveCard[]; discard: string[]; lost: string[] };
/** A progress counter shown with the table (not a figure): "Clear the halls 3/28". */
export type Objective = { id: string; label: string; progress: number; target: number };
export type Tool = 'move' | 'jump' | 'fly' | 'push' | 'pull' | 'aoe' | 'attack' | 'measure';
/** What the table previews on load: a figure, a card half and the rule helper to show. */
export type Focus = { figure?: string; card?: string; half?: 'top' | 'bottom'; tool?: Tool; anchor?: [number, number]; target?: string };
/** A monster's ability-card action as the AI reads it. */
export type MonsterAction = {
  move?: number;
  /** How the move works: a walk (default), a jump over figures and obstacles, flying, or a teleport. */
  mode?: 'walk' | 'jump' | 'fly' | 'teleport';
  /** A flying monster that jumps or teleports still lands on obstacles and traps without harm. */
  flying?: boolean;
  /** An attack's strength; absent means the action has no attack. */
  attack?: number;
  /** Range 0 or absent is a melee attack. */
  range?: number;
  /** How many targets: a number, or `all`. Default 1. */
  targets?: number | 'all';
  /** Area pattern: relative hexes. Melee patterns are relative to the attacker; ranged ones are a shape that can be placed and turned freely. */
  aoe?: AreaPattern;
};
export type AiRuleSetId = 'gh' | 'jotl' | 'gh2e' | 'fh';
/** A monster-AI case: which figure acts, what its card says, and the plans the rules allow. */
export type AiCase = {
  figure: string;
  action: MonsterAction;
  /** `open` (default for converted cases): board hexes that are missing do not block sight. `wall`: they do, as at a real table. */
  outside?: 'open' | 'wall';
  /** Every plan the rules allow per rule set: a destination hex (column, row) and the figures attacked. */
  expect?: Partial<Record<AiRuleSetId, { move: [number, number]; attacks: string[] }[]>>;
  /** The acting group's ability card, in the import's keys (`Abilities`, `Consumes`, `Infuse`), so the engine reads it as it reads a real one. Without it the figure acts on `action` or its printed stats. */
  card?: { Abilities: Record<string, Record<string, unknown>>; Consumes?: Record<string, Record<string, unknown>>; Infuse?: string | string[] };
  /** Where the case comes from, for attribution. */
  source?: string;
  /** Why a case cannot run yet. */
  skipped?: string[];
};
export type ThinWall = { at: [number, number]; edge: number };
export type FixtureInfo = { id: string; title: string; category: string; look: string };

export type FixtureFigure = {
  id: string; name: string; kind: Kind; at: [number, number]; hp: number; maxHp?: number; conditions?: FixtureCondition[];
  seat?: number; owner?: string; group?: string; standee?: number; elite?: boolean; boss?: boolean;
  initiative?: number; shield?: number; retaliate?: number; flying?: boolean; look?: string;
  /** Monster stats for the group's ability text (a monster's move, attack and range). */
  move?: number; attack?: number; range?: number;
};
export type Fixture = {
  schema: 1;
  id: string;
  title: string;
  category: string;
  look: string;
  map: string[];
  hidden?: string[];
  trapDamage?: number;
  round?: number;
  figures: FixtureFigure[];
  hands?: Record<string, Partial<Zones>>;
  elements?: Partial<Record<ElementName, ElementState>>;
  objectives?: Objective[];
  focus?: Focus;
  /** Thin walls: the hex's edge `edge` (0..5, in the order of `neighbors` in geometry.ts: east, north-east, north-west, west, south-west, south-east) has a wall that blocks movement and sight. */
  walls?: ThinWall[];
  /** A monster-AI case, run by tests/engine/monster-ai.test.ts and `npm run sim -- <fixture> --plan <figure>`. */
  ai?: AiCase;
  cards?: Card[];
  /** Character cards run an action at a time on this table (src/engine/hero-turn.ts). */
  heroes?: 'auto';
  /** Win condition for the table: "kill all enemies" (the default) or none. */
  win?: string[];
};

export const offsetToHex = (col: number, row: number): Hex => ({ q: col - ((row - (row & 1)) / 2), r: row });
export const hexToOffset = ({ q, r }: Hex): [number, number] => [q + (r - (r & 1)) / 2, r];

const slug = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(value);
const text = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
const int = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export function parseMap(rows: string[]): Tile[] {
  if (!Array.isArray(rows) || !rows.length || rows.length > 60) throw Error('A fixture needs map rows.');
  const tiles: Tile[] = [];
  rows.forEach((row, r) => {
    if (typeof row !== 'string') throw Error('Map rows are strings.');
    row.trim().split(/\s+/).forEach((token, col) => {
      const match = /^([A-Z])?([.#^~:|$*=-])([1-9]\d?)?$/.exec(token);
      if (!match || (match[3] && match[2] !== '$')) throw Error(`Unknown map token "${token}" in row ${r}.`);
      const [, room = 'A', mark, count] = match;
      if (mark === '-') return;
      const tile: Tile = { ...offsetToHex(col, r), room };
      if (mark === '#') tile.terrain = 'obstacle';
      if (mark === '^') tile.terrain = 'trap';
      if (mark === '~') tile.terrain = 'hazardous';
      if (mark === ':') tile.terrain = 'difficult';
      if (mark === '*') tile.terrain = 'icy';
      if (mark === '=') tile.terrain = 'wall';
      if (mark === '|') tile.door = 'closed';
      if (mark === '$') tile.loot = Number(count ?? 1);
      tiles.push(tile);
    });
  });
  if (tiles.length > 400) throw Error('Fixtures are capped at 400 hexes.');
  return tiles;
}

/** Writes tiles back into map rows (the inverse of parseMap). */
export function writeMap(tiles: Tile[]): string[] {
  const rows = new Map<number, Map<number, string>>();
  let width = 0;
  for (const tile of tiles) {
    const [col, row] = hexToOffset(tile);
    if (col < 0 || row < 0) throw Error('Saving needs a map with non-negative offset coordinates.');
    const mark = tile.door === 'closed' ? '|' : tile.terrain === 'obstacle' ? '#' : tile.terrain === 'trap' ? '^'
      : tile.terrain === 'hazardous' ? '~' : tile.terrain === 'difficult' ? ':' : tile.terrain === 'icy' ? '*' : tile.terrain === 'wall' ? '=' : tile.loot ? (tile.loot > 1 ? `$${tile.loot}` : '$') : '.';
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row)!.set(col, tile.room === 'A' ? mark : tile.room + mark);
    width = Math.max(width, col + 1);
  }
  const height = Math.max(...rows.keys()) + 1;
  return Array.from({ length: height }, (_, r) =>
    Array.from({ length: width }, (_, c) => rows.get(r)?.get(c) ?? '-').join(' '));
}

/**
 * Checks a fixture against the format and its deck: figures on empty map
 * hexes, unique IDs, known owners, cards, conditions and HP. Returns the
 * parsed tiles and the cards the fixture uses. Throws with the first problem.
 */
export function validateFixture(fixture: Fixture, deck: Card[]) {
  if (fixture?.schema !== 1 || !slug(String(fixture.id).replace(/\//g, '-')) || !text(fixture.title) || !text(fixture.look)) {
    throw Error('Unsupported fixture.');
  }
  const tiles = parseMap(fixture.map);
  const keys = new Map(tiles.map(t => [`${t.q},${t.r}`, t]));
  const cards = new Map([...deck, ...(fixture.cards ?? [])].map(card => [card.id, card]));
  const occupied = new Set<string>();
  const figures = fixture.figures ?? [];
  if (!Array.isArray(figures) || !figures.length) throw Error('A fixture needs figures.');
  for (const spec of figures) {
    const hex = offsetToHex(spec.at?.[0], spec.at?.[1]);
    const key = `${hex.q},${hex.r}`;
    if (!slug(spec.id) || !text(spec.name) || !['hero', 'monster', 'summon'].includes(spec.kind)) throw Error(`Invalid figure ${spec.id}.`);
    if (!keys.has(key) || occupied.has(key)) throw Error(`${spec.id} needs an empty hex on the map.`);
    if (!int(spec.hp, 0, 99) || (spec.maxHp !== undefined && !int(spec.maxHp, 1, 99))) throw Error(`${spec.id} has invalid HP.`);
    if (spec.initiative !== undefined && !int(spec.initiative, 1, 99)) throw Error(`${spec.id} has invalid initiative.`);
    if ((spec.conditions ?? []).some(c => !fixtureConditions.includes(c))) throw Error(`${spec.id} has an unknown condition.`);
    if (spec.seat !== undefined && !int(spec.seat, 0, 3)) throw Error(`${spec.id} has an invalid seat.`);
    occupied.add(key);
  }
  const ids = new Set(figures.map(f => f.id));
  if (ids.size !== figures.length) throw Error('Duplicate figure IDs.');
  for (const f of figures) if (f.owner && !ids.has(f.owner)) throw Error(`${f.id} has an unknown owner.`);
  if (figures.filter(f => f.kind === 'hero').length > 4) throw Error('A table seats at most four characters.');
  const used = new Map<string, Card>();
  for (const [hero, hand] of Object.entries(fixture.hands ?? {})) {
    if (!figures.some(f => f.id === hero && f.kind === 'hero')) continue; // shared hand presets may name absent heroes
    const take = (id: string) => {
      const card = cards.get(id);
      if (!card) throw Error(`Unknown card ${id}.`);
      used.set(id, card);
      return id;
    };
    const all = [...(hand.hand ?? []), ...(hand.discard ?? []), ...(hand.lost ?? []), ...(hand.active ?? []).map(a => a.card)].map(take);
    if (new Set(all).size !== all.length) throw Error(`${hero} holds a card twice.`);
  }
  for (const [e, v] of Object.entries(fixture.elements ?? {})) {
    if (!fixtureElements.includes(e as ElementName) || !['inert', 'waning', 'strong'].includes(v as string)) throw Error(`Unknown element state ${e}.`);
  }
  return { tiles, cards, used };
}
