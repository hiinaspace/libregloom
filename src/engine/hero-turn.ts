// A character's turn, one action at a time: what the table offers for the card half being played.
// Pure and headless. The reducer (src/play/rules.ts) holds the state (`HeroTurn`) and applies a
// player's pick; this module says which picks are legal: reachable hexes for a move, jump or fly
// (difficult terrain, traps, obstacles, figures and doors honoured), targets by range and line of
// sight (the monster AI's sight rules for the edition), area placements, forced-movement end hexes,
// summon hexes and who a heal, shield or condition may go to. Whatever the reader could not
// structure (`manual`) is offered as "resolve by hand", never skipped silently.
import { hexKey, type Hex } from '../hex';
import type { Content } from '../play/content';
import type { Element, Half, PlayState } from '../play/rules';
import type { Bonus, HeroAct, ConsumeOpt } from './hero-read';
import { describeAct, elementList } from './hero-read';
import { add, boardOf, distance, enemies, figure, forced, neighbors, reachable, tileMap, revealed, type Board, type Reach } from './geometry';
import type { AreaPattern } from './fixture';
import { Grid } from './ai-grid';
import { Sight } from './ai-sight';
import { monsterRules, sceneFromBoard, symmetry } from './monster-ai';
import type { AiRuleSetId } from './fixture';

/** The sight and movement rules of the table's edition (the same choice monster turns make; kept here so this module needs no monster driver). */
function aiRulesFor(content: Content): AiRuleSetId {
  switch (content.ruleset) {
    case 'jotl': return 'jotl';
    case 'gh2e': return 'gh2e';
    case 'fh': case 'cs': case 'fc': case 'toa': return 'fh';
    default: return /jotl/i.test(content.scenario.id) ? 'jotl' : 'gh';
  }
}

export type Force = { target: string; how: 'push' | 'pull'; amount: number };
/** The half being played: its actions in order, which are done, and what is owed (elements paid, pushes still to place). */
export type HeroTurn = {
  hero: string; card: number | 'basic'; half: Half; source: string;
  acts: HeroAct[]; done: ('todo' | 'done' | 'skipped')[]; at: number;
  consumes: ConsumeOpt[]; paid: number[];
  infuse: string[]; lost: boolean; active: 'Round' | 'Persistent' | null; slots: number[];
  /** Move points left for the current move after it stopped at a door (opening one reveals the room beyond). */
  left?: number;
  /** The hexes the last move crossed, for attacks on every enemy the move passed. */
  trail: Hex[];
  forces: Force[];
};

export type MoveOpt = { hex: Hex; path: Hex[]; cost: number; notes: string[] };
export type AreaChoice = {
  pattern: Hex[]; melee: boolean;
  /** Anchors (the pattern's origin hex) with the orientations (0..11) that are legal there. */
  anchors: { hex: Hex; orients: number[] }[];
};
export type Choice =
  | { kind: 'move'; mode: 'walk' | 'jump' | 'fly' | 'teleport'; value: number; hexes: MoveOpt[] }
  | { kind: 'attack'; value: number; range: number; count: number | 'all'; targets: string[]; every: boolean; area?: AreaChoice; disadvantage: boolean; note?: string }
  | { kind: 'targets'; what: 'heal' | 'defence' | 'condition' | 'force'; count: number | 'all'; targets: string[] }
  | { kind: 'force'; target: string; how: 'push' | 'pull'; amount: number; hexes: { hex: Hex; path: Hex[]; notes: string[] }[] }
  | { kind: 'summon'; hexes: Hex[] }
  | { kind: 'manual'; text: string };

export const ORIENTATIONS = 12;

/** The hexes an area pattern covers once placed: around the attacker (melee) or at the anchor, turned and flipped one of twelve ways. */
export function placeArea(pattern: { hexes: Hex[]; melee?: boolean }, attacker: Hex, anchor: Hex, orient: number): Hex[] {
  const base = pattern.melee ? attacker : anchor;
  return pattern.hexes.map(p => add(base, symmetry(p, orient)));
}

