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
import type { Bonus, Command, HeroAct, ConsumeOpt } from './hero-read';
import { describeAct, elementList } from './hero-read';
import { add, boardOf, distance, enemies, figure, forced, neighbors, reachable, tileMap, revealed, type Board, type Reach } from './geometry';
import type { AreaPattern } from './fixture';
import { Grid } from './ai-grid';
import { createHexes, designateHexes, destroyHexes, wallAdjacent } from './tiles';
import { heldRules } from './bonus';
import type { TextRule } from './text-rules';
import { Sight } from './ai-sight';
import { monsterRules, sceneFromBoard, symmetry } from './monster-ai';
import { checkRoute, endProblem } from './draw-path';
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

export type Force = { target: string; how: 'push' | 'pull'; amount: number; /** A push that may drive the target through obstacles: each is destroyed, and the target suffers this damage (rulebook p. 30 manipulation, the card's own sentence). */ smash?: { damage: number; xp: number } };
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
  /** Actions whose bonuses from cards in play are already folded in. */
  activated?: boolean[];
  /** The bonuses folded into each action, spent when it is done. */
  pending?: Record<number, { card: number; half: Half; index: number }[]>;
  /** An ability another figure is performing for this half (grant, control, force to perform): the nested turn that holds the table's picks until it is done. */
  sub?: HeroTurn;
  /** The figures this half's last action named (targets of an attack, a heal, a command): "the target of the attack", "this same ally". */
  last?: string[];
  /** Figures a command on several ("all enemies within Range 3") has already commanded. */
  commanded?: string[];
  /** Set on a nested turn: who commands it and what comes of it. */
  by?: Commanded;
  /** The hexes this half's tile actions touched: tiles created, obstacles destroyed, hexes designated (what the damage that follows reaches). */
  tiles?: { created: Hex[]; destroyed: Hex[]; designated: Hex[] };
  /** Hexes where an attack's targets stood, to place obstacles once the attack (and its push) is done. */
  vacated?: Hex[];
  /** Whom the last attack of this half targeted ("the previous Attack ability"), and whether it killed anyone. */
  prevAttack?: string[];
  killed?: boolean;
};
/** A commanded ability's terms (rulebook p. 30-31). */
export type Commanded = {
  /** The character whose card commands (they pay consumes and gain the XP). */
  commander: string; how: 'grant' | 'control'; optional: boolean;
  /** Index of the command in the commander's half. */ at: number;
  ifDo?: { xp: number; hurt: number }; reflect: boolean;
  /** Conditions the commanded figure gains once it has acted. */ inflict: string[];
  /** Where the commander stood (movement may have to end beside them). */ last: string[];
};

export type MoveOpt = { hex: Hex; path: Hex[]; cost: number; notes: string[] };
export type AreaChoice = {
  pattern: Hex[]; melee: boolean;
  /** Anchors (the pattern's origin hex) with the orientations (0..11) that are legal there. */
  anchors: { hex: Hex; orients: number[] }[];
};
export type Choice =
  | { kind: 'move'; mode: 'walk' | 'jump' | 'fly' | 'teleport'; value: number; hexes: MoveOpt[]; /** Why a movement ability has no destinations. */ note?: string; /** For a drawn path: difficult terrain costs nothing extra, and a jump pays for difficult ground it lands on. */ ignoreDifficult?: boolean; jumpCountsDifficult?: boolean }
  | { kind: 'attack'; value: number; range: number; count: number | 'all'; targets: string[]; every: boolean; area?: AreaChoice; /** The modifier draw this attack will use before target-specific bonuses. */ mode: 'advantage' | 'disadvantage' | 'normal'; disadvantage: boolean; note?: string; /** The attack the character's token adds when moved to the target (a ranged attack; with several targets the player says which takes it). */ favorite?: number }
  | { kind: 'targets'; what: 'heal' | 'defence' | 'condition' | 'force' | 'command' | 'hurt'; count: number | 'all'; targets: string[]; /** For a command: why nobody is on offer. */ note?: string }
  | { kind: 'force'; target: string; how: 'push' | 'pull'; amount: number; hexes: { hex: Hex; path: Hex[]; notes: string[] }[] }
  | { kind: 'summon'; hexes: Hex[] }
  /** A tile action: pick hexes to create tiles in, an obstacle to destroy, a destruction token to designate. `hurt`: the character may suffer this much instead. */
  | { kind: 'hexes'; what: 'create' | 'destroy' | 'designate'; tile: 'obstacle' | 'trap' | 'destruction'; count: number; hexes: Hex[]; hurt?: number; note?: string }
  | { kind: 'manual'; text: string; /** "Recover all cards in your lost pile": how many the table can return for the player. */ recover?: number };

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

