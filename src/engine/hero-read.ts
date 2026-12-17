// Reads a character card half into what the engine runs: the actions in card order (move, attack,
// push, pull, heal, shield, retaliate, conditions, summon, loot), the elements it consumes and
// infuses, its XP and whether it is lost or stays in play. Pure: it knows the card, not the board.
// Digital's ability YAML and Secretariat's action tree are two readings of the same thing, and both
// land in the same `HalfRead`, so the table, the tests and the coverage report (tools/hero-coverage.ts)
// all count exactly what the engine runs. Whatever is not structured enough becomes a `manual` action:
// the table asks the players to resolve it by hand, it is never skipped silently.
import type { Hex } from '../hex';
import type { CardHalf } from '../import/digital';
import type { GAction } from '../import/ghs';
import type { AreaPattern, HalfAction } from './fixture';
import { parseArea } from './area';

export type HeroAct =
  | { kind: 'move'; value: number; mode: 'walk' | 'jump' | 'fly' | 'teleport' }
  | {
    kind: 'attack'; value: number; range: number; targets: number | 'all'; pierce: number; conditions: string[]; curse: boolean;
    push: number; pull: number; area?: AreaPattern;
    /** `moved`: every enemy the move passed; `path`: every enemy on the way to the target; `adjacent`: melee, whatever the card says. */
    trail?: 'moved' | 'path';
    /** XP for each enemy attacked. */ xpEach: number;
    /** Positive conditions the attacker gains with the attack. */ self: string[];
    /** A melee attack hits adjacent enemies only. */ melee: boolean;
  }
  | { kind: 'force'; how: 'push' | 'pull'; amount: number; range: number; targets: number | 'all' }
  | { kind: 'heal'; value: number; range: number; targets: number | 'all'; self: boolean; ally: boolean }
  | { kind: 'defence'; shield: number; retaliate: number; range: number; targets: number | 'all'; self: boolean; ally: boolean }
  | { kind: 'condition'; condition: string; range: number; targets: number | 'all'; self: boolean; ally: boolean; enemy: boolean }
  | { kind: 'summon'; name: string; key: string; /** A hand-made fixture's summon: its HP, since no import defines it. */ hp?: number; look?: string; stats?: { move: number; attack: number; range: number } }
  | { kind: 'loot'; range: number }
  | { kind: 'manual'; what: string; text: string };

export type Bonus = { attack: number; range: number; target: number; move: number; heal: number; shield: number; pierce: number; push: number; pull: number; conditions: string[]; xp: number };
export const noBonus = (): Bonus => ({ attack: 0, range: 0, target: 0, move: 0, heal: 0, shield: 0, pierce: 0, push: 0, pull: 0, conditions: [], xp: 0 });
/** An element a half may consume for more: `elements` lists the ones that pay for it (several: any one of them; `any`: any element). */
export type ConsumeOpt = { elements: string[]; any: boolean; bonus: Bonus; extra: HeroAct[]; /** Index of the action it improves (-1: none). */ at: number; text: string };

export type Item = { kind: string; auto: boolean };
export type HalfRead = {
  acts: HeroAct[]; consumes: ConsumeOpt[]; infuse: string[]; xp: number; lost: boolean;
  active: 'Round' | 'Persistent' | null;
  /** A persistent bonus's use counters: the XP each use earns. */
  slots: number[];
  /** What the coverage report counts: one per action, consume and infuse. */
  items: Item[];
};

export const elementList = ['fire', 'ice', 'air', 'earth', 'light', 'dark'];
const positive = ['strengthen', 'invisible', 'bless', 'ward', 'regenerate', 'safeguard', 'dodge', 'empower'];
const negativeKnown = ['poison', 'wound', 'immobilize', 'disarm', 'stun', 'muddle', 'curse', 'brittle', 'bane', 'impair', 'infect', 'rupture', 'enfeeble', 'chill'];
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : undefined);
const low = (v: unknown) => String(v).toLowerCase();
const empty = (): HalfRead => ({ acts: [], consumes: [], infuse: [], xp: 0, lost: false, active: null, slots: [], items: [] });
const isPositive = (c: string) => positive.includes(c);

function finish(r: HalfRead, manualKinds: { kind: string }[]): HalfRead {
  const label = (a: HeroAct) => {
    switch (a.kind) {
      case 'move': return a.mode === 'walk' ? 'move' : a.mode;
      case 'attack': return [a.area ? 'area attack' : 'attack', a.push ? 'push' : '', a.pull ? 'pull' : ''].filter(Boolean).join(' + ');
      case 'force': return a.how;
      case 'heal': return a.ally ? 'heal ally' : 'heal self';
      case 'defence': return a.shield ? 'shield' : 'retaliate';
      case 'condition': return `${isPositive(a.condition) ? 'positive' : 'negative'} condition`;
      case 'summon': return 'summon';
      case 'loot': return 'loot';
      case 'manual': return a.what;
    }
  };
  r.items = [
    ...r.acts.map(a => ({ kind: label(a), auto: a.kind !== 'manual' })),
    ...r.consumes.map(c => ({ kind: `consume ${c.any ? 'any' : c.elements.join('/')}`, auto: true })),
    ...r.infuse.map(e => ({ kind: `infuse ${e}`, auto: elementList.includes(e) })),
  ];
  void manualKinds;
  return r;
}

// ---- Digital: abilities as the game's own data keeps them ----------------------------------------