/** Orientations that give different hex sets (a symmetric pattern has fewer than twelve). */
export function distinctOrients(pattern: { hexes: Hex[] }): number[] {
  const seen = new Set<string>(); const out: number[] = [];
  for (let k = 0; k < ORIENTATIONS; k++) {
    const key = pattern.hexes.map(p => hexKey(symmetry(p, k))).sort().join('|');
    if (!seen.has(key)) { seen.add(key); out.push(k); }
  }
  return out;
}

export type Sightline = (a: Hex, b: Hex) => boolean;
/** Line of sight by the edition's monster-AI rules (corner to corner in Gloomhaven, any point in the later editions). */
export function sightOf(content: Content, board: Board, actor: string): Sightline {
  const rules = monsterRules[aiRulesFor(content)];
  const grid = new Grid(sceneFromBoard(board, actor));
  const sight = new Sight(grid, rules.vertexSight);
  return (a, b) => { const i = grid.at(a), j = grid.at(b); return i >= 0 && j >= 0 && (i === j || sight.los(i, j)); };
}

const positive = ['strengthen', 'invisible', 'bless', 'ward', 'regenerate', 'safeguard', 'dodge', 'empower'];

/** Ids of the figures an act may name: enemies or allies of the hero, within range and in sight. */
function inReach(board: Board, los: Sightline, me: string, range: number, side: 'enemy' | 'ally' | 'any', adjacentOnly = false) {
  const m = figure(board, me)!;
  return board.figures.filter(f => {
    if (f.id === me) return false;
    const foe = enemies(f, m);
    if (side === 'enemy' ? !foe : side === 'ally' ? foe : false) return false;
    const d = distance(m.hex, f.hex);
    if (adjacentOnly || range <= 1) return d <= 1 && (range === 0 || d <= Math.max(1, range));
    return d <= range && los(m.hex, f.hex);
  }).map(f => f.id);
}

/** Ranged means the card prints a range of 2 or more (range 0 or 1 is a melee attack). */
const ranged = (a: Extract<HeroAct, { kind: 'attack' }>) => !a.melee && a.range >= 2;

export function areaChoice(board: Board, los: Sightline, me: string, a: Extract<HeroAct, { kind: 'attack' }>): AreaChoice {
  const m = figure(board, me)!;
  const pattern = a.area!;
  const foes = board.figures.filter(f => enemies(f, m));
  const tiles = board.tiles.filter(t => revealed(board, t) || board.revealed.includes(t.room));
  const orients = distinctOrients(pattern);
  const range = Math.max(1, a.range);
  const anchors: AreaChoice['anchors'] = [];
  const reachesTarget = (hexes: Hex[]) => {
    const keys = new Set(hexes.map(hexKey));
    return foes.some(f => keys.has(hexKey(f.hex)) && (pattern.melee ? distance(m.hex, f.hex) === 1 : distance(m.hex, f.hex) <= range && los(m.hex, f.hex)));
  };
  const candidates: Hex[] = pattern.melee ? [m.hex] : tiles.filter(t => distance(m.hex, t) <= range + 3).map(t => ({ q: t.q, r: t.r }));
  for (const anchor of candidates) {
    const ok = orients.filter(k => reachesTarget(placeArea(pattern, m.hex, anchor, k)));
    if (ok.length) anchors.push({ hex: anchor, orients: ok });
  }
  return { pattern: pattern.hexes, melee: Boolean(pattern.melee), anchors };
}

/** The figures of the enemy side standing in an area placed so. */
export function areaTargets(board: Board, me: string, hexes: Hex[]): string[] {
  const m = figure(board, me)!;
  const keys = new Set(hexes.map(hexKey));
  return board.figures.filter(f => enemies(f, m) && keys.has(hexKey(f.hex))).map(f => f.id);
}

