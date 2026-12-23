// A headless player that tries to win: it runs the real monster engine, answers the choices the table asks for, and picks
// cards, moves and targets by looking ahead with the rules themselves. It sees the seeded deck, so it is a test driver for
// reaching a scenario's end, not a model of a person's play. tests/two-players.spec.ts plays its lines through the UI.
import { choiceFor } from '../../src/engine/hero-turn';
import { nextMonsterAction } from '../../src/engine/monster-turn';
import type { Hex } from '../../src/hex';
import type { Content } from '../../src/play/content';
import type { Action, PlayState, PlayView, Rules } from '../../src/play/rules';
import { spareHand } from '../../src/play/rules';

export interface Table { content: Content; rules: Rules }
export interface Played { action: Action; /** Who does it: the engine by itself, or a person controlling this character. */ by: 'engine' | string }
export interface Line { history: PlayState[]; played: Played[] }
export interface Outcome extends Line { result: PlayState['result']; stuck: string | null; manual: string[]; /** Where the rules refused the engine's own step. */ refused?: { line: Line; next: Action } }

const key = (h: Hex) => `${h.q},${h.r}`;
const ring = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const apart = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
const now = (l: Line) => l.history[l.history.length - 1];

export function push(t: Table, l: Line, action: Action, by: Played['by'], seat = 0): Line {
  const next = t.rules.apply(l.history, { id: `s${l.history.length}`, revision: l.history.length - 1, seat, action });
  return { history: [...l.history, next], played: [...l.played, { action, by }] };
}

/** Steps between a hex and the nearest goal over revealed floor, for every hex. */
function field(t: Table, s: PlayState): (h: Hex) => number {
  const board = (t.rules.view([s], 0) as PlayView).board;
  const floor = new Set(board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(key)));
  for (const p of s.props) if (p.kind === 'door' && !p.gone) floor.add(key(p.hex));
  for (const p of s.props) if (p.kind === 'obstacle' && !p.gone) for (const h of p.hexes) floor.delete(key(h));
  const foes = s.figures.filter(f => f.alive && f.kind === 'monster' && s.revealed.includes(f.room)).map(f => f.hex);
  const goals = foes.length ? foes : s.props.filter(p => p.kind === 'door' && !p.open && !p.gone).map(p => p.hex);
  const d = new Map<string, number>(goals.map(g => [key(g), 0]));
  const q = [...goals];
  while (q.length) {
    const h = q.shift()!;
    for (const [dq, dr] of ring) { const n = { q: h.q + dq, r: h.r + dr }; if (floor.has(key(n)) && !d.has(key(n))) { d.set(key(n), d.get(key(h))! + 1); q.push(n); } }
  }
  return h => d.get(key(h)) ?? 30;
}

/** Rounds a character can still act with these cards, resting whenever the hand runs out and losing one card each time. */
export function roundsLeft(hand: number, discard: number): number {
  let rounds = Math.floor(hand / 2);
  for (let cards = hand + discard - 1; cards >= 2; cards--) rounds += Math.floor(cards / 2);
  return rounds;
}

/** What the player cares about. BOT_WEIGHTS (JSON) overrides any of these, to compare styles of play. */
const W = {
  room: 80, crowd: 1.2, round: 4, near: 1.2,
  /** Per hit point, on top of `low` for each of the last four. */ hp: 3, low: 5,
  /** Per monster alive, per hit point it has left, and extra for one that summons. */ foe: 12, foeHp: 3, summoner: 0,
  ...JSON.parse(process.env.BOT_WEIGHTS ?? '{}') as object,
};