const amount = (v: unknown) => (v && typeof v === 'object' ? num((v as { Amount?: unknown }).Amount) : num(v));
const conditionList = (a: Record<string, unknown>) => [a.Conditions, a.Condition].flatMap(v => (v === undefined ? [] : [v].flat())).map(low).filter(c => c !== '');
const filterNames = (a: Record<string, unknown>): string[] | null => {
  const f = a.Filter;
  if (f === undefined) return ['enemy'];
  if (f && typeof f === 'object' && !Array.isArray(f)) return null;
  return [f].flat().map(low);
};
const digitalTargets = (a: Record<string, unknown>): number | 'all' => {
  const t = amount(a.Target);
  return t === undefined ? 1 : t < 0 ? 'all' : Math.max(1, t);
};
/** Digital's summon classes, for naming a summon; the card names it by class id. */
const summonName = (id: string) => id.replace(/ID$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');

/** The consume lines of a Digital half (the import keeps them only in its text rows). */
export function digitalConsumes(rows: string[]): { opts: ConsumeOpt[]; manual: string[] } {
  const opts: ConsumeOpt[] = []; const manual: string[] = [];
  for (const row of rows) {
    const m = row.match(/^Consume \[([^\]]+)\]((?:\s*(?:or|,)?\s*\[[^\]]+\])*)\s*:\s*(.*)$/i);
    if (!m) continue;
    const els = [m[1], ...[...m[2].matchAll(/\[([^\]]+)\]/g)].map(x => x[1])].map(low);
    const any = els.includes('any');
    const names = any ? [] : els;
    const bonus = noBonus(); let ok = names.every(e => elementList.includes(e));
    const rest = m[3].replace(/\[XP(\d+)\]/gi, (_, n: string) => { bonus.xp += Number(n); return ''; });
    for (const part of rest.split(/,\s*/).map(x => x.trim()).filter(Boolean)) {
      const plus = part.match(/^\+(\d+)\s+(Attack|Range|Target|Move|Heal|Shield|Pierce|Push|Pull)\b/i);
      const cond = part.match(/^([A-Za-z]+)\s*\[([A-Za-z]+)\]$/);
      if (plus) bonus[low(plus[2]) as 'attack'] += Number(plus[1]);
      else if (cond && negativeKnown.includes(low(cond[2]))) bonus.conditions.push(low(cond[2]));
      else if (part !== '') ok = false;
    }
    if (ok) opts.push({ elements: names, any, bonus, extra: [], at: -1, text: row });
    else manual.push(row);
  }
  return { opts, manual };
}