export function moveHexes(board: Board, me: string, value: number, mode: 'walk' | 'jump' | 'fly' | 'teleport', jumpCountsDifficult = false, ignoreDifficult = false): MoveOpt[] {
  const m = figure(board, me);
  if (!m || value <= 0) return [];
  if (mode === 'teleport') {
    if (m.conditions.includes('stun')) return [];
    return board.tiles.filter(t => revealed(board, t) && t.terrain !== 'obstacle' && t.door !== 'closed' && distance(m.hex, t) <= value && distance(m.hex, t) > 0
      && !board.figures.some(f => hexKey(f.hex) === hexKey(t)))
      .map(t => ({ hex: { q: t.q, r: t.r }, path: [m.hex, { q: t.q, r: t.r }], cost: distance(m.hex, t), notes: t.terrain === 'trap' ? ['springs the trap here'] : [] }));
  }
  const reach: Map<string, Reach> = reachable(board, me, value, mode === 'walk' ? 'move' : mode, jumpCountsDifficult, ignoreDifficult);
  return [...reach.values()].map(r => ({ hex: r.path.at(-1)!, path: r.path, cost: r.cost, notes: r.notes }));
}

/**
 * A move the player drew hex by hex, checked against the move in progress: every step legal for the move (walk, jump or fly), the
 * points enough, the end somewhere the move may stop. A route may cross itself and come back to where it began.
 */
export function drawnRoute(content: Content, s: PlayState, root: HeroTurn, route: Hex[]):
  { ok: true; opt: MoveOpt; springs: Hex[]; door: boolean } | { ok: false; reason: string } {
  const ht = root.sub ?? root;
  const a = ht.acts[ht.at];
  const c = choiceFor(content, s, root);
  if (!a || a.kind !== 'move' || c?.kind !== 'move') return { ok: false, reason: 'There is no move to make now.' };
  if (c.mode === 'teleport') return { ok: false, reason: 'A teleport has no path: choose where it lands.' };
  if (!Array.isArray(route) || route.length < 2 || route.length > 40) return { ok: false, reason: 'The route must run from the figure to the destination.' };
  const board = perspective(boardOf(content, s), ht);
  const rules = { mode: c.mode, budget: c.value, ignoreDifficult: Boolean(a.ignoreDifficult), jumpCountsDifficult: monsterRules[aiRulesFor(content)].jumpCountsDifficult };
  const check = checkRoute(board, ht.hero, rules, route);
  const why = endProblem(board, ht.hero, rules, check);
  if (why || !check.ok) return { ok: false, reason: why ?? 'That route is not legal.' };
  const end = check.route.at(-1)!;
  const known = c.hexes.some(x => hexKey(x.hex) === hexKey(end));
  const home = hexKey(end) === hexKey(check.route[0]);
  if (!known && !(home && !a.endNear)) return { ok: false, reason: 'That hex is out of reach.' };
  return { ok: true, opt: { hex: end, path: check.route, cost: check.cost + check.landing, notes: check.notes }, springs: check.springs, door: check.door };
}

/** "Recover all cards in your lost pile" (Reviving Ether): the card being played is still in the hand, so it is not among them. */
const recoversLost = (text: string) => /^recover all cards in your lost pile\.?$/i.test(text.trim());

