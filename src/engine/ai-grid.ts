// The board as the monster AI reads it: hexes with their contents, thin walls
// between hexes, and corner coordinates on an exact lattice so that two hexes
// sharing a corner agree on it bit for bit. No DOM; no other engine state.
import { hexKey, type Hex } from '../hex';

/** Neighbour directions, in the order of `neighbors` in geometry.ts: east, north-east, north-west, west, south-west, south-east. */
export const DIRS: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];
export const opposite = (edge: number) => (edge + 3) % 6;

/** What a hex holds. `wall` blocks movement, sight and range; `obstacle` blocks movement only. */
export type AiContent = 'floor' | 'obstacle' | 'wall' | 'trap' | 'hazard' | 'difficult' | 'icy';
export type AiFigure = {
  id: string;
  /** `enemy`: what the acting monster attacks; `ally`: other monsters, which it can pass but not stop on; `self`: the acting monster. */
  role: 'enemy' | 'ally' | 'self';
  hex: Hex;
  /** A character's initiative; lower acts first and is focused first. */
  initiative?: number;
  flying?: boolean;
};
export type AiScene = {
  /** `border`: a wall hex that only stands for the empty space beyond the board's edge. */
  tiles: { hex: Hex; content: AiContent; border?: boolean }[];
  /** A wall on `edge` of `hex` (an edge index into DIRS). */
  thinWalls: { hex: Hex; edge: number }[];
  figures: AiFigure[];
};

export type Point = { x: number; y: number };
const SQ3_2 = Math.sqrt(3) / 2;
/** Corner `c` (0..5, at 30 + 60c degrees) of a pointy-top hex of radius 1, from integer lattice units. */
export function corner(h: Hex, c: number): Point {
  const X = 2 * h.q + h.r, Z = 3 * h.r;
  const [dx, dz] = [[1, 1], [0, 2], [-1, 1], [-1, -1], [0, -2], [1, -1]][((c % 6) + 6) % 6];
  return { x: SQ3_2 * (X + dx), y: 0.5 * (Z + dz) };
}
export const center = (h: Hex): Point => ({ x: SQ3_2 * (2 * h.q + h.r), y: 0.5 * 3 * h.r });
/** The two corners of the edge of a hex that faces direction `edge`. */
export const edgeCorners = (edge: number): [number, number] => [(11 - edge) % 6, (12 - edge) % 6];

export const pairKey = (a: Hex, b: Hex) => { const x = hexKey(a), y = hexKey(b); return x < y ? `${x}|${y}` : `${y}|${x}`; };
const add = (a: Hex, b: Hex): Hex => ({ q: a.q + b.q, r: a.r + b.r });

export class Grid {
  readonly hexes: Hex[];
  readonly content: AiContent[];
  readonly border: boolean[];
  readonly index = new Map<string, number>();
  /** Neighbouring hex indexes per direction, or -1 where the board has no hex. */
  readonly nb: number[][];
  private readonly thin = new Set<string>();
  readonly size: number;

  constructor(readonly scene: AiScene) {
    this.hexes = scene.tiles.map(t => t.hex);
    this.content = scene.tiles.map(t => t.content);
    this.border = scene.tiles.map(t => !!t.border);
    this.size = this.hexes.length;
    this.hexes.forEach((h, i) => this.index.set(hexKey(h), i));
    this.nb = this.hexes.map(h => DIRS.map(d => this.at(add(h, d))));
    for (const w of scene.thinWalls) this.thin.add(pairKey(w.hex, add(w.hex, DIRS[w.edge])));
  }
  at(h: Hex): number { return this.index.get(hexKey(h)) ?? -1; }
  neighborHex(i: number, edge: number): Hex { return add(this.hexes[i], DIRS[edge]); }
  /** A thin wall on this edge. */
  thinWall(i: number, edge: number): boolean { return this.thin.has(pairKey(this.hexes[i], this.neighborHex(i, edge))); }
  /** A thin wall between two neighbouring hexes (wall hexes not counted). */
  thinBetween(a: Hex, b: Hex): boolean { return this.thin.has(pairKey(a, b)); }
  /** A wall hex that is part of the map, not the space beyond its edge. */
  isHardWall(h: Hex): boolean { const i = this.at(h); return i >= 0 && this.content[i] === 'wall' && !this.border[i]; }
  isWall(h: Hex): boolean { const i = this.at(h); return i >= 0 && this.content[i] === 'wall'; }
  /** Anything that stops sight along this edge: a thin wall, or a wall hex on either side. */
  effectiveWall(a: Hex, b: Hex): boolean { return this.thin.has(pairKey(a, b)) || this.isWall(a) || this.isWall(b); }
  adjacent(i: number, j: number): boolean { return this.nb[i].includes(j); }
}
