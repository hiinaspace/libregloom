// The monster driver: given a table that is on a monster group's turn, the next
// command the engine would play for it, or null when it must wait (for the
// players' pick, a hand-resolved card, a rollback hold, or a click in step mode).
// Pure and headless. The host's browser calls it after every command and submits
// what it returns; tests and the sim CLI do the same. Replaying a journal never
// calls it, so the commands it produced are all a replay needs.
//
// Rules followed (Gloomhaven rulebook, "Monster Turns"; Frosthaven p. 41-43):
// a group acts at its card's initiative, elites first and then by number; each
// figure moves and attacks as its focus and the card say, with the focus,
// destination and targets chosen by src/engine/monster-ai.ts. What the rules
// leave open stays a choice for the players (src/play/monster-state.ts).
import type { Content } from '../play/content';
import { conditionNames, type Action, type Figure, type PlayState, type Rules } from '../play/rules';
import { chosenOption, pendingOf, remaining, type MonsterCall } from '../play/monster-state';
import { readParts, type ReadCtx } from './card-read';
import { planExtra } from './monster-extras';
import { boardOf } from './geometry';
import type { AiRuleSetId, MonsterAction } from './fixture';
import { planMonster, sceneFromBoard } from './monster-ai';

/** The rule set the monster AI follows on this table: Digital and first-edition imports use the Gloomhaven flags, Jaws of the Lion its own. */
export function aiRulesFor(content: Content): AiRuleSetId {
  switch (content.ruleset) {
    case 'jotl': return 'jotl';
    case 'gh2e': return 'gh2e';
    case 'fh': case 'cs': case 'fc': case 'toa': return 'fh';
    default: return /jotl/i.test(content.scenario.id) ? 'jotl' : 'gh';
  }
}

const names = (v: unknown): string[] => [v ?? []].flat().map(x => String(x).toLowerCase()).filter(Boolean);

export type CardRead = { call: MonsterCall; manual: null } | { call: null; manual: string[] };

/** What a card read needs from the table: which elements are ready, how many play, and which class a summon names. */
export function readContext(content: Content, s: PlayState): ReadCtx {
  const mt = s.monsterTurn;
  const consumed = mt?.round === s.round ? mt.consumed ?? [] : [];
  return {
    elementReady: el => ((s.elements as Record<string, number>)[el] ?? 0) > 0 || consumed.includes(el),
    consumed, players: s.players,
    resolveClass: id => {
      if (!content.monsters.has(id)) return null;
      const base = [...content.monsters.values()].find(m => m.eliteId === id);
      return base ? { classId: base.id, elite: true } : { classId: id, elite: false };
    },
  };
}

/**
 * Reads the group's ability card for one figure: the move and attack to plan, the effects that go
 * with them, or the lines the engine does not run (src/engine/card-read.ts). Shield and retaliate
 * on the figure itself are already applied when the turn starts, so they count as covered.
 */
export function readCard(content: Content, rules: Rules, s: PlayState, f: Figure): CardRead {
  const st = rules.figureStats(s, f);
  if (!st) return { call: null, manual: ['This figure has no monster stats.'] };
  const text = (move: number, mode: string, attack: MonsterCall['attack']) => [
    move ? `Move ${move}${mode === 'walk' ? '' : ` (${mode})`}` : '',
    attack ? `Attack ${attack.value}${attack.range ? `, range ${attack.range}` : ''}${attack.targets !== 1 ? `, target ${attack.targets}` : ''}${attack.pierce ? `, pierce ${attack.pierce}` : ''}${attack.conditions.length ? `, ${attack.conditions.join(' ')}` : ''}${attack.curse ? ', curse' : ''}` : '',
  ].filter(Boolean).join(', ');
  const flying = Boolean(f.flying || st.flying);
  const stat = (): MonsterCall['attack'] => (st.attack > 0 ? { value: st.attack, range: st.range > 1 ? st.range : 0, targets: Math.max(1, st.target), pierce: st.pierce, conditions: names(st.conditions).filter(c => conditionNames.includes(c as never)), curse: false } : null);
  const card = content.monsterCards.get(s.monsterDecks[f.classId]?.current ?? -1);
  // Fixture monsters without an ability card move and attack with their printed stats.
  if (content.fixture && !card?.data) {
    // A fixture's AI case names the action its figure acts on (area attacks, several targets, a jump).
    const ai = content.fixture.ai;
    if (ai && ai.figure === f.id) {
      const a = ai.action;
      const attack: MonsterCall['attack'] = a.attack === undefined ? null
        : { value: a.attack, range: a.range ?? 0, targets: a.targets ?? 1, pierce: 0, conditions: [], curse: false, ...(a.aoe ? { aoe: a.aoe } : {}) };
      const mode = a.mode ?? 'walk';
      return { call: { move: a.move ?? 0, mode, flying: Boolean(a.flying || flying), attack, text: text(a.move ?? 0, mode, attack) }, manual: null };
    }
    const attack = stat();
    return { call: { move: st.move, mode: 'walk', flying, attack, text: text(st.move, 'walk', attack) }, manual: null };
  }
  if (!card?.data) return { call: null, manual: ['The ability card has no data to read.'] };
  const parts = readParts(card, st, flying, readContext(content, s));
  return parts.call ? { call: parts.call, manual: null } : { call: null, manual: parts.manual };
}