function value(s: PlayState, far: (h: Hex) => number): number {
  if (s.result) return s.result === 'won' ? 1e5 : -1e5;
  let v = s.revealed.length * W.room;
  for (const h of s.heroes) {
    const f = s.figures.find(x => x.id === h.id);
    if (h.exhausted || !f?.alive) { v -= 90; continue; }
    // Cards are time: a card lost early costs more rounds than one lost late, and so does a round in which nothing happens.
    v += W.hp * f.hp + W.low * Math.min(f.hp, 4) + W.round * roundsLeft(h.hand.length, h.discard.length) - W.near * Math.max(0, far(f.hex) - 1);
    v -= f.conditions.filter(c => ['wound', 'poison', 'stun', 'disarm', 'immobilize', 'muddle', 'brittle', 'bane'].includes(c)).length * 3;
  }
  // Hidden monsters count too, or opening a door would always look like a loss.
  let awake = 0;
  for (const f of s.figures) if (f.alive && f.kind === 'monster') {
    v -= W.foe + W.foeHp * f.hp + (f.classId === 'dark-ritual-cultist' ? W.summoner : 0) - 1.5 * f.conditions.filter(c => ['wound', 'poison', 'stun', 'disarm', 'immobilize', 'muddle'].includes(c)).length;
    if (s.revealed.includes(f.room)) awake++;
  }
  // A new room is worth opening once the last one is nearly clear, not on top of a fight.
  return v - W.crowd * awake * awake;
}

/** Runs everything that is not a character's own card or turn: monsters, their ties, and defensive items. */
export function settle(t: Table, l: Line, manual: string[] = []): Line {
  for (let guard = 0; guard < 600; guard++) {
    const s = now(l);
    if (s.result || s.phase !== 'turns') return l;
    if (s.pendingDefence) {
      const d = s.pendingDefence; const flat = () => 0;
      const h = s.heroes.find(x => x.id === d.target)!;
      const lose: number[][] = d.damage === undefined ? [] : [...spareHand(h, s.phase).map(c => [c]), ...(h.discard.length >= 2 ? [h.discard.slice(0, 2), h.discard.slice(-2)] : [])];
      const tries: Action[] = [...d.items.map(i => ({ type: 'defend', items: [i.index] }) as Action), { type: 'defend' }, ...lose.map(cards => ({ type: 'defend', lose: cards }) as Action)];
      const done = tries.map(a => push(t, l, a, d.target));
      // Items recover on a rest: prefer using one when it is no worse.
      l = done.reduce((a, b) => (value(now(b), flat) > value(now(a), flat) ? b : a));
      continue;
    }
    if (s.order[s.turn]?.kind !== 'monster' && !s.monsterTurn) return l;
    const next = nextMonsterAction(t.content, t.rules, s);
    if (next) { try { l = push(t, l, next, 'engine'); } catch (error) { throw Object.assign(error as Error, { line: l, next }); } continue; }
    const pending = (t.rules.view([s], 0) as PlayView).monsters.turn?.pending;
    if (pending) { l = push(t, l, { type: 'monster', step: { kind: 'pick', choice: pending.kind, value: pending.options[0].value } }, 'host'); continue; }
    if (s.order[s.turn]?.kind !== 'monster') return l;
    if (!s.monsterTurn?.manual) throw Error('the engine stopped on a monster turn without saying why');
    manual.push(`${s.order[s.turn].kind === 'monster' ? (s.order[s.turn] as { classId: string }).classId : ''}: ${s.monsterTurn.manual.join(' / ')}`);
    l = push(t, l, { type: 'end-turn' }, 'host');
  }
  throw Error('the monsters never finished');
}

