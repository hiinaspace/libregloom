// Converts Gloomhaven Digital's own data files (rulesets, levels, saves) from an
// install the player owns into Libregloom's neutral records. Nothing produced
// here may be committed or shared; the CLI writes it to a private local cache.
import { parse as parseYaml } from 'yaml';
import { parseNrbf, type NrbfObject, type NrbfValue } from './nrbf';
import type { Hex } from '../hex';

// 3 rewrote card text (layoutRows), 4 added items, perks, modifiers and campaign fields; 5 is both.
export const IMPORTER_VERSION = 5;

export type Placement = 'normal' | 'elite' | null;
import type { EnhanceSlot, GAction, HalfEffect } from './ghs';
export interface ImportedRoom { id: string; name: string; parent: string | null; revealed: boolean; tiles: Hex[]; walls: Hex[] }
export interface ImportedMonster { classId: string; hex: Hex; room: string; byPartySize: [Placement, Placement, Placement, Placement]; levelOffset?: number }
export interface ImportedProp { kind: string; prefab: string; hex: Hex; hexes: Hex[]; room: string; rotation: number; byPartySize: [Placement, Placement, Placement, Placement]; section?: string; treasure?: string }
export interface ImportedScenario {
  id: string; file: string; title: string;
  rooms: ImportedRoom[]; monsters: ImportedMonster[]; props: ImportedProp[];
  starts: Hex[]; winObjectives: string[]; loseObjectives: string[];
  scaleToPartyLevel: boolean;
}
export interface CardHalf {
  rows: string[]; abilities: unknown; xp: number; lost: boolean; infuse?: string[]; active?: 'Round' | 'Persistent';
  /** Structured effects the table applies (Secretariat imports; see src/import/ghs.ts). */
  effects?: HalfEffect[];
  /** Enhancement slots on this half. */
  slots?: EnhanceSlot[];
  /** Secretariat imports: the half's action tree, trimmed (src/engine/hero-read.ts reads it). */
  actions?: GAction[];
}
export interface ImportedCard { id: number; key: string; name: string; classId: string; level: number | string; initiative: number; top: CardHalf; bottom: CardHalf }
export interface ImportedClass {
  id: string; name: string; health: number[]; handSize: number; cardIds: number[];
  /** Secretariat: a class the campaign must unlock first, the events its unlock adds, and its masteries' text. */
  locked?: boolean; unlockEvent?: string; masteries?: string[];
}
export interface ImportedMonsterClass {
  id: string; name: string; standeeLimit: number; deck: number[];
  levels: Record<string, number | string | unknown>[]; eliteId: string | null;
}
export interface PartyMember {
  classId: string; name: string; level: number; xp: number; gold: number;
  ownedCards: number[]; handCards: number[];
  /** Ticked perk boxes, one entry per tick (importer 4; earlier importers listed every box). */
  perks: string[];
  /** Equipped item IDs. */
  items: string[];
  /** Owned but unequipped item IDs (importer 4). */
  boundItems?: string[];
  /** Unspent perks and battle-goal checks toward the next one (importer 4). */
  perkPoints?: number; perkChecks?: number;
  /** Lifetime battle-goal perk count as Digital records it (importer 4). */
  battleGoalPerks?: number;
}
export interface ImportedParty {
  campaign: string; members: PartyMember[]; reputation: number | null; prosperityXp: number | null;
  /** Importer 4 additions. */
  roster?: PartyMember[]; partyGold?: number; goldMode?: number;
}

// Digital lays tiles out on a pointy-top grid in "odd-r" offset coordinates,
// with row Y running along Unity's forward (+Z) axis. Unity is left-handed and
// three.js right-handed, so forward becomes -z: mirror the rows so maps keep
// their handedness.
export function offsetToAxial(x: number, y: number): Hex {
  const q = x - (y - (y & 1)) / 2;
  return { q: q + y, r: -y };
}

const placement = (value: unknown): Placement => (value === 0 ? 'normal' : value === 2 ? 'elite' : null);
function byParty(config: NrbfValue): [Placement, Placement, Placement, Placement] {
  const out: [Placement, Placement, Placement, Placement] = ['normal', 'normal', 'normal', 'normal'];
  for (const pair of (config as NrbfValue[] | null) ?? []) {
    const [size, value] = pair as [number, number];
    if (size >= 1 && size <= 4) out[size - 1] = placement(value);
  }
  return out;
}
const obj = (v: NrbfValue) => v as NrbfObject;
const tile = (v: NrbfValue) => offsetToAxial(Number(obj(v).X), Number(obj(v).Y));

