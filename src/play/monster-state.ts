// What a table remembers while the engine runs a monster group's turn, and the
// choices it leaves to the players. Types and pure helpers only: the reducer
// (src/play/rules.ts) and the driver (src/engine/monster-turn.ts) both read it.
import { hexKey, type Hex } from '../hex';
import type { MonsterPlan, PlanOption } from '../engine/monster-ai';
import type { AreaPattern } from '../engine/fixture';

/** How a table runs monster turns: all at once, one figure per click, or not at all (by hand). */
export type MonsterMode = 'run' | 'step' | 'off';

/** The ability card as the figure acts on it: the numbers the plan and the attacks use. */
export type MonsterCall = {
  move: number;
  /** Heal on the figure itself, played before it moves (Heal with Filter Self). */
  heal?: number;
  mode: 'walk' | 'jump' | 'fly' | 'teleport';
  flying: boolean;
  attack: {
    value: number; range: number; targets: number | 'all'; pierce: number; conditions: string[]; curse: boolean;
    /** An area attack's pattern. */ aoe?: AreaPattern;
    /** Forced movement on each target the attack hits (the card's own plus any consumed element's), after the hit. */ push?: number; pull?: number;
  } | null;
  /** What else the card does, in card order: before the figure moves and attacks, and after. */
  extras?: { before: Extra[]; after: Extra[] };
  /** Elements to consume when this figure starts the group's turn (they are strong or waning). */
  consume?: string[];
  /** A short line for the log: "Move 3, Attack 2 range 3". */
  text: string;
};

/**
 * A card effect the engine runs besides the move and attack. Who it reaches follows the rules:
 * a heal goes to the ally missing the most hit points, a positive condition to the closest ally
 * without it, forced movement to the farthest legal end hex; ties are the players' choice.
 */
export type Extra =
  /** Push or pull. `target` names one figure (the target of the attack just made); without it, every enemy within `range` that the figure can see. */
  | { kind: 'force'; how: 'push' | 'pull'; amount: number; range?: number; target?: string; /** Enemies already moved by this effect. */ done?: string[] }
  /** Heal: self and allies within range (`self` false: allies only). `all`: every one in range, otherwise one. */
  | { kind: 'heal'; amount: number; range: number; all: boolean; self: boolean }
  /** A condition on the figure itself, its allies within range, or enemies within range. */
  | { kind: 'condition'; condition: string; who: 'self' | 'allies' | 'enemies'; range: number; all: boolean; self: boolean }
  /** Shield and retaliate for allies within range (and the figure itself when `self`). */
  | { kind: 'defence'; shield: number; retaliate: number; range: number; self: boolean }
  /** Summon a monster of a class next to the figure. */
  | { kind: 'summon'; classId: string; elite: boolean };

/** What an extra comes to on the board right now, worked out by the driver; the table applies it, or asks the players when the rules leave a tie. */
export type Direct =
  | { do: 'heal'; amount: number; targets: string[] }
  | { do: 'condition'; condition: string; targets: string[] }
  | { do: 'defence'; shield: number; retaliate: number; targets: string[] }
  | { do: 'force'; how: 'push' | 'pull'; amount: number; target: string; path: Hex[] }
  | { do: 'summon'; classId: string; elite: boolean; hex: Hex }
  | { do: 'skip'; why: string };
export type Outcome = Direct | { do: 'pick'; what: string; options: (PendingOption & { then: Direct })[] };

/** One group's turn in progress. Nothing here exists on a table that runs its monsters by hand. */
export interface MonsterTurn {
  classId: string;
  round: number;
  /** Figures that have finished acting. */
  done: string[];
  /** The figure acting now, its card numbers and the plan the rules allow. */
  figure?: string;
  call?: MonsterCall;
  plan?: MonsterPlan;
  /** Indexes into plan.options still possible after the players' picks. */
  candidates?: number[];
  focusPick?: string;
  moved?: boolean;
  healed?: boolean;
  attacked?: string[];
  /** Set when the card has effects the engine does not run: the lines to resolve by hand. The turn then waits for the players. */
  manual?: string[];
  /** Card effects still to run for the acting figure (before it moves, after a hit, after it is done), and whether the after-effects are queued. */
  queue?: Extra[];
  afterQueued?: boolean;
  /** Set while effects that change the board (a push, a summon) run before the figure moves: the plan is made again afterwards, and no plan choice is asked before. */
  replan?: boolean;
  /** A tie in a card effect, waiting for the players: each option carries what it would do. */
  choice?: { what: string; extra: string; options: (PendingOption & { then: Direct })[] };
  /** Elements this group consumed at the start of its turn, which every figure of the group benefits from. */
  consumed?: string[];
  /** Whether any figure of the group has performed an ability (the group's elements are infused only then). */
  acted?: boolean;
}