/** The next actions worth trying in a character's turn. */
function options(t: Table, s: PlayState, hero: string, far: (h: Hex) => number): Action[] {
  const h = s.heroes.find(x => x.id === hero)!;
  const me = s.figures.find(f => f.id === hero)!;
  if (!s.heroTurn) {
    if (!h.plan || 'rest' in h.plan) return [];
    const out: Action[] = [];
    for (const card of h.plan.cards) for (const half of ['top', 'bottom'] as const) {
      if (h.used.some(u => u.card === card || u.half === half)) continue;
      out.push({ type: 'use', card, half });
    }
    if (!h.used.length) return out;
    return [...out, { type: 'end-turn' }];
  }
  const c = choiceFor(t.content, s, s.heroTurn);
  const step = (x: object) => ({ type: 'hero', step: x }) as Action;
  const skip = step({ kind: 'skip' });
  if (!c) return [step({ kind: 'done' })];
  if (c.kind === 'move') {
    const by = (score: (d: number) => number) => [...c.hexes].filter(x => !x.notes.some(n => /trap|damage/i.test(n))).sort((a, b) => score(far(a.hex)) - score(far(b.hex)));
    // A trap can be the only way on: both doors of GH2E scenario 2 have traps on every hex before them, and a person walks over one.
    const through = [...c.hexes].filter(x => x.notes.length).sort((a, b) => far(a.hex) - far(b.hex)).slice(0, 2);
    const picks = [...through, ...by(d => d).slice(0, 4), ...by(d => Math.abs(d - 2)).slice(0, 1), ...by(d => Math.abs(d - 3)).slice(0, 2), ...by(d => -d).slice(0, 1)];
    return [...[...new Map(picks.map(p => [key(p.hex), p])).values()].map(p => step({ kind: 'move', hex: p.hex, ...(c.mode === 'teleport' ? {} : { route: p.path }) })), skip];
  }
  if (c.kind === 'attack') {
    if (c.area) {
      const all = c.area.anchors.flatMap(a => a.orients.map(orient => ({ anchor: a.hex, orient })));
      return [...all.slice(0, 24).map(a => step({ kind: 'attack', ...a })), skip];
    }
    if (!c.targets.length) return [skip];
    if (c.every) return [step({ kind: 'attack' })];
    const hp = (id: string) => s.figures.find(f => f.id === id)!.hp;
    const sorted = [...c.targets].sort((a, b) => hp(a) - hp(b));
    const n = c.count === 'all' ? sorted.length : c.count;
    const sets = [sorted.slice(0, n), ...(n === 1 ? sorted.slice(1, 4).map(x => [x]) : [[...sorted].reverse().slice(0, n)])];
    return sets.map(targets => step({ kind: 'attack', targets }));
  }
  if (c.kind === 'targets') return c.targets.length ? [step({ kind: 'targets', targets: c.targets.slice(0, c.count === 'all' ? c.targets.length : c.count) }), skip] : [skip];
  if (c.kind === 'force') return [...c.hexes.slice(0, 3).map(x => step({ kind: 'force', hex: x.hex })), skip];
  if (c.kind === 'summon') return c.hexes.length ? [...c.hexes.slice(0, 2).map(hex => step({ kind: 'summon', hex })), skip] : [skip];
  if (c.kind === 'hexes') return c.hexes.length ? [step({ kind: 'hexes', hexes: c.hexes.slice(0, typeof c.count === 'number' ? c.count : 1) }), skip] : [skip];
  if (c.kind === 'manual') {
    // The table leaves this line to the player, who moves the cards back in the piles panel, one at a time.
    if (/^Recover all cards in your lost pile/i.test(c.text) && h.lost.length) return [{ type: 'zone', hero, card: h.lost[0], to: 'hand', reason: 'moved by hand' }];
    return [step({ kind: 'done' })];
  }
  void me;
  return [step({ kind: 'done' })];
}

