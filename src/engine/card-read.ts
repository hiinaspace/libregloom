// Reads a monster ability card into what the engine runs: the move and attack to plan, the effects
// that come with them (forced movement, heals, conditions, summons, element bonuses) and the lines
// it leaves to the table. Pure: it knows the card and the group's stats, not the board. Both imports
// (Digital's YAML and Secretariat's data, converted to the same keys) read through here, and so does
// the coverage report (tools/ai-coverage.ts), so what it counts is exactly what the engine runs.
import type { Hex } from '../hex';
import type { MonsterAbility, MonsterCard } from '../play/content';
import type { Extra, MonsterCall } from '../play/monster-state';
import { conditionNames } from '../play/rules';
import { abilityLine, type Stats } from '../play/text';
import type { AreaPattern } from './fixture';

/** One action on a card, as the coverage report counts it. */
export type Item = { kind: string; auto: boolean; line: string; part: 'ability' | 'consume' | 'infuse' };
export type ReadCtx = {
  /** The element is strong or waning on the table, or this group already consumed it this turn. */
  elementReady(element: string): boolean;
  /** Elements the group has consumed already this turn. */
  consumed: string[];
  players: number;
  /** A monster class named by a summon: the class, and whether it is the elite one. */
  resolveClass(id: string): { classId: string; elite: boolean } | null;
};
export type CardParts = { call: MonsterCall | null; manual: string[]; items: Item[] };

/** Keys on an ability that only change how the card is drawn. */
const inert = new Set(['AnimOverload', 'SkipAnim', 'ShowRange', 'ShowPlusX', 'ActiveBonusDuration', '', 'IgnoreMonsterColumnLayout', 'IgnoreMCLAdjustY', 'ShowArea', 'ShowTarget', 'GapBelow', 'AreaEffectSymmetrical', 'AreaEffectLayoutOverride', 'LayoutPriorTo']);
const moveKeys = new Set(['Move', 'MoveIsBase', 'Jump']);
const attackKeys = new Set(['Attack', 'AttackIsBase', 'Range', 'RangeIsBase', 'Target', 'TargetIsBase', 'Conditions', 'Condition', 'Pierce', 'Filter', 'MultiPassAttack', 'Text', 'AreaEffect', 'Push', 'Pull']);
const selfKeys = new Set(['Shield', 'Retaliate', 'RetaliateRange', 'Filter']);
const healKeys = new Set(['Heal', 'Filter']);
const scopeKeys = new Set(['Filter', 'Range', 'RangeIsBase', 'Target', 'TargetIsBase']);
/** Card text that only says whom an attack hits; any other text is a rule the engine does not run. */
const targetsAll = /^(Enemies Adjacent|\$Target_AllAdjacentEnemies\$)$/;
export const positiveConditions = ['strengthen', 'invisible', 'bless', 'ward', 'regenerate', 'safeguard', 'dodge', 'empower'];
const conditionKeys: readonly string[] = [...conditionNames, 'curse', 'bless'];
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const names = (v: unknown): string[] => [v ?? []].flat().map(x => String(x).toLowerCase()).filter(Boolean);
const elementList = ['fire', 'ice', 'air', 'earth', 'light', 'dark'];

/** The Filter of an ability as lowercase words ("enemy" when it names none). */
export const filtersOf = (a: MonsterAbility) => (a.Filter === undefined ? ['enemy'] : names(a.Filter));

/** A condition an ability applies on its own: `{ Strengthen: true }`. */
function conditionOf(a: MonsterAbility): string | null {
  const found = Object.keys(a).filter(k => a[k] === true && conditionKeys.includes(k.toLowerCase()));
  return found.length === 1 ? found[0].toLowerCase() : null;
}

import { parseArea } from './area';
export { parseArea };

