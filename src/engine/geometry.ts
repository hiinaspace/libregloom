// Rule helpers for previews and agents: movement reach (walk, jump, fly),
// forced movement end hexes, area patterns, line of sight and initiative
// ties, on any play-engine table. Ported from the retired GM sandbox; they
// read the board, they never change it. No DOM.
import { hexKey, hexToWorld, worldToHex, type Hex } from '../hex';
import type { Content } from '../play/content';
import type { PlayState } from '../play/rules';
import { boardTiles } from './table';
import type { AreaPattern, Tile } from './fixture';

type Figure = { id: string; name: string; kind: string; hex: Hex; conditions: string[]; flying?: boolean; owner?: string; elite?: boolean; standee?: number; group?: string; initiative?: number; seat?: number; hp: number };
/** The board as the helpers read it: tiles with terrain and doors, revealed rooms, and figures on the board. */
export type Board = { tiles: Tile[]; revealed: string[]; figures: Figure[] };

/** The helpers' view of a play-engine table. Monster groups carry their initiative when the round has revealed it. */
export function boardOf(content: Content, s: PlayState): Board {
  const shown = new Set(s.revealed);
  const initiative = new Map<string, number>();
  for (const e of s.order) initiative.set(e.kind === 'hero' ? e.id : e.classId, e.initiative);
  const figures = s.figures.filter(f => f.alive && (f.kind === 'hero' || f.kind === 'summon' || shown.has(f.room))).map(f => ({
    id: f.id, name: f.name, kind: f.kind === 'objective' ? (f.ally ? 'summon' : 'monster') : f.kind, hex: f.hex, conditions: [...f.conditions], hp: f.hp,
    flying: Boolean(f.flying || f.summon?.flying || (f.kind === 'monster' && (content.monsters.get(f.classId)?.levels[s.level] as { Flying?: boolean } | undefined)?.Flying)),
    owner: f.owner, elite: f.elite, standee: f.standee, group: f.kind === 'monster' ? content.monsters.get(f.classId)?.name ?? f.classId : undefined,
    initiative: f.kind === 'monster' ? s.initiatives?.[f.classId] ?? initiative.get(f.classId)
      ?? content.monsterCards.get(content.monsters.get(f.classId)?.deck.length === 1 ? content.monsters.get(f.classId)!.deck[0] : -1)?.initiative
      : initiative.get(f.kind === 'summon' ? f.owner ?? '' : f.id),
    seat: s.heroes.find(h => h.id === f.id)?.seat ?? undefined,
  }));
  return { tiles: boardTiles(content, s), revealed: [...s.revealed], figures };
}

export const neighbors: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];
export const add = (a: Hex, b: Hex): Hex => ({ q: a.q + b.q, r: a.r + b.r });
export function distance(a: Hex, b: Hex) {
  const q = a.q - b.q;
  const r = a.r - b.r;
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
}
/** Rotate a relative hex by `steps` sixths of a turn. */
export function rotate(hex: Hex, steps: number): Hex {
  let { q, r } = hex;
  for (let i = 0; i < ((steps % 6) + 6) % 6; i++) [q, r] = [-r, q + r];
  return { q: q || 0, r: r || 0 };
}
export const at = (s: Board, hex: Hex) => s.figures.find(f => hexKey(f.hex) === hexKey(hex));
export const figure = (s: Board, id: string) => s.figures.find(f => f.id === id);
export const side = (f: Figure) => (f.kind === 'monster' ? 'monster' : 'party');
export const enemies = (a: Figure, b: Figure) => side(a) !== side(b);
export const tileMap = (s: Board) => new Map(s.tiles.map(t => [hexKey(t), t]));
export const revealed = (s: Board, tile: Tile | undefined) => Boolean(tile && (s.revealed.includes(tile.room) || tile.door));
export const visibleFigure = (s: Board, f: Figure) => {
  const tile = tileMap(s).get(hexKey(f.hex));
  return f.hp > 0 && revealed(s, tile);
};
export function seatOf(s: Board, f: Figure | undefined): number | undefined {
  if (!f) return undefined;
  if (f.kind === 'hero') return f.seat;
  if (f.kind === 'summon' && f.owner) return figure(s, f.owner)?.seat;
  return undefined;
}