/** Plays one character's whole turn: a beam over the steps of both halves, judged once the turn has ended. */
function turn(t: Table, l: Line, hero: string, width: number): Line {
  const s0 = now(l);
  const h = s0.heroes.find(x => x.id === hero)!;
  if (h.plan && 'rest' in h.plan) {
    if (!h.rested) l = push(t, l, h.discard.length ? { type: 'long-rest', lose: h.discard[0] } : { type: 'long-rest' }, hero);
    return now(l).phase === 'turns' && !now(l).result && now(l).order[now(l).turn]?.kind === 'hero' && (now(l).order[now(l).turn] as { id: string }).id === hero ? push(t, l, { type: 'end-turn' }, hero) : l;
  }
  const far = field(t, s0);
  let beam: { l: Line; v: number }[] = [{ l, v: 0 }];
  const ends: { l: Line; v: number }[] = [];
  for (let depth = 0; depth < 16 && beam.length; depth++) {
    const grown: typeof beam = []; const seen = new Set<string>();
    for (const b of beam) for (const a of options(t, now(b.l), hero, far)) {
      let n: Line;
      try { n = push(t, b.l, a, hero); } catch { continue; }
      const s = now(n); const e = { l: n, v: value(s, s.revealed.length === s0.revealed.length ? far : () => 3) };
      const over = s.result || s.phase !== 'turns' || (s.order[s.turn] as { id?: string })?.id !== hero || a.type === 'end-turn';
      if (over) { ends.push(e); continue; }
      const id = JSON.stringify([s.figures.map(f => [f.id, f.hex, f.hp, f.conditions]), s.heroTurn, s.heroes.map(x => [x.used, x.lost.length])]);
      if (!seen.has(id)) { seen.add(id); grown.push(e); }
    }
    beam = grown.sort((a, b) => b.v - a.v).slice(0, width);
  }
  if (!ends.length) throw Error(`${hero}: no way to finish the turn`);
  // The best few are judged again after the monsters that act next have answered.
  const flat = () => 0;
  return ends.sort((a, b) => b.v - a.v).slice(0, 5).map(e => {
    const before = value(now(e.l), flat); const after = value(now(settle(t, e.l)), flat);
    return { l: e.l, v: e.v + after - before };
  }).reduce((a, b) => (b.v > a.v ? b : a)).l;
}

/** Plays out the rest of the round from a table where every card is chosen. */
function playRound(t: Table, l: Line, width: number, manual: string[]): Line {
  for (let guard = 0; guard < 60; guard++) {
    l = settle(t, l, manual);
    const s = now(l);
    if (s.result || s.phase !== 'turns') return l;
    const e = s.order[s.turn];
    if (e.kind !== 'hero') throw Error('no character to act');
    l = turn(t, l, e.id, width);
  }
  throw Error('the round never ended');
}

/** Plays to a result. `tries` card choices are compared each round; `random` orders them, so different values give different games. */
export function smartplay(t: Table, start: PlayState[], opts: { tries?: number; width?: number; random?: () => number; until?: number; maxRounds?: number } = {}): Outcome {
  const random = opts.random ?? Math.random; const manual: string[] = [];
  let l: Line = { history: start, played: [] };
  const pick = <V,>(list: V[]) => list[Math.floor(random() * list.length)];
  try {
    for (let round = 0; round < (opts.maxRounds ?? 40) && !now(l).result; round++) {
      if (opts.until && Date.now() > opts.until) return { ...l, result: null, stuck: 'out of time', manual };
      l = settle(t, l, manual);
      if (now(l).phase !== 'select') { l = playRound(t, l, opts.width ?? 4, manual); continue; }
      let best: { l: Line; v: number; manual: string[] } | null = null;
      for (let i = 0; i < (opts.tries ?? 5); i++) {
        let n = l; const seen: string[] = [];
        for (const h0 of now(l).heroes) {
          if (h0.exhausted) continue;
          let h = h0;
          if (h.discard.length >= 2 && h.hand.length + h.discard.length >= 3 && (h.hand.length < 2 || (h.hand.length <= 3 && random() < .3)) && random() < .6) { n = push(t, n, { type: 'short-rest', hero: h.id }, h.id); h = now(n).heroes.find(x => x.id === h0.id)!; }
          const rest = h.hand.length < 2;
          const a = pick(h.hand), b = pick(h.hand.filter(x => x !== a));
          n = push(t, n, { type: 'plan', plan: rest ? { rest: true } : { cards: [a, b], lead: a }, hero: h.id }, h.id);
          if (now(n).phase !== 'select') break;
        }
        n = playRound(t, n, opts.width ?? 4, seen);
        const s = now(n); const v = value(s, s.result ? () => 0 : field(t, s));
        if (!best || v > best.v) best = { l: n, v, manual: seen };
        if (s.result === 'won') break;
      }
      l = best!.l; manual.push(...best!.manual);
    }
  } catch (error) { const e = error as Error & { line?: Line; next?: Action }; return { ...l, result: now(l).result, stuck: e.message, manual, ...(e.line ? { refused: { line: e.line, next: e.next! } } : {}) }; }
  return { ...l, result: now(l).result, stuck: null, manual };
}

