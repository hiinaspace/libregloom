// Turns imported ability and stat records into the short text the table shows.
// Monster cards carry only ability data (no layout), so their text is built
// here from the data and the class's stats at the scenario level.
import type { ImportedCard, ImportedMonsterClass } from '../import/digital';
import type { MonsterAbility, MonsterCard } from './content';
import { evalFormula } from '../import/ghs';

export type Stats = {
  health: number; move: number; attack: number; range: number; target: number;
  shield: number; retaliate: number; retaliateRange: number; pierce: number; flying: boolean;
  conditions: string[]; immunities: string[]; notes: string[];
};

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'object' && v && 'Amount' in v ? Number((v as { Amount: unknown }).Amount) || 0 : 0);

/** A monster class's stats at a level, resolving player-count based values. */
export function monsterStats(monster: ImportedMonsterClass | undefined, level: number, players: number): Stats {
  const raw = (monster?.levels[Math.max(0, Math.min(7, level))] ?? {}) as Record<string, unknown>;
  const notes: string[] = Array.isArray(raw.Notes) ? raw.Notes.map(String) : [];
  // Secretariat stats such as "7xC" (7 per character) or "C+2".
  const formulas = (raw.Formulas ?? {}) as Record<string, string>;
  const value = (key: string) => {
    if (formulas[key]) return evalFormula(formulas[key], players, level);
    let v = num(raw[key]);
    const rule = (raw.StatIsBasedOnX as Record<string, { BasedOn?: string; Multiplier?: number; AddTo?: boolean }> | undefined)?.[key];
    if (rule) {
      if (rule.BasedOn === 'InitialPlayerCharacterCount') v = (rule.AddTo ? v : 0) + (rule.Multiplier ?? 1) * players;
      else notes.push(`${key} depends on ${rule.BasedOn}; check the scenario book`);
    }
    return v;
  };
  const list = (key: string) => (Array.isArray(raw[key]) ? (raw[key] as unknown[]).map(String) : []);
  const specials = raw.Specials as Record<string, unknown> | undefined;
  if (specials) for (const [k, v] of Object.entries(specials)) notes.push(`${k} ${String(v)}`);
  return {
    health: Math.max(1, value('Health')), move: value('Move'), attack: value('Attack'), range: value('Range'),
    target: value('Target') || 1, shield: value('Shield'), retaliate: value('Retaliate'),
    retaliateRange: value('RetaliateRange') || 1, pierce: value('Pierce'), flying: raw.Flying === true,
    conditions: list('Conditions'), immunities: list('Immunities'), notes,
  };
}

export function statLine(s: Stats) {
  const parts = [`${s.health} HP`, `Move ${s.move}${s.flying ? ' (flying)' : ''}`, `Attack ${s.attack}`];
  if (s.range > 1) parts.push(`Range ${s.range}`);
  if (s.target > 1) parts.push(`Target ${s.target}`);
  if (s.shield) parts.push(`Shield ${s.shield}`);
  if (s.retaliate) parts.push(`Retaliate ${s.retaliate}${s.retaliateRange > 1 ? ` range ${s.retaliateRange}` : ''}`);
  if (s.pierce) parts.push(`Pierce ${s.pierce}`);
  if (s.conditions.length) parts.push(`attacks add ${s.conditions.join(', ')}`);
  if (s.immunities.length) parts.push(`immune to ${s.immunities.join(', ')}`);
  return parts.concat(s.notes).join(' · ');
}

const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const skip = new Set(['MoveIsBase', 'AttackIsBase', 'Filter', 'AnimOverload', 'TargetIsBase', 'RangeIsBase', 'Text', 'TextOnly', 'MultiPassAttack', 'ShowRange',
  'SkipAnim', 'ShowPlusX', 'IgnoreMonsterColumnLayout', 'IgnoreMCLAdjustY', 'ShowArea', 'ShowTarget', 'StrengthIsBase', '', 'ActiveBonusDuration']);