export type Reach = { path: Hex[]; cost: number; notes: string[] };

/** Destinations for a move of `budget` points, by movement type. */
export function reachable(s: Board, id: string, budget: number, mode: 'move' | 'jump' | 'fly', jumpCountsDifficult = false): Map<string, Reach> {
  const mover = figure(s, id);
  const result = new Map<string, Reach>();
  if (!mover) return result;
  if (mover.conditions.includes('stun') || mover.conditions.includes('immobilize')) return result;
  const tiles = tileMap(s);
  const flying = mode === 'fly' || Boolean(mover.flying);
  const ignoring = mode !== 'move' || flying;
  const best = new Map<string, Reach>([[hexKey(mover.hex), { path: [mover.hex], cost: 0, notes: [] }]]);
  let frontier = [mover.hex];
  while (frontier.length) {
    const next: Hex[] = [];
    for (const hex of frontier) {
      const here = best.get(hexKey(hex))!;
      for (const step of neighbors) {
        const to = add(hex, step);
        const key = hexKey(to);
        const tile = tiles.get(key);
        if (!tile || !revealed(s, tile)) continue;
        const other = at(s, to);
        if (!ignoring && (tile.terrain === 'obstacle' || (other && enemies(other, mover)))) continue;
        const cost = here.cost + (!ignoring && tile.terrain === 'difficult' ? 2 : 1);
        if (cost > budget || (best.get(key)?.cost ?? Infinity) <= cost) continue;
        const notes = [...here.notes];
        if (!ignoring && tile.terrain === 'trap') notes.push(`springs the trap at (${to.q}, ${to.r})`);
        if (!ignoring && tile.terrain === 'hazardous') notes.push(`crosses hazardous terrain at (${to.q}, ${to.r})`);
        if (!ignoring && tile.terrain === 'difficult') notes.push('difficult terrain costs 2');
        if (tile.door === 'closed') notes.push('opens a door');
        best.set(key, { path: [...here.path, to], cost, notes });
        next.push(to);
      }
    }
    frontier = next;
  }
  for (const [key, reach] of best) {
    const end = reach.path.at(-1)!;
    const tile = tiles.get(key)!;
    if (reach.cost === 0 || at(s, end) || tile.terrain === 'obstacle') continue;
    // First-edition rules: a jump pays for the difficult terrain it lands on.
    if (mode === 'jump' && !flying && jumpCountsDifficult && tile.terrain === 'difficult' && reach.cost + 1 > budget) continue;
    const notes = [...new Set(reach.notes)];
    if (mode === 'jump' && !flying) {
      if (tile.terrain === 'trap') notes.push(`lands on the trap at (${end.q}, ${end.r})`);
      if (tile.terrain === 'hazardous') notes.push('lands on hazardous terrain');
    }
    if (flying && (tile.terrain === 'trap' || tile.terrain === 'hazardous')) notes.push('flying ignores the terrain here');
    result.set(key, { ...reach, notes });
  }
  return result;
}

/** End hexes of a push (away from `from`) or pull (towards it) of up to `amount` hexes. */
export function forced(s: Board, id: string, from: Hex, amount: number, mode: 'push' | 'pull'): Map<string, Reach> {
  const target = figure(s, id);
  const result = new Map<string, Reach>();
  if (!target) return result;
  const tiles = tileMap(s);
  const walk = (path: Hex[], notes: string[]) => {
    const hex = path.at(-1)!;
    const options = path.length > amount ? [] : neighbors.map(step => add(hex, step)).filter(to => {
      const tile = tiles.get(hexKey(to));
      const closer = distance(to, from) < distance(hex, from);
      const farther = distance(to, from) > distance(hex, from);
      return tile && revealed(s, tile) && tile.terrain !== 'obstacle' && tile.door !== 'closed' && !at(s, to)
        && !path.some(p => hexKey(p) === hexKey(to)) && (mode === 'push' ? farther : closer);
    });
    if (!options.length) {
      if (path.length > 1) {
        const key = hexKey(hex);
        const prior = result.get(key);
        if (!prior || prior.path.length > path.length) result.set(key, { path, cost: path.length - 1, notes });
      }
      return;
    }
    for (const to of options) {
      const tile = tiles.get(hexKey(to))!;
      const extra = target.flying ? [] : tile.terrain === 'trap' ? [`springs the trap at (${to.q}, ${to.r})`]
        : tile.terrain === 'hazardous' ? [`forced through hazardous terrain at (${to.q}, ${to.r})`] : [];
      walk([...path, to], [...notes, ...extra]);
    }
  };
  walk([target.hex], []);
  return result;
}