/** One way to play the next round: rests and card pairs at random, then every turn played out. */
function tryRound(t: Table, l: Line, random: () => number, width: number, manual: string[]): Line {
  const pick = <V,>(list: V[]) => list[Math.floor(random() * list.length)];
  let n = l;
  for (const h0 of now(l).heroes) {
    if (h0.exhausted) continue;
    let h = h0;
    if (h.discard.length >= 2 && h.hand.length + h.discard.length >= 3 && (h.hand.length < 2 || (h.hand.length <= 3 && random() < .3)) && random() < .6) { n = push(t, n, { type: 'short-rest', hero: h.id }, h.id); h = now(n).heroes.find(x => x.id === h0.id)!; }
    const a = pick(h.hand), b = pick(h.hand.filter(x => x !== a));
    n = push(t, n, { type: 'plan', plan: h.hand.length < 2 ? { rest: true } : { cards: [a, b], lead: a }, hero: h.id }, h.id);
    if (now(n).phase !== 'select') break;
  }
  return playRound(t, n, width, manual);
}

/**
 * Carries the `keep` most promising games forward together instead of settling for the best round each time, so a strong
 * opening that runs out of cards later can lose to a slower one. At most `each` of them may share a parent.
 */
export function searchplay(t: Table, start: PlayState[], opts: { keep?: number; tries?: number; each?: number; width?: number; random?: () => number; until?: number; maxRounds?: number; onRound?: (round: number, best: PlayState, kept: number) => void } = {}): Outcome {
  const random = opts.random ?? Math.random; const keep = opts.keep ?? 16;
  type Game = { l: Line; v: number; manual: string[] };
  let games: Game[] = [{ l: { history: start, played: [] }, v: 0, manual: [] }]; let last = games[0]; let stuck = '';
  const end = (g: Game, why: string | null): Outcome => ({ ...g.l, result: now(g.l).result, stuck: why, manual: g.manual });
  for (let round = 0; round < (opts.maxRounds ?? 40) && games.length; round++) {
    const next: Game[] = [];
    for (const g of games) {
      const children: Game[] = [];
      for (let i = 0; i < (games.length === 1 ? keep : opts.tries ?? 10); i++) {
        if (opts.until && Date.now() > opts.until) return end(last, 'out of time');
        const manual = [...g.manual]; let l: Line;
        try { l = tryRound(t, g.l, random, opts.width ?? 4, manual); } catch (error) { stuck = (error as Error).message; continue; }
        const s = now(l); const c = { l, v: value(s, s.result ? () => 0 : field(t, s)), manual };
        if (s.result === 'won') return end(c, null);
        last = c;
        if (!s.result) children.push(c);
      }
      next.push(...children.sort((a, b) => b.v - a.v).slice(0, games.length === 1 ? keep : opts.each ?? 3));
    }
    games = next.sort((a, b) => b.v - a.v).slice(0, keep);
    if (games.length) { last = games[0]; opts.onRound?.(now(last.l).round, now(last.l), games.length); }
  }
  return end(last, now(last.l).result ? null : stuck || 'no round could be played');
}