/** What the current action of the half asks the player. `null`: nothing left to ask. */
export function choiceFor(content: Content, s: PlayState, root: HeroTurn): Choice | null {
  const ht = root.sub ?? root;
  if (ht.forces.length) return forceChoice(content, s, ht, ht.forces[0]);
  const a = ht.acts[ht.at];
  if (!a) return null;
  const board = perspective(boardOf(content, s), ht);
  const me = figure(board, ht.hero);
  if (!me) return null;
  const los = () => sightOf(content, board, ht.hero);
  switch (a.kind) {
    case 'move': {
      const value = ht.left ?? a.value;
      const hexes = moveHexes(board, ht.hero, value, a.mode, monsterRules[aiRulesFor(content)].jumpCountsDifficult, Boolean(a.ignoreDifficult));
      const boss = ht.by ? figure(board, ht.by.commander) : undefined;
      const stopped = me.conditions.includes('stun') ? 'Stunned: this figure cannot move.'
        : me.conditions.includes('immobilize') ? 'Immobilized: Jump does not bypass immobilize.' : undefined;
      return { kind: 'move', mode: a.mode, value, hexes: a.endNear && boss ? hexes.filter(x => distance(x.hex, boss.hex) === 1) : hexes,
        ...(stopped ? { note: stopped } : {}),
        ...(a.ignoreDifficult ? { ignoreDifficult: true } : {}), ...(monsterRules[aiRulesFor(content)].jumpCountsDifficult ? { jumpCountsDifficult: true } : {}) };
    }
    case 'attack': {
      const sight = los();
      const disarmed = me.conditions.includes('disarm');
      const note = disarmed ? 'Disarmed: this character cannot attack.' : undefined;
      if (a.trail === 'moved') {
        return { kind: 'attack', value: a.value, range: 0, count: 'all', targets: disarmed ? [] : trailTargets(board, ht.hero, ht.trail), every: true, mode: 'normal', disadvantage: false, note };
      }
      const adjacentFoe = board.figures.some(f => enemies(f, me) && distance(f.hex, me.hex) === 1);
      const disadvantage = ranged(a) && adjacentFoe;
      const strong = me.conditions.includes('strengthen') || Boolean(a.advantage);
      const weak = me.conditions.includes('muddle') || disadvantage;
      const mode = strong && weak ? 'normal' : strong ? 'advantage' : weak ? 'disadvantage' : 'normal';
      if (a.area) {
        const area = disarmed ? { pattern: a.area.hexes, melee: Boolean(a.area.melee), anchors: [] } : areaChoice(board, sight, ht.hero, a);
        return { kind: 'attack', value: a.value, range: a.range, count: a.targets, targets: [], every: true, area, mode, disadvantage, note };
      }
      const reachable = disarmed ? [] : inReach(board, sight, ht.hero, a.melee ? a.reach ?? 1 : Math.max(1, a.range), 'enemy', a.melee && !a.reach);
      let targets = a.onlyLast ? reachable.filter(id => (ht.by?.last ?? ht.last ?? []).includes(id)) : reachable;
      if (a.near) {
        // "Target a different enemy within Range N of the target of the previous Attack ability."
        const was = (ht.prevAttack ?? []).map(id => figure(board, id)).filter((f): f is NonNullable<typeof f> => Boolean(f));
        targets = was.length ? targets.filter(id => !was.some(w => w.id === id) && was.some(w => distance(w.hex, figure(board, id)!.hex) <= a.near!.range)) : [];
      }
      const keeper = s.heroes.find(x => x.id === ht.hero);
      const favorite = keeper && keeper.favorite?.at === 'card' && ranged(a) ? heldRules(content, keeper, { card: ht.card, half: ht.half }).map(x => x.rule).find((r): r is Extract<TextRule, { kind: 'favorite' }> => r.kind === 'favorite')?.attack : undefined;
      return { kind: 'attack', value: a.value, range: a.range, count: a.targets, targets, every: a.targets === 'all', mode, disadvantage, note, ...(favorite ? { favorite } : {}) };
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
      if (a.kind === 'condition' && a.notLast) for (const id of ht.last ?? []) ids.delete(id);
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
    case 'command': {
      const targets = commandTargets(content, s, ht, a);
      return { kind: 'targets', what: 'command', count: 1, targets, ...(targets.length ? {} : { note: 'Nobody can perform that (out of reach, out of sight, or unable to).' }) };
    }
    case 'tile': {
      const hexes = a.do === 'create' ? createHexes(content, s, ht.hero, a) : a.do === 'destroy' ? destroyHexes(content, s, ht.hero, a, ht.trail) : designateHexes(content, s, ht.hero, a);
      return { kind: 'hexes', what: a.do, tile: a.what, count: a.count, hexes, ...(a.orHurt ? { hurt: a.orHurt } : {}), ...(hexes.length ? {} : { note: a.do === 'create' ? 'No empty hex fits (an obstacle may not cut the map in two).' : a.do === 'destroy' ? 'Nothing to destroy there.' : 'No destruction token in reach.' }) };
    }
    case 'hurt': {
      const ids = board.figures.filter(f => enemies(f, me) && distance(f.hex, me.hex) === 1 && (!a.wall || wallAdjacent(board, f.hex))).map(f => f.id);
      return { kind: 'targets', what: 'hurt', count: a.targets, targets: ids, ...(ids.length ? {} : { note: 'No adjacent enemy stands against a wall.' }) };
    }
    case 'loot': case 'damage': case 'rule': case 'blast': case 'if': return null;
    case 'manual': {
      const lost = recoversLost(a.text) ? s.heroes.find(h => h.id === ht.hero)?.lost.length ?? 0 : 0;
      return { kind: 'manual', text: a.text, ...(lost ? { recover: lost } : {}) };
    }
  }
}

/** A controlled enemy treats the commander's allies as its own (rulebook p. 30): for its ability it stands on the party's side. */
function perspective(board: Board, ht: HeroTurn): Board {
  if (ht.by?.how !== 'control') return board;
  return { ...board, figures: board.figures.map(f => (f.id === ht.hero ? { ...f, kind: 'hero' } : f)) };
}

/** Folds what a paid consume brings into the ability a commander lends: more attack, range, move, conditions and the rest. */
export function applyBoost(acts: HeroAct[], b: Bonus): void {
  const attack = acts.find((x): x is Extract<HeroAct, { kind: 'attack' }> => x.kind === 'attack');
  const move = acts.find((x): x is Extract<HeroAct, { kind: 'move' }> => x.kind === 'move');
  if (attack) {
    attack.value += b.attack; attack.pierce += b.pierce; attack.push += b.push; attack.pull += b.pull;
    if (b.range && !attack.melee) attack.range += b.range;
    if (b.target && attack.targets !== 'all') attack.targets += b.target;
    if (b.reach && attack.melee) attack.reach = Math.max(attack.reach ?? 1, b.reach);
    for (const c of b.conditions) { if (c === 'curse') attack.curse = true; else if (!isPositive(c) && !attack.conditions.includes(c)) attack.conditions.push(c); }
  }
  if (attack && b.advantage) attack.advantage = true;
  if (move) move.value += b.move;
  const heal = acts.find((x): x is Extract<HeroAct, { kind: 'heal' }> => x.kind === 'heal');
  if (heal) heal.value += b.heal;
  const shield = acts.find((x): x is Extract<HeroAct, { kind: 'defence' }> => x.kind === 'defence');
  if (shield) shield.shield += b.shield;
}

/** The nested turn a commanded figure performs: the ability with its own values (a summon's printed move or attack for "+X"), the boost the commander paid for, and the terms. */
export function commandSub(s: PlayState, root: HeroTurn, a: Command, actor: string, at: number): HeroTurn {
  const f = s.figures.find(x => x.id === actor)!;
  const acts = structuredClone(a.acts) as HeroAct[];
  for (const x of acts) {
    if (x.kind === 'attack' && x.plus) {
      x.value += f.summon?.attack ?? 0;
      if (f.summon) { x.range = Math.max(x.range, f.summon.range); x.melee = x.range <= 1; }
    }
    if (x.kind === 'move' && x.plus) { x.value += f.summon?.move ?? 0; if (f.summon?.flying) x.mode = 'fly'; }
  }
  if (a.boost) applyBoost(acts, a.boost);
  return {
    hero: actor, card: root.card, half: root.half, source: `${f.name}: ${acts.map(describeAct).join(', ')}`,
    acts, done: acts.map(() => 'todo'), at: 0, consumes: [], paid: [], infuse: [], lost: false, active: null, slots: [], trail: [], forces: [],
    by: { commander: root.hero, how: a.how, optional: a.optional, at, ...(a.ifDo ? { ifDo: a.ifDo } : {}), reflect: Boolean(a.reflect), inflict: [...(a.boost?.inflict ?? [])], last: [...(root.last ?? [])] },
  };
}

/** Whether the figure could perform what the command lends: not stunned, a move that is not held by immobilize, an attack with somebody to hit. */
function canPerform(content: Content, s: PlayState, root: HeroTurn, a: Command, actor: string, at: number): boolean {
  const f = s.figures.find(x => x.id === actor);
  if (!f || !f.alive || f.conditions.includes('stun')) return false;
  if (a.acts.some(x => (x.kind === 'attack' || x.kind === 'move') && x.plus && !(x.kind === 'attack' ? f.summon?.attack : f.summon?.move) && f.kind === 'summon')) return false;
  const sub = commandSub(s, root, a, actor, at);
  const first = sub.acts[0];
  if (!first) return false;
  const c = choiceFor(content, s, { ...root, sub });
  if (first.kind === 'attack') return Boolean(c && c.kind === 'attack' && (c.area ? c.area.anchors.length : c.targets.length));
  if (first.kind === 'move') return Boolean(c && c.kind === 'move' && c.hexes.length);
  return true;
}

/** The figures a command may name now: by who it commands, range and sight, not those it already commanded, and only those who could perform. */
export function commandTargets(content: Content, s: PlayState, root: HeroTurn, a: Command): string[] {
  const board = boardOf(content, s);
  const me = figure(board, root.hero);
  if (!me) return [];
  const at = root.acts.indexOf(a);
  const sight = sightOf(content, board, root.hero);
  const alive = (id: string) => s.figures.some(x => x.id === id && x.alive);
  let ids: string[];
  switch (a.who) {
    case 'ally': ids = inReach(board, sight, root.hero, a.range, 'ally').filter(id => board.figures.find(f => f.id === id)?.kind === 'hero'); break;
    case 'summon': ids = board.figures.filter(f => f.kind === 'summon' && f.owner === root.hero).map(f => f.id); break;
    case 'enemy': ids = inReach(board, sight, root.hero, a.range, 'enemy').filter(id => s.figures.find(f => f.id === id)?.kind === 'monster'); break;
    case 'last': ids = (root.last ?? []).filter(id => id !== root.hero && alive(id) && s.figures.find(f => f.id === id)?.kind !== 'objective'); break;
  }
  return ids.filter(id => !(root.commanded ?? []).includes(id) && canPerform(content, s, root, a, id, at));
}

function forceChoice(content: Content, s: PlayState, ht: HeroTurn, f: Force): Choice {
  const board = boardOf(content, s);
  const me = figure(board, ht.hero)!;
  const hexes = [...forced(board, f.target, me.hex, f.amount, f.how, Boolean(f.smash)).values()].map(r => ({ hex: r.path.at(-1)!, path: r.path, notes: r.notes }));
  return { kind: 'force', target: f.target, how: f.how, amount: f.amount, hexes };
}

/** Whether an action needs nobody's pick: it applies to the character alone, or is a bare bookkeeping step. */
export function isAuto(a: HeroAct): boolean {
  switch (a.kind) {
    case 'loot': case 'damage': case 'rule': case 'blast': return true;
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
  for (const k of ['attack', 'range', 'target', 'move', 'heal', 'shield', 'pierce', 'push', 'pull', 'damage'] as const) if (b[k]) parts.push(`+${b[k]} ${k}`);
  if (b.reach) parts.push(`all enemies up to ${b.reach} hexes away`);
  parts.push(...b.conditions);
  if (b.xp) parts.push(`${b.xp} XP`);
  return parts.join(', ');
}

export const isPositive = (c: string) => positive.includes(c);
export type { AreaPattern };