function readDigitalAbility(name: string, a: Record<string, unknown>, out: HeroAct[], moved: { ref: HeroAct | null }): void {
  const manual = (what: string, text = '') => { out.push({ kind: 'manual', what, text: text || `${name}: ${what}` }); };
  const inert = ['AnimOverload', 'SkipAnim', 'ShowRange', 'ShowPlusX', 'ActiveBonusDuration', '', 'ShowArea', 'ShowTarget', 'GapBelow', 'AreaEffectSymmetrical', 'AreaEffectLayoutOverride', 'LayoutPriorTo', 'MultiPassAttack', 'Targeting', 'IsInlineSubAbility', 'PreviewEffectText', 'TreatAsMelee'];
  const keys = Object.keys(a).filter(k => !inert.includes(k));
  const has = (k: string) => a[k] !== undefined;
  if (a.MergedMoveAttack && typeof a.MergedMoveAttack === 'object') {
    const inner = Object.entries((a.MergedMoveAttack as { Abilities?: Record<string, Record<string, unknown>> }).Abilities ?? {});
    for (const [n, x] of inner) readDigitalAbility(n, x, out, moved);
    return;
  }
  if (has('ActiveBonus') && !has('Attack') || has('ControlActor') || has('AddActiveBonus') || has('AddDoom') || has('Redirect') || has('Augment')) {
    // Bonuses whose effect the table cannot yet apply by itself (and mind control and the like): shield and retaliate on self are read below.
    const onlyDefence = (has('Shield') || has('Retaliate')) && !has('ControlActor') && !has('AddActiveBonus');
    if (!onlyDefence) { manual(keys.find(k => !['Filter', 'Range', 'Target', 'ActiveBonus'].includes(k)) ?? 'bonus'); return; }
  }
  if (has('Attack') && amount(a.Attack) !== undefined) {
    const atk = a.Attack as Record<string, unknown> | number;
    const sub = (a.SubAbilities ?? {}) as Record<string, Record<string, unknown>>;
    const subKeys = Object.values(sub).flatMap(x => Object.keys(x).filter(k => !inert.includes(k)));
    const push = amount(a.Push) ?? Object.values(sub).map(x => amount(x.Push)).find(v => v !== undefined) ?? 0;
    const pull = amount(a.Pull) ?? Object.values(sub).map(x => amount(x.Pull)).find(v => v !== undefined) ?? 0;
    const subConditions = Object.values(sub).flatMap(conditionList);
    const conds = [...conditionList(a), ...subConditions];
    const knownSub = subKeys.every(k => ['Push', 'Pull', 'Condition', 'Conditions'].includes(k));
    const fil = filterNames(a);
    const filterOk = fil !== null && fil.every(f => f === 'enemy');
    const range = amount(a.Range) ?? 0;
    const area = has('AreaEffect') ? parseArea(a.AreaEffect, true) : null;
    const t = digitalTargets(a);
    const pierce = (atk && typeof atk === 'object' ? amount(atk.Pierce) : undefined) ?? amount(a.Pierce) ?? 0;
    const known = new Set(['Attack', 'Range', 'Target', 'Conditions', 'Condition', 'Pierce', 'Push', 'Pull', 'SubAbilities', 'AreaEffect', 'Filter', 'XPPerTarget', 'AllTargetsOnMovePath', 'AllTargetsOnAttackPath', 'RangeIsBase', 'AttackIsBase', 'TargetIsBase']);
    const unknown = keys.filter(k => !known.has(k));
    const selfConds = conds.filter(c => isPositive(c) && c !== 'bless');
    const negs = conds.filter(c => !isPositive(c));
    const fine = knownSub && filterOk && unknown.length === 0 && (has('AreaEffect') ? area !== null : true)
      && negs.every(c => negativeKnown.includes(c)) && !(has('AreaEffect') && has('Target'));
    if (fine) {
      const act: HeroAct = {
        kind: 'attack', value: amount(a.Attack)!, range, targets: area ? 1 : t, pierce, conditions: negs.filter(c => c !== 'curse'), curse: negs.includes('curse'),
        push, pull, ...(area ? { area: { hexes: area.hexes, melee: area.melee } } : {}),
        ...(a.AllTargetsOnMovePath ? { trail: 'moved' as const } : a.AllTargetsOnAttackPath ? { trail: 'path' as const } : {}),
        xpEach: num(a.XPPerTarget) ?? 0, self: selfConds, melee: range <= 1 && !area ? true : Boolean(area?.melee),
      };
      if (a.AllTargetsOnMovePath) (act as { targets: number | 'all' }).targets = 'all';
      out.push(act);
      return;
    }
    const why = !filterOk ? 'a target filter' : !knownSub ? 'a sub-ability' : unknown.length ? unknown[0] : 'its area';
    manual(`attack (${why})`);
    return;
  }
  if (has('Move') && amount(a.Move) !== undefined && (a.Move as Record<string, unknown>)) {
    const m = a.Move as Record<string, unknown> | number;
    const jump = (m && typeof m === 'object' && m.Jump === true) || a.Jump === true;
    const fly = m && typeof m === 'object' && m.Fly === true;
    const extra = keys.filter(k => !['Move', 'Jump', 'MoveIsBase', 'Filter'].includes(k));
    if (extra.length || (has('Filter') && low(a.Filter) !== 'self')) { manual(`move (${extra[0] ?? 'not the character'})`); return; }
    const act: HeroAct = { kind: 'move', value: amount(a.Move)!, mode: fly ? 'fly' : jump ? 'jump' : 'walk' };
    out.push(act); moved.ref = act;
    return;
  }
  if ((has('Push') || has('Pull')) && !has('Attack')) {
    const how = has('Push') ? 'push' : 'pull';
    const extra = keys.filter(k => !['Push', 'Pull', 'Filter', 'Range', 'Target'].includes(k));
    const fil = filterNames(a);
    if (extra.length || !fil || fil.some(f => f !== 'enemy')) { manual(how); return; }
    out.push({ kind: 'force', how, amount: amount(a[how === 'push' ? 'Push' : 'Pull'])!, range: amount(a.Range) ?? 1, targets: digitalTargets(a) });
    return;
  }
  if (has('Heal') && amount(a.Heal) !== undefined) {
    const extra = keys.filter(k => !['Heal', 'Filter', 'Range', 'Target', 'Conditions', 'Condition'].includes(k));
    const fil = filterNames(a);
    if (extra.length || !fil || fil.some(f => !['self', 'ally', 'allies'].includes(f))) { manual(`heal (${extra[0] ?? 'a target filter'})`); return; }
    const ally = fil.some(f => f === 'ally' || f === 'allies');
    out.push({ kind: 'heal', value: amount(a.Heal)!, range: ally ? Math.max(amount(a.Range) ?? 1, 1) : 0, targets: digitalTargets(a), self: fil.includes('self') || !ally, ally });
    return;
  }
  if ((has('Shield') || has('Retaliate')) && (amount(a.Shield) !== undefined || amount(a.Retaliate) !== undefined)) {
    const extra = keys.filter(k => !['Shield', 'Retaliate', 'Filter', 'Range', 'Target', 'ActiveBonus', 'RetaliateRange', 'AttackSourcesOnly'].includes(k));
    const fil = filterNames(a);
    if (extra.length || !fil || fil.some(f => !['self', 'ally', 'allies'].includes(f))) { manual(`${has('Shield') ? 'shield' : 'retaliate'} (${extra[0] ?? 'a target filter'})`); return; }
    const ally = fil.includes('ally') || fil.includes('allies');
    if (a.AttackSourcesOnly || (a.ActiveBonus as { Behaviour?: string } | undefined)?.Behaviour) {
      // A persistent shield against incoming attacks (counted uses): the table applies it while the card stays in play.
    }
    out.push({ kind: 'defence', shield: amount(a.Shield) ?? 0, retaliate: amount(a.Retaliate) ?? 0, range: ally ? Math.max(amount(a.Range) ?? 1, 1) : 0, targets: digitalTargets(a), self: !ally || fil.includes('self'), ally });
    return;
  }
  if (has('Loot') && amount(a.Loot) !== undefined) { out.push({ kind: 'loot', range: amount(a.Loot)! }); return; }
  if (has('Summon') && typeof a.Summon === 'string') { out.push({ kind: 'summon', name: summonName(a.Summon), key: a.Summon }); return; }
  const cs = Object.keys(a).filter(k => a[k] === true && negativeKnown.concat(positive).includes(low(k)));
  const cond = cs.length === 1 ? low(cs[0]) : typeof a.Condition === 'string' ? low(a.Condition) : undefined;
  if (cond && keys.every(k => ['Filter', 'Range', 'Target', cs[0], 'Condition'].includes(k))) {
    const fil = filterNames(a);
    if (fil && fil.every(f => ['self', 'ally', 'allies', 'enemy'].includes(f))) {
      out.push({ kind: 'condition', condition: cond, range: amount(a.Range) ?? (fil.includes('self') && fil.length === 1 ? 0 : 1), targets: digitalTargets(a), self: fil.includes('self'), ally: fil.some(f => f.startsWith('ally')), enemy: fil.includes('enemy') });
      return;
    }
  }
  manual(keys.find(k => !['Filter', 'Range', 'Target'].includes(k)) ?? 'ability');
}