/** One line per ability; numbers are shown as the card's change and the result for normal / elite. */
export function abilityLine(name: string, a: MonsterAbility, normal: Stats, elite: Stats | null): string {
  const both = (f: (s: Stats) => number) => (elite ? `${f(normal)} / ${f(elite)}` : `${f(normal)}`);
  const parts: string[] = [];
  const rel = (label: string, key: 'move' | 'attack' | 'range', delta: number) => {
    parts.push(`${label} ${sign(delta)} = ${both(s => Math.max(0, s[key] + delta))}`);
  };
  for (const [key, v] of Object.entries(a)) {
    if (skip.has(key)) continue;
    if (key === 'Move' && typeof v === 'number') { if (a.MoveIsBase) parts.push(`Move ${v}`); else rel('Move', 'move', v); }
    else if (key === 'Attack' && typeof v === 'number') { if (a.AttackIsBase) parts.push(`Attack ${v}`); else rel('Attack', 'attack', v); }
    else if (key === 'Heal' && typeof v === 'number') parts.push(`Heal ${v}`);
    else if (key === 'Jump' && v === true) parts.push('Jump');
    else if ((key === 'Shield' || key === 'Retaliate') && typeof v === 'number') parts.push(`${key} ${v}${a.Filter && a.Filter !== 'Self' ? ' (allies)' : ''}`);
    else if (key === 'Range' && typeof v === 'number') parts.push(a.RangeIsBase ? `Range ${v}` : `Range ${sign(v)} = ${both(s => Math.max(1, s.range + v))}`);
    else if (key === 'Target' && typeof v === 'number') parts.push(v < 0 ? 'Target all' : `Target ${v}`);
    else if (key === 'AreaEffect') parts.push(`Area attack (${String(v).split('|').length} hexes, see card)`);
    else if (key === 'Conditions' && Array.isArray(v)) parts.push(`adds ${v.join(', ')}`);
    else if (key === 'StatIsBasedOnX') parts.push('value depends on the scenario (see card)');
    else if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') parts.push(`${key} ${String(v)}`);
    else if (v && typeof v === 'object') parts.push(`${key} ${JSON.stringify(v).slice(0, 60)}`);
  }
  if (a.Text && typeof a.Text === 'string' && !a.Text.startsWith('$')) parts.push(a.Text);
  return parts.length ? parts.join(', ') : name;
}

export function monsterCardLines(card: MonsterCard | undefined, normal: Stats, elite: Stats | null): string[] {
  if (!card?.data) return ['(no card data)'];
  const lines = Object.entries(card.data.Abilities ?? {}).map(([n, a]) => abilityLine(n, a, normal, elite));
  for (const [, c] of Object.entries(card.data.Consumes ?? {})) {
    const extra = Object.entries(c.Abilities ?? {}).map(([n, a]) => abilityLine(n, a, normal, elite)).join('; ');
    lines.push(`Consume ${[c.Elements ?? ''].flat().join(', ')}: ${extra}`);
  }
  if (card.data.Infuse) lines.push(`Infuse ${[card.data.Infuse].flat().join(', ')}`);
  if (card.shuffle) lines.push('Shuffle the deck at the end of the round');
  return lines;
}

/** The card's own Move/Attack modifiers, for the default values of a monster's actions. */
export function monsterCardDeltas(card: MonsterCard | undefined) {
  let move: number | null = null; let attack: number | null = null; let range: number | null = null;
  let shield = 0; let retaliate = 0;
  for (const a of Object.values(card?.data?.Abilities ?? {})) {
    if (typeof a.Move === 'number' && move === null && !a.MoveIsBase) move = a.Move;
    if (typeof a.Attack === 'number' && attack === null && !a.AttackIsBase) { attack = a.Attack; if (typeof a.Range === 'number' && !a.RangeIsBase) range = a.Range; }
    if (typeof a.Shield === 'number' && a.Filter === 'Self') shield += a.Shield;
    if (typeof a.Retaliate === 'number' && a.Filter === 'Self') retaliate += a.Retaliate;
  }
  return { move, attack, range, shield, retaliate };
}

/** "Attack [Attack] 2" → "Attack 2": drops an icon tag that repeats the word before it. */
export const tidy = (row: string) => row.replace(/\b([A-Za-z]+) \[([A-Za-z]+)\]/g, (all, word: string, icon: string) => (word.toLowerCase() === icon.toLowerCase() ? word : all));

export interface HalfFace { rows: string[]; lost: boolean; active?: string; xp: number; attack?: number; range?: number; move?: number; infuse?: string[] }
export interface CardFace { id: number; name: string; initiative: number; top: HalfFace; bottom: HalfFace }

function half(h: ImportedCard['top']): HalfFace {
  let attack: number | undefined; let move: number | undefined; let range: number | undefined;
  for (const a of Object.values((h.abilities ?? {}) as Record<string, Record<string, unknown>>)) {
    if (a?.Attack !== undefined && attack === undefined) { attack = num(a.Attack); if (a.Range !== undefined) range = num(a.Range); }
    if (a?.Move !== undefined && move === undefined) move = num(a.Move);
  }
  return { rows: h.rows.map(tidy), lost: h.lost, xp: h.xp, ...(h.active ? { active: h.active } : {}), ...(h.infuse ? { infuse: h.infuse } : {}),
    ...(attack !== undefined ? { attack } : {}), ...(move !== undefined ? { move } : {}), ...(range !== undefined ? { range } : {}) };
}

export function cardFace(card: ImportedCard | undefined, id: number): CardFace {
  if (!card) return { id, name: `Unknown card ${id}`, initiative: 99, top: { rows: [], lost: false, xp: 0 }, bottom: { rows: [], lost: false, xp: 0 } };
  return { id, name: card.name, initiative: card.initiative, top: half(card.top), bottom: half(card.bottom) };
}