/** Hexes an area pattern covers, anchored at a hex (ranged) or around the attacker (melee). */
export function area(pattern: AreaPattern, attacker: Hex, anchor: Hex, rotation: number) {
  if (pattern.melee) return pattern.hexes.map(h => add(attacker, rotate(h, rotation)));
  return pattern.hexes.map(h => add(anchor, rotate(h, rotation)));
}

const corners = (hex: Hex, scale: number) => {
  const { x, z } = hexToWorld(hex);
  return Array.from({ length: 6 }, (_, i) => {
    const angle = Math.PI / 6 + i * Math.PI / 3;
    return { x: x + Math.cos(angle) * scale, z: z + Math.sin(angle) * scale };
  });
};

/**
 * Line of sight from a to b: some line between points of the two hexes stays
 * inside open, revealed hexes. Walls are anything off the map or behind a
 * closed door. Obstacles and figures do not block, as in the board game. This
 * samples slightly shrunken corners, so a line grazing a wall corner passes.
 */
export function lineOfSight(s: Board, a: Hex, b: Hex) {
  const tiles = tileMap(s);
  const open = (hex: Hex) => {
    const tile = tiles.get(hexKey(hex));
    return Boolean(tile && revealed(s, tile) && tile.door !== 'closed');
  };
  const from = [hexToWorld(a), ...corners(a, .9)];
  const to = [hexToWorld(b), ...corners(b, .9)];
  for (const p of from) for (const q of to) {
    const length = Math.hypot(q.x - p.x, q.z - p.z);
    const steps = Math.max(2, Math.ceil(length / .08));
    let clear = true;
    for (let i = 0; i <= steps && clear; i++) {
      const t = i / steps;
      clear = open(worldToHex(p.x + (q.x - p.x) * t, p.z + (q.z - p.z) * t));
    }
    if (clear) return { clear: true, from: p, to: q };
  }
  return { clear: false, from: from[0], to: to[0] };
}

export type TurnEntry = { ids: string[]; initiative: number; label: string; tie?: string };

