// Monster AI: given a board, a monster and the action on its ability card, the
// plan the rules call for. Pure and headless; nothing here touches a table.
//
// The rules, in the order the solver applies them:
//   1. Focus: the enemy whose best attack position costs the fewest traps, then the
//      fewest movement points, then (1E and 2E/FH, not Jaws of the Lion) is nearest by
//      proximity, then has the lowest initiative. Ties are the players' choice.
//   2. Attack position: among positions that attack the focus, the one reaching the most
//      targets (and, in 1E/JotL, avoiding disadvantage against the focus first), then the
//      fewest traps and shortest path.
//   3. Movement: if no position can be reached this turn, move to shorten the path to the
//      best position, no further than needed.
// Every choice the rules leave open is returned as another option, never picked.
//
// The expected answers are the 182 hand-checked scenarios of AluminumAngel/gloom
// ("Monster Mover", MIT, (c) 2022 Daniel Nelson); see tests/engine/monster-ai/NOTICE.md.
import { hexKey, type Hex } from '../hex';
import { hexToOffset, offsetToHex, parseMap, type AiRuleSetId, type Fixture, type MonsterAction } from './fixture';
import { DIRS, Grid, type AiContent, type AiFigure, type AiScene } from './ai-grid';
import { Sight } from './ai-sight';
import type { Board } from './geometry';

export type { AiScene, AiFigure, AiContent } from './ai-grid';
export type { MonsterAction } from './fixture';

/** Per-edition rule differences, as data. */
export type MonsterRules = {
  /** Gloomhaven 1E: sight runs between hex corners; otherwise any point of a hex counts. */
  vertexSight: boolean;
  /** Gloomhaven 1E: a jump counts the difficult terrain it lands on. */
  jumpCountsDifficult: boolean;
  /** Jaws of the Lion: distance by proximity is ignored when choosing a focus. */
  ignoreProximity: boolean;
  /** 1E and JotL: avoiding disadvantage against the focus outranks the number of targets. */
  disadvantageBeforeTargets: boolean;
  /** 1E and JotL: a monster that cannot attack yet moves toward the position with the most targets. */
  seekMultiattack: boolean;
  /** 1E and JotL: secondary targets are ranked as focus candidates; in 2E and FH the players choose. */
  rankSecondaryTargets: boolean;
};

export const monsterRules: Record<AiRuleSetId, MonsterRules> = {
  gh: { vertexSight: true, jumpCountsDifficult: true, ignoreProximity: false, disadvantageBeforeTargets: true, seekMultiattack: true, rankSecondaryTargets: true },
  jotl: { vertexSight: false, jumpCountsDifficult: false, ignoreProximity: true, disadvantageBeforeTargets: true, seekMultiattack: true, rankSecondaryTargets: true },
  // Gloomhaven 2E follows the Frosthaven rulings (FAQ 5.1, 5.7, 5.8); it has no separate oracle.
  gh2e: { vertexSight: false, jumpCountsDifficult: false, ignoreProximity: false, disadvantageBeforeTargets: false, seekMultiattack: false, rankSecondaryTargets: false },
  fh: { vertexSight: false, jumpCountsDifficult: false, ignoreProximity: false, disadvantageBeforeTargets: false, seekMultiattack: false, rankSecondaryTargets: false },
};

export type PlanOption = {
  /** Where the monster ends its move (its own hex when it stays). */
  destination: Hex;
  /** The path it takes, start to destination (a slide over ice lists every hex it crosses). */
  path: Hex[];
  /** Movement points spent and traps it springs on the way. */
  cost: number;
  traps: number;
  /** Figures it attacks from there (empty if it cannot attack, or has no attack). */
  attacks: string[];
  /** The hexes an area attack covers, if the action has one. */
  area: Hex[];
  /** The focus (or foci) this plan serves. */
  focus: string[];
  /** When it cannot attack this turn: the positions it is heading for. */
  heading: Hex[];
};
export type MonsterPlan = {
  figure: string;
  rules: AiRuleSetId;
  /** The monster's focus. More than one id means the focus rules tie and the players pick. */
  focus: { ids: string[]; tie: boolean; traps: number; distance: number; proximity: number; initiative: number } | null;
  /** Every plan the rules allow. One option means the turn can run by itself. */
  options: PlanOption[];
  /** Where the players choose: which tied focus, which destination, which targets. Empty when the turn can run on its own. */
  choices: ('focus' | 'destination' | 'targets')[];
  /** Whether the monster can attack this turn. */
  canAttack: boolean;
};