export type MonsterStep =
  | { kind: 'plan'; figure: string; plan: MonsterPlan; call: MonsterCall }
  | { kind: 'pick'; choice: 'focus' | 'destination' | 'targets' | 'effect'; value: string }
  | { kind: 'heal' }
  /** Runs the next card effect in the figure's queue as the driver worked it out. */
  | { kind: 'extra'; outcome: Outcome }
  | { kind: 'move' }
  | { kind: 'attack'; target: string }
  | { kind: 'manual'; lines: string[] }
  | { kind: 'resume' };

export type PendingOption = { value: string; label: string; hex?: Hex; ids?: string[] };
export type Pending = { kind: 'focus' | 'destination' | 'targets' | 'effect'; figure: string; options: PendingOption[]; /** What an effect pick decides ("the ally to heal"). */ what?: string };

const attackKey = (o: PlanOption) => [...o.attacks].sort().join(',');
export const destinationKey = (o: PlanOption) => hexKey(o.destination);

/** The options the players' picks have left open. */
export function remaining(mt: MonsterTurn): PlanOption[] {
  return (mt.candidates ?? []).map(i => mt.plan!.options[i]);
}

/** The one plan the turn will run, once nothing is left to choose. */
export function chosenOption(mt: MonsterTurn): PlanOption | null {
  if (!mt.plan || mt.replan || pendingOf(mt, id => id)) return null;
  return remaining(mt)[0] ?? null;
}

/**
 * What the players must choose before the figure can act: first a tied focus,
 * then (of the plans still possible) a destination, then the targets.
 */
export function pendingOf(mt: MonsterTurn | undefined, name: (id: string) => string): Pending | null {
  if (!mt?.figure || !mt.plan) return null;
  if (mt.choice) return { kind: 'effect', figure: mt.figure, what: mt.choice.what, options: mt.choice.options.map(({ then: _then, ...o }) => o) };
  // A figure whose card moves the board first (a push, a summon) is planned again afterwards: no plan choice until then.
  if (mt.replan) return null;
  const { plan } = mt;
  if (plan.focus?.tie && !mt.focusPick) {
    return { kind: 'focus', figure: mt.figure, options: plan.focus.ids.map(id => ({ value: id, label: name(id), ids: [id] })) };
  }
  const options = remaining(mt);
  const destinations = new Map<string, PlanOption>();
  for (const o of options) if (!destinations.has(destinationKey(o))) destinations.set(destinationKey(o), o);
  if (destinations.size > 1) {
    return { kind: 'destination', figure: mt.figure, options: [...destinations.entries()].map(([value, o]) => ({
      value, hex: o.destination, ids: o.attacks,
      label: `(${o.destination.q}, ${o.destination.r})${o.attacks.length ? `, attacks ${o.attacks.map(name).join(' and ')}` : o.heading.length ? ', moves closer' : ''}`,
    })) };
  }
  if (options.length > 1) {
    return { kind: 'targets', figure: mt.figure, options: options.map(o => ({ value: attackKey(o), label: o.attacks.length ? `attacks ${o.attacks.map(name).join(' and ')}` : 'no attack', ids: o.attacks })) };
  }
  return null;
}

/** The candidates left after a pick, or null when the pick is not one of the open options. */
export function narrow(mt: MonsterTurn, choice: Pending['kind'], value: string): { candidates: number[]; focusPick?: string } | null {
  if (choice === 'effect') return null;
  const plan = mt.plan!;
  const all = mt.candidates ?? [];
  if (choice === 'focus') {
    const candidates = all.filter(i => plan.options[i].focus.includes(value));
    return plan.focus?.ids.includes(value) && candidates.length ? { candidates, focusPick: value } : null;
  }
  const key = choice === 'destination' ? destinationKey : attackKey;
  const candidates = all.filter(i => key(plan.options[i]) === value);
  return candidates.length ? { candidates } : null;
}