/** Initiative order for the round. Summons act just before their owner. */
export function turnOrder(s: Board): TurnEntry[] {
  const groups = new Map<string, Figure[]>();
  for (const f of s.figures) {
    if (!visibleFigure(s, f)) continue;
    const owner = f.kind === 'summon' && f.owner ? figure(s, f.owner) : undefined;
    const initiative = owner ? owner.initiative : f.initiative;
    if (initiative === undefined) continue;
    const key = f.kind === 'monster' ? `m:${f.group ?? f.name}` : f.kind === 'summon' ? `s:${f.id}` : `h:${f.id}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const value = (members: Figure[]) => {
    const f = members[0];
    const owner = f.kind === 'summon' && f.owner ? figure(s, f.owner) : undefined;
    return (owner ? owner.initiative! - .5 : f.initiative!);
  };
  const entries = [...groups.values()].map(members => {
    members.sort((a, b) => Number(Boolean(b.elite)) - Number(Boolean(a.elite)) || (a.standee ?? 0) - (b.standee ?? 0));
    const f = members[0];
    return {
      ids: members.map(m => m.id), initiative: Math.ceil(value(members)),
      label: f.kind === 'monster' ? `${f.group ?? f.name}${members.length > 1 ? ` ×${members.length}` : ''}` : f.name,
      sort: value(members), kind: f.kind,
    };
  });
  // Characters act before monsters on equal initiative; players settle ties among characters.
  entries.sort((a, b) => a.sort - b.sort || Number(a.kind === 'monster') - Number(b.kind === 'monster'));
  return entries.map(({ sort, kind, ...entry }, i, all) => {
    const tied = all.filter(other => other !== all[i] && other.sort === sort);
    if (!tied.length) return entry;
    const allHeroes = kind === 'hero' && tied.every(other => other.kind === 'hero');
    const allMonsters = kind === 'monster' && tied.every(other => other.kind === 'monster');
    // Ties between monster sets are not automated: the table rules on the order.
    return { ...entry, tie: allHeroes ? 'tied: players choose' : allMonsters ? 'tied: table rules the order'
      : kind !== 'monster' ? 'tied: characters first' : 'tied: after characters' };
  });
}

export type Preview =
  | { tool: 'move' | 'jump' | 'fly'; figure: string; budget: number; options: { hex: Hex; path: Hex[]; cost: number; notes: string[] }[] }
  | { tool: 'push' | 'pull'; figure: string; target: string | null; amount: number; options: { hex: Hex; path: Hex[]; notes: string[] }[] }
  | { tool: 'attack'; figure: string; range: number; targets: { id: string; distance: number; sight: boolean }[] }
  | { tool: 'aoe'; figure: string; anchor: Hex; hexes: Hex[]; targets: string[] }
  | { tool: 'measure'; figure: string; target: string | null; sights: { id: string; distance: number; sight: boolean }[] };

/**
 * What a fixture's focus previews (the rule helper the zoo opens with): move
 * reach, forced-movement end hexes, legal attack targets, an area's hexes or
 * the sight lines from a figure. Values come from the focused card half.
 */
export function previewFocus(content: Content, state: PlayState, focus: { figure?: string; card?: string; half?: 'top' | 'bottom'; tool?: string; anchor?: [number, number]; target?: string }): Preview | null {
  if (!focus.tool || !focus.figure) return null;
  const s = boardOf(content, state);
  const me = figure(s, focus.figure);
  if (!me) return null;
  const card = focus.card ? [...content.cards.values()].find(c => c.key === focus.card) : undefined;
  const action = (card?.[focus.half ?? 'top'].abilities ?? {}) as { move?: number; attack?: number; range?: number; push?: number; pull?: number; aoe?: AreaPattern; targets?: number };
  const list = (m: Map<string, Reach>) => [...m.values()].map(r => ({ hex: r.path.at(-1)!, path: r.path, cost: r.cost, notes: r.notes }));
  const foes = () => s.figures.filter(f => enemies(f, me) && visibleFigure(s, f));
  switch (focus.tool) {
    case 'move': case 'jump': case 'fly': {
      const budget = action.move ?? 3;
      return { tool: focus.tool, figure: me.id, budget, options: list(reachable(s, me.id, budget, focus.tool)) };
    }
    case 'push': case 'pull': {
      const amount = (focus.tool === 'push' ? action.push : action.pull) ?? 1;
      const target = focus.target ?? null;
      return { tool: focus.tool, figure: me.id, target, amount, options: target ? list(forced(s, target, me.hex, amount, focus.tool)).map(({ cost: _c, ...o }) => o) : [] };
    }
    case 'attack': {
      const range = Math.max(1, action.range ?? 1);
      return { tool: 'attack', figure: me.id, range, targets: foes().map(f => ({ id: f.id, distance: distance(me.hex, f.hex), sight: lineOfSight(s, me.hex, f.hex).clear }))
        .filter(t => t.distance <= range && t.sight) };
    }
    case 'aoe': {
      const pattern = action.aoe ?? { hexes: [{ q: 1, r: 0 }], melee: true };
      const anchorHex = focus.anchor ? { q: focus.anchor[0] - ((focus.anchor[1] - (focus.anchor[1] & 1)) / 2), r: focus.anchor[1] } : me.hex;
      const hexes = area(pattern, me.hex, anchorHex, 0);
      const keys = new Set(hexes.map(hexKey));
      return { tool: 'aoe', figure: me.id, anchor: anchorHex, hexes, targets: foes().filter(f => keys.has(hexKey(f.hex))).map(f => f.id) };
    }
    case 'measure':
      return { tool: 'measure', figure: me.id, target: focus.target ?? null,
        sights: s.figures.filter(f => f.id !== me.id).map(f => ({ id: f.id, distance: distance(me.hex, f.hex), sight: lineOfSight(s, me.hex, f.hex).clear })) };
    default: return null;
  }
}