const MAXV = 999;
const ALL = 6;

type Fig = ' ' | 'C' | 'M' | 'A';
type Tuple = number[];
const cmp = (a: Tuple, b: Tuple) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

function* combinations<T>(items: T[], k: number, from = 0, chosen: T[] = []): Generator<T[]> {
  if (chosen.length === k) { yield chosen; return; }
  for (let i = from; i <= items.length - (k - chosen.length); i++) yield* combinations(items, k, i + 1, [...chosen, items[i]]);
}

// The twelve ways to turn and flip an area pattern.
const turn = (h: Hex): Hex => ({ q: -h.r, r: h.q + h.r });
export function symmetry(h: Hex, k: number): Hex {
  let p = k >= 6 ? { q: h.r, r: h.q } : h;
  for (let i = 0; i < k % 6; i++) p = turn(p);
  return { q: p.q || 0, r: p.r || 0 };
}

class Solver {
  readonly grid: Grid;
  readonly sight: Sight;
  readonly N: number;
  fig: Fig[];
  ids: string[];
  initiative: number[];
  start: number;
  move: number;
  flying: boolean; jumping: boolean; teleport: boolean; muddled: boolean;
  attackRange: number; targetCount: number; plusTarget: number; allTargets: boolean;
  aoe: Hex[]; aoeAction: boolean; aoeMelee: boolean;
  hasIcy: boolean;
  private pathCache = new Map<string, { dist: number[]; traps: number[] }>();
  private proxCache = new Map<string, number[]>();
  /** For the actor's own travel search: how each hex was reached. */
  prev: ({ from: number; via: number[] } | null)[] = [];

  constructor(readonly scene: AiScene, figureId: string, readonly action: MonsterAction, readonly rules: MonsterRules, conditions: string[]) {
    this.grid = new Grid(scene);
    this.sight = new Sight(this.grid, rules.vertexSight);
    this.N = this.grid.size;
    this.fig = Array(this.N).fill(' ');
    this.ids = Array(this.N).fill('');
    this.initiative = Array(this.N).fill(0);
    let start = -1;
    for (const f of scene.figures) {
      const i = this.grid.at(f.hex);
      if (i < 0) throw Error(`${f.id} is not on the board.`);
      this.ids[i] = f.id;
      if (f.id === figureId) { this.fig[i] = 'A'; start = i; }
      else this.fig[i] = f.role === 'enemy' ? 'C' : 'M';
      this.initiative[i] = f.initiative ?? 0;
    }
    if (start < 0) throw Error(`No figure ${figureId} on the board.`);
    this.start = start;
    const actor = scene.figures.find(f => f.id === figureId)!;
    const stunned = conditions.includes('stun');
    this.move = stunned || conditions.includes('immobilize') ? 0 : action.move ?? 0;
    const mode = action.mode ?? 'walk';
    this.flying = mode === 'fly' || action.flying === true || (mode === 'walk' && Boolean(actor.flying)); this.jumping = mode === 'jump'; this.teleport = mode === 'teleport';
    this.muddled = conditions.includes('muddle');
    const attacks = action.attack !== undefined && !stunned && !conditions.includes('disarm');
    this.targetCount = attacks ? (action.targets === 'all' ? ALL : action.targets ?? 1) : 0;
    this.allTargets = attacks && action.targets === 'all';
    const melee = !action.range;
    this.attackRange = melee || !attacks ? 1 : action.range!;
    this.plusTarget = this.targetCount - 1;
    this.aoe = attacks && action.aoe ? action.aoe.hexes : [];
    this.aoeAction = this.targetCount > 0 && this.aoe.length > 0;
    this.aoeMelee = this.aoeAction && melee;
    this.hasIcy = this.grid.content.includes('icy');
  }

