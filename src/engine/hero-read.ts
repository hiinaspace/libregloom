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
import { readSentence, type AttackMap, type BlastAct, type TargetExtra, type TextRule, type TileAct } from './text-rules';

export type HeroAct =
  | { kind: 'move'; value: number; mode: 'walk' | 'jump' | 'fly' | 'teleport'; /** "Move +X" granted to a summon: added to its own move. */ plus?: boolean; /** The movement must end next to the character who commands it. */ endNear?: boolean; /** The character may choose not to spring the traps the move crosses. */ spare?: boolean; /** Difficult terrain costs nothing extra. */ ignoreDifficult?: boolean; /** "Add +2 Move and gain Experience if you killed an enemy this round." */ bonusIf?: { when: 'killedRound'; move: number; xp: number }; /** "Move X": the value is a count kept this turn, added when the move starts. */ x?: 'moved' | 'dealt' | 'pending' }
  | {
    kind: 'attack'; value: number; range: number; targets: number | 'all'; pierce: number; conditions: string[]; curse: boolean;
    push: number; pull: number; area?: AreaPattern;
    /** `moved`: every enemy the move passed; `path`: every enemy on the way to the target; `adjacent`: melee, whatever the card says. */
    trail?: 'moved' | 'path';
    /** XP for each enemy attacked. */ xpEach: number;
    /** Positive conditions the attacker gains with the attack. */ self: string[];
    /** A melee attack hits adjacent enemies only. */ melee: boolean;
    /** Extra attack, XP or conditions against a target in a given spot (next to the attacker's allies, alone). */
    extras?: TargetExtra[]; /** Both extras apply: the attack gains advantage. */ bothAdvantage?: boolean;
    /** "Attack +X" granted to a summon: the value is added to the acting figure's own attack (and its range is the figure's). */ plus?: boolean;
    /** "Targeting the target of the poison": only the figure the half's previous action named. */ onlyLast?: boolean;
    /** What the attack does to the map: obstacles where targets stood, obstacles smashed by a push. */ map?: AttackMap;
    /** A melee attack on all adjacent enemies that a consumed element widens to all enemies up to this many hexes away. */ reach?: number;
    /** The attack has advantage whatever the figures' conditions say ("advantage" printed under it, or bought with a consume). */ advantage?: boolean;
    /** "Target a different enemy within Range N of the target of the previous Attack ability": the previous target's reach replaces the attack's own. */ near?: { range: number };
    /** "Attack X": the value is a count kept this turn, added when the attack starts. */ x?: 'moved' | 'dealt' | 'pending';
  }
  | { kind: 'force'; how: 'push' | 'pull'; amount: number; range: number; targets: number | 'all' }
  | { kind: 'heal'; value: number; range: number; targets: number | 'all'; self: boolean; ally: boolean }
  | { kind: 'defence'; shield: number; retaliate: number; range: number; targets: number | 'all'; self: boolean; ally: boolean }
  | { kind: 'condition'; condition: string; range: number; targets: number | 'all'; self: boolean; ally: boolean; enemy: boolean; /** "A different ally": not the figure the half's last action named. */ notLast?: boolean }
  | { kind: 'summon'; name: string; key: string; /** A hand-made fixture's summon: its HP, since no import defines it. */ hp?: number; look?: string; stats?: { move: number; attack: number; range: number } }
  | { kind: 'loot'; range: number; /** "Loot each hex you entered with the move ability". */ entered?: boolean }
  /** Damage dealt (suffered, ignoring shield) to the figures next to the character, or to the character. */
  | { kind: 'damage'; amount: number; who: 'enemies' | 'allies' | 'both' | 'self'; text: string }
  /** A bonus or guard that stays with the character while the card is in play (src/engine/bonus.ts applies it). */
  | { kind: 'rule'; rule: TextRule; text: string }
  /** Create, destroy or designate a tile or token (rulebook p. 30), and the damage that follows it. */
  | TileAct | BlastAct
  /** Another figure performs an ability the character chooses (rulebook p. 30: grant to an ally or summon, control an enemy). */
  | Command
  /** One figure suffers damage (not an attack: no modifier card, shield does not help): "one adjacent enemy that is adjacent to a wall suffers 2 damage". */
  | { kind: 'hurt'; amount: number; range: number; targets: number | 'all'; wall: boolean; text: string }
  /** Performed only if the previous attack ability killed an enemy: what follows is then added to the half. */
  | { kind: 'if'; when: 'attackKilled'; then: HeroAct[]; text: string }
  | { kind: 'manual'; what: string; text: string };