/** Whether a placement is legal: some enemy in it can be attacked by range and sight (melee: is adjacent). */
export function areaLegal(area: AreaChoice, anchor: Hex, orient: number): boolean {
  return area.anchors.some(a => hexKey(a.hex) === hexKey(anchor) && a.orients.includes(orient));
}

/** Every enemy next to a hex the move crossed (the hero's own hex last), for attacks on all the move passed. */
export function trailTargets(board: Board, me: string, trail: Hex[]): string[] {
  const m = figure(board, me)!;
  const hexes = [...trail, m.hex];
  return board.figures.filter(f => enemies(f, m) && hexes.some(h => distance(h, f.hex) === 1)).map(f => f.id);
}

export function moveHexes(board: Board, me: string, value: number, mode: 'walk' | 'jump' | 'fly' | 'teleport', jumpCountsDifficult = false): MoveOpt[] {
  const m = figure(board, me);
  if (!m || value <= 0) return [];
  if (mode === 'teleport') {
    if (m.conditions.includes('stun')) return [];
    return board.tiles.filter(t => revealed(board, t) && t.terrain !== 'obstacle' && t.door !== 'closed' && distance(m.hex, t) <= value && distance(m.hex, t) > 0
      && !board.figures.some(f => hexKey(f.hex) === hexKey(t)))
      .map(t => ({ hex: { q: t.q, r: t.r }, path: [m.hex, { q: t.q, r: t.r }], cost: distance(m.hex, t), notes: t.terrain === 'trap' ? ['springs the trap here'] : [] }));
  }
  const reach: Map<string, Reach> = reachable(board, me, value, mode === 'walk' ? 'move' : mode, jumpCountsDifficult);
  return [...reach.values()].map(r => ({ hex: r.path.at(-1)!, path: r.path, cost: r.cost, notes: r.notes }));
}

/** What the current action of the half asks the player. `null`: nothing left to ask. */
export function choiceFor(content: Content, s: PlayState, ht: HeroTurn): Choice | null {
  if (ht.forces.length) return forceChoice(content, s, ht, ht.forces[0]);
  const a = ht.acts[ht.at];
  if (!a) return null;
  const board = boardOf(content, s);
  const me = figure(board, ht.hero);
  if (!me) return null;
  const los = () => sightOf(content, board, ht.hero);
  switch (a.kind) {
    case 'move': {
      const value = ht.left ?? a.value;
      return { kind: 'move', mode: a.mode, value, hexes: moveHexes(board, ht.hero, value, a.mode, monsterRules[aiRulesFor(content)].jumpCountsDifficult) };
    }
    case 'attack': {
      const sight = los();
      const disarmed = me.conditions.includes('disarm');
      const note = disarmed ? 'Disarmed: this character cannot attack.' : undefined;
      if (a.trail === 'moved') {
        return { kind: 'attack', value: a.value, range: 0, count: 'all', targets: disarmed ? [] : trailTargets(board, ht.hero, ht.trail), every: true, disadvantage: false, note };
      }
      const adjacentFoe = board.figures.some(f => enemies(f, me) && distance(f.hex, me.hex) === 1);
      const disadvantage = ranged(a) && adjacentFoe;
      if (a.area) {
        const area = disarmed ? { pattern: a.area.hexes, melee: Boolean(a.area.melee), anchors: [] } : areaChoice(board, sight, ht.hero, a);
        return { kind: 'attack', value: a.value, range: a.range, count: a.targets, targets: [], every: true, area, disadvantage, note };
      }
      const targets = disarmed ? [] : inReach(board, sight, ht.hero, a.melee ? 1 : Math.max(1, a.range), 'enemy', a.melee);
      return { kind: 'attack', value: a.value, range: a.range, count: a.targets, targets, every: a.targets === 'all', disadvantage, note };
    }
    case 'force': return { kind: 'targets', what: 'force', count: a.targets, targets: inReach(board, los(), ht.hero, Math.max(1, a.range), 'enemy') };
    case 'heal': case 'defence': case 'condition': {
      const sight = los();
      const range = a.range;
      const enemyOk = a.kind === 'condition' && a.enemy;
      const ids = new Set<string>();
      if (enemyOk) for (const id of inReach(board, sight, ht.hero, Math.max(1, range), 'enemy')) ids.add(id);
      if (a.ally) for (const id of inReach(board, sight, ht.hero, Math.max(1, range), 'ally')) ids.add(id);
      if (a.self) ids.add(ht.hero);
      return { kind: 'targets', what: a.kind, count: a.targets, targets: [...ids] };
    }
    case 'summon': {
      const classId = s.heroes.find(x => x.id === ht.hero)?.member.classId ?? '';
      if (!summonDef(content, classId, a) && a.hp === undefined) return { kind: 'manual', text: `Summon ${a.name}: this card's summon is not in the import. Place it with the GM place control.` };
      const tiles = tileMap(board);
      const hexes = neighbors.map(n => add(me.hex, n)).filter(h => {
        const t = tiles.get(hexKey(h));
        return t && revealed(board, t) && t.terrain !== 'obstacle' && t.door !== 'closed' && !board.figures.some(f => hexKey(f.hex) === hexKey(h));
      });
      return { kind: 'summon', hexes };
    }
    case 'loot': return null;
    case 'manual': return { kind: 'manual', text: a.text };
  }
}