  // ---- terrain, by how the monster moves ----
  canEnd = (i: number) => {
    const c = this.grid.content[i];
    return (c === 'floor' || c === 'trap' || c === 'hazard' || c === 'difficult' || c === 'icy' || (this.flying && c === 'obstacle')) && (this.fig[i] === ' ' || this.fig[i] === 'A');
  };
  canTravel = (i: number) => {
    const c = this.grid.content[i];
    if (this.teleport) return true;
    if (c === 'wall') return false;
    if (this.flying || this.jumping) return true;
    return c !== 'obstacle' && this.fig[i] !== 'C';
  };
  isIcy = (i: number) => !this.flying && !this.jumping && !this.teleport && this.grid.content[i] === 'icy';
  isTrap = (i: number) => !this.flying && (this.grid.content[i] === 'trap' || this.grid.content[i] === 'hazard') ? 1 : 0;
  extraCost = (i: number) => (this.grid.content[i] === 'difficult' ? 1 : 0);
  private get skipsTerrain() { return this.flying || this.jumping || this.teleport; }

  // ---- distances ----
  /** Walking distance and traps from `start` to every hex (traps first, then distance). */
  travel(start: number, track = false) {
    const key = `t${start}`;
    const hit = this.pathCache.get(key);
    if (hit) return hit;
    const g = this.grid;
    const dist = Array(this.N).fill(MAXV), traps = Array(this.N).fill(MAXV);
    if (track) this.prev = Array(this.N).fill(null);
    dist[start] = 0; traps[start] = 0;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      for (let e = 0; e < 6; e++) {
        let n = g.nb[cur][e];
        if (n < 0 || !this.canTravel(n) || g.thinWall(cur, e)) continue;
        let slide = false;
        const via: number[] = [];
        while (this.isIcy(n)) {
          slide = true;
          const next = g.nb[n][e];
          if (next < 0 || !this.canTravel(next) || this.fig[next] === 'M' || g.thinWall(n, e)) break;
          via.push(n);
          n = next;
        }
        const nd = dist[cur] + 1 + (this.skipsTerrain || slide ? 0 : this.extraCost(n));
        const nt = this.isTrap(n) + (this.jumping || this.teleport ? 0 : traps[cur]);
        if (nt < traps[n] || (nt === traps[n] && nd < dist[n])) {
          queue.push(n); dist[n] = nd; traps[n] = nt;
          if (track) this.prev[n] = { from: cur, via };
        }
      }
    }
    if (this.rules.jumpCountsDifficult && this.jumping && !this.teleport) {
      for (let i = 0; i < this.N; i++) dist[i] += this.extraCost(i);
      dist[start] -= this.extraCost(start);
    }
    const out = { dist, traps };
    this.pathCache.set(key, out);
    return out;
  }

  /** Distance from every hex to `dest` (the reverse of travel, corrected for where the costs fall). */
  private reverse(dest: number) {
    const { dist, traps } = this.travel(dest);
    let d = [...dist], t = [...traps];
    if (!this.flying) {
      if (!this.teleport && (!this.jumping || this.rules.jumpCountsDifficult)) {
        const cost = this.extraCost(dest);
        if (cost > 0) d = d.map(v => (v !== MAXV ? v + cost : v));
        for (let i = 0; i < this.N; i++) d[i] -= this.extraCost(i);
      }
      if (this.isTrap(dest)) t = t.map(v => (v !== MAXV ? v + 1 : v));
      for (let i = 0; i < this.N; i++) t[i] -= this.isTrap(i);
    }
    return { dist: d, traps: t };
  }

  toDestination(dest: number) {
    const key = `d${dest}`;
    const hit = this.pathCache.get(key);
    if (hit) return hit;
    if (!this.hasIcy) { const r = this.reverse(dest); this.pathCache.set(key, r); return r; }
    // With ice, a slide has a direction, so search outward from the destination, backwards along slides.
    const g = this.grid;
    const dist = Array(this.N).fill(MAXV), traps = Array(this.N).fill(MAXV);
    dist[dest] = 0; traps[dest] = 0;
    if (this.jumping || this.teleport) {
      if (!this.teleport && this.rules.jumpCountsDifficult) dist[dest] += this.extraCost(dest);
      traps[dest] += this.isTrap(dest);
    }
    const queue = [dest];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      const distance = dist[cur], trap = traps[cur];
      for (let e = 0; e < 6; e++) {
        let n = g.nb[cur][e];
        if (n < 0 || !this.canTravel(n) || g.thinWall(cur, e)) continue;
        if (this.isIcy(cur)) {
          const back = (e + 3) % 6, behind = g.nb[cur][back];
          const couldStop = behind < 0 || !this.canTravel(behind) || this.fig[behind] === 'M' || g.thinWall(cur, back);
          if (!couldStop) continue;
        }
        let slide = false, prevHex = cur;
        for (;;) {
          const nd = distance + 1 + (this.skipsTerrain || slide ? 0 : this.extraCost(cur));
          const nt = trap + (this.jumping || this.teleport ? 0 : this.isTrap(cur));
          if (nt < traps[n] || (nt === traps[n] && nd < dist[n])) { queue.push(n); dist[n] = nd; traps[n] = nt; }
          if (!this.isIcy(n) || this.fig[prevHex] === 'M') break;
          slide = true;
          const next = g.nb[n][e];
          if (next < 0 || !this.canTravel(next) || g.thinWall(n, e)) break;
          prevHex = n; n = next;
        }
      }
    }
    if (this.jumping || this.teleport) {
      if (!this.teleport && this.rules.jumpCountsDifficult) dist[dest] -= this.extraCost(dest);
      traps[dest] -= this.isTrap(dest);
    }
    const out = { dist, traps };
    this.pathCache.set(key, out);
    return out;
  }

  /** Steps from `start` to every hex, not entering wall hexes or crossing thin walls; stops at `limit`. */
  proximity(start: number, limit: number): number[] {
    const key = `${start}/${limit}`;
    const hit = this.proxCache.get(key);
    if (hit) return hit;
    const g = this.grid;
    const dist = Array(this.N).fill(MAXV);
    dist[start] = 0;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      for (let e = 0; e < 6; e++) {
        const n = g.nb[cur][e];
        if (n < 0 || g.content[n] === 'wall' || g.thinWall(cur, e)) continue;
        const nd = dist[cur] + 1;
        if (nd < dist[n]) { if (nd < limit) queue.push(n); dist[n] = nd; }
      }
    }
    this.proxCache.set(key, dist);
    return dist;
  }
  adjacent(a: number, b: number) { return this.grid.adjacent(a, b) && this.proximity(a, 2)[b] === 1; }
  los = (a: number, b: number) => this.sight.los(a, b);

  // ---- area patterns ----
  private meleePatterns(): Hex[][] {
    return Array.from({ length: 12 }, (_, k) => this.aoe.map(h => symmetry(h, k)));
  }
  private rangedPatterns(): Hex[][] {
    const seen = new Map<string, Hex[]>();
    for (const pin of this.aoe) for (let k = 0; k < 12; k++) {
      const pts = this.aoe.map(h => symmetry({ q: h.q - pin.q, r: h.r - pin.r }, k)).sort((a, b) => a.q - b.q || a.r - b.r);
      seen.set(pts.map(hexKey).join(';'), pts);
    }
    return [...seen.values()];
  }
  private place(i: number, off: Hex): number { const h = this.grid.hexes[i]; return this.grid.at({ q: h.q + off.q, r: h.r + off.r }); }

  // ---- the plan ----
  solve(): { actions: Map<string, { loc: number; group: number[]; area: number[]; foci: Set<number>; heading: Set<number> }>; focusInfo: { foci: number[]; path: Tuple } | null; canAttack: boolean } {
    const g = this.grid, N = this.N, R = this.rules;
    const { dist: tdist, traps: ttraps } = this.travel(this.start, true);
    const prox0 = this.proximity(this.start, MAXV);
    const characters: number[] = [];
    for (let i = 0; i < N; i++) if (this.fig[i] === 'C') characters.push(i);
    const range = this.attackRange;
    const meleePats = this.aoeMelee ? this.meleePatterns() : [];
    const rangedPats = this.aoeAction && !this.aoeMelee ? this.rangedPatterns() : [];
    const byDistance = [...Array(N).keys()].sort((a, b) => tdist[a] - tdist[b]);

    const actions = new Map<string, { loc: number; group: number[]; area: number[]; foci: Set<number>; heading: Set<number> }>();
    let focusInfo: { foci: number[]; path: Tuple } | null = null;
    let canAttackFocus = false;

    // ---- focus ----
    let focuses = new Set<number>();
    let shortest: Tuple = [MAXV - 1, MAXV - 1, MAXV - 1, MAXV - 1];
    let focusRanks = new Map<number, number>();
    let numRanks = 1;
    let heedOnly = false;
    if (characters.length) {
      for (const ch of characters) {
        const toChar = this.proximity(ch, range);
        for (const loc of byDistance) {
          if (ttraps[loc] > shortest[0] || (ttraps[loc] === shortest[0] && tdist[loc] > shortest[1])) continue;
          if (!this.canEnd(loc)) continue;
          let ok = false;
          if (!this.aoeAction || this.plusTarget > 0) ok = toChar[loc] <= range;
          if (!ok && this.aoeAction) {
            if (this.aoeMelee) ok = meleePats.some(p => p.some(off => this.place(loc, off) === ch));
            else {
              const d = this.proximity(loc, range);
              ok = rangedPats.some(p => p.some(off => { const t = this.place(ch, off); return t >= 0 && d[t] <= range; }));
            }
          }
          if (!ok) continue;
          const path = [ttraps[loc], tdist[loc], R.ignoreProximity ? 0 : prox0[ch], this.initiative[ch]];
          const c = cmp(path, shortest);
          if (c === 0) { if (this.los(ch, loc)) focuses.add(ch); }
          else if (c < 0 && this.los(ch, loc)) { shortest = path; focuses = new Set([ch]); }
        }
      }
      canAttackFocus = shortest[1] <= this.move;
      heedOnly = !R.seekMultiattack && !canAttackFocus;
      if (R.rankSecondaryTargets) {
        const infos = characters.map(c => ({ info: [R.ignoreProximity ? 0 : prox0[c], this.initiative[c]], c })).sort((a, b) => cmp(a.info, b.info) || a.c - b.c);
        let best = infos[0].info, rank = 0;
        for (const { info, c } of infos) { if (cmp(info, best) !== 0) { rank++; best = info; } focusRanks.set(c, rank); }
        numRanks = rank + 1;
      } else for (const c of characters) focusRanks.set(c, 0);
    }
    if (focuses.size) focusInfo = { foci: [...focuses], path: shortest };

    // ---- per focus: the best group of targets, then the best attack position ----
    for (const focus of focuses) {
      const heeded = heedOnly ? [focus] : characters;
      const prioritize = R.disadvantageBeforeTargets;
      const TARGETS = prioritize ? 3 : 2;
      const susceptible = this.susceptible();
      let best: Tuple = prioritize
        ? [MAXV - 1, 0, 1, 0, MAXV - 1, ...Array(numRanks).fill(0)]
        : [MAXV - 1, 0, 0, MAXV - 1, MAXV - 1, ...Array(numRanks).fill(0)];
      let groups = new Set<string>();
      let location = 0, canReach = false, disadvFocus = false;
      let targetable: number[] = [];

      const considerGroup = (num: number, pre: number[], preRank: number[], preDisadv: number) => {
        const available = targetable.filter(x => !pre.includes(x));
        const take = this.allTargets ? available.length : Math.min(num, available.length);
        for (const set of combinations(available, take)) {
          const targets = [...pre, ...set];
          if (!targets.includes(focus)) continue;
          const ranks = [...preRank];
          for (const t of set) ranks[focusRanks.get(t)!]++;
          let tuple: Tuple;
          if (prioritize) tuple = [ttraps[location], canReach ? -1 : 0, disadvFocus ? 1 : 0, -targets.length, tdist[location]];
          else {
            let dis = preDisadv;
            if (susceptible) for (const t of set) dis += this.adjacent(location, t) ? 1 : 0;
            tuple = [ttraps[location], canReach ? -1 : 0, -targets.length, dis, tdist[location]];
          }
          tuple.push(...ranks.map(r => -r));
          const c = cmp(tuple, best);
          if (c === 0) groups.add([...targets].sort((a, b) => a - b).join(','));
          else if (c < 0) { best = tuple; groups = new Set([[...targets].sort((a, b) => a - b).join(',')]); }
        }
      };

      // What can be attacked from `loc`: plain targets in range and sight, or area placements.
      const eachPlacement = (loc: number, fn: (pre: number[], preRank: number[], preDisadv: number, hexes: number[]) => void) => {
        const inRange = this.proximity(loc, range);
        targetable = heeded.filter(c => inRange[c] <= range && this.los(c, loc));
        if (!this.aoeAction) {
          if (!targetable.includes(focus)) return;
          fn([], Array(numRanks).fill(0), 0, []);
          return;
        }
        const turnAll = this.aoeMelee ? meleePats : rangedPats;
        const anchors = this.aoeMelee ? [loc] : heeded;
        for (const anchor of anchors) for (const pat of turnAll) {
          const hexes: number[] = [], hit: number[] = [], rank = Array(numRanks).fill(0);
          let disadv = 0, reaches = this.aoeMelee;
          for (const off of pat) {
            const t = this.place(anchor, off);
            if (t < 0) continue;
            if (!this.aoeMelee && inRange[t] <= range) reaches = true;
            hexes.push(t);
            if (heeded.includes(t) && this.los(t, loc)) { hit.push(t); rank[focusRanks.get(t)!]++; if (susceptible && this.adjacent(loc, t)) disadv++; }
          }
          if (reaches && hit.length) fn(hit, rank, disadv, hexes);
        }
      };

      for (location = 0; location < N; location++) {
        if (!this.canEnd(location)) continue;
        canReach = tdist[location] <= this.move;
        if (ttraps[location] > best[0] || (ttraps[location] === best[0] && !canReach && best[1] === -1)) continue;
        disadvFocus = susceptible && this.adjacent(location, focus);
        eachPlacement(location, (pre, preRank, preDis) => considerGroup(this.aoeAction ? this.plusTarget : this.groupSize(), pre, preRank, preDis));
      }

      // ---- the attack positions that deliver that group ----
      let bestDest: Tuple = [MAXV - 1, MAXV - 1];
      let destinations = new Map<string, { loc: number; group: number[]; area: number[] }>();
      for (location = 0; location < N; location++) {
        if (!this.canEnd(location)) continue;
        if (ttraps[location] !== best[0]) continue;
        canReach = tdist[location] <= this.move;
        if ((canReach ? -1 : 0) !== best[1]) continue;
        if (prioritize) {
          disadvFocus = susceptible && this.adjacent(location, focus);
          if ((disadvFocus ? 1 : 0) !== best[2]) continue;
        }
        eachPlacement(location, (pre, _rank, preDis, hexes) => {
          const num = this.aoeAction ? this.plusTarget : this.groupSize();
          const available = targetable.filter(x => !pre.includes(x));
          const take = this.allTargets ? available.length : Math.min(num, available.length);
          if (pre.length + take !== -best[TARGETS]) return;
          for (const set of combinations(available, take)) {
            const targets = [...pre, ...set];
            const key = [...targets].sort((a, b) => a - b).join(',');
            if (!groups.has(key)) continue;
            let dis = preDis;
            if (susceptible) for (const t of set) dis += this.adjacent(location, t) ? 1 : 0;
            const tuple = [dis, tdist[location]];
            const c = cmp(tuple, bestDest);
            const id = `${location}|${key}`;
            if (c === 0) destinations.set(id, { loc: location, group: [...targets].sort((a, b) => a - b), area: hexes });
            else if (c < 0) { bestDest = tuple; destinations = new Map([[id, { loc: location, group: [...targets].sort((a, b) => a - b), area: hexes }]]); }
          }
        });
      }

      // ---- movement ----
      const reachable = best[1] === -1;
      const add = (loc: number, group: number[], area: number[], heading: number | null) => {
        const id = `${loc}|${group.join(',')}`;
        let a = actions.get(id);
        if (!a) { a = { loc, group, area, foci: new Set(), heading: new Set() }; actions.set(id, a); }
        a.foci.add(focus);
        if (heading !== null) a.heading.add(heading);
      };
      if (reachable) {
        for (const d of destinations.values()) add(d.loc, this.targetCount > 0 ? d.group : [], d.area, null);
      } else {
        for (const d of destinations.values()) {
          const { dist: toDist, traps: toTraps } = this.toDestination(d.loc);
          let bestMove: Tuple = [MAXV - 1, MAXV - 1, MAXV - 1];
          let picks: number[] = [];
          for (let loc = 0; loc < N; loc++) {
            if (tdist[loc] > this.move || !this.canEnd(loc)) continue;
            const move = [toTraps[loc] + ttraps[loc], toDist[loc], tdist[loc]];
            const c = cmp(move, bestMove);
            if (c === 0) picks.push(loc);
            else if (c < 0) { bestMove = move; picks = [loc]; }
          }
          for (const loc of picks) add(loc, [], [], d.loc);
        }
      }
    }
    return { actions, focusInfo, canAttack: canAttackFocus };
  }

  /** Targets a plain (non-area) action reaches: its target count, or 1 when it has no attack (the monster still needs a position). */
  private groupSize() { return 1 + Math.max(0, this.plusTarget); }
  /** Only ranged attacks that are not muddled can suffer disadvantage from an adjacent target. */
  private susceptible() { return !!this.action.range && this.targetCount > 0 && !this.muddled; }
}

