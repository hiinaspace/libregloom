// Line of sight for the monster AI, in the two rule families: Gloomhaven (1E)
// draws lines between hex corners, and Jaws of the Lion, Gloomhaven 2E and
// Frosthaven accept any line from some point of one hex to some point of the
// other. Walls are wall hexes (blocked along their three diagonals) and thin
// walls on hex edges; everything else, figures included, is clear.
import { type Hex } from "../hex";
import { center, corner, DIRS, edgeCorners, Grid, opposite, type Point } from './ai-grid';

type Seg = [Point, Point];
const EPS = 1e-9;
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const len = (a: Point) => Math.hypot(a.x, a.y);
const unit = (a: Point): Point => { const l = len(a); return { x: a.x / l, y: a.y / l }; };

/** Do two closed segments touch or cross? A hairline of tolerance counts as touching. */
function hit(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const da = sub(a2, a1), db = sub(b2, b1);
  const la = len(da), lb = len(db);
  // Lengthen both a hair so that grazing a corner counts as touching.
  const ea = { x: da.x / la * EPS, y: da.y / la * EPS }, eb = { x: db.x / lb * EPS, y: db.y / lb * EPS };
  const p1 = sub(a1, ea), p2 = { x: a2.x + ea.x, y: a2.y + ea.y }, q1 = sub(b1, eb), q2 = { x: b2.x + eb.x, y: b2.y + eb.y };
  const r = sub(p2, p1), s = sub(q2, q1);
  const den = cross(r, s);
  const qp = sub(q1, p1);
  if (Math.abs(den) < 1e-12) {
    if (Math.abs(cross(qp, r)) > 1e-9) return false; // parallel, not collinear
    const axis = Math.abs(r.x) > Math.abs(r.y) ? 'x' : 'y';
    const [u, v] = [p1[axis], p2[axis]].sort((m, n) => m - n);
    const [x, y] = [q1[axis], q2[axis]].sort((m, n) => m - n);
    return x <= v && y >= u;
  }
  const t = cross(qp, s) / den, w = cross(qp, r) / den;
  return t >= 0 && t <= 1 && w >= 0 && w <= 1;
}

/** Does the line a1-a2 meet the wall segment b1-b2 anywhere but at the line's own ends? Running along it counts. */
function meets(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const r = sub(a2, a1), s = sub(b2, b1);
  const L = len(r);
  const den = cross(r, s);
  const qp = sub(b1, a1);
  const pad = 1e-7;
  if (Math.abs(den) < 1e-12) {
    if (Math.abs(cross(qp, r)) > 1e-9) return false;
    const u = unit(r);
    const x = dot(qp, u), y = dot(sub(b2, a1), u);
    const lo = Math.max(Math.min(x, y), 0), hi = Math.min(Math.max(x, y), L);
    return hi - lo > pad;
  }
  const t = cross(qp, s) / den, w = cross(qp, r) / den;
  if (w < -pad || w > 1 + pad) return false;
  return t * L > pad && (1 - t) * L > pad;
}

type Mapping = [number, number, number]; // y at x = 0, y at x = 1, slope

export class Sight {
  private readonly occluders: Seg[] = [];
  /** Thin walls and wall hexes of the map: a line that so much as touches one is blocked. */
  private readonly hard: Seg[] = [];
  /** The wall hexes beyond the board's edge: three diagonals and the edges facing open hexes; only a line's interior may not meet them. */
  private readonly solid: Seg[] = [];
  private readonly cache = new Map<number, boolean>();

  constructor(private readonly grid: Grid, private readonly vertexRule: boolean) {
    const seen = new Set<string>();
    grid.hexes.forEach((h, i) => {
      if (grid.content[i] !== 'wall') return;
      for (let c = 0; c < 3; c++) {
        this.occluders.push([corner(h, c), corner(h, c + 3)]);
        (grid.border[i] ? this.solid : this.hard).push([corner(h, c), corner(h, c + 3)]);
      }
      if (!grid.border[i]) return;
      for (let e = 0; e < 6; e++) {
        if (grid.isWall(grid.neighborHex(i, e))) continue;
        const [c1, c2] = edgeCorners(e);
        this.solid.push([corner(h, c1), corner(h, c2)]);
      }
    });
    for (const w of grid.scene.thinWalls) {
      const other = { q: w.hex.q + DIRS[w.edge].q, r: w.hex.r + DIRS[w.edge].r };
      const key = `${w.hex.q},${w.hex.r}|${other.q},${other.r}`, rev = `${other.q},${other.r}|${w.hex.q},${w.hex.r}`;
      if (seen.has(key) || seen.has(rev) || grid.isWall(w.hex) || grid.isWall(other)) continue;
      seen.add(key);
      const [c1, c2] = edgeCorners(w.edge);
      this.occluders.push([corner(w.hex, c1), corner(w.hex, c2)]);
      this.hard.push([corner(w.hex, c1), corner(w.hex, c2)]);
    }
  }