/** Whether a Digital half is a persistent bonus with counted uses, and what each use earns. */
function digitalSlots(abilities: unknown): number[] {
  let found: number[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return;
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'XPTracker' && Array.isArray(x) && !found.length) found = x.map(n => Number(n) || 0); else walk(x); }
  };
  walk(abilities);
  return found;
}

export function readDigitalHalf(half: CardHalf): HalfRead {
  const r = empty();
  const moved = { ref: null as HeroAct | null };
  const rows = half.rows ?? [];
  for (const [name, a] of Object.entries((half.abilities ?? {}) as Record<string, Record<string, unknown>>)) {
    if (!a || typeof a !== 'object') continue;
    readDigitalAbility(name, a, r.acts, moved);
  }
  const { opts, manual } = digitalConsumes(rows);
  for (const o of opts) {
    // The consume line sits under the action it improves: the card's first attack, else its first action.
    o.at = Math.max(0, r.acts.findIndex(x => x.kind === 'attack'));
    if (!r.acts.length) o.at = -1;
    r.consumes.push(o);
  }
  for (const text of manual) r.acts.push({ kind: 'manual', what: 'consume', text });
  r.infuse = (half.infuse ?? []).map(low);
  r.xp = half.xp ?? 0;
  r.lost = Boolean(half.lost);
  r.active = half.active ?? null;
  if (r.active === 'Persistent') r.slots = digitalSlots(half.abilities);
  // Rows the abilities do not account for ("Any enemy who targets ...") are text the table cannot run.
  const textRows = rows.filter(x => !/^(Attack|Move|Range|Target|Jump|Heal|Shield|Retaliate|Push|Pull|Loot|Pierce|Infuse|Consume|Gain|Self|Active bonus|Summon|Area|\[|[A-Z]+ \[)/.test(x));
  void textRows;
  return finish(r, []);
}

// ---- Secretariat: the action tree ---------------------------------------------------------------

const wrappers = new Set(['concatenation', 'grid', 'fontSize', 'identity', 'monsterType', 'forceBox']);
const conditional = new Set(['identity', 'extra', 'boxFhSubActions', 'box', 'monsterType', 'grant']);
const special = (a: GAction) => (a.subActions ?? []).filter(s => s.type === 'specialTarget').map(s => String(s.value));
const sub = (a: GAction, type: string) => (a.subActions ?? []).find(s => s.type === type);
const subNum = (a: GAction, type: string) => num(sub(a, type)?.value);
const isAdd = (a: GAction) => a.valueType === 'add' || a.valueType === 'plus' || a.valueType === 'addition';

/** Who a Secretariat action reaches: from its special targets. `null` when it names something the engine does not run. */
function ghsReach(a: GAction): { self: boolean; ally: boolean; enemy: boolean; targets: number | 'all'; range: number | null } | null {
  const sp = special(a);
  const tgt = subNum(a, 'target');
  const r = subNum(a, 'range');
  let self = false; let ally = false; let enemy = false; let targets: number | 'all' = tgt ?? 1; let range: number | null = r ?? null;
  for (const s of sp) {
    const [name, arg] = s.split(':');
    if (name === 'self') self = true;
    else if (name === 'ally' || name === 'allyAffectRange') { ally = true; if (arg) range = Number(arg); }
    else if (name === 'allies' || name === 'alliesAffect' || name === 'alliesRangeAffect') { ally = true; targets = 'all'; if (arg) range = Number(arg); }
    else if (name === 'allyAdjacent' || name === 'allyAffectAdjacent') { ally = true; range = 1; }
    else if (name === 'alliesAdjacent' || name === 'alliesAdjacentAffect') { ally = true; targets = 'all'; range = 1; }
    else if (name === 'selfAlliesAdjacentAffect') { self = true; ally = true; targets = 'all'; range = 1; }
    else if (name === 'enemyAdjacent') { enemy = true; range = 1; }
    else if (name === 'enemiesAdjacent') { enemy = true; targets = 'all'; range = 1; }
    else if (name === 'enemiesRange') { enemy = true; targets = 'all'; if (arg) range = Number(arg); }
    else if (name === 'all') { self = true; ally = true; targets = 'all'; }
    else return null;
  }
  return { self, ally, enemy, targets, range };
}

function consumeBonus(a: GAction, base: HeroAct[]): { bonus: Bonus; extra: HeroAct[]; ok: boolean } {
  const bonus = noBonus(); const extra: HeroAct[] = []; let ok = true;
  const walk = (nodes: GAction[]) => {
    for (const s of nodes) {
      const n = num(s.value);
      if (wrappers.has(s.type)) { walk(s.subActions ?? []); continue; }
      if (s.type === 'card') { const m = String(s.value).match(/^experience:(\d+)/); if (m) bonus.xp += Number(m[1]); continue; }
      if (s.type === 'concatenationSpacer') continue;
      if (s.type === 'condition' && !isAdd(s) && !s.valueType) { bonus.conditions.push(low(s.value)); continue; }
      const rel = isAdd(s) || s.valueType === 'subtract';
      if (n !== undefined && rel && ['attack', 'range', 'target', 'move', 'heal', 'shield', 'pierce', 'push', 'pull'].includes(s.type)) { bonus[s.type as 'attack'] += s.valueType === 'subtract' ? -n : n; continue; }
      if (n !== undefined && ['pierce', 'push', 'pull'].includes(s.type) && !s.valueType) { bonus[s.type as 'pierce'] += n; continue; }
      const before = extra.length;
      readGhsAction(s, extra, { ref: null });
      if (extra.length === before || extra.slice(before).some(x => x.kind === 'manual')) ok = false;
    }
  };
  walk(a.subActions ?? []);
  void base;
  return { bonus, extra, ok };
}

function readGhsAction(a: GAction, out: HeroAct[], moved: { ref: HeroAct | null }, ctx?: { consumes: ConsumeOpt[]; info: Info }): void {
  const manual = (what: string, text?: string) => { out.push({ kind: 'manual', what, text: text ?? a.text ?? what }); };
  const subs = a.subActions ?? [];
  const v = num(a.value);
  if (wrappers.has(a.type)) {
    for (const s of subs) readGhsAction(s, out, moved, ctx);
    return;
  }
  if (conditional.has(a.type)) { manual(a.type === 'grant' ? 'grant' : 'alternative', a.text); return; }
  switch (a.type) {
    case 'card': case 'concatenationSpacer': return;
    case 'attack': {
      if (v === undefined || a.valueType) { manual('attack', a.text); return; }
      const reach = ghsReach(a);
      const others = subs.filter(s => !['range', 'target', 'pierce', 'condition', 'push', 'pull', 'area', 'specialTarget', 'element', 'card', 'concatenationSpacer'].includes(s.type));
      if (!reach || reach.self || reach.ally || others.length) { manual(`attack (${others[0]?.type ?? 'a target rule'})`, a.text); return; }
      const area = subs.find(s => s.type === 'area');
      const parsed = area ? parseArea(area.value, true) : null;
      if (area && !parsed) { manual('attack (its area)', a.text); return; }
      const conds = subs.filter(s => s.type === 'condition').map(s => low(s.value));
      const sp = special(a).map(x => x.split(':')[0]);
      const range = reach.range ?? subNum(a, 'range') ?? 0;
      const act: HeroAct = {
        kind: 'attack', value: v, range, targets: area ? 1 : reach.targets, pierce: subNum(a, 'pierce') ?? 0,
        conditions: conds.filter(c => !isPositive(c) && c !== 'curse'), curse: conds.includes('curse'), push: subNum(a, 'push') ?? 0, pull: subNum(a, 'pull') ?? 0,
        ...(parsed ? { area: { hexes: parsed.hexes, melee: parsed.melee } } : {}),
        ...(sp.includes('enemiesMovedThrough') ? { trail: 'moved' as const } : {}),
        xpEach: 0, self: conds.filter(c => isPositive(c) && c !== 'bless'), melee: parsed ? parsed.melee : range <= 1,
      };
      if (sp.includes('enemiesMovedThrough')) act.targets = 'all';
      out.push(act);
      // Consumes nested in the attack improve it.
      subs.filter(s => s.type === 'element' && s.valueType === 'minus').forEach(s => ghsConsume(s, ctx, out.length - 1, out));
      return;
    }
    case 'move': case 'jump': case 'teleport': case 'fly': {
      if (v === undefined || a.valueType) { manual(a.type, a.text); return; }
      const jump = a.type === 'jump' || subs.some(s => s.type === 'jump');
      const act: HeroAct = { kind: 'move', value: v, mode: a.type === 'teleport' ? 'teleport' : a.type === 'fly' || subs.some(s => s.type === 'fly') ? 'fly' : jump ? 'jump' : 'walk' };
      const odd = subs.filter(s => !['jump', 'fly', 'element', 'card', 'concatenationSpacer'].includes(s.type));
      if (odd.length) { manual(`move (${odd[0].type})`, a.text); return; }
      out.push(act); moved.ref = act;
      subs.filter(s => s.type === 'element' && s.valueType === 'minus').forEach(s => ghsConsume(s, ctx, out.length - 1, out));
      return;
    }
    case 'push': case 'pull': {
      const reach = ghsReach(a);
      if (v === undefined || a.valueType || !reach || !reach.enemy) { manual(a.type, a.text); return; }
      out.push({ kind: 'force', how: a.type, amount: v, range: reach.range ?? 1, targets: reach.targets });
      return;
    }
    case 'heal': {
      if (v === undefined || a.valueType) { manual('heal', a.text); return; }
      const reach = ghsReach(a);
      if (!reach || reach.enemy) { manual('heal', a.text); return; }
      const range = reach.range ?? 0;
      const ally = reach.ally || range > 0;
      out.push({ kind: 'heal', value: v, range, targets: reach.targets, self: reach.self || !ally || range > 0, ally });
      // Cards that heal and add a condition ("Heal 2, Strengthen") are handled as separate subs below.
      for (const s of subs.filter(x => x.type === 'condition')) readGhsAction({ ...s, subActions: [{ type: 'specialTarget', value: 'self' }] }, out, moved, ctx);
      subs.filter(s => s.type === 'element' && s.valueType === 'minus').forEach(s => ghsConsume(s, ctx, out.length - 1, out));
      return;
    }
    case 'shield': case 'retaliate': {
      if (v === undefined || a.valueType) { manual(a.type, a.text); return; }
      const reach = ghsReach(a);
      const others = subs.filter(s => !['specialTarget', 'range', 'target', 'custom', 'card', 'element', 'concatenationSpacer'].includes(s.type));
      if (!reach || reach.enemy || others.length) { manual(a.type, a.text); return; }
      const ally = reach.ally;
      const customs = subs.filter(s => s.type === 'custom');
      out.push({ kind: 'defence', shield: a.type === 'shield' ? v : 0, retaliate: a.type === 'retaliate' ? v : 0, range: reach.range ?? 0, targets: reach.targets, self: reach.self || !ally, ally });
      for (const c of customs) out.push({ kind: 'manual', what: 'text', text: c.text ?? 'see the card' });
      subs.filter(s => s.type === 'element' && s.valueType === 'minus').forEach(s => ghsConsume(s, ctx, out.length - 1, out));
      return;
    }
    case 'condition': {
      const c = low(a.value);
      if (a.valueType || !(negativeKnown.includes(c) || positive.includes(c))) { manual('condition', a.text); return; }
      const reach = ghsReach({ ...a, subActions: subs });
      if (!reach) { manual('condition', a.text); return; }
      const posC = isPositive(c);
      out.push({ kind: 'condition', condition: c, range: reach.range ?? 0, targets: reach.targets, self: reach.self || (posC && !reach.ally && !reach.enemy), ally: reach.ally, enemy: reach.enemy || (!posC && !reach.self && !reach.ally) });
      return;
    }
    case 'loot': { if (v === undefined) manual('loot', a.text); else out.push({ kind: 'loot', range: v }); return; }
    case 'summon': {
      const o = (Array.isArray(a.valueObject) ? a.valueObject[0] : a.valueObject) as { name?: string; monster?: { name?: string } } | undefined;
      const name = o?.name ?? o?.monster?.name;
      if (!name || o?.monster) { manual('summon', a.text); return; }
      out.push({ kind: 'summon', name: String(name), key: String(name) });
      return;
    }
    case 'element': {
      if (a.valueType === 'minus') { ghsConsume(a, ctx, out.length - 1, out); return; }
      return; // infuse: read with the half
    }
    case 'custom': case 'nonCalc': case 'switchType': manual('text', a.text); return;
    default:
      manual(a.type, a.text);
  }
}

type Info = { /** unused: reserved for shared state */ n?: number };
function ghsConsume(a: GAction, ctx: { consumes: ConsumeOpt[]; info: Info } | undefined, at: number, acts: HeroAct[]) {
  if (!ctx) return;
  const parts = String(a.value).split(/[:|]/).map(low);
  const any = parts.includes('wild') || parts.includes('any');
  const els = any ? [] : parts;
  const { bonus, extra, ok } = consumeBonus(a, acts);
  if (!ok || (!any && !els.every(e => elementList.includes(e)))) {
    acts.push({ kind: 'manual', what: 'consume', text: a.text ?? `Consume ${parts.join(' or ')}` });
    return;
  }
  ctx.consumes.push({ elements: els, any, bonus, extra, at: Math.max(at, -1), text: `Consume ${any ? 'any element' : els.join(' or ')}` });
}

const cardMarks = (nodes: GAction[], out: { xp: number; lost: boolean; round: boolean; persistent: boolean; slots: number[] }) => {
  for (const n of nodes) {
    if (n.type === 'card') {
      const [k, arg] = String(n.value).split(':');
      if (k === 'experience') out.xp += Number(arg) || 0;
      else if (k === 'lost' || k === 'loss') out.lost = true;
      else if (k === 'round') out.round = true;
      else if (k === 'persistent') out.persistent = true;
      else if (/^slot/.test(k)) out.slots.push(/Xp/i.test(k) ? Number(arg) || 1 : 0);
    }
    // The nodes under an element action are what it earns when consumed, not the half's own.
    if (n.type === 'element' && n.valueType === 'minus') continue;
    cardMarks(n.subActions ?? [], out);
  }
};

const infuseOf = (nodes: GAction[]): string[] => nodes.flatMap((a): string[] => {
  if (a.type === 'element' && a.valueType !== 'minus') return String(a.value).split(/[:|]/).map(low);
  if (a.type === 'elementHalf') return [];
  if (wrappers.has(a.type)) return infuseOf(a.subActions ?? []);
  return [];
});

/** A Secretariat card half, from its action tree. `flags` are the card's own: lost, persistent and round markers outside the tree. */
export function readGhsHalf(half: CardHalf): HalfRead {
  const r = empty();
  const tree = (half.actions ?? []) as GAction[];
  const marks = { xp: 0, lost: false, round: false, persistent: false, slots: [] as number[] };
  cardMarks(tree, marks);
  const moved = { ref: null as HeroAct | null };
  const ctx = { consumes: r.consumes, info: {} };
  for (const a of tree) readGhsAction(a, r.acts, moved, ctx);
  r.infuse = infuseOf(tree);
  r.xp = marks.xp || half.xp || 0;
  r.lost = marks.lost || half.lost;
  r.active = half.active ?? (marks.persistent ? 'Persistent' : marks.round ? 'Round' : null);
  if (r.active === 'Persistent') r.slots = marks.slots;
  return finish(r, []);
}

/** Reads a half whichever way the import wrote it. A half without structure (an old import or a fixture) falls back to its `effects`. */
export function readHalf(half: CardHalf): HalfRead {
  if (half.actions) return readGhsHalf(half);
  if (isFixtureHalf(half)) return readFixtureHalf(half);
  if (half.effects && !half.abilities) return readEffectsHalf(half);
  if (half.effects?.length && !Object.keys((half.abilities ?? {}) as object).length) return readEffectsHalf(half);
  return readDigitalHalf(half);
}

const fixtureKeys = ['xp', 'bonus', 'ally', 'slots', 'move', 'jump', 'fly', 'attack', 'range', 'targets', 'aoe', 'push', 'pull', 'pierce', 'conditions', 'infuse', 'consume', 'shield', 'retaliate', 'heal', 'loot', 'summon'];
/** A hand-made zoo half: its abilities are a flat `HalfAction` (lower-case keys, plain values). */
export function isFixtureHalf(half: CardHalf): boolean {
  const a = half.abilities;
  return Array.isArray(half.effects) && Boolean(a) && typeof a === 'object' && Object.keys(a as object).length > 0 && Object.keys(a as object).every(k => fixtureKeys.includes(k));
}

/** Reads a zoo fixture's half the way a rules case needs it: one action each, in the order a card lists them. */
export function readFixtureHalf(half: CardHalf): HalfRead {
  const r = empty();
  const a = half.abilities as HalfAction;
  const consume = (a.consume ?? []).map(low);
  const conds = (a.conditions ?? []).map(low);
  if (a.move !== undefined) r.acts.push({ kind: 'move', value: a.move, mode: a.fly ? 'fly' : a.jump ? 'jump' : 'walk' });
  if (a.attack !== undefined) {
    const own = consume.length ? [] : conds;
    r.acts.push({ kind: 'attack', value: a.attack, range: a.range ?? 0, targets: a.targets ?? 1, pierce: a.pierce ?? 0, conditions: own.filter(c => c !== 'curse' && !isPositive(c)), curse: own.includes('curse'),
      push: a.push ?? 0, pull: a.pull ?? 0, ...(a.aoe ? { area: { hexes: a.aoe.hexes, melee: Boolean(a.aoe.melee) } } : {}), xpEach: 0, self: own.filter(isPositive), melee: a.aoe ? Boolean(a.aoe.melee) : (a.range ?? 0) <= 1 });
  } else {
    if (a.push) r.acts.push({ kind: 'force', how: 'push', amount: a.push, range: a.range ?? 1, targets: a.targets ?? 1 });
    if (a.pull) r.acts.push({ kind: 'force', how: 'pull', amount: a.pull, range: a.range ?? 1, targets: a.targets ?? 1 });
    if (!consume.length) for (const c of conds) r.acts.push({ kind: 'condition', condition: c, range: a.range ?? 0, targets: a.targets ?? 1, self: isPositive(c), ally: false, enemy: !isPositive(c) });
  }
  if (a.heal) r.acts.push({ kind: 'heal', value: a.heal, range: a.ally ? Math.max(1, a.range ?? 2) : 0, targets: 1, self: true, ally: Boolean(a.ally) });
  if (a.shield || a.retaliate) r.acts.push({ kind: 'defence', shield: a.shield ?? 0, retaliate: a.retaliate ?? 0, range: a.ally ? Math.max(1, a.range ?? 2) : 0, targets: 1, self: true, ally: Boolean(a.ally) });
  if (a.loot) r.acts.push({ kind: 'loot', range: a.loot });
  if (a.summon) r.acts.push({ kind: 'summon', name: a.summon.name, key: a.summon.name, hp: a.summon.hp, ...(a.summon.look ? { look: a.summon.look } : {}), stats: { move: a.summon.move ?? 0, attack: a.summon.attack ?? 0, range: a.summon.range ?? 0 } });
  if (consume.length) {
    const bonus = noBonus();
    bonus.conditions.push(...conds); bonus.attack = a.bonus?.attack ?? 0; bonus.xp = a.bonus?.xp ?? 0;
    const at = r.acts.findIndex(x => x.kind === 'attack');
    const any = consume.includes('any');
    r.consumes.push({ elements: any ? [] : consume, any, bonus, extra: [], at: at < 0 ? 0 : at, text: any ? 'Consume any element' : `Consume ${consume.join(' or ')}` });
  }
  r.infuse = (a.infuse ?? []).map(low);
  r.xp = half.xp ?? 0; r.lost = Boolean(half.lost); r.active = half.active ?? null;
  if (r.active === 'Persistent') r.slots = a.slots ?? [];
  return finish(r, []);
}

/** Older Secretariat imports and hand-written fixtures keep a flat list of effects. */
export function readEffectsHalf(half: CardHalf): HalfRead {
  const r = empty();
  for (const e of half.effects ?? []) {
    switch (e.type) {
      case 'attack': {
        const area = half.slots?.find(s => s.action === 'area');
        const parsed = e.area && area ? parseArea(area.value, true) : null;
        r.acts.push({ kind: 'attack', value: e.value, range: e.range, targets: e.all ? 'all' : e.target, pierce: e.pierce, conditions: e.conditions.filter(c => c !== 'curse' && !isPositive(c)), curse: e.conditions.includes('curse'),
          push: e.push, pull: e.pull, ...(parsed ? { area: { hexes: parsed.hexes, melee: parsed.melee } } : {}), xpEach: 0, self: [], melee: parsed ? parsed.melee : e.range <= 1 });
        break;
      }
      case 'move': r.acts.push({ kind: 'move', value: e.value, mode: e.teleport ? 'teleport' : e.jump ? 'jump' : 'walk' }); break;
      case 'heal': r.acts.push({ kind: 'heal', value: e.value, range: e.range, targets: 1, self: e.self || e.range === 0, ally: e.range > 0 }); break;
      case 'shield': r.acts.push({ kind: 'defence', shield: e.value, retaliate: 0, range: e.range, targets: 1, self: e.self, ally: !e.self }); break;
      case 'retaliate': r.acts.push({ kind: 'defence', shield: 0, retaliate: e.value, range: e.range, targets: 1, self: e.self, ally: !e.self }); break;
      case 'condition': r.acts.push({ kind: 'condition', condition: e.name, range: e.range, targets: 1, self: e.self, ally: false, enemy: !e.self }); break;
      case 'loot': r.acts.push({ kind: 'loot', range: e.value }); break;
      case 'consume': {
        const els = e.elements.map(low);
        const b = e.bonus;
        const bonus: Bonus = { ...noBonus(), attack: b.attack ?? 0, range: b.range ?? 0, target: b.target ?? 0, move: b.move ?? 0, heal: b.heal ?? 0, shield: b.shield ?? 0, pierce: b.pierce ?? 0, push: b.push ?? 0, pull: b.pull ?? 0, conditions: [...(b.conditions ?? [])], xp: b.xp ?? 0 };
        r.consumes.push({ elements: els, any: false, bonus, extra: [], at: Math.max(0, r.acts.findIndex(x => x.kind === 'attack')), text: `Consume ${els.join(' or ')}` });
        break;
      }
    }
  }
  r.infuse = (half.infuse ?? []).map(low);
  r.xp = half.xp ?? 0; r.lost = Boolean(half.lost); r.active = half.active ?? null;
  return finish(r, []);
}

/** Level-1 detection: the starting cards. */
export const isStartingLevel = (level: number | string) => level === 1 || level === '1';

/** A short line for a read action: "Attack 3, range 4, target 2". */
export function describeAct(a: HeroAct): string {
  const t = (n: number | 'all') => (n === 'all' ? 'all' : String(n));
  switch (a.kind) {
    case 'move': return `${a.mode === 'walk' ? 'Move' : a.mode === 'jump' ? 'Jump' : a.mode === 'fly' ? 'Fly' : 'Teleport'} ${a.value}`;
    case 'attack': return `Attack ${a.value}${a.range > 1 ? `, range ${a.range}` : ''}${a.targets !== 1 ? `, target ${t(a.targets)}` : ''}${a.area ? ', area' : ''}${a.pierce ? `, pierce ${a.pierce}` : ''}${[...a.conditions, ...(a.curse ? ['curse'] : [])].length ? `, ${[...a.conditions, ...(a.curse ? ['curse'] : [])].join(' ')}` : ''}${a.push ? `, push ${a.push}` : ''}${a.pull ? `, pull ${a.pull}` : ''}${a.trail === 'moved' ? ', enemies moved through' : a.trail === 'path' ? ', enemies on the path' : ''}`;
    case 'force': return `${a.how === 'push' ? 'Push' : 'Pull'} ${a.amount}${a.targets === 'all' ? ', all enemies' : ''}${a.range > 1 ? ` within ${a.range}` : ''}`;
    case 'heal': return `Heal ${a.value}${a.range ? `, range ${a.range}` : ''}${a.targets !== 1 ? `, target ${t(a.targets)}` : ''}`;
    case 'defence': return [a.shield ? `Shield ${a.shield}` : '', a.retaliate ? `Retaliate ${a.retaliate}` : ''].filter(Boolean).join(', ') + (a.ally && !a.self ? ', allies' : a.ally ? ', self and allies' : ', self') + (a.range ? ` within ${a.range}` : '');
    case 'condition': return `${a.condition[0].toUpperCase()}${a.condition.slice(1)}${a.self && !a.ally && !a.enemy ? ', self' : a.ally ? ', ally' : ''}${a.range > 1 ? `, range ${a.range}` : ''}${a.targets !== 1 ? `, target ${t(a.targets)}` : ''}`;
    case 'summon': return `Summon ${a.name}`;
    case 'loot': return `Loot ${a.range}`;
    case 'manual': return a.text;
  }
}

export type Anchor = Hex;