// ---- public API ----

/**
 * The plan for one monster's turn.
 *
 * `scene` is the board with every figure; `figureId` is the acting monster;
 * `action` is the move and attack on its ability card. `rules` is an edition
 * (`gh`, `jotl`, `gh2e`, `fh`) or explicit flags. Digital imports use `gh`,
 * or `jotl` for Jaws of the Lion scenarios.
 */
export function planMonster(scene: AiScene, figureId: string, action: MonsterAction, rules: AiRuleSetId | MonsterRules = 'gh', conditions: string[] = []): MonsterPlan {
  const flags = typeof rules === 'string' ? monsterRules[rules] : rules;
  const edition: AiRuleSetId = typeof rules === 'string' ? rules : 'gh';
  const s = new Solver(scene, figureId, action, flags, conditions);
  const { actions, focusInfo, canAttack } = s.solve();
  const g = s.grid;
  const here = g.hexes[s.start];
  const { dist, traps } = s.travel(s.start, true);
  const pathTo = (loc: number): Hex[] => {
    const path: Hex[] = [g.hexes[loc]];
    for (let at = loc; at !== s.start && s.prev[at];) {
      const p = s.prev[at]!;
      for (const v of [...p.via].reverse()) path.unshift(g.hexes[v]);
      path.unshift(g.hexes[p.from]);
      at = p.from;
    }
    return path;
  };
  const named = (i: number) => s.ids[i];
  let options: PlanOption[] = [...actions.values()].map(a => ({
    destination: g.hexes[a.loc], path: pathTo(a.loc), cost: dist[a.loc], traps: traps[a.loc],
    attacks: a.group.map(named), area: a.area.map(i => g.hexes[i]), focus: [...a.foci].map(named), heading: [...a.heading].map(i => g.hexes[i]),
  }));
  if (!options.length) options = [{ destination: here, path: [here], cost: 0, traps: 0, attacks: [], area: [], focus: [], heading: [] }];
  options.sort((a, b) => hexKey(a.destination).localeCompare(hexKey(b.destination)) || a.attacks.join().localeCompare(b.attacks.join()));
  const choices: MonsterPlan['choices'] = [];
  if (focusInfo && focusInfo.foci.length > 1) choices.push('focus');
  if (new Set(options.map(o => hexKey(o.destination))).size > 1) choices.push('destination');
  else if (options.length > 1) choices.push('targets');
  return {
    figure: figureId, rules: edition,
    focus: focusInfo ? {
      ids: focusInfo.foci.map(named).sort(), tie: focusInfo.foci.length > 1,
      traps: focusInfo.path[0], distance: focusInfo.path[1], proximity: focusInfo.path[2], initiative: focusInfo.path[3],
    } : null,
    options, choices, canAttack,
  };
}