/**
 * "One ally within Range 3 may perform, Move 2", "Force one enemy to perform, Attack 3, with you controlling the action",
 * "Grant one of your summons: Move +0". The commanded figure performs `acts` as a nested turn (the engine's `HeroTurn.sub`).
 */
export type Command = {
  kind: 'command';
  /** `grant` to a friendly figure (its own player decides how, a summon's player is the granter); `control` an enemy (the controller decides, and the enemy treats the controller's allies as its own). */
  how: 'grant' | 'control';
  /** Who may be commanded: an ally character, one of the character's summons, an enemy, or the figure(s) the half's previous action named ("the target of the attack", "this same ally"). */
  who: 'ally' | 'summon' | 'enemy' | 'last';
  /** Hexes away; 0 when the sentence names the figure ("the target"). */
  range: number;
  count: number | 'all';
  acts: HeroAct[];
  /** "may perform": the figure may decline. */
  optional: boolean;
  /** "If they do": what the commander gains and the commanded figure suffers when it performs. */
  ifDo?: { xp: number; hurt: number };
  /** "The acting enemy suffers damage equal to the damage suffered by the target." */
  reflect?: boolean;
  /** Bonuses the commander paid for with a consume, folded into the ability when it starts. */
  boost?: Bonus;
  text: string;
};

export type Bonus = { attack: number; range: number; target: number; move: number; heal: number; shield: number; pierce: number; push: number; pull: number; damage: number; conditions: string[]; xp: number; /** Damage the commanded figure suffers ("the controlled enemy suffers 2 damage"). */ hurt: number; /** Conditions the commanded figure gains once it has acted ("stun the acting enemy"). */ inflict: string[]; /** "All enemies up to N hexes away instead": a melee attack on all adjacent enemies reaches this far (still no disadvantage: the ability stays what the card printed). */ reach?: number; /** "Consume fire: Advantage". */ advantage?: boolean };
export const noBonus = (): Bonus => ({ attack: 0, range: 0, target: 0, move: 0, heal: 0, shield: 0, pierce: 0, push: 0, pull: 0, damage: 0, conditions: [], xp: 0, hurt: 0, inflict: [] });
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
      case 'damage': return 'damage';
      case 'rule': return a.rule.kind === 'bonus' ? 'bonus' : 'guard';
      case 'tile': return `${a.do} ${a.what}`;
      case 'blast': return 'tile damage';
      case 'command': return a.how === 'grant' ? 'grant' : 'control';
      case 'hurt': return 'damage';
      case 'if': return 'conditional';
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
    else if (name === 'enemiesMovedThrough') { enemy = true; targets = 'all'; }
    else if (name === 'enemiesRange') { enemy = true; targets = 'all'; if (arg) range = Number(arg); }
    else if (name === 'all') { self = true; ally = true; targets = 'all'; }
    else return null;
  }
  return { self, ally, enemy, targets, range };
}