/** What kind of action an ability is, for the coverage report's list of what is left by hand. */
export function kindOf(a: MonsterAbility): string {
  const has = (k: string) => a[k] !== undefined;
  const who = () => { const f = filtersOf(a); return f.includes('ally') || f.includes('allies') ? 'ally' : f.includes('self') ? 'self' : 'enemy'; };
  if (has('Move')) return a.Jump === true ? 'jump' : 'move';
  if (has('Attack')) return [has('AreaEffect') ? 'area attack' : 'attack', has('Push') ? 'push' : '', has('Pull') ? 'pull' : '', has('ConditionalOverrides') ? 'conditional' : '', has('SubAbilities') ? 'sub-abilities' : ''].filter(Boolean).join(' + ');
  if (has('Push')) return 'push';
  if (has('Pull')) return 'pull';
  if (has('Heal')) return `heal ${who()}`;
  if (has('Shield')) return `shield ${who()}`;
  if (has('Retaliate')) return `retaliate ${who()}`;
  if (has('Summon') || has('Summons')) return has('StatIsBasedOnX') ? 'summon (stats by scenario)' : 'summon';
  const c = conditionOf(a) ?? (typeof a.Condition === 'string' ? a.Condition.toLowerCase() : null);
  if (c) return `${positiveConditions.includes(c) ? 'positive' : 'negative'} condition on ${who()}`;
  for (const k of ['Teleport', 'ExtraTurn', 'Kill', 'Fear', 'ControlActor', 'Damage', 'Trap', 'Spawn', 'Loot', 'Special']) if (has(k)) return k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  if (has('TriggeredScenarioModifiers')) return 'scenario trigger';
  if (a.TextOnly && has('Text')) return 'text only';
  if (has('Text')) return 'text';
  return `other (${Object.keys(a).filter(k => !inert.has(k)).slice(0, 3).join('+')})`;
}

/** What a consumed element adds. `forcePush` and `forcePull` go to a standalone push the card has, the others to its attack. */
type Bonus = { attack: number; range: number; target: number; push: number; pull: number; pierce: number; conditions: string[]; heal: number; forcePush: number; forcePull: number };
const noBonus = (): Bonus => ({ attack: 0, range: 0, target: 0, push: 0, pull: 0, pierce: 0, conditions: [], heal: 0, forcePush: 0, forcePull: 0 });

/**
 * Reads the group's ability card for one figure at its stats. `ctx` says what the table has (which
 * elements are ready) so that a consume's bonus applies exactly when the rules give it.
 */