// ---- scenes from fixtures and tables ----

const CONTENT: Record<string, AiContent> = { obstacle: 'obstacle', trap: 'trap', hazardous: 'hazard', difficult: 'difficult', icy: 'icy', wall: 'wall' };

/**
 * A monster-AI scene from a fixture: its map, thin walls and figures. Heroes
 * and summons are the monsters' enemies; other monsters are allies. Closed
 * doors count as walls. With `outside: 'wall'` (the default for hand-made
 * fixtures) hexes beyond the map block sight like a real table's edge.
 */
export function sceneFromFixture(fixture: Fixture, outside: 'open' | 'wall' = fixture.ai?.outside ?? 'wall'): AiScene {
  const tiles = parseMap(fixture.map);
  const scene: AiScene = {
    tiles: tiles.map(t => ({ hex: { q: t.q, r: t.r }, content: t.door === 'closed' ? 'wall' : t.terrain ? CONTENT[t.terrain] : 'floor' })),
    thinWalls: (fixture.walls ?? []).map(w => ({ hex: offsetToHex(w.at[0], w.at[1]), edge: w.edge })),
    figures: fixture.figures.filter(f => f.hp > 0).map(f => ({
      id: f.id, role: f.kind === 'monster' ? (f.id === fixture.ai?.figure ? 'self' : 'ally') : 'enemy', hex: offsetToHex(f.at[0], f.at[1]),
      ...(f.initiative !== undefined ? { initiative: f.initiative } : {}), ...(f.flying ? { flying: true } : {}),
    } satisfies AiFigure)),
  };
  return outside === 'wall' ? withBorder(scene) : scene;
}