export function readLevel(file: string, bytes: Uint8Array, text: Localizer): ImportedScenario {
  const level = obj(parseNrbf(bytes));
  if (level.$type !== 'CCustomLevelData') throw Error(`${file} is not a level.`);
  const state = obj(level.ScenarioState);
  const maps = (state.Maps as NrbfValue[]).map(obj);
  const byGuid = new Map(maps.map(m => [String(m.MapGuid), String(m.RoomName)]));
  // Each map tile carries a Flags field. Flags 2 marks the cut-off half hexes
  // along a tile's border, which are wall in the board game. A door sits on
  // such a hex between two rooms, and rooms overlap at doorways, so a hex is
  // wall only when no room has it as floor and no door stands on it.
  const keyOf = (h: Hex) => `${h.q},${h.r}`;
  const doors = new Set(((state.Props as NrbfValue[] | null) ?? []).map(obj)
    .filter(p => propKind(String(p.PrefabName), Number(p.ObjectType)) === 'door').map(p => keyOf(tile(p.ArrayIndex))));
  const floor = new Set<string>(doors);
  for (const m of maps) for (const t of m.MapTiles as NrbfValue[]) if (Number(obj(t).Flags) !== 2) floor.add(keyOf(tile(obj(t).ArrayIndex)));
  const rooms = maps.map((m): ImportedRoom => {
    const tiles: Hex[] = []; const walls: Hex[] = []; const seen = new Set<string>();
    for (const t of m.MapTiles as NrbfValue[]) {
      const h = tile(obj(t).ArrayIndex); const k = keyOf(h);
      if (seen.has(k)) continue; seen.add(k);
      (floor.has(k) ? tiles : walls).push(h);
    }
    const parent = m.ParentName ? String(m.ParentName) : null;
    return { id: String(m.RoomName), name: String(m.ScenarioRoomName || m.RoomName), parent, revealed: m.Revealed === true, tiles, walls };
  });
  const room = (guid: NrbfValue) => byGuid.get(String(guid)) ?? rooms[0]?.id ?? '';
  const monsters = (['Monsters', 'AllyMonsters', 'Enemy2Monsters', 'NeutralMonsterStates'] as const)
    .flatMap(k => ((state[k] as NrbfValue[] | null) ?? []).map(obj))
    .map((m): ImportedMonster => ({
      classId: String(m.ClassID), hex: tile(m.Location), room: room(m.StartingMapGuid), byPartySize: byParty(m.ConfigPerPartySize),
    }));
  const props = ((state.Props as NrbfValue[] | null) ?? []).map(obj).map((p): ImportedProp => ({
    kind: propKind(String(p.PrefabName), Number(p.ObjectType)), prefab: String(p.PrefabName),
    hex: tile(p.ArrayIndex), room: room(p.StartingMapGuid),
    // Multi-hex obstacles list every hex they block; others block only their own.
    hexes: ((p.PathingBlockers as NrbfValue[] | null)?.length ? (p.PathingBlockers as NrbfValue[]) : [p.ArrayIndex]).map(tile),
    rotation: Number(obj(p.Rotation).Y) || 0, byPartySize: byParty(p.ConfigPerPartySize),
  }));
  const objectives = (list: NrbfValue) => ((list as NrbfValue[] | null) ?? []).map(o => {
    const entry = obj(o);
    const custom = String(entry.CustomLocKey || '');
    return custom ? text.get(custom) : String(entry.$type).replace(/^CObjective_/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  });
  const id = String(level.Name);
  return {
    id, file, title: text.scenarioTitle(id),
    rooms, monsters, props,
    // A few levels list stray start hexes outside every room (scenario 44 has five).
    starts: ((level.StartingTileIndexes as NrbfValue[] | null) ?? []).map(tile).filter(h => floor.has(keyOf(h))),
    winObjectives: objectives(state.WinObjectives), loseObjectives: objectives(state.LoseObjectives),
    scaleToPartyLevel: level.EnemyLevelsScaleToPartyLevel !== false,
  };
}

function propKind(prefab: string, type: number) {
  if (/door/i.test(prefab)) return 'door';
  if (/trap/i.test(prefab)) return 'trap';
  if (/gold|coin/i.test(prefab)) return 'loot';
  if (/chest/i.test(prefab)) return 'chest';
  if (/obstacle|boulder|rock|table|crate|barrel|tree|pillar|altar|sarcophag/i.test(prefab)) return 'obstacle';
  if (/difficult|rubble|stump|log/i.test(prefab)) return 'difficult';
  if (/hazard|fire|thorn/i.test(prefab)) return 'hazard';
  if (/pressure/i.test(prefab)) return 'plate';
  return type === 10 ? 'obstacle' : 'prop';
}

// ---- localization -------------------------------------------------------

export class Localizer {
  private readonly table = new Map<string, string>();
  // The JotL string table spells some keys in lower case (item_name_throwinghammer).
  private readonly folded = new Map<string, string>();
  constructor(csvs: string[]) {
    for (const csv of csvs) for (const row of parseCsv(csv)) if (row[0] && row[1] !== undefined) {
      this.table.set(row[0], row[1]); this.folded.set(row[0].toLowerCase(), row[1]);
    }
  }
  has(key: string) { return this.table.has(key); }
  /** Exact lookup; `anyCase` also tries the key case-folded (only safe for whole-string keys like item names). */
  get(key: string, anyCase = false) {
    const bare = key.replace(/^\$|\$$/g, '');
    return this.table.get(bare) ?? (anyCase ? this.folded.get(bare.toLowerCase()) : undefined) ?? bare;
  }
  /** Replaces $Keys$ with English text. */
  expand(text: string) { return text.replace(/\$([A-Za-z0-9_]+)\$/g, (_, k: string) => this.get(k)); }
  scenarioTitle(levelName: string) {
    const quest = levelName.replace(/^Scenario_/, 'Quest_');
    const m = levelName.match(/^Scenario_(?:(JOTL)_)?(?:Campaign_)?(\d+)_?(.*)$/);
    const prefix = m ? `${m[1] ? 'JotL ' : ''}${Number(m[2])}` : '';
    for (const key of [`${quest}_NAME`, `${quest}_Name`, `${levelName}_NAME`]) {
      if (this.has(key)) return `${prefix} ${this.get(key)}`.trim();
    }
    return m ? `${prefix} ${m[3].replace(/([a-z])([A-Z])/g, '$1 $2')}`.trim() : levelName;
  }
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ---- YAML rules ---------------------------------------------------------

export function readYaml(source: string): Record<string, unknown> {
  // Digital's YAML uses tabs in places and the odd duplicate key; be lenient.
  const options = { uniqueKeys: false, strict: false, prettyErrors: false } as const;
  const clean = source.replace(/\t/g, '    ');
  let doc: unknown;
  try { doc = parseYaml(clean, options); }
  catch {
    // Some files carry a stray leading space on a key; Digital's parser accepts that.
    doc = parseYaml(clean.replace(/^( +)(?=\S)/gm, spaces => ' '.repeat(spaces.length - (spaces.length % 4))), options);
  }
  if (!doc || typeof doc !== 'object') throw Error('Empty YAML document.');
  return doc as Record<string, unknown>;
}

/** Turns Digital's card markup into plain text with [Icon] tokens. */
export function cardRow(row: string, values: Record<string, unknown>, text: Localizer) {
  return text.expand(row)
    .replace(/\*([A-Za-z0-9_.]+)\*/g, (_, path: string) => String(lookup(values, path) ?? ''))
    .replace(/@[A-Za-z0-9_.]+@/g, '')
    .replace(/<sprite name="?([A-Za-z0-9_]+)"?[^>]*>/g, (_, icon: string) => `[${icon}]`)
    .replace(/£([A-Za-z0-9_]+)£/g, '[$1]')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Resolves "*TAttack*" or "*TAttack.Pierce*" against the card's ability tree.
function lookup(abilities: Record<string, unknown>, path: string): unknown {
  const [name, field] = path.split('.');
  const node = findKey(abilities, name);
  if (node === undefined) return undefined;
  const leaf = node as Record<string, unknown>;
  const inner = Object.values(leaf).find(v => v && typeof v === 'object' && !Array.isArray(v)) as Record<string, unknown> | undefined;
  if (field) return amount(inner?.[field] ?? leaf[field]);
  if (inner && 'Amount' in inner) return inner.Amount;
  const first = Object.values(leaf)[0];
  return typeof first === 'object' && first ? (first as Record<string, unknown>).Amount ?? first : first;
}
// Enhanceable values are { Amount, Enhancements }; show the amount.
const amount = (v: unknown) => (v && typeof v === 'object' && 'Amount' in v ? (v as { Amount: unknown }).Amount : v);

/**
 * Flattens a card half's Layout tree into text rows. Rows may nest in
 * columns, active-bonus boxes and summon blocks; importer 2 kept only
 * top-level string rows, so many halves came out empty or as "[object Object]".
 */
/** Element names in an Infuse/Consume entry: a name or a list of names. */
function elementsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(elementsIn);
  return [];
}

function layoutRows(entries: unknown, abilities: Record<string, unknown>, text: Localizer): string[] {
  if (typeof entries === 'string') return [cardRow(entries, abilities, text)].filter(Boolean);
  if (!Array.isArray(entries)) return [];
  const out: string[] = [];
  for (const entry of entries) {
    if (typeof entry === 'string') { out.push(...layoutRows(entry, abilities, text)); continue; }
    if (!entry || typeof entry !== 'object') continue;
    for (const [key, value] of Object.entries(entry)) {
      const v = value as Record<string, unknown>;
      if (key === 'Row' || key === 'Column') out.push(...layoutRows(value, abilities, text));
      else if (key === 'Active' && v) out.push(...layoutRows(v.Layout ?? v.ListLayout, abilities, text));
      else if (key === 'Summon' && v) out.push(`Summon ${text.get(String(v.SummonName ?? v.Ability ?? ''))}`);
      else if (key === 'Consume' && value && typeof value === 'object' && !Array.isArray(value) && 'Name' in value) {
        // JotL: { Name: "TCAir" | "BCFireAny" | …, Text: "<bonus>" }: consume the named elements for the bonus.
        const v = value as { Name: unknown; Text?: unknown };
        const elements = String(v.Name).match(/Fire|Ice|Air|Earth|Light|Dark|Any/g);
        const bonus = typeof v.Text === 'string' ? cardRow(v.Text, abilities, text) : '';
        // Some bonuses cost something else ("TCDamage": suffer damage for the bonus).
        out.push(elements ? `Consume ${elements.map(e => `[${e}]`).join(' ')}${bonus ? `: ${bonus}` : ''}` : `Bonus: ${bonus}`);
      }
      else if (key === 'Infuse' || key === 'Consume') out.push(`${key} ${elementsIn(value).map(e => `[${e}]`).join(' ')}`);
      else if (key === 'Duration') out.push(`Active bonus (${String(value)})`);
      else if (key === 'XP') out.push(`[XP] ${String(value)}`);
      else if (v && typeof v === 'object' && 'Layout' in v) out.push(...layoutRows(v.Layout, abilities, text));
    }
  }
  return out.filter(Boolean);
}
const activeDuration = (abilities: Record<string, unknown>): CardHalf['active'] => {
  for (const a of Object.values(abilities)) {
    const d = (a as { ActiveBonus?: { Duration?: string } } | null)?.ActiveBonus?.Duration;
    if (d === 'Round' || d === 'Persistent') return d;
  }
  return undefined;
};
function findKey(tree: unknown, key: string): unknown {
  if (!tree || typeof tree !== 'object') return undefined;
  for (const [k, v] of Object.entries(tree)) {
    if (k === key) return v;
    const found = findKey(v, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function readAbilityCard(doc: Record<string, unknown>, file: string, text: Localizer): ImportedCard {
  const data = (doc.Data ?? {}) as Record<string, Record<string, unknown>>;
  const layout = (doc.Layout ?? {}) as Record<string, unknown[]>;
  const discard = Array.isArray(doc.Discard) ? doc.Discard.map(String) : [];
  const half = (side: 'Top' | 'Bottom', index: number): CardHalf => {
    const abilities = (data[side]?.Abilities ?? {}) as Record<string, unknown>;
    const infuse = data[side]?.Infuse;
    const rows = layoutRows(layout[side], abilities, text);
    const active = activeDuration(abilities) ?? rows.map(r => r.match(/^Active bonus \((Round|Persistent)\)$/)?.[1]).find(Boolean) as CardHalf['active'];
    return {
      rows,
      abilities,
      xp: Number(data[side]?.XP ?? 0),
      lost: discard[index] === 'Lost',
      ...(infuse ? { infuse: [infuse].flat().map(String) } : {}),
      ...(active ? { active } : {}),
    };
  };
  return {
    id: Number(doc.ID), key: file, name: text.get(String(doc.Name)), classId: String(doc.Character),
    level: typeof doc.Level === 'number' ? doc.Level : String(doc.Level),
    initiative: Number(doc.Initiative), top: half('Top', 0), bottom: half('Bottom', 1),
  };
}

export function readClass(doc: Record<string, unknown>, cards: ImportedCard[], text: Localizer): ImportedClass {
  const id = String(doc.ID);
  return {
    id, name: text.get(String(doc.LocKey ?? id)),
    health: (doc.HealthTable as number[] | undefined) ?? [],
    handSize: Number(doc.NumberAbilityCardsInBattle ?? 0),
    cardIds: cards.filter(c => c.classId === id).map(c => c.id),
  };
}

export function readEnemy(doc: Record<string, unknown>, text: Localizer): ImportedMonsterClass {
  const levels = Array.from({ length: 8 }, (_, i) => (doc[`Level${i}`] ?? {}) as Record<string, unknown>);
  const id = String(doc.ID);
  return {
    id, name: text.get(String(doc.LocKey ?? id)), standeeLimit: Number(doc.StandeeLimit ?? 0),
    deck: (doc.AbilityCards as number[] | undefined) ?? [], levels,
    eliteId: id.endsWith('EliteID') ? null : id.replace(/ID$/, 'EliteID'),
  };
}

// ---- campaign save ------------------------------------------------------

export function readParty(name: string, bytes: Uint8Array): ImportedParty {
  const state = obj(parseNrbf(bytes));
  if (state.$type !== 'CMapState') throw Error(`${name} is not a campaign save.`);
  const party = obj(state.MapParty);
  const members = ((party.SelectedCharactersArray as NrbfValue[]) ?? []).filter(Boolean).map(obj).map(readMember);
  return {
    campaign: name, members,
    reputation: typeof party.Reputation === 'number' ? party.Reputation : null,
    prosperityXp: typeof party.ProsperityXP === 'number' ? party.ProsperityXP : null,
    roster: ((party.Characters as NrbfValue[] | null) ?? []).filter(Boolean).map(obj).map(readMember),
    partyGold: Number(party.m_PartyGold ?? 0), goldMode: Number(state.GoldMode ?? 0),
  };
}

// ---- items, perks and attack modifiers (importer 4) ---------------------

export interface ImportedItem {
  id: string; key: string; name: string; slot: string; cost: number; count: number;
  /** How the item is used up: Spent, Consumed or Unrestricted. Digital has no use-circle count. */
  usage: string; rarity: string; prosperity: number; rows: string[];
  /** Secretariat imports: uses before the item is spent or consumed, -1 modifier cards it adds, crafting requirements. */
  uses?: number; minusOne?: number; persistent?: boolean;
  resources?: Record<string, number>; requiredBuilding?: string; requiredBuildingLevel?: number; requiredItems?: string[];
}
export interface ImportedPerk {
  id: string; classId: string; name: string; text: string; available: number;
  add: string[]; remove: string[]; ignoreScenarioEffects: boolean; ignoreItemEffects: boolean;
}
export interface ImportedModifier { id: string; value: string; label: string; rolling: boolean; shuffle: boolean }
export interface ImportedModifierDeck { id: string; monster: boolean; reducedRandomness: boolean; cards: string[] }

const strip = (s: string) => s.replace(/<sprite name="?([A-Za-z0-9_]+)"?[^>]*>/g, (_, icon: string) => `[${icon}]`)
  .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

export function readItem(doc: Record<string, unknown>, file: string, text: Localizer): ImportedItem {
  const layout = Array.isArray(doc.Layout) ? doc.Layout as Record<string, unknown>[] : [];
  const abilities = ((doc.Data as Record<string, unknown> | undefined)?.Abilities ?? {}) as Record<string, unknown>;
  const rows = layout.flatMap(r => {
    if (!r || typeof r !== 'object') return [];
    if ('Row' in r) return [String(r.Row)];
    const active = (r as { Active?: Record<string, unknown> }).Active;
    return active?.Layout ? [String(active.Layout)] : [];
  }).map(row => {
    // A row that is a single string key may only exist in JotL's lower-case table.
    const whole = row.trim().match(/^\$([A-Za-z0-9_]+)\$$/);
    return cardRow(whole && !text.has(whole[1]) ? text.get(whole[1], true) : row, abilities, text);
  }).filter(Boolean);
  return {
    id: String(doc.ID), key: String(doc.StringID ?? file), name: text.get(String(doc.Name ?? file), true),
    slot: String(doc.Slot ?? '').trim(), cost: Number(doc.Cost ?? 0), count: Number(doc.TotalInGame ?? 1),
    usage: String(doc.Usage ?? '').trim(), rarity: String(doc.Rarity ?? '').trim(),
    prosperity: Number(doc.ProsperityRequirement ?? 1), rows,
  };
}

export function readPerk(doc: Record<string, unknown>, text: Localizer): ImportedPerk {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    id: String(doc.ID), classId: String(doc.CharacterID), name: text.get(String(doc.Name ?? doc.ID)),
    text: strip(text.get(String(doc.Description ?? ''))), available: Number(doc.Available ?? 1),
    add: list(doc.CardsToAdd), remove: list(doc.CardsToRemove),
    ignoreScenarioEffects: doc.IgnoreNegativeScenarioEffects === true,
    ignoreItemEffects: doc.IgnoreNegativeItemEffects === true,
  };
}

/** Summarises an attack modifier card: "+1 Wound", "Rolling +0 Muddle", "x2". */
export function readModifier(doc: Record<string, unknown>): ImportedModifier {
  const raw = String(doc.MathModifier ?? '+0');
  const value = raw === '*2' ? 'x2' : raw === '*0' ? 'null' : raw;
  const effects: string[] = [];
  const skip = new Set(['ParentName', 'Filter', 'Targets', 'Range', 'Duration', 'Behaviour', 'AttackType']);
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (skip.has(k)) continue;
      if ((k === 'Conditions' || k === 'Infuse') && Array.isArray(v)) effects.push(...v.map(String));
      else if (typeof v === 'number' && /^(Heal|Push|Pull|Pierce|Shield|Retaliate|Target|Damage)$/.test(k)) effects.push(`${k} ${v}`);
      else if (v === true && /^(Stun|Invisible|Strengthen|Bless|Curse)$/.test(k)) effects.push(k);
      else walk(v);
    }
  };
  walk(doc.Abilities); walk(doc.AbilityOverrides);
  if (doc.AddTarget === true) effects.push('Add target');
  if (doc.IsBless === true) effects.push('Bless');
  if (doc.IsCurse === true) effects.push('Curse');
  const rolling = doc.Rolling === true;
  const label = [rolling ? 'Rolling' : '', value === '+0' && rolling && effects.length ? '' : value, ...effects].filter(Boolean).join(' ');
  return { id: String(doc.Name), value, label, rolling, shuffle: doc.Shuffle === true };
}

export function readModifierDeck(doc: Record<string, unknown>): ImportedModifierDeck {
  const cards = ((doc.AttackModifierCards ?? []) as [string, number][]).flatMap(([id, n]) => Array(Number(n)).fill(String(id)) as string[]);
  return { id: String(doc.Name), monster: doc.IsMonsterDeck === true, reducedRandomness: doc.IsReducedRandomnessDeck === true, cards };
}

// ---- campaign fields (importer 4) ----------------------------------------

/**
 * Quest states as Digital's save stores them. Inferred from the Buck Breakers
 * save against the group's play history (Black Barrow and JotL 1-6 done, JotL
 * 7-8 open): 1 locked, 2 available, 4 completed. 3 has not been seen; it is
 * read as available.
 */
export type QuestStatus = 'locked' | 'available' | 'completed';
export const questStatus = (n: number): QuestStatus => (n === 4 ? 'completed' : n === 2 || n === 3 ? 'available' : 'locked');

export interface ImportedAchievement { id: string; name: string; type: string; achieved: boolean; state: number }
export interface ImportedCampaign {
  campaign: string; prosperityXp: number; reputation: number; partyGold: number; donations: number;
  quests: { quest: string; scenario: string | null; status: QuestStatus }[];
  achievements: ImportedAchievement[];
  retired: { name: string; classId: string }[];
  partyItems: string[];
  merchantStock: string[];
}

/** Quest YAML → its scenario level, from the first ScenarioPool entry. */
export function questScenario(doc: Record<string, unknown>): { quest: string; scenario: string | null } {
  const pool = ((doc.Scenario as Record<string, unknown> | undefined)?.ScenarioPool ?? []) as [string, number][];
  return { quest: String(doc.ID), scenario: pool[0]?.[0] ? String(pool[0][0]) : null };
}

const achievementName = (id: string) => id.replace(/^Achievement_/, '').replace(/_/g, ' ')
  .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/\s+/g, ' ').trim();

/**
 * Achievement states: 3 is the only one Digital shows as earned on the
 * campaign sheet (A Map To Treasure in Buck Breakers); 1 is not earned and
 * 2 shows up only on trophies, where it means unlocked but not finished.
 */
export function readCampaign(name: string, bytes: Uint8Array, types: Map<string, string>, scenarioOf: Map<string, string | null>): ImportedCampaign {
  const state = obj(parseNrbf(bytes));
  if (state.$type !== 'CMapState') throw Error(`${name} is not a campaign save.`);
  const party = obj(state.MapParty);
  const hq = obj(state.HeadquartersState);
  const ids = (list: NrbfValue) => ((list as NrbfValue[] | null) ?? []).filter(Boolean).map(i => String(obj(i).ID));
  return {
    campaign: name,
    prosperityXp: Number(party.ProsperityXP ?? 0), reputation: Number(party.Reputation ?? 0),
    partyGold: Number(party.m_PartyGold ?? 0), donations: Number(state.TempleState ? obj(state.TempleState).GoldDonated ?? 0 : 0),
    quests: ((hq.QuestStates as NrbfValue[] | null) ?? []).map(obj).map(q => ({
      quest: String(q.ID), scenario: scenarioOf.get(String(q.ID)) ?? null, status: questStatus(Number(q.QuestState)),
    })),
    achievements: ((party.Achievements as NrbfValue[] | null) ?? []).map(obj).map(a => ({
      id: String(a.ID), name: achievementName(String(a.ID)), type: types.get(String(a.ID)) ?? 'Unknown',
      state: Number(a.State), achieved: Number(a.State) === 3,
    })),
    retired: ((party.RetiredCharacterRecords as NrbfValue[] | null) ?? []).map(obj)
      .map(r => ({ name: String(r.CharacterName ?? r.Name ?? ''), classId: String(r.CharacterID ?? '') })),
    partyItems: ids(party.UnboundItems),
    merchantStock: ids(hq.MerchantStock),
  };
}

export function readMember(c: NrbfObject): PartyMember {
  const itemIds = (list: NrbfValue) => ((list as NrbfValue[] | null) ?? []).filter(Boolean)
    .map(i => (typeof i === 'object' && i ? String(obj(i).ID ?? obj(i).ItemID ?? obj(i).Name ?? '') : String(i))).filter(Boolean);
  // Digital keeps one CharacterPerk per perk box on the class sheet, ticked or
  // not; IsActive marks the ticked boxes.
  const perks = ((c.Perks as NrbfValue[] | null) ?? []).filter(Boolean).map(obj)
    .filter(p => p.IsActive === true).map(p => String(p.PerkID));
  return {
    classId: String(c.CharacterID), name: String(c.CharacterName), level: Number(c.Level), xp: Number(c.EXP),
    gold: Number(c.m_CharacterGold ?? 0),
    ownedCards: ((c.OwnedAbilityCardIDs as number[] | null) ?? []).map(Number),
    handCards: ((c.HandAbilityCardIDs as number[] | null) ?? []).map(Number),
    perks, items: itemIds(c.EquippedItems), boundItems: itemIds(c.BoundItems),
    perkPoints: Number(c.PerkPoints ?? 0), perkChecks: Number(c.PerkChecks ?? 0), battleGoalPerks: Number(c.BattleGoalPerks ?? 0),
  };
}