function consumeBonus(a: GAction, base: HeroAct[], rows: string[] = []): { bonus: Bonus; extra: HeroAct[]; ok: boolean } {
  const bonus = noBonus(); const extra: HeroAct[] = []; let ok = true;
  const walk = (nodes: GAction[]) => {
    for (const s of nodes) {
      const n = num(s.value);
      if (wrappers.has(s.type)) { walk(s.subActions ?? []); continue; }
      if (s.type === 'card') { const m = String(s.value).match(/^experience:(\d+)/); if (m) bonus.xp += Number(m[1]); continue; }
      if (s.type === 'concatenationSpacer') continue;
      // "Consume earth: all enemies up to two hexes away instead": the data keeps the sentence as a label, the half's rows keep its words.
      if (s.type === 'target' && typeof s.value === 'string' && n === undefined) {
        const m = rows.join(' ').match(/\ball enemies up to (\w+) hexes away instead\b/i);
        const far = m ? ({ two: 2, three: 3, four: 4 } as Record<string, number>)[m[1].toLowerCase()] ?? Number(m[1]) : NaN;
        if (Number.isFinite(far) && far >= 2) { bonus.reach = far; continue; }
      }
      if (s.type === 'custom' && /^advantage$/i.test((s.text ?? '').trim())) { bonus.advantage = true; continue; }
      const hurt = s.type === 'custom' ? (s.text ?? '').match(/^The controlled (?:enemy|ally) suffers (\d+) damage$/i) : null;
      if (hurt) { bonus.hurt += Number(hurt[1]); continue; }
      const inflict = s.type === 'custom' ? (s.text ?? '').match(/^(\w+) the (?:acting|controlled) (?:enemy|ally)$/i) : null;
      if (inflict && negativeKnown.includes(low(inflict[1]))) { bonus.inflict.push(low(inflict[1])); continue; }
      if (s.type === 'condition' && !isAdd(s) && !s.valueType) { bonus.conditions.push(low(s.value)); continue; }
      if (s.type === 'damage' && isAdd(s) && n !== undefined) { bonus.damage += n; continue; }
      if (s.type === 'custom') { const r = readSentence(s.text ?? '', null); if (r && r.length && r.every(x => x.kind === 'blast')) { for (const x of r) if (x.kind === 'blast') extra.push(x.act); continue; } }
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
  // "Attack X" / "Move X": the sentence that says what X counts follows (src/engine/text-rules.ts).
  if ((a.type === 'attack' || a.type === 'move') && a.value === 'X' && !a.valueType) {
    const before = out.length;
    readGhsAction({ ...a, value: 0 }, out, moved, ctx);
    const act = out[before];
    if (act && (act.kind === 'attack' || act.kind === 'move')) act.x = 'pending';
    return;
  }
  switch (a.type) {
    case 'card': case 'concatenationSpacer': return;
    case 'attack': {
      if (v === undefined || a.valueType) { manual('attack', a.text); return; }
      const reach = ghsReach(a);
      const others = subs.filter(s => !['range', 'target', 'pierce', 'condition', 'push', 'pull', 'area', 'specialTarget', 'element', 'card', 'concatenationSpacer', 'custom'].includes(s.type));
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
      const at = out.length - 1;
      // Sentences printed under the attack are read as its own (src/engine/text-rules.ts): extras, map effects, or left for the table.
      for (const c of subs.filter(x => x.type === 'custom')) out.push({ kind: 'manual', what: 'text', text: c.text ?? 'see the card' });
      // Consumes nested in the attack improve it.
      subs.filter(s => s.type === 'element' && s.valueType === 'minus').forEach(s => ghsConsume(s, ctx, at, out));
      return;
    }
    case 'move': case 'jump': case 'teleport': case 'fly': {
      if (v === undefined || a.valueType) { manual(a.type, a.text); return; }
      const jump = a.type === 'jump' || subs.some(s => s.type === 'jump');
      const act: HeroAct = { kind: 'move', value: v, mode: a.type === 'teleport' ? 'teleport' : a.type === 'fly' || subs.some(s => s.type === 'fly') ? 'fly' : jump ? 'jump' : 'walk' };
      const odd = subs.filter(s => !['jump', 'fly', 'element', 'card', 'concatenationSpacer', 'custom'].includes(s.type));
      if (odd.length) { manual(`move (${odd[0].type})`, a.text); return; }
      out.push(act); moved.ref = act;
      // Sentences printed under the move are read as its own (difficult terrain, loot on the way) or left for the table.
      for (const c of subs.filter(x => x.type === 'custom')) out.push({ kind: 'manual', what: 'text', text: c.text ?? 'see the card' });
      subs.filter(s => s.type === 'element' && s.valueType === 'minus').forEach(s => ghsConsume(s, ctx, out.length - 1, out));
      return;
    }
    case 'push': case 'pull': {
      const reach = ghsReach(a);
      if (v === undefined || a.valueType || !reach || reach.self || reach.ally) { manual(a.type, a.text); return; }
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
      // "Target self or one ally within Range 2" / "Target a different ally within Range 3": the sentence names who gets it.
      const named = subs.filter(x => x.type === 'custom').map(x => x.text ?? '').join(' ').match(/^Target (self or one|a different) ally within Range (\d+)$/i);
      if (named) {
        out.push({ kind: 'condition', condition: c, range: Number(named[2]), targets: 1, self: /self/i.test(named[1]), ally: true, enemy: false, ...(/different/i.test(named[1]) ? { notLast: true } : {}) });
        return;
      }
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
    case 'custom': {
      // "If the attack ability killed an enemy, perform: Invisible, Self"
      if (/^If the attack ability killed an enemy, perform:?/i.test(a.text ?? '') && subs.length) {
        const then: HeroAct[] = [];
        for (const n of abilityNodes(subs)) readGhsAction(n, then, { ref: null });
        if (then.length && then.every(x => x.kind !== 'manual')) { out.push({ kind: 'if', when: 'attackKilled', then, text: (a.text ?? '').replace(/\s+/g, ' ') }); return; }
      }
      const cmd = readCommand(a, out, ctx);
      if (cmd) return;
      // "Create two obstacles in hexes within Range 3, Consume earth: ...": the sentence is read as a tile action and the consume improves it.
      const eleSubs = subs.filter(x => x.type === 'element' && x.valueType === 'minus');
      if (eleSubs.length && /^(?:Create|Destroy|Designate)\b/i.test(a.text ?? '')) {
        manual('text', (a.text ?? '').split(/,\s*Consume\b/i)[0]);
        for (const x of eleSubs) ghsConsume(x, ctx, out.length - 1, out);
        return;
      }
      // "bless, strengthen, Target a different ally within Range 3": each positive condition to the one other ally.
      const m = (a.text ?? '').trim().match(/^((?:\w+, )+)Target (self or one|a different) ally within Range (\d+)$/i);
      const list = m ? m[1].split(',').map(x => low(x.trim())).filter(Boolean) : [];
      if (m && list.length && list.every(isPositive)) {
        for (const c of list) out.push({ kind: 'condition', condition: c, range: Number(m[3]), targets: 1, self: /self/i.test(m[2]), ally: true, enemy: false, ...(/different/i.test(m[2]) ? { notLast: true } : {}) });
        return;
      }
      manual('text', a.text);
      return;
    }
    case 'nonCalc': case 'switchType': manual('text', a.text); return;
    default:
      manual(a.type, a.text);
  }
}

// ---- Commands: grant, control and force-to-perform (rulebook p. 30-31) ------------------------------

type Header = { how: Command['how']; who: Command['who']; range: number; count: number | 'all'; optional: boolean; /** The character is one of those commanded ("all adjacent allies and self"). */ self?: boolean };

/** The opening of a commanding sentence: who is commanded, from how far, and whether they may decline. */
export function commandHeader(raw: string): Header | null {
  const t = raw.replace(/\s+/g, ' ').trim();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^One (adjacent )?ally(?: within Range (\d+))? may perform\b/i))) return { how: 'grant', who: 'ally', range: m[1] ? 1 : Number(m[2] ?? 1), count: 1, optional: true };
  if (/^This same (ally|enemy) may perform\b/i.test(t)) return { how: 'grant', who: 'last', range: 0, count: 1, optional: true };
  if ((m = t.match(/^Force (one|all) (adjacent )?enem(?:y|ies)(?: within Range (\d+))? to perform\b/i))) return { how: 'control', who: 'enemy', range: m[2] ? 1 : Number(m[3] ?? 1), count: m[1].toLowerCase() === 'all' ? 'all' : 1, optional: false };
  if (/^Force the target to perform\b/i.test(t)) return { how: 'control', who: 'last', range: 0, count: 1, optional: false };
  if ((m = t.match(/^Control (?:one (adjacent )?enemy(?: within Range (\d+))?|the target of the attack ability)\s*:/i))) {
    return /target of the attack/i.test(t.slice(0, 40)) ? { how: 'control', who: 'last', range: 0, count: 1, optional: false } : { how: 'control', who: 'enemy', range: m[1] ? 1 : Number(m[2] ?? 1), count: 1, optional: false };
  }
  if ((m = t.match(/^Grant (one ally within Range (\d+)(?: \w+)?|all adjacent allies and self|one of your summons)\s*:/i))) {
    if (/^one ally/i.test(m[1])) return { how: 'grant', who: 'ally', range: Number(m[2]), count: 1, optional: false };
    if (/^all adjacent/i.test(m[1])) return { how: 'grant', who: 'ally', range: 1, count: 'all', optional: false, self: true };
    return { how: 'grant', who: 'summon', range: 0, count: 1, optional: false };
  }
  return null;
}