/** Surrounds the board with a ring of wall hexes, so that sight cannot leave it. */
export function withBorder(scene: AiScene): AiScene {
  const have = new Set(scene.tiles.map(t => hexKey(t.hex)));
  const ring = new Map<string, Hex>();
  for (const t of scene.tiles) for (const d of DIRS) {
    const h = { q: t.hex.q + d.q, r: t.hex.r + d.r };
    if (!have.has(hexKey(h))) ring.set(hexKey(h), h);
  }
  return { ...scene, tiles: [...scene.tiles, ...[...ring.values()].map(hex => ({ hex, content: 'wall' as const, border: true }))] };
}

/** A monster-AI scene from a play-engine table's board (see `boardOf`): unrevealed rooms and closed doors are walls. */
export function sceneFromBoard(board: Board, actor: string): AiScene {
  const open = board.tiles.filter(t => board.revealed.includes(t.room) || t.door);
  const tiles = open.map(t => ({
    hex: { q: t.q, r: t.r },
    content: (t.door === 'closed' ? 'wall' : t.terrain ? CONTENT[t.terrain] : 'floor') as AiContent,
  }));
  const figures = board.figures.filter(f => f.hp > 0).map(f => ({
    id: f.id, role: f.id === actor ? 'self' : f.kind === 'monster' ? 'ally' : 'enemy', hex: f.hex,
    ...(f.initiative !== undefined ? { initiative: f.initiative } : {}), ...(f.flying ? { flying: true } : {}),
  } satisfies AiFigure));
  return withBorder({ tiles, thinWalls: [], figures });
}