function forceChoice(content: Content, s: PlayState, ht: HeroTurn, f: Force): Choice {
  const board = boardOf(content, s);
  const me = figure(board, ht.hero)!;
  const hexes = [...forced(board, f.target, me.hex, f.amount, f.how).values()].map(r => ({ hex: r.path.at(-1)!, path: r.path, notes: r.notes }));
  return { kind: 'force', target: f.target, how: f.how, amount: f.amount, hexes };
}

/** Whether an action needs nobody's pick: it applies to the character alone, or is a bare bookkeeping step. */
export function isAuto(a: HeroAct): boolean {
  switch (a.kind) {
    case 'loot': return true;
    case 'heal': case 'defence': return a.self && !a.ally && a.range === 0 || (a.self && !a.ally);
    case 'condition': return a.self && !a.ally && !a.enemy;
    default: return false;
  }
}

/** What the stepper shows for each action: its text and where it stands. */
export function stepLines(ht: HeroTurn): { text: string; state: 'done' | 'now' | 'next' | 'skipped' }[] {
  const first = ht.acts.findIndex((_, i) => ht.done[i] === 'todo');
  return ht.acts.map((a, i) => ({ text: describeAct(a), state: ht.done[i] === 'done' ? 'done' : ht.done[i] === 'skipped' ? 'skipped' : i === first ? 'now' : 'next' }));
}

/** Elements that can pay for a consume option right now. */
export function payable(s: PlayState, c: ConsumeOpt): Element[] {
  const names = c.any ? elementList : c.elements;
  return names.filter(e => (s.elements as Record<string, number>)[e] > 0) as Element[];
}

/** The imported summon a card names: by its id, by class and key, or by name. */
export function summonDef(content: Content, classId: string, a: { name: string; key: string }) {
  const lower = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  return content.summons.get(a.key) ?? content.summons.get(`${classId}:${a.key}`)
    ?? [...content.summons.values()].find(x => x.classId === classId && (lower(x.name) === lower(a.name) || lower(x.id).endsWith(lower(a.key))));
}

/** "+1 attack, wound, 1 XP" for a consume's bonus. */
export function bonusText(b: Bonus): string {
  const parts: string[] = [];
  for (const k of ['attack', 'range', 'target', 'move', 'heal', 'shield', 'pierce', 'push', 'pull'] as const) if (b[k]) parts.push(`+${b[k]} ${k}`);
  parts.push(...b.conditions);
  if (b.xp) parts.push(`${b.xp} XP`);
  return parts.join(', ');
}

export const isPositive = (c: string) => positive.includes(c);
export type { AreaPattern };