  /** Can hex `a` see hex `b`? (Symmetric; cached.) */
  los(a: number, b: number): boolean {
    const key = a < b ? a * this.grid.size + b : b * this.grid.size + a;
    let r = this.cache.get(key);
    if (r === undefined) {
      r = this.vertexRule ? this.byCorners(a, b) : this.byHex(a, b);
      this.cache.set(key, r);
    }
    return r;
  }

  private near(p: Point, q: Point, pad: number) {
    const x0 = Math.min(p.x, q.x) - pad, x1 = Math.max(p.x, q.x) + pad, y0 = Math.min(p.y, q.y) - pad, y1 = Math.max(p.y, q.y) + pad;
    return this.occluders.filter(([s, t]) => Math.max(s.x, t.x) >= x0 && Math.min(s.x, t.x) <= x1 && Math.max(s.y, t.y) >= y0 && Math.min(s.y, t.y) <= y1);
  }

  // ---- Gloomhaven: corner to corner ----

  /** A corner is unusable when a thin wall or a wall hex of the map runs along any of the three edges that meet there. */
  private cornerAtHardWall(i: number, c: number): boolean {
    const g = this.grid, h = g.hexes[i];
    const e1 = (5 - c + 6) % 6, e2 = (6 - c) % 6;
    const n1 = g.neighborHex(i, e1), n2 = g.neighborHex(i, e2);
    const hard = (x: Hex, y: Hex) => g.thinBetween(x, y) || g.isHardWall(x) || g.isHardWall(y);
    return hard(h, n1) || hard(h, n2) || hard(n1, n2);
  }

  /**
   * Gloomhaven 1E: there is sight if a line from some corner of one hex to some corner of the
   * other touches no wall. The line's two ends may rest on a wall (in a one-hex corridor every
   * corner does), but its interior may neither cross a wall hex nor run along its edge.
   * That leniency is for the space beyond the board's edge (the engine's own border of wall
   * hexes); a wall hex or thin wall that is part of the map stays strict: a line touching it
   * anywhere, ends included, is blocked (as the Monster Mover scenarios have it).
   */
  private byCorners(a: number, b: number): boolean {
    const g = this.grid;
    const pa = center(g.hexes[a]), pb = center(g.hexes[b]);
    const solid = this.within(this.solid, pa, pb, 1.2), hard = this.within(this.hard, pa, pb, 1.2);
    for (let ca = 0; ca < 6; ca++) {
      if (this.cornerAtHardWall(a, ca)) continue;
      const va = corner(g.hexes[a], ca);
      for (let cb = 0; cb < 6; cb++) {
        if (this.cornerAtHardWall(b, cb)) continue;
        const vb = corner(g.hexes[b], cb);
        if (Math.hypot(va.x - vb.x, va.y - vb.y) < 1e-9) continue;
        if (solid.some(([s, t]) => meets(va, vb, s, t))) continue;
        if (hard.some(([s, t]) => hit(va, vb, s, t))) continue;
        return true;
      }
    }
    return false;
  }

  private within(segs: Seg[], p: Point, q: Point, pad: number) {
    const x0 = Math.min(p.x, q.x) - pad, x1 = Math.max(p.x, q.x) + pad, y0 = Math.min(p.y, q.y) - pad, y1 = Math.max(p.y, q.y) + pad;
    return segs.filter(([s, t]) => Math.max(s.x, t.x) >= x0 && Math.min(s.x, t.x) <= x1 && Math.max(s.y, t.y) >= y0 && Math.min(s.y, t.y) <= y1);
  }

  // ---- Jaws of the Lion, Gloomhaven 2E, Frosthaven: any point to any point ----