/** An attack's area drawn beside it (in the grid or concatenation that holds both) belongs to that attack: it is joined in, so the attack reads as an area attack. */
export function joinAreas(nodes: GAction[]): GAction[] {
  const firstAttack = (list: GAction[]): GAction | undefined => {
    for (const n of list) {
      if (n.type === 'attack') return n;
      const inner = n.subActions && wrappers.has(n.type) ? firstAttack(n.subActions) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  return nodes.map(n => {
    if (!n.subActions) return n;
    let subs = joinAreas(n.subActions);
    const areas = subs.filter(x => x.type === 'area');
    if (areas.length === 1 && wrappers.has(n.type)) {
      const attack = firstAttack(subs.filter(x => x.type !== 'area'));
      if (attack && !(attack.subActions ?? []).some(x => x.type === 'area')) {
        const joined = { ...attack, subActions: [...(attack.subActions ?? []), areas[0]] };
        const swap = (list: GAction[]): GAction[] => list.filter(x => x.type !== 'area').map(x => (x === attack ? joined : x.subActions && wrappers.has(x.type) ? { ...x, subActions: swap(x.subActions) } : x));
        subs = swap(subs);
      }
    }
    return { ...n, subActions: subs };
  });
}

/** Joins a header that ends in a colon with the ability that follows it ("Grant one ally within Range 3:" then a Shield 1), through the whole tree. */
export function joinHeaders(nodes: GAction[]): GAction[] {
  const out: GAction[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const subs = n.subActions ? joinHeaders(n.subActions) : undefined;
    const bare = n.type === 'custom' && !subs?.length && /:\s*$/.test(n.text ?? '') && commandHeader(n.text ?? '') && nodes[i + 1];
    if (bare) { out.push({ ...n, subActions: [nodes[i + 1]] }); i++; continue; }
    out.push(subs ? { ...n, subActions: subs } : n);
  }
  return out;
}

const textOf = (a: GAction): string => [a.text ?? '', ...(a.subActions ?? []).map(textOf)].filter(Boolean).join(' ');

/** The ability nodes inside a command (wrappers opened; the sentence's own words, consumes and card marks left out). */
function abilityNodes(nodes: GAction[]): GAction[] {
  return nodes.flatMap((n): GAction[] => {
    if (['custom', 'card', 'concatenationSpacer', 'hint', 'element'].includes(n.type)) return [];
    if (wrappers.has(n.type)) return abilityNodes(n.subActions ?? []);
    return [n];
  });
}

/**
 * Reads a custom node as a command, pushes it (and the consumes under it) and returns it; `null` when the node is not one.
 * Simple abilities (shield, retaliate, heal, a positive condition) are not worth a nested turn: they become the plain targeted
 * action the card would have had, so every table runs them.
 */
function readCommand(a: GAction, out: HeroAct[], ctx?: { consumes: ConsumeOpt[]; info: Info }): Command | null {
  const head = commandHeader(a.text ?? '');
  if (!head) return null;
  const subs = a.subActions ?? [];
  const full = textOf(a);
  const acts: HeroAct[] = [];
  for (const n of abilityNodes(subs)) {
    if ((n.type === 'attack' || n.type === 'move') && n.valueType === 'plus' && num(n.value) !== undefined) {
      const plain = { ...n }; delete plain.valueType;
      const before = acts.length;
      readGhsAction(plain, acts, { ref: null });
      const act = acts[before];
      if (act && (act.kind === 'attack' || act.kind === 'move')) act.plus = true;
      continue;
    }
    readGhsAction(n, acts, { ref: null });
  }
  if (!acts.length || acts.some(x => x.kind === 'manual' || x.kind === 'command' || x.kind === 'rule' || x.kind === 'damage')) return null;
  const attack = acts.find((x): x is Extract<HeroAct, { kind: 'attack' }> => x.kind === 'attack');
  if (attack && /targeting (?:the target of|that enemy)/i.test(full)) attack.onlyLast = true;
  const move = acts.find((x): x is Extract<HeroAct, { kind: 'move' }> => x.kind === 'move');
  if (move && /must end in a hex adjacent to/i.test(full)) move.endNear = true;
  const ifDo = (() => {
    const m = full.match(/If they do,?\s*(.*)$/i);
    if (!m) return undefined;
    const hurt = m[1].match(/(?:this|that) (?:ally|enemy) suffers (\d+) damage/i);
    return { xp: /gain Experience/i.test(m[1]) ? 1 : 0, hurt: hurt ? Number(hurt[1]) : 0 };
  })();
  const reflect = /acting enemy suffers damage equal to the damage suffered by the target/i.test(full);
  const simple = acts.every(x => x.kind === 'defence' || x.kind === 'heal' || (x.kind === 'condition' && isPositive(x.condition)));
  if (head.how === 'grant' && head.who === 'ally' && simple && !ifDo && !subs.some(x => x.type === 'element' && x.valueType === 'minus')) {
    // The ally performs a shield, heal or positive condition: it lands on whoever the card names.
    for (const x of acts) {
      const range = head.range;
      if (x.kind === 'defence' || x.kind === 'heal' || x.kind === 'condition') { x.range = range; x.targets = head.count; x.ally = head.who === 'ally'; x.self = Boolean(head.self); }
      out.push(x);
    }
    return { kind: 'command', how: head.how, who: head.who, range: head.range, count: head.count, acts, optional: head.optional, text: a.text ?? '' };
  }
  const cmd: Command = { kind: 'command', how: head.how, who: head.who, range: head.range, count: head.count, acts, optional: head.optional, ...(ifDo ? { ifDo } : {}), ...(reflect ? { reflect: true } : {}), text: a.text ?? '' };
  out.push(cmd);
  // A consume under the sentence pays for a better ability: the commander pays, and the bonus goes to what the commanded figure performs.
  const at = out.length - 1;
  subs.filter(x => x.type === 'element' && x.valueType === 'minus').forEach(x => ghsConsume(x, ctx, at, out));
  return cmd;
}

type Info = { /** The half's printed lines: a consume whose gain the data keeps only as a label is read from them. */ rows?: string[] };
function ghsConsume(a: GAction, ctx: { consumes: ConsumeOpt[]; info: Info } | undefined, at: number, acts: HeroAct[]) {
  if (!ctx) return;
  const parts = String(a.value).split(/[:|]/).map(low);
  const any = parts.includes('wild') || parts.includes('any');
  const els = any ? [] : parts;
  const { bonus, extra, ok } = consumeBonus(a, acts, ctx.info.rows ?? []);
  if (!ok || (!any && !els.every(e => elementList.includes(e)))) {
    // What the element buys is part of the line the table applies by hand, or nobody knows what to do with it.
    const gain = (a.subActions ?? []).map(textOf).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    acts.push({ kind: 'manual', what: 'consume', text: a.text ?? `Consume ${any ? 'any element' : parts.join(' or ')}${gain ? `: ${gain}` : ''}` });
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
  if (wrappers.has(a.type) || a.type === 'custom') return infuseOf(a.subActions ?? []);
  return [];
});

/**
 * Reads the plain sentences a card leaves as "resolve by hand" (src/engine/text-rules.ts): bonuses and
 * guards that stay with the character, damage to the figures around it, and extras on the card's attack.
 */
export function refine(acts: HeroAct[], active: HalfRead['active']): HeroAct[] {
  const out: HeroAct[] = [];
  const attackFor = (i: number) => [...out].reverse().find((x): x is Extract<HeroAct, { kind: 'attack' }> => x.kind === 'attack')
    ?? acts.slice(i + 1).find((x): x is Extract<HeroAct, { kind: 'attack' }> => x.kind === 'attack');
  acts.forEach((a, i) => {
    if (a.kind !== 'manual' || (a.what !== 'text' && a.what !== 'alternative')) { out.push(a); return; }
    const reading = readSentence(a.text, active);
    const atk = attackFor(i);
    const lastMove = () => [...out].reverse().find((y): y is Extract<HeroAct, { kind: 'move' }> => y.kind === 'move') ?? acts.slice(0, i).reverse().find((y): y is Extract<HeroAct, { kind: 'move' }> => y.kind === 'move');
    const pendingX = () => [...out].reverse().find((y): y is Extract<HeroAct, { kind: 'attack' | 'move' }> => (y.kind === 'attack' || y.kind === 'move') && y.x === 'pending');
    if (!reading || (reading.some(x => x.kind === 'xpEach' || x.kind === 'extras' || x.kind === 'attackMap' || x.kind === 'advantage' || x.kind === 'attackNear') && !atk) || (reading.some(x => x.kind === 'moveFlag') && !out.some(y => y.kind === 'move') && !acts.slice(0, i).some(y => y.kind === 'move'))
      || (reading.some(x => x.kind === 'moveIf') && !lastMove()) || (reading.some(x => x.kind === 'xIs') && !pendingX())) { out.push(a); return; }
    for (const x of reading) {
      if (x.kind === 'damage') out.push({ kind: 'damage', amount: x.amount, who: x.who, text: a.text });
      else if (x.kind === 'rule') out.push({ kind: 'rule', rule: x.rule, text: a.text });
      else if (x.kind === 'tile' || x.kind === 'blast') out.push(x.act);
      else if (x.kind === 'lootEntered') out.push({ kind: 'loot', range: 0, entered: true });
      else if (x.kind === 'moveFlag') { const mv = [...out].reverse().find((y): y is Extract<HeroAct, { kind: 'move' }> => y.kind === 'move') ?? acts.slice(0, i).reverse().find((y): y is Extract<HeroAct, { kind: 'move' }> => y.kind === 'move'); if (mv) { if (x.spare) mv.spare = true; if (x.ignoreDifficult) mv.ignoreDifficult = true; } else out.push(a); }
      else if (x.kind === 'attackMap') atk!.map = { ...(atk!.map ?? {}), ...x.map };
      else if (x.kind === 'advantage') atk!.advantage = true;
      else if (x.kind === 'attackNear') atk!.near = { range: x.range };
      else if (x.kind === 'moveIf') lastMove()!.bonusIf = { when: 'killedRound', move: x.move, xp: x.xp };
      else if (x.kind === 'xIs') pendingX()!.x = x.what;
      else if (x.kind === 'hurt') out.push({ kind: 'hurt', amount: x.amount, range: 1, targets: 1, wall: x.wall, text: a.text });
      else if (x.kind === 'xpEach') atk!.xpEach += 1;
      else if (x.kind === 'extras') { atk!.extras = [...(atk!.extras ?? []), ...x.extras]; if (x.bothAdvantage) atk!.bothAdvantage = true; }
    }
  });
  // An "X" the half never explained is no number the table can use.
  return out.map(a => ((a.kind === 'attack' || a.kind === 'move') && a.x === 'pending' ? { kind: 'manual', what: a.kind, text: `${a.kind === 'attack' ? 'Attack' : 'Move'} X (value not understood)` } as HeroAct : a));
}

/** A Secretariat card half, from its action tree. `flags` are the card's own: lost, persistent and round markers outside the tree. */
export function readGhsHalf(half: CardHalf): HalfRead {
  const r = empty();
  const tree = joinAreas(joinHeaders((half.actions ?? []) as GAction[]));
  const marks = { xp: 0, lost: false, round: false, persistent: false, slots: [] as number[] };
  cardMarks(tree, marks);
  const moved = { ref: null as HeroAct | null };
  const ctx = { consumes: r.consumes, info: { rows: half.rows ?? [] } as Info };
  for (const a of tree) readGhsAction(a, r.acts, moved, ctx);
  r.infuse = infuseOf(tree);
  r.xp = marks.xp || half.xp || 0;
  r.lost = marks.lost || half.lost;
  r.active = half.active ?? (marks.persistent ? 'Persistent' : marks.round ? 'Round' : null);
  if (r.active === 'Persistent') r.slots = marks.slots;
  r.acts = refine(r.acts, r.active);
  return finish(r, []);
}

/** Reads a half whichever way the import wrote it. A half without structure (an old import or a fixture) falls back to its `effects`. */
export function readHalf(half: CardHalf): HalfRead {
  if (half.actions) return readGhsHalf(half);
  // Earlier Secretariat caches store a nested ability summary alongside parsed
  // effects. Its { attack: { Attack: 2 } } is not a flat fixture attack value.
  if (isFixtureHalf(half)) return readFixtureHalf(half);
  if (half.effects?.length && half.slots) return readEffectsHalf(half);
  if (half.effects && !half.abilities) return readEffectsHalf(half);
  if (half.effects?.length && !Object.keys((half.abilities ?? {}) as object).length) return readEffectsHalf(half);
  return readDigitalHalf(half);
}

const fixtureKeys = ['xp', 'bonus', 'ally', 'slots', 'move', 'jump', 'fly', 'attack', 'range', 'targets', 'aoe', 'push', 'pull', 'pierce', 'conditions', 'infuse', 'consume', 'shield', 'retaliate', 'heal', 'loot', 'summon'];
/** A hand-made zoo half: its abilities are a flat `HalfAction` (lower-case keys, plain values). */
export function isFixtureHalf(half: CardHalf): boolean {
  const a = half.abilities;
  return Array.isArray(half.effects) && Boolean(a) && typeof a === 'object' && Object.keys(a as object).length > 0 && Object.entries(a as object).every(([k, v]) =>
    fixtureKeys.includes(k) && (!['attack', 'move', 'heal', 'shield', 'retaliate'].includes(k) || typeof v === 'number'));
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
    case 'loot': return a.entered ? 'Loot each hex entered' : `Loot ${a.range}`;
    case 'damage': return `${a.who === 'self' ? 'Suffer' : `All adjacent ${a.who === 'both' ? 'allies and enemies' : a.who} suffer`} ${a.amount} damage`;
    case 'rule': return a.text;
    case 'tile': return a.text.replace(/\s+/g, ' ');
    case 'blast': return a.text;
    case 'command': return a.text.replace(/\s+/g, ' ').replace(/:\s*,/, ':');
    case 'hurt': return a.text;
    case 'if': return a.text;
    case 'manual': return a.text;
  }
}

export type Anchor = Hex;