export function readParts(card: MonsterCard, st: Stats, flying: boolean, ctx: ReadCtx): CardParts {
  const data = card.data;
  const items: Item[] = [];
  const manual: string[] = [];
  const entries = Object.entries(data?.Abilities ?? {});
  let move: number | null = null; let mode: MonsterCall['mode'] = 'walk';
  let attack: MonsterCall['attack'] = null; let order = ''; let heal = 0;
  const extras: { idx: number; extra: Extra; when: 'any' }[] = [];
  const maIdx: number[] = [];
  const consumed: string[] = [];
  const lines: string[] = [];
  const line = (name: string, a: MonsterAbility) => abilityLine(name, a, st, null);

  // The effects of one standalone ability, or null when the engine does not run it.
  const standalone = (a: MonsterAbility, keys: string[]): Extra | null => {
    const filters = filtersOf(a);
    const range = num(a.Range) ?? 0; const target = num(a.Target);
    const allies = filters.includes('ally') || filters.includes('allies'); const self = filters.includes('self');
    const text = typeof a.Text === 'string' ? a.Text : '';
    const scoped = keys.every(k => scopeKeys.has(k) || k === 'Text' || k === 'Heal' || k === 'Push' || k === 'Pull' || k === 'Shield' || k === 'Retaliate' || conditionKeys.includes(k.toLowerCase()));
    if (!scoped || a.TextOnly === true) return null;
    // Forced movement on its own: every enemy within reach (Range 1: those adjacent).
    const how = num(a.Push) !== undefined ? 'push' : num(a.Pull) !== undefined ? 'pull' : null;
    if (how && filters.length === 1 && filters[0] === 'enemy' && (target === -1) && range >= 1 && (text === '' || targetsAll.test(text)) && !conditionOf(a) && a.Condition === undefined && keys.filter(k => !scopeKeys.has(k) && k !== 'Text').length === 1) {
      return { kind: 'force', how, amount: num(a[how === 'push' ? 'Push' : 'Pull'])!, range };
    }
    if (how) return null;
    const amount = num(a.Heal);
    if (amount !== undefined && allies && range >= 1 && (target === undefined || target === -1 || target === 1) && text === '' && keys.every(k => scopeKeys.has(k) || k === 'Heal')) {
      return { kind: 'heal', amount, range, all: target === -1, self };
    }
    if ((num(a.Shield) !== undefined || num(a.Retaliate) !== undefined) && allies && range >= 1 && target === -1 && text === '' && keys.every(k => scopeKeys.has(k) || k === 'Shield' || k === 'Retaliate')) {
      return { kind: 'defence', shield: num(a.Shield) ?? 0, retaliate: num(a.Retaliate) ?? 0, range, self };
    }
    const condition = conditionOf(a);
    if (condition && keys.filter(k => !scopeKeys.has(k) && conditionKeys.includes(k.toLowerCase())).length === 1 && (text === '' || targetsAll.test(text)) && keys.every(k => scopeKeys.has(k) || conditionKeys.includes(k.toLowerCase()) || k === 'Text')) {
      const positive = positiveConditions.includes(condition);
      if (filters.length === 1 && filters[0] === 'self' && range === 0) return { kind: 'condition', condition, who: 'self', range: 0, all: true, self: true };
      if (positive && allies && range >= 1 && (target === -1 || target === 1 || target === undefined)) return { kind: 'condition', condition, who: 'allies', range, all: target === -1, self };
      if (!positive && filters.length === 1 && filters[0] === 'enemy' && range >= 1 && target === -1) return { kind: 'condition', condition, who: 'enemies', range, all: true, self: false };
    }
    return null;
  };

  const summonOf = (a: MonsterAbility, keys: string[]): Extra | null => {
    if (!keys.every(k => ['Summon', 'Summons', 'SummonTypes', 'Target', 'TargetIsBase'].includes(k))) return null;
    if ((num(a.Target) ?? 1) !== 1) return null;
    const at = Math.max(0, ctx.players - (Array.isArray(a.SummonTypes) ? 2 : 1));
    let id: string | null = null; let elite = false;
    if (typeof a.Summon === 'string') id = a.Summon;
    else if (Array.isArray(a.Summons)) id = String(a.Summons[Math.min(at, a.Summons.length - 1)] ?? '');
    if (!id) return null;
    if (Array.isArray(a.SummonTypes)) {
      const t = a.SummonTypes[Math.min(at, a.SummonTypes.length - 1)];
      if (t !== 'normal' && t !== 'elite') return null;
      elite = t === 'elite';
    }
    const r = ctx.resolveClass(id);
    return r ? { kind: 'summon', classId: r.classId, elite: elite || r.elite } : null;
  };

  /** Reads one ability of the card; returns what kind it was and whether the engine runs it. */
  const read = (name: string, a: MonsterAbility, idx: number, inConsume: boolean): { kind: string; auto: boolean } => {
    const keys = Object.keys(a).filter(k => !inert.has(k));
    const kind = kindOf(a);
    const fail = () => { lines.push(line(name, a)); return { kind, auto: false }; };
    if (a.TextOnly || (typeof a.MultiPassAttack === 'boolean' && a.MultiPassAttack) || a.ConditionalOverrides !== undefined || a.SubAbilities !== undefined || a.Targeting !== undefined) return fail();
    if (num(a.Move) !== undefined) {
      if (keys.some(k => !moveKeys.has(k)) || move !== null) return fail();
      move = Math.max(0, a.MoveIsBase ? num(a.Move)! : st.move + num(a.Move)!);
      if (a.Jump === true) mode = 'jump';
      order += 'M'; maIdx.push(idx);
      return { kind, auto: true };
    }
    if (num(a.Attack) !== undefined) {
      const filter = a.Filter ?? 'Enemy';
      const adjacentText = typeof a.Text === 'string' && targetsAll.test(a.Text);
      const known = [...names(a.Conditions), ...names(a.Condition)];
      if (keys.some(k => !attackKeys.has(k)) || filter !== 'Enemy' || attack || (a.Text !== undefined && !adjacentText) || known.some(c => c !== 'curse' && !(conditionNames as readonly string[]).includes(c))) return fail();
      const value = Math.max(0, a.AttackIsBase ? num(a.Attack)! : st.attack + num(a.Attack)!);
      const delta = num(a.Range);
      let range = a.RangeIsBase ? delta ?? 0 : delta === undefined ? st.range : st.range > 0 ? st.range + delta : 0;
      if (range <= 1) range = 0;
      let targets: number | 'all' = Math.max(1, st.target);
      const t = num(a.Target);
      if (t !== undefined) targets = t < 0 ? 'all' : Math.max(1, t);
      if (adjacentText) { if (range) return fail(); targets = 'all'; }
      const conditions = [...new Set([...names(st.conditions), ...known.filter(c => c !== 'curse')])];
      if (conditions.some(c => !(conditionNames as readonly string[]).includes(c))) return fail();
      let aoe: AreaPattern | undefined;
      if (a.AreaEffect !== undefined) {
        const parsed = parseArea(a.AreaEffect);
        // A pattern with the attacker's hex is centred on the attacker, whatever range the monster has; one without is placed within range.
        if (parsed?.melee) range = 0;
        if (!parsed || t !== undefined || adjacentText || (!parsed.melee && range === 0)) return fail();
        aoe = { hexes: parsed.hexes, melee: parsed.melee };
        targets = 1;
      }
      const push = num(a.Push) ?? 0; const pull = num(a.Pull) ?? 0;
      attack = {
        value, range, targets, pierce: st.pierce + (num(a.Pierce) ?? 0), conditions, curse: known.includes('curse') || names(st.conditions).includes('curse'),
        ...(aoe ? { aoe } : {}), ...(push ? { push } : {}), ...(pull ? { pull } : {}),
      };
      order += 'A'; maIdx.push(idx);
      return { kind, auto: true };
    }
    if (num(a.Heal) !== undefined && a.Filter === 'Self' && keys.every(k => healKeys.has(k)) && !heal) { heal = num(a.Heal)!; return { kind, auto: true }; }
    if ((a.Shield !== undefined || a.Retaliate !== undefined) && a.Filter === 'Self' && keys.every(k => selfKeys.has(k)) && [a.Shield, a.Retaliate].every(v => v === undefined || typeof v === 'number')) {
      // Applied by the turn's start (monsterCardDeltas).
      return { kind, auto: true };
    }
    if (a.Summon !== undefined || a.Summons !== undefined) {
      const e = summonOf(a, keys);
      if (!e) return fail();
      extras.push({ idx, extra: e, when: 'any' });
      return { kind, auto: true };
    }
    const e = standalone(a, keys);
    if (e) { extras.push({ idx, extra: e, when: 'any' }); return { kind, auto: true }; }
    void inConsume;
    return fail();
  };

  entries.forEach(([name, a], i) => {
    const r = read(name, a, i, false);
    items.push({ kind: r.kind, auto: r.auto, line: '', part: 'ability' });
  });

  // ---- consumes: a bonus to the card's own actions, or an ability that only an element allows ----
  const bonus = noBonus();
  const lateExtras: Extra[] = [];
  for (const [, c] of Object.entries(data?.Consumes ?? {})) {
    const els = [c.Elements ?? ''].flat().map(e => String(e).toLowerCase());
    const label = `Consume ${els.join(', ')}`;
    const element = els.length === 1 && elementList.includes(els[0]) ? els[0] : null;
    const mine = noBonus(); const inner: Extra[] = []; let ok = Boolean(element); let any = false;
    const overrides = (c as { AbilityOverrides?: Record<string, Record<string, unknown>> }).AbilityOverrides;
    for (const [n, o] of Object.entries(overrides ?? {})) {
      any = true;
      const parent = typeof o.ParentName === 'string' ? data?.Abilities?.[o.ParentName] : undefined;
      const known = ['ParentName', 'Strength', 'Range', 'Target', 'Conditions', 'Condition', 'AnimOverload'];
      if (!parent || Object.keys(o).some(k => !known.includes(k)) || (o.Target !== undefined && o.Strength !== undefined)) { ok = false; lines.push(`${label}: ${n}`); continue; }
      const strength = num(o.Strength) ?? 0;
      if (parent.Attack !== undefined) mine.attack += strength;
      else if (parent.Push !== undefined) mine.forcePush += strength;
      else if (parent.Pull !== undefined) mine.forcePull += strength;
      else if (strength) ok = false;
      mine.range += num(o.Range) ?? 0; mine.target += num(o.Target) ?? 0;
      mine.conditions.push(...names(o.Conditions), ...names(o.Condition));
    }
    for (const [n, a] of Object.entries(c.Abilities ?? {})) {
      any = true;
      const keys = Object.keys(a).filter(k => !inert.has(k) && k !== 'Add');
      if (a.Add === true && keys.length === 1 && num(a[keys[0]]) !== undefined && ['Attack', 'Range', 'Target', 'Push', 'Pull', 'Pierce'].includes(keys[0])) {
        const k = keys[0].toLowerCase() as 'attack' | 'range' | 'target' | 'push' | 'pull' | 'pierce';
        mine[k] += num(a[keys[0]])!;
      } else if (!a.Add && typeof a.Heal === 'number' && a.Filter === 'Self' && keys.every(k => healKeys.has(k))) mine.heal += a.Heal;
      else if (!a.Add && conditionOf(a) && !positiveConditions.includes(conditionOf(a)!) && keys.filter(k => !scopeKeys.has(k) && k !== 'Text' && !conditionKeys.includes(k.toLowerCase())).length === 0 && (a.Text === undefined || targetsAll.test(String(a.Text)) || /^Enemies Range/.test(String(a.Text)))) mine.conditions.push(conditionOf(a)!);
      else {
        // An ability only the element gives: the same kinds a card shows on its own.
        const before = lines.length; const start = extras.length;
        if (num(a.Move) !== undefined || num(a.Attack) !== undefined) { ok = false; lines.push(line(n, a)); continue; }
        const r = read(n, a, 1e6, true);
        if (!r.auto) { ok = false; if (lines.length === before) lines.push(line(n, a)); }
        else { const added = extras.splice(start); inner.push(...added.map(x => x.extra)); }
      }
    }
    if (!any) ok = false;
    const good = ok && element !== null;
    items.push({ kind: `consume ${els.join('/')}`, auto: good, line: label, part: 'consume' });
    if (!good) { if (!lines.some(l => l.startsWith(label))) lines.push(`${label}: ${[...Object.values(c.Abilities ?? {}), ...Object.values(overrides ?? {})].map(a => abilityLine('', a as MonsterAbility, st, null)).join('; ') || 'see the card'}`); continue; }
    if (ctx.elementReady(element!)) {
      if (!ctx.consumed.includes(element!) && !consumed.includes(element!)) consumed.push(element!);
      for (const k of ['attack', 'range', 'target', 'push', 'pull', 'pierce', 'heal', 'forcePush', 'forcePull'] as const) bonus[k] += mine[k];
      bonus.conditions.push(...mine.conditions);
      lateExtras.push(...inner);
    }
  }

  // ---- put it together ----
  // Consume bonuses add to the card's attack (Attack +2, Range +1, a second target, push, pull, a condition) or to its standalone push.
  const forceExtra = (how: 'push' | 'pull') => extras.map(x => x.extra).find((x): x is Extra & { kind: 'force' } => x.kind === 'force' && x.how === how);
  for (const how of ['push', 'pull'] as const) {
    const generic = how === 'push' ? bonus.push : bonus.pull; const specific = how === 'push' ? bonus.forcePush : bonus.forcePull;
    const force = forceExtra(how);
    if (specific) { if (force) force.amount += specific; else { lines.push(`A consumed element adds ${how} to an ability the engine does not run.`); } }
    if (generic) {
      const a = attack as MonsterCall['attack'];
      if (a && (a[how] || !force)) a[how] = (a[how] ?? 0) + generic;
      else if (force) force.amount += generic;
      else lines.push(`A consumed element adds ${how}, and the card has nothing to push.`);
    }
  }
  if (bonus.attack || bonus.range || bonus.target || bonus.pierce || bonus.conditions.length) {
    const a = attack as MonsterCall['attack'];
    if (!a) lines.push('A consumed element changes an attack the card does not have.');
    else {
      a.value = Math.max(0, a.value + bonus.attack);
      if (bonus.range) { a.range = Math.max(0, (a.range || 1) + bonus.range); if (a.range === 1) a.range = 0; }
      if (bonus.target && a.targets !== 'all') a.targets += bonus.target;
      a.pierce += bonus.pierce;
      a.conditions = [...new Set([...a.conditions, ...bonus.conditions.filter(c => (conditionNames as readonly string[]).includes(c))])];
      if (bonus.conditions.includes('curse')) a.curse = true;
    }
  }
  if (bonus.heal) heal += bonus.heal;

  // Effects between the card's move and attack, or placed where card order matters in ways the engine cannot keep, go by hand.
  const lo = Math.min(...maIdx); const hi = Math.max(...maIdx);
  const ordered: { before: Extra[]; after: Extra[] } = { before: [], after: [] };
  for (const { idx, extra } of extras) {
    if (maIdx.length && idx > lo && idx < hi) { lines.push(`The order of ${extra.kind} between the card's move and attack`); continue; }
    (maIdx.length && idx > hi ? ordered.after : ordered.before).push(extra);
  }
  ordered.after.push(...lateExtras);
  if (order === 'AM') lines.push('The card attacks before it moves.');
  const items2 = items;
  if (data?.Infuse) {
    const els = [data.Infuse].flat().map(e => String(e).toLowerCase());
    items2.push({ kind: `infuse ${els.join('/')}`, auto: els.every(e => elementList.includes(e)), line: `Infuse ${els.join(', ')}`, part: 'infuse' });
    if (!els.every(e => elementList.includes(e))) lines.push(`Infuse ${els.join(', ')}`);
  }
  if (lines.length) { manual.push(...lines); return { call: null, manual, items: items2.map(x => ({ ...x })) }; }
  const atk = attack as MonsterCall['attack'];
  const text = [
    heal ? `Heal ${heal}` : '',
    move ? `Move ${move}${mode === 'walk' ? '' : ` (${mode})`}` : '',
    atk ? `Attack ${atk.value}${atk.range ? `, range ${atk.range}` : ''}${atk.targets !== 1 ? `, target ${atk.targets}` : ''}${atk.aoe ? ', area' : ''}${atk.pierce ? `, pierce ${atk.pierce}` : ''}${atk.conditions.length ? `, ${atk.conditions.join(' ')}` : ''}${atk.curse ? ', curse' : ''}${atk.push ? `, push ${atk.push}` : ''}${atk.pull ? `, pull ${atk.pull}` : ''}` : '',
    ...[...ordered.before, ...ordered.after].map(describe),
  ].filter(Boolean).join(', ');
  return {
    call: {
      move: move ?? 0, ...(heal ? { heal } : {}), mode, flying, attack: atk, text,
      ...(ordered.before.length || ordered.after.length ? { extras: ordered } : {}), ...(consumed.length ? { consume: consumed } : {}),
    },
    manual: [], items: items2,
  };
}

/** A short phrase for the log. */
export function describe(e: Extra): string {
  switch (e.kind) {
    case 'force': return `${e.how} ${e.amount}${e.range ? ` within ${e.range}` : ''}`;
    case 'heal': return `heal ${e.amount} ally within ${e.range}`;
    case 'condition': return `${e.condition} ${e.who === 'self' ? 'self' : `${e.who} within ${e.range}`}`;
    case 'defence': return `${[e.shield ? `shield ${e.shield}` : '', e.retaliate ? `retaliate ${e.retaliate}` : ''].filter(Boolean).join(' ')} allies within ${e.range}`;
    case 'summon': return `summon ${e.elite ? 'elite ' : ''}${e.classId}`;
  }
}