  private byHex(a: number, b: number): boolean {
    const g = this.grid;
    const ha = g.hexes[a], hb = g.hexes[b];
    const edge = g.nb[a].indexOf(b);
    if (edge >= 0) {
      // Neighbours see each other through the shared edge, or past a clear corner beside it.
      const eff = (i: number, e: number) => g.effectiveWall(g.hexes[i], g.neighborHex(i, e));
      if (!eff(a, edge)) return true;
      const back = opposite(edge);
      if (!eff(a, (edge + 1) % 6) && !eff(b, (back + 5) % 6)) return true;
      if (!eff(a, (edge + 5) % 6) && !eff(b, (back + 1) % 6)) return true;
      return false;
    }
    // Pick the diameter of each hex most nearly across the line between them, and look for a
    // line from a point on one diameter to a point on the other that no occluder crosses.
    const pa = center(ha), pb = center(hb);
    const along = unit(sub(pb, pa));
    let best = 0, bestScore = Infinity;
    for (let c = 0; c < 3; c++) {
      const d = unit(sub(corner(ha, c + 3), corner(ha, c)));
      const score = Math.abs(dot(along, d));
      if (score < bestScore - 1e-9) { best = c; bestScore = score; }
    }
    let s0 = corner(ha, best), s1 = corner(ha, best + 3), t0 = corner(hb, best), t1 = corner(hb, best + 3);
    // Orient the tube s0 -> s1 -> t1 -> t0 clockwise, so that "inside" is the right of each edge.
    const area = cross(sub(s1, s0), sub(t1, s1)) + cross(sub(t1, s1), sub(t0, t1)) + cross(sub(t0, t1), sub(s0, t0)) > 0;
    if (area) { [s0, s1] = [s1, s0]; [t0, t1] = [t1, t0]; }

    const inside = (p: Point, from: Point, to: Point) => {
      if (len(sub(p, from)) < EPS || len(sub(p, to)) < EPS) return false;
      return cross(unit(sub(to, from)), unit(sub(p, from))) < -EPS;
    };
    const mapping = (p: Point): Mapping => {
      const onTarget = (s: Point) => {
        const r = sub(p, s), d = sub(t1, t0);
        const den = cross(r, d);
        const num = cross(r, sub(s, t0));
        return Math.abs(den) < 1e-12 ? (num >= 0 ? 1e9 : -1e9) : num / den;
      };
      const v0 = onTarget(s0), v1 = onTarget(s1);
      return [v0, v1, v1 - v0];
    };

    const all: Mapping[] = [[0, 0, 0], [1, 1, 0]];
    const below: Mapping[] = [], above: Mapping[] = [], internal: [Mapping, Mapping][] = [];
    for (const [p, q] of this.near(pa, pb, 2)) {
      const along0 = (x: Point) => inside(x, s0, s1) && inside(x, t1, t0);
      if (!along0(p) && !along0(q)) continue;
      const status = (x: Point) => (inside(x, s1, t1) ? (inside(x, t0, s0) ? 'in' : 'zero') : 'one');
      const sp = status(p), sq = status(q);
      if ((sp === 'zero' && sq === 'one') || (sp === 'one' && sq === 'zero')) return false;
      if (sp === 'in' && sq !== 'in') { const m = mapping(p); (sq === 'zero' ? below : above).push(m); all.push(m); }
      else if (sq === 'in' && sp !== 'in') { const m = mapping(q); (sp === 'zero' ? below : above).push(m); all.push(m); }
      else if (sp === 'in' && sq === 'in') { const m1 = mapping(p), m2 = mapping(q); internal.push([m1, m2]); all.push(m1, m2); }
    }

    const xs = new Set<number>([0, 1]);
    for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) {
      const div = all[i][2] - all[j][2];
      if (Math.abs(div) < 1e-12) continue;
      const t = (all[j][0] - all[i][0]) / div;
      if (t > EPS && t < 1 - EPS) xs.add(t);
    }
    const cuts = [...xs].sort((m, n) => m - n);
    const GAP = 1e-9;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const x = (cuts[k] + cuts[k + 1]) / 2;
      if (cuts[k + 1] - cuts[k] < 1e-12) continue;
      const at = (m: Mapping) => m[0] + (m[1] - m[0]) * x;
      let bottom = 0, top = 1;
      for (const m of below) bottom = Math.max(bottom, at(m));
      for (const m of above) top = Math.min(top, at(m));
      if (top - bottom <= GAP) continue;
      const gaps = internal.map(([m1, m2]) => [Math.min(at(m1), at(m2)), Math.max(at(m1), at(m2))]).sort((m, n) => m[0] - n[0]);
      let cursor = bottom, open = false;
      for (const [lo, hi] of gaps) {
        if (lo > top) break;
        if (lo - cursor > GAP) { open = true; break; }
        cursor = Math.max(cursor, hi);
      }
      if (open || top - cursor > GAP) return true;
    }
    return false;
  }
}
