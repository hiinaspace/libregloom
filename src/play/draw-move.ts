// The page's side of a drawn move: the engine's board as the page's view of the table gives it, what is staged while the pointer
// draws, and the plain-language readout beside the path (points spent and left, what it springs, why a step was refused).
// The rules themselves are src/engine/draw-path.ts; this file holds no DOM.
import { hexKey, type Hex } from '../hex';
import type { Board } from '../engine/geometry';
import type { Tile } from '../engine/fixture';
import { checkRoute, endProblem, pointsLeft, type PathRules } from '../engine/draw-path';
import type { PlanMarks } from './plan-marks';
import type { PlayView } from './rules';

/** The page's table as the engine's board: revealed rooms, terrain and doors from the tokens on it, and the figures standing. */
export function boardFromView(v: PlayView): Board {
  const tiles = new Map<string, Tile>();
  for (const room of v.board.rooms) for (const h of room.tiles) if (!tiles.has(hexKey(h))) tiles.set(hexKey(h), { q: h.q, r: h.r, room: room.id });
  for (const p of v.board.props) {
    if (p.gone) continue;
    if (p.kind === 'obstacle') for (const h of p.hexes?.length ? p.hexes : [p.hex]) { const t = tiles.get(hexKey(h)); if (t) t.terrain = 'obstacle'; }
    // A door sits on its own hex, which belongs to no room until it opens.
    if (p.kind === 'door') { const t = tiles.get(hexKey(p.hex)) ?? { q: p.hex.q, r: p.hex.r, room: p.room }; t.door = p.open ? 'open' : 'closed'; tiles.set(hexKey(p.hex), t); continue; }
    const t = tiles.get(hexKey(p.hex));
    if (!t) continue;
    if (p.kind === 'trap') t.terrain = 'trap';
    else if (p.kind === 'hazard') t.terrain = 'hazardous';
    else if (p.kind === 'difficult') t.terrain = 'difficult';
  }
  return {
    tiles: [...tiles.values()],
    revealed: v.board.rooms.filter(r => r.revealed).map(r => r.id),
    figures: v.figures.filter(f => f.alive).map(f => ({
      id: f.id, name: f.label, hex: f.hex, conditions: [...f.conditions], hp: f.hp, flying: Boolean(f.flying), owner: f.owner, elite: f.elite,
      kind: f.kind === 'monster' || (f.kind === 'objective' && !f.ally) ? 'monster' : f.kind === 'hero' ? 'hero' : 'summon',
    })),
  };
}

/** The path being drawn, or staged after the pointer is let go. */
export type Drawn = {
  figure: string; route: Hex[]; rules: PathRules;
  /** Why the last step the pointer tried was refused (shown beside the pointer and in the bar until the next legal step). */
  why?: string;
  /** What the path rests on (figures, pieces, whose turn it is): the path is dropped when this changes. */
  ground: string;
  /** `hero`: the table plays the card action (a step); `hand`: a plain move for a table that resolves by hand. */
  by: 'hero' | 'hand';
  /** The pointer is still down. */
  live?: boolean;
};

/** What the board shows for a path: the hexes crossed, where it ends, the ghost standing there, and the line. */
export function drawnPlan(d: Drawn): PlanMarks {
  const end = d.route.at(-1)!;
  const moved = d.route.length > 1;
  return {
    route: d.route.slice(1, -1), destinations: moved ? [end] : [], targets: [],
    ...(moved ? { ghost: { figure: d.figure, hex: end }, line: { path: d.route, color: d.why ? '#e0805a' : '#f0cf6e', bold: true } } : {}),
  };
}

export type Readout = { cost: number; left: number; budget: number; notes: string[]; legal: boolean; problem: string | null; springs: Hex[]; steps: number };
/** The path's points and what it crosses, and whether the move may be confirmed as it stands. */
export function readout(v: PlayView, d: Drawn): Readout {
  const board = boardFromView(v);
  const check = checkRoute(board, d.figure, d.rules, d.route);
  const problem = endProblem(board, d.figure, d.rules, check);
  return {
    cost: check.ok ? check.cost + check.landing : 0, left: pointsLeft(d.rules, check), budget: d.rules.budget, notes: check.ok ? check.notes : [],
    legal: problem === null, problem, springs: check.ok ? check.springs : [], steps: d.route.length - 1,
  };
}

/** The line the bar shows under the prompt while a path is drawn or staged. */
export function readoutText(r: Readout, d: Drawn): string {
  if (d.route.length < 2) return d.why ?? `Drag from your figure to draw the path (${r.budget} point${r.budget === 1 ? '' : 's'}).`;
  const head = `${r.steps} hex${r.steps === 1 ? '' : 'es'}, ${r.cost} of ${r.budget} points, ${r.left} left`;
  const extra = r.notes.length ? ` · ${r.notes.join('; ')}` : '';
  const warn = d.why ? ` · ${d.why}` : r.problem ? ` · ${r.problem}` : '';
  return `${head}${extra}${warn}`;
}