/**
 * The next command the engine plays for the monster group whose turn it is.
 * `force` is a click on Next: it acts even in step mode or on hold.
 */
export function nextMonsterAction(content: Content, rules: Rules, s: PlayState, opts: { force?: boolean } = {}): Action | null {
  if (s.result || s.phase !== 'turns') return null;
  const mode = s.monsterMode ?? 'off';
  const entry = s.order[s.turn];
  if (mode === 'off' || entry?.kind !== 'monster') return null;
  const mt = s.monsterTurn?.classId === entry.classId && s.monsterTurn.round === s.round ? s.monsterTurn : undefined;
  if (mt?.manual) return null;
  if (s.monsterHold && !opts.force) return null;
  const name = (id: string) => s.figures.find(f => f.id === id)?.name ?? id;
  if (mt && pendingOf(mt, name)) return null;
  try {
    if (mt?.figure) {
      // A tie in the plan waits for the players; so does one in a card effect (pendingOf above).
      if (!mt.replan && !chosenOption(mt)) return null;
      if (mt.call?.heal && !mt.healed) return { type: 'monster', step: { kind: 'heal' } };
      if (mt.queue?.length) return { type: 'monster', step: { kind: 'extra', outcome: planExtra(content, aiRulesFor(content), s, mt.figure, mt.queue[0]) } };
      if (mt.replan) {
        // Effects that moved figures are done: plan the move and attack on the board as it is now.
        const f = s.figures.find(x => x.id === mt.figure)!;
        const read = readCard(content, rules, s, f);
        if (!read.call) return { type: 'monster', step: { kind: 'manual', lines: read.manual } };
        return { type: 'monster', step: { kind: 'plan', figure: f.id, plan: planFor(content, s, f, read.call), call: read.call } };
      }
      const one = chosenOption(mt)!;
      if (!mt.moved && one.path.length > 1) return { type: 'monster', step: { kind: 'move' } };
      const todo = one.attacks.filter(id => !(mt.attacked ?? []).includes(id) && s.figures.find(f => f.id === id)?.alive);
      const first = mt.focusPick ?? one.focus[0];
      todo.sort((a, b) => Number(b === first) - Number(a === first));
      return todo.length ? { type: 'monster', step: { kind: 'attack', target: todo[0] } } : null;
    }
    // Elites first, then by number (rulebook: "Monster Turns").
    const group = s.figures.filter(f => f.alive && f.kind === 'monster' && f.classId === entry.classId && s.revealed.includes(f.room) && !(mt?.done ?? []).includes(f.id))
      .sort((a, b) => Number(b.elite) - Number(a.elite) || a.standee - b.standee);
    if (!group.length) return { type: 'end-turn' };
    if (mode === 'step' && !opts.force) return null;
    const f = group[0];
    const read = readCard(content, rules, s, f);
    if (!read.call) return { type: 'monster', step: { kind: 'manual', lines: read.manual } };
    const call = { ...read.call };
    const plan = planFor(content, s, f, call);
    // The group's elements are consumed when its first figure that has something to do begins.
    if (call.consume && !plan.options.some(o => o.path.length > 1 || o.attacks.length) && !call.extras && !call.heal) delete call.consume;
    return { type: 'monster', step: { kind: 'plan', figure: f.id, plan, call } };
  } catch (error) {
    // Never skip a turn silently: fall back to the table's hands.
    return { type: 'monster', step: { kind: 'manual', lines: [`The engine could not plan this turn (${(error as Error).message}).`] } };
  }
}

/** The plan the rules allow for one figure on the board as it stands, from the card's move and attack. */
function planFor(content: Content, s: PlayState, f: Figure, call: MonsterCall) {
  const action: MonsterAction = {
    move: call.move, mode: call.mode, ...(call.flying ? { flying: true } : {}),
    ...(call.attack ? { attack: call.attack.value, ...(call.attack.range ? { range: call.attack.range } : {}), targets: call.attack.targets, ...(call.attack.aoe ? { aoe: call.attack.aoe } : {}) } : {}),
  };
  return planMonster(sceneFromBoard(boardOf(content, s), f.id), f.id, action, aiRulesFor(content), f.conditions);
}

/** Plays monster steps until the engine must wait; `commit` applies each command to the caller's table. Returns what it played. */
export function runMonsters(content: Content, rules: Rules, state: () => PlayState, commit: (action: Action) => void, opts: { force?: boolean; limit?: number } = {}): Action[] {
  const played: Action[] = [];
  for (let i = 0; i < (opts.limit ?? 200); i++) {
    const next = nextMonsterAction(content, rules, state(), i === 0 ? opts : {});
    if (!next) break;
    commit(next);
    played.push(next);
  }
  return played;
}

export { remaining };