/** The action a fixture's figure acts with when the fixture names none: its own move, attack and range. */
export function actionOf(fixture: Fixture, figureId: string): MonsterAction {
  if (fixture.ai?.figure === figureId) return fixture.ai.action;
  const f = fixture.figures.find(x => x.id === figureId);
  if (!f) throw Error(`No figure ${figureId} in ${fixture.id}.`);
  return { ...(f.move ? { move: f.move } : {}), ...(f.attack !== undefined ? { attack: f.attack, ...(f.range ? { range: f.range } : {}) } : {}), ...(f.flying ? { mode: 'fly' as const } : {}) };
}

/** Runs a fixture's AI case under one rule set and compares the plan with the expected answer. */
export function runCase(fixture: Fixture, rule: AiRuleSetId) {
  const ai = fixture.ai;
  const want = ai?.expect?.[rule];
  if (!ai || !want) return null;
  const actor = fixture.figures.find(f => f.id === ai.figure);
  const plan = planMonster(sceneFromFixture(fixture), ai.figure, ai.action, rule, actor?.conditions ?? []);
  const key = (col: number, row: number, attacks: string[]) => `${col},${row}${attacks.length ? ` -> ${[...attacks].sort().join('+')}` : ''}`;
  const got = new Set(plan.options.map(o => { const [c, r] = hexToOffset(o.destination); return key(c, r, o.attacks); }));
  const expected = new Set(want.map(w => key(w.move[0], w.move[1], w.attacks)));
  const pass = got.size === expected.size && [...got].every(k => expected.has(k));
  return { pass, got: [...got].sort(), want: [...expected].sort(), plan };
}
