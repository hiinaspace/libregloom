// Reads Gloomhaven Secretariat's open game data (github.com/Lurkars/gloomhavensecretariat,
// `data/<edition>/`) into the same neutral records the Digital importer writes,
// so every edition it covers (Gloomhaven, Jaws of the Lion, Gloomhaven Second
// Edition, Frosthaven, Crimson Scales, ...) plays on the same table.
//
// Secretariat is a tracker, not a map editor: it has no hex layout for its
// scenarios. Each room gets a generated placeholder layout (see `layoutRooms`)
// until real maps are imported. Story and scenario-book prose are not part of
// its data either.
import type { Hex } from '../hex';
import type { ScenarioLayout } from './tts';
import type {
  CardHalf, ImportedCard, ImportedClass, ImportedItem, ImportedModifier, ImportedModifierDeck, ImportedMonster,
  ImportedMonsterClass, ImportedPerk, ImportedProp, ImportedRoom, ImportedScenario, Placement,
} from './digital';

// 3 added the action tree of character card halves (CardHalf.actions).
export const GHS_IMPORTER_VERSION = 3;

export interface GAction {
  type: string; value?: unknown; valueType?: string; valueObject?: unknown; subActions?: GAction[]; small?: boolean;
  /** Set by `slimActions`: the English text of a node the hero reader does not run. */
  text?: string;
}
type Json = Record<string, unknown>;

// ---- labels ---------------------------------------------------------------

/** Secretariat's label tree (label/en.json merged with label/spoiler/en.json), keyed without the leading "data.". */
export class Labels {
  constructor(private readonly tree: Json, private readonly classNames: Map<string, string> = new Map()) {}

  lookup(path: string): string | undefined {
    let node: unknown = this.tree;
    for (const part of path.split('.')) {
      if (!node || typeof node !== 'object') return undefined;
      node = (node as Json)[part];
    }
    if (node && typeof node === 'object') node = (node as Json)[''];
    return typeof node === 'string' ? node : undefined;
  }

  /** Expands %data.*% and %game.*% placeholders to English text. */
  expand(text: string, depth = 0): string {
    if (depth > 4) return text;
    const out = text.replace(/%([^%\s]+)%/g, (_, key: string) => this.placeholder(key, depth));
    return out.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  }

  private placeholder(key: string, depth: number): string {
    if (/^(data|game)\.section:/.test(key)) return `section ${key.split(':')[1]}`;
    if (/^game\.scenarioNumber:/.test(key)) return `scenario ${key.split(':')[1]}`;
    if (key.startsWith('data.')) {
      const hit = this.lookup(key.slice(5));
      if (hit !== undefined) return this.expand(hit, depth + 1);
      const tail = key.split('.').pop() ?? key;
      return humanize(tail.replace(/^(gh2e|fh|gh|jotl|cs|fc|toa)-/, ''));
    }
    const [path, arg] = key.split(':');
    const parts = path.split('.');
    if (parts[0] !== 'game') return humanize(parts[parts.length - 1]);
    const kind = parts[1];
    if (kind === 'characterIcon') return this.classNames.get(parts[2]) ?? humanize(parts[2] ?? '');
    if (kind === 'condition' || kind === 'element') return parts[2] ?? '';
    if (kind === 'action') {
      const name = humanize(parts[2] ?? '');
      if (parts[3] === 'valueSign' && arg !== undefined) return `${signed(arg)} ${name}`;
      return arg !== undefined ? `${name} ${arg}` : name;
    }
    if (kind === 'damage') return `${arg ?? ''} damage`.trim();
    if (kind === 'customAction') return humanize((arg ?? '').replace(/^(gh2e|fh|gh|jotl|cs)-/, ''));
    if (kind === 'card' || kind === 'items' || kind === 'resource' || kind === 'loot') return humanize(parts[2] ?? arg ?? '');
    return humanize(parts[parts.length - 1]) + (arg !== undefined ? ` ${arg}` : '');
  }
}

const signed = (v: string) => (/^[+-]/.test(v) ? v : `+${v}`);
export const humanize = (s: string) => s.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  .replace(/^./, c => c.toUpperCase());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---- actions → text -------------------------------------------------------

const valueText = (a: GAction, labels: Labels) => {
  const v = a.value;
  const raw = typeof v === 'string' ? labels.expand(v) : v === undefined ? '' : String(v);
  if (a.valueType === 'plus' || a.valueType === 'add' || a.valueType === 'addition') return `+${raw}`;
  if (a.valueType === 'minus' || a.valueType === 'subtract') return `-${raw}`;
  return raw;
};

const wrappers = new Set(['concatenation', 'grid', 'box', 'forceBox', 'boxFhSubActions', 'fontSize', 'identity', 'extra', 'monsterType']);

/** One line of English for an action and its sub-actions. */
export function actionText(a: GAction, labels: Labels): string {
  const subs = (a.subActions ?? []).map(x => actionText(x, labels)).filter(Boolean);
  const join = (head: string) => [head, ...subs].filter(Boolean).join(', ');
  const v = () => valueText(a, labels);
  switch (a.type) {
    case 'card': case 'concatenationSpacer': return '';
    case 'attack': return join(`Attack ${v()}`);
    case 'move': return join(`Move ${v()}`);
    case 'range': return join(`Range ${v()}`);
    case 'target': return join(typeof a.value === 'string' && !/^\d+$/.test(a.value) ? labels.expand(a.value) : `Target ${v()}`);
    case 'heal': return join(`Heal ${v()}`);
    case 'shield': return join(`Shield ${v()}`);
    case 'retaliate': return join(`Retaliate ${v()}`);
    case 'pierce': return join(`Pierce ${v()}`);
    case 'push': return join(`Push ${v()}`);
    case 'pull': return join(`Pull ${v()}`);
    case 'teleport': return join(`Teleport ${v()}`);
    case 'loot': return join(`Loot ${v()}`);
    case 'jump': return join('Jump');
    case 'swing': return join(`Swing ${v()}`);
    case 'damage': return join(`${a.valueType === 'add' ? 'Add' : 'Deal'} ${v()} damage`);
    case 'sufferDamage': return join(`Suffer ${v()} damage`);
    case 'special': return join(`Special ability ${v()}`);
    case 'condition': return join(cap(String(a.value)));
    case 'element': {
      const el = String(a.value).split(/[:|]/).join(' or ');
      if (a.valueType === 'minus') return subs.length ? `Consume ${el}: ${subs.join(', ')}` : `Consume ${el}`;
      return join(`Infuse ${el}`);
    }
    case 'elementHalf': return join(`Infuse ${String(a.value).split(/[:|]/).join(' or ')}`);
    case 'area': return join(`Area of ${String(a.value).split('|').filter(h => /target/.test(h)).length} target hexes`);
    case 'specialTarget': {
      const t = String(a.value);
      return join(t === 'self' ? 'Self' : t === 'allies' ? 'All allies' : t === 'ally' ? 'One ally' : t === 'allyAffectRange' ? 'All allies in range' : humanize(t));
    }
    case 'summon': {
      const s = (Array.isArray(a.valueObject) ? a.valueObject[0] : a.valueObject) as Json | undefined;
      if (s && typeof s === 'object' && 'monster' in s) return join(`Summon ${humanize(String((s.monster as Json).name))}`);
      if (s && typeof s === 'object') {
        const stats = [`${s.health} HP`, s.movement !== undefined ? `Move ${s.movement}` : '', s.attack !== undefined ? `Attack ${s.attack}` : '', s.range ? `Range ${s.range}` : '', s.flying ? 'flying' : '']
          .filter(Boolean).join(', ');
        return join(`Summon ${labels.lookup(`summon.${s.name}`) ?? humanize(String(s.name))} (${stats})`);
      }
      return join('Summon');
    }
    case 'spawn': {
      const list = (Array.isArray(a.valueObject) ? a.valueObject : []) as { monster?: { name?: string } }[];
      return join(`Spawn ${list.map(x => humanize(String(x.monster?.name ?? 'monster'))).join(', ')}`);
    }
    case 'grant': return `${a.value ? labels.expand(String(a.value)) : 'Grant'}: ${subs.join(', ')}`;
    case 'custom': case 'nonCalc': case 'switchType': case 'box':
      return join(typeof a.value === 'string' ? labels.expand(a.value) : '');
    default:
      if (wrappers.has(a.type)) return subs.join(a.type === 'concatenation' ? ' ' : ', ');
      return join(a.value !== undefined && typeof a.value !== 'object' ? `${humanize(a.type)} ${v()}` : humanize(a.type));
  }
}

// ---- structured effects ---------------------------------------------------

/** What the table applies automatically when a card half (or monster ability) is played. */
export type HalfEffect =
  | { type: 'attack'; value: number; range: number; target: number; pierce: number; conditions: string[]; push: number; pull: number; area: boolean; all: boolean }
  | { type: 'move'; value: number; jump: boolean; teleport: boolean }
  | { type: 'heal'; value: number; self: boolean; range: number }
  | { type: 'shield' | 'retaliate'; value: number; self: boolean; range: number }
  | { type: 'condition'; name: string; self: boolean; range: number }
  | { type: 'loot'; value: number }
  | { type: 'consume'; elements: string[]; bonus: ConsumeBonus; effects: HalfEffect[] };
export interface ConsumeBonus { attack?: number; range?: number; target?: number; move?: number; heal?: number; shield?: number; pierce?: number; push?: number; pull?: number; conditions?: string[]; xp?: number }
/** An enhancement sticker spot: the action it improves and the sticker shapes it takes. */
export interface EnhanceSlot { path: string; action: string; value: string | number | null; shapes: string[]; multi: boolean }

const POSITIVE = ['strengthen', 'invisible', 'regenerate', 'ward', 'bless', 'safeguard', 'dodge', 'empower'];
const numeric = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined);

function consumeOf(a: GAction): HalfEffect {
  const bonus: ConsumeBonus = {};
  const effects: HalfEffect[] = [];
  const add = (key: keyof Omit<ConsumeBonus, 'conditions'>, v: number) => { bonus[key] = (bonus[key] ?? 0) + v; };
  for (const s of a.subActions ?? []) {
    const n = numeric(s.value);
    const relative = s.valueType === 'add' || s.valueType === 'addition' || s.valueType === 'plus';
    if (wrappers.has(s.type)) { const inner = consumeOf({ ...a, subActions: s.subActions }); if (inner.type === 'consume') { Object.assign(bonus, { ...inner.bonus, conditions: [...(bonus.conditions ?? []), ...(inner.bonus.conditions ?? [])] }); effects.push(...inner.effects); } continue; }
    if (s.type === 'condition') { bonus.conditions = [...(bonus.conditions ?? []), String(s.value)]; continue; }
    if (n !== undefined && relative && ['attack', 'range', 'target', 'move', 'heal', 'shield', 'pierce', 'push', 'pull'].includes(s.type)) { add(s.type as keyof Omit<ConsumeBonus, 'conditions'>, n); continue; }
    if (s.type === 'pierce' && n !== undefined) { add('pierce', n); continue; }
    if ((s.type === 'push' || s.type === 'pull') && n !== undefined) { add(s.type, n); continue; }
    effects.push(...effectsOf([s]));
  }
  return { type: 'consume', elements: String(a.value).split(/[:|]/), bonus, effects };
}

/**
 * Wrappers whose contents are alternatives or conditional extras (identity
 * forms, "extra" text, Frosthaven boxes): never applied automatically.
 */
const conditionalWrappers = new Set(['identity', 'extra', 'boxFhSubActions', 'box', 'monsterType']);

/**
 * Structured effects of a half's top-level actions. Prose ("custom") actions
 * are left to the players, and so is anything inside them: Secretariat
 * nests a conditional effect ("If an enemy has died this round, perform:
 * Heal 1") under its prose, while prose beside an effect is a separate
 * sentence of the card.
 */
export function effectsOf(actions: GAction[]): HalfEffect[] {
  return collectEffects(actions);
}
function collectEffects(actions: GAction[]): HalfEffect[] {
  const out: HalfEffect[] = [];
  for (const a of actions) {
    if (conditionalWrappers.has(a.type)) continue;
    if (wrappers.has(a.type)) { out.push(...collectEffects(a.subActions ?? [])); continue; }
    const subs = a.subActions ?? [];
    const target = subs.find(s => s.type === 'specialTarget');
    const range = numeric(subs.find(s => s.type === 'range')?.value) ?? 0;
    const self = target?.value === 'self';
    const v = numeric(a.value);
    const consumes = subs.filter(s => s.type === 'element' && s.valueType === 'minus').map(consumeOf);
    switch (a.type) {
      case 'attack':
        if (v !== undefined && !a.valueType) {
          out.push({
            type: 'attack', value: v, range, target: numeric(subs.find(s => s.type === 'target')?.value) ?? 1,
            pierce: numeric(subs.find(s => s.type === 'pierce')?.value) ?? 0,
            conditions: subs.filter(s => s.type === 'condition' && !POSITIVE.includes(String(s.value))).map(s => String(s.value)),
            push: numeric(subs.find(s => s.type === 'push')?.value) ?? 0, pull: numeric(subs.find(s => s.type === 'pull')?.value) ?? 0,
            area: subs.some(s => s.type === 'area'), all: target?.value === 'all' || /all/.test(String(target?.value ?? '')),
          });
          // Positive conditions on an attack ("Attack 2, Strengthen self") go to the attacker.
          for (const s of subs.filter(x => x.type === 'condition' && POSITIVE.includes(String(x.value)))) out.push({ type: 'condition', name: String(s.value), self: true, range: 0 });
        }
        break;
      case 'move': case 'jump': case 'teleport':
        if (v !== undefined && !a.valueType) out.push({ type: 'move', value: v, jump: a.type === 'jump' || subs.some(s => s.type === 'jump'), teleport: a.type === 'teleport' });
        break;
      case 'heal':
        if (v !== undefined && !a.valueType) out.push({ type: 'heal', value: v, self: self || (!range && !target), range });
        break;
      case 'shield': case 'retaliate':
        if (v !== undefined && !a.valueType) out.push({ type: a.type, value: v, self: !target || self, range });
        break;
      case 'condition':
        out.push({ type: 'condition', name: String(a.value), self: self || (POSITIVE.includes(String(a.value)) && !range && !target), range });
        break;
      case 'loot':
        if (v !== undefined) out.push({ type: 'loot', value: v });
        break;
      case 'element':
        if (a.valueType === 'minus') out.push(consumeOf(a));
        break;
    }
    out.push(...consumes);
  }
  return out;
}

/** Whether an action hits several targets (an area, Target 2+, or "all"). */
const multiTarget = (a: GAction) => (a.subActions ?? []).some(s => s.type === 'area' || (s.type === 'target' && (numeric(s.value) ?? 1) > 1) || (s.type === 'specialTarget' && /all/.test(String(s.value))));

/**
 * Every action with enhancement stickers, by path ("2" or "2.0" for a
 * sub-action). Multi-target comes from the root action, so a range sticker on
 * a Target 2 attack counts as multi-target. An area slot keeps its hex
 * pattern as its value.
 */
export function slotsOf(actions: GAction[], prefix = '', rootMulti: boolean | null = null): EnhanceSlot[] {
  const out: EnhanceSlot[] = [];
  actions.forEach((a, i) => {
    const path = prefix ? `${prefix}.${i}` : String(i);
    const multi = rootMulti ?? multiTarget(a);
    const types = (a as { enhancementTypes?: string[] }).enhancementTypes;
    if (types?.length) {
      out.push({ path, action: a.type === 'condition' || a.type === 'element' ? `${a.type}:${a.value}` : a.type, value: (numeric(a.value) ?? (typeof a.value === 'string' ? a.value : null)) as string | number | null, shapes: types, multi });
    }
    // Wrappers pass their children through as roots of their own.
    out.push(...slotsOf(a.subActions ?? [], path, wrappers.has(a.type) ? rootMulti : multi));
  });
  return out;
}

// ---- character cards and classes ----------------------------------------

/** The first top-level attack and move, for the table's default action values. */
function halfAbilities(actions: GAction[]) {
  const out: Json = {};
  const num = (x: unknown) => (typeof x === 'number' ? x : /^\d+$/.test(String(x)) ? Number(x) : undefined);
  for (const a of actions) {
    if (a.type === 'attack' && !('attack' in out)) {
      const value = num(a.value);
      if (value !== undefined) {
        const range = a.subActions?.find(s => s.type === 'range');
        out.attack = { Attack: value, ...(range && num(range.value) !== undefined ? { Range: num(range.value) } : {}) };
      }
    }
    if (a.type === 'move' && !('move' in out) && num(a.value) !== undefined) out.move = { Move: num(a.value) };
  }
  return out;
}

const infusions = (actions: GAction[]): string[] => actions.flatMap((a): string[] => {
  if (a.type === 'element' && a.valueType !== 'minus' && !String(a.value).includes(':')) return [String(a.value)];
  if (wrappers.has(a.type)) return infusions(a.subActions ?? []);
  return [];
});

/** Action types the hero reader runs from their numbers alone; every other node keeps its text for the by-hand prompt. */
const structural = new Set(['attack', 'move', 'jump', 'fly', 'teleport', 'range', 'target', 'pierce', 'push', 'pull', 'heal', 'shield', 'retaliate', 'loot', 'condition', 'element', 'area', 'specialTarget', 'card', 'concatenation', 'concatenationSpacer', 'grid', 'fontSize', 'forceBox']);
/** The tree of a card half without the display fields; prose and unknown nodes carry their English text. */
export function slimActions(actions: GAction[], labels: Labels): GAction[] {
  return actions.map(a => {
    const out: GAction = { type: a.type };
    if (a.value !== undefined) out.value = a.value;
    if (a.valueType !== undefined) out.valueType = a.valueType;
    if (a.type === 'summon' && a.valueObject !== undefined) out.valueObject = a.valueObject;
    if (!structural.has(a.type)) (out as GAction & { text?: string }).text = actionText(a, labels);
    if (a.subActions?.length) out.subActions = slimActions(a.subActions, labels);
    return out;
  });
}

export function readCard(doc: Json, classId: string, labels: Labels, edition: string): ImportedCard {
  const side = (bottom: boolean): CardHalf => {
    const actions = ((bottom ? doc.bottomActions : doc.actions) ?? []) as GAction[];
    const rows = actions.map(a => actionText(a, labels)).filter(Boolean);
    const persistent = bottom ? doc.bottomPersistent : doc.persistent;
    const round = bottom ? doc.bottomRound : doc.round;
    const lost = Boolean(bottom ? doc.bottomLost ?? doc.bottomLoss : doc.lost ?? doc.loss);
    const infuse = infusions(actions);
    return {
      rows, abilities: halfAbilities(actions), xp: Number((bottom ? doc.bottomXp : doc.xp) ?? 0), lost,
      effects: effectsOf(actions), slots: slotsOf(actions), actions: slimActions(actions, labels),
      ...(infuse.length ? { infuse } : {}),
      ...(persistent ? { active: 'Persistent' as const } : round ? { active: 'Round' as const } : {}),
    };
  };
  const name = String(doc.name);
  return {
    id: Number(doc.cardId), key: `${edition}/${classId}/${doc.cardId}`, name: labels.lookup(`ability.${name}`) ?? name, classId,
    level: typeof doc.level === 'number' ? doc.level : String(doc.level ?? 'X'),
    initiative: Number(doc.initiative ?? 99), top: side(false), bottom: side(true),
  };
}

export function className(doc: Json, labels: Labels) {
  return labels.lookup(`character.${doc.edition}.${doc.name}`) ?? humanize(String(doc.characterClass ?? doc.name));
}

export function readGhsClass(doc: Json, cards: ImportedCard[], labels: Labels): ImportedClass {
  const id = String(doc.name);
  const stats = ((doc.stats ?? []) as { level: number; health: number }[]).slice().sort((a, b) => a.level - b.level);
  return {
    id, name: className(doc, labels), health: stats.map(s => Number(s.health)), handSize: Number(doc.handSize ?? 10),
    cardIds: cards.filter(c => c.classId === id).map(c => c.id),
    ...(doc.spoiler === true ? { locked: true } : {}),
    ...(typeof doc.unlockEvent === 'string' ? { unlockEvent: doc.unlockEvent } : {}),
    ...(Array.isArray(doc.masteries) ? { masteries: (doc.masteries as string[]).map(m => labels.expand(m)) } : {}),
  };
}

// ---- summons --------------------------------------------------------------

export interface ImportedSummon {
  id: string; classId: string; name: string; cardId: string | null; level: number;
  health: string | number; attack: string | number; movement: number; range: number; flying: boolean; notes: string[];
}
export function readSummons(doc: Json, cards: Json[], labels: Labels): ImportedSummon[] {
  const out: ImportedSummon[] = [];
  const classId = String(doc.name);
  const add = (s: Json, cardId: string | null) => {
    const id = `${classId}:${s.name}`;
    if (out.some(x => x.id === id)) return;
    if (s.health === undefined) return; // trap and token "summons" have no figure
    const notes = [s.action, s.additionalAction].filter(Boolean).map(a => actionText(a as GAction, labels));
    out.push({
      id, classId, name: labels.lookup(`summon.${s.name}`) ?? humanize(String(s.name)), cardId, level: Number(s.level ?? 1),
      health: s.health as number, attack: (s.attack ?? 0) as number, movement: Number(s.movement ?? 0), range: Number(s.range ?? 0),
      flying: s.flying === true, notes,
    });
  };
  for (const s of (doc.availableSummons ?? []) as Json[]) add(s, s.cardId ? String(s.cardId) : null);
  const walk = (actions: GAction[], cardId: string) => {
    for (const a of actions) {
      if (a.type === 'summon' && a.valueObject && !Array.isArray(a.valueObject)) add(a.valueObject as Json, cardId);
      walk(a.subActions ?? [], cardId);
    }
  };
  for (const c of cards) walk([...((c.actions ?? []) as GAction[]), ...((c.bottomActions ?? []) as GAction[])], String(c.cardId));
  return out;
}

// ---- attack modifiers and perks -----------------------------------------

const amValue: Record<string, string> = {
  plus0: '+0', plus1: '+1', plus2: '+2', plus3: '+3', plus4: '+4', plusX: '+X', minus1: '-1', minus2: '-2', double: 'x2', null: 'null',
  bless: 'bless', curse: 'curse', minus1extra: '-1',
};

export function modifierLabel(am: Json, labels: Labels): string {
  const value = amValue[String(am.type)] ?? String(am.type);
  const effects = ((am.effects ?? []) as GAction[]).map(e => {
    if (e.type === 'condition') return cap(String(e.value));
    if (e.type === 'element') return cap(String(e.value));
    if (e.type === 'elementHalf') return String(e.value).split(/[:|]/).map(cap).join('/');
    // Prose stays in quotes so the table never auto-applies a word inside it.
    if (e.type === 'custom') return `“${labels.expand(String(e.value))}”`;
    if (e.type === 'target') return 'Add target';
    return e.value !== undefined && typeof e.value !== 'object' ? `${cap(e.type)} ${e.value}` : cap(e.type);
  });
  const rolling = am.rolling === true;
  return [rolling ? 'Rolling' : '', rolling && value === '+0' && effects.length ? '' : value, ...effects].filter(Boolean).join(' ');
}

export function readModifier(label: string, shuffle = false): ImportedModifier {
  const rolling = /^Rolling\b/.test(label);
  const m = label.replace(/^Rolling\s*/, '').match(/^(x2|null|bless|curse|[+-]\d+)/);
  const v = m?.[1] ?? '+0';
  const value = v === 'bless' ? 'x2' : v === 'curse' ? 'null' : v;
  return { id: label, value, label, rolling, shuffle: shuffle || value === 'x2' || value === 'null' };
}

export const STANDARD_DECK = ['+0', '+0', '+0', '+0', '+0', '+0', '+1', '+1', '+1', '+1', '+1', '-1', '-1', '-1', '-1', '-1', '+2', '-2', 'x2', 'null'];

export function readPerks(doc: Json, labels: Labels): ImportedPerk[] {
  const classId = String(doc.name);
  return ((doc.perks ?? []) as Json[]).map((p, i): ImportedPerk => {
    const groups = ((p.cards ?? []) as { count: number; attackModifier: Json }[]).map(c => ({ count: Number(c.count ?? 1), label: modifierLabel(c.attackModifier, labels) }));
    const expandList = (list: typeof groups) => list.flatMap(g => Array(g.count).fill(g.label) as string[]);
    let add: string[] = []; let remove: string[] = [];
    if (p.type === 'add') add = expandList(groups);
    else if (p.type === 'remove') remove = expandList(groups);
    else if (p.type === 'replace') { remove = expandList(groups.slice(0, 1)); add = expandList(groups.slice(1)); }
    const custom = typeof p.custom === 'string' ? labels.expand(p.custom) : '';
    const describe = (list: typeof groups) => list.map(g => `${g.count} “${g.label}”`).join(' and ');
    const text = custom || (p.type === 'replace' ? `Replace ${describe(groups.slice(0, 1))} with ${describe(groups.slice(1))}`
      : p.type === 'add' ? `Add ${describe(groups)}` : p.type === 'remove' ? `Remove ${describe(groups)}` : humanize(String(p.type)));
    return {
      id: `${classId}:${i + 1}`, classId, name: text, text, available: Number(p.count ?? 1), add, remove,
      ignoreScenarioEffects: /ignore (negative )?scenario effects/i.test(text), ignoreItemEffects: /ignore (negative )?item effects/i.test(text),
    };
  });
}

// ---- monsters -------------------------------------------------------------

/** Whether `evalFormula` can read a formula (Secretariat also uses X and V, values the scenario book sets). */
export const formulaSupported = (formula: string | number) => typeof formula === 'number' || tokenize(String(formula), {}) !== null;

const KNOWN_VARS = ['C', 'L', 'R', 'H', 'N', 'P', 'F'];
/** Splits an expression into tokens; null when it holds anything the evaluator does not read. */
function tokenize(text: string, vars: Record<string, number>): (string | number)[] | null {
  const src = text.trim().replace(/^\[(.*)\]$/, '$1').replace(/Math\.(floor|ceil|round|min|max|abs)/g, (_, f: string) => `@${f}`);
  const out: (string | number)[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ') { i++; continue; }
    const rest = src.slice(i);
    const num = rest.match(/^\d+(\.\d+)?/);
    if (num) { out.push(Number(num[0])); i += num[0].length; continue; }
    const fn = rest.match(/^@(floor|ceil|round|min|max|abs)/);
    if (fn) { out.push(`@${fn[1]}`); i += fn[0].length; continue; }
    const word = rest.match(/^(true|false)\b/);
    if (word) { out.push(word[1] === 'true' ? 1 : 0); i += word[0].length; continue; }
    const op = rest.match(/^(==|!=|<=|>=|&&|\|\||[-+*/%()<>!,x?:])/);
    if (op) { out.push(op[1] === 'x' ? '*' : op[1]); i += op[1].length; continue; }
    if (/^[A-Z]$/.test(c)) {
      if (!(c in vars) && !KNOWN_VARS.includes(c)) return null;
      out.push(`$${c}`); i++; continue;
    }
    return null;
  }
  return out;
}

/**
 * Evaluates a Secretariat expression: stats ("7xC", "C+2", "[Math.floor(7xC/2)]")
 * and rule conditions ("R == 1", "R % 2 == 0 && C > 2"). Variables: C
 * characters, L level, R round, H max health, N standee number, P prosperity.
 * Booleans come back as 1 and 0. Unreadable expressions give 0.
 */
export function evalExpr(expr: string | number, vars: Record<string, number>): number {
  if (typeof expr === 'number') return expr;
  const t = tokenize(expr, vars);
  if (!t) return 0;
  let i = 0;
  const eat = (v: string) => { if (t[i] === v) { i++; return true; } return false; };
  const primary = (): number => {
    const tok = t[i++];
    if (typeof tok === 'number') return tok;
    if (tok === '(') { const v = ternary(); eat(')'); return v; }
    if (tok === '-') return -primary();
    if (tok === '!') return primary() ? 0 : 1;
    if (typeof tok === 'string' && tok.startsWith('$')) return vars[tok.slice(1)] ?? 0;
    if (typeof tok === 'string' && tok.startsWith('@')) {
      eat('('); const args = [ternary()]; while (eat(',')) args.push(ternary()); eat(')');
      const f = tok.slice(1) as 'floor' | 'ceil' | 'round' | 'min' | 'max' | 'abs';
      return (Math[f] as (...n: number[]) => number)(...args);
    }
    return 0;
  };
  const product = (): number => { let v = primary(); for (;;) { if (eat('*')) v *= primary(); else if (eat('/')) v /= primary(); else if (eat('%')) v %= primary(); else return v; } };
  const sum = (): number => { let v = product(); for (;;) { if (eat('+')) v += product(); else if (eat('-')) v -= product(); else return v; } };
  const compare = (): number => {
    const v = sum(); const op = t[i];
    if (op === '<' || op === '>' || op === '<=' || op === '>=' || op === '==' || op === '!=') {
      i++; const r = sum();
      return Number(op === '<' ? v < r : op === '>' ? v > r : op === '<=' ? v <= r : op === '>=' ? v >= r : op === '==' ? v === r : v !== r);
    }
    return v;
  };
  const and = (): number => { let v = compare(); while (eat('&&')) { const r = compare(); v = Number(Boolean(v) && Boolean(r)); } return v; };
  const or = (): number => { let v = and(); while (eat('||')) { const r = and(); v = Number(Boolean(v) || Boolean(r)); } return v; };
  const ternary = (): number => { const c = or(); if (eat('?')) { const a = ternary(); eat(':'); const b = ternary(); return c ? a : b; } return c; };
  const v = ternary();
  return Number.isFinite(v) ? v : 0;
}

/**
 * A stat or formula such as "7xC", "C+2" or "(3xC)/2"; C is the number of
 * characters, L the scenario (or character) level. Rounded to the nearest
 * whole number, as Secretariat's EntityValueFunction does.
 */
export function evalFormula(formula: string | number, C: number, L: number, more: Record<string, number> = {}): number {
  return Math.round(evalExpr(formula, { C, L, ...more }));
}

interface GStat { level: number; type?: string; health?: number | string; movement?: number; attack?: number | string; range?: number; actions?: GAction[]; immunities?: string[]; special?: GAction[][] }

/** Monster stat block → Digital-style level record (Health, Move, Attack, ... plus Formulas for values that depend on the party). */
function levelRecord(stat: GStat, flying: boolean, labels: Labels): Json {
  const rec: Json = {};
  const formulas: Json = {};
  const put = (key: string, v: unknown) => {
    if (v === undefined) return;
    if (typeof v === 'number') rec[key] = v;
    else if (/^\d+$/.test(String(v))) rec[key] = Number(v);
    else { formulas[key] = String(v); rec[key] = 0; }
  };
  put('Health', stat.health); put('Move', stat.movement); put('Attack', stat.attack); put('Range', stat.range);
  const conditions: string[] = []; const notes: string[] = [];
  for (const a of stat.actions ?? []) {
    const n = typeof a.value === 'number' ? a.value : /^\d+$/.test(String(a.value)) ? Number(a.value) : undefined;
    if (a.type === 'shield' && n !== undefined) rec.Shield = n;
    else if (a.type === 'retaliate' && n !== undefined) {
      rec.Retaliate = n;
      const range = a.subActions?.find(s => s.type === 'range');
      if (range) rec.RetaliateRange = Number(range.value);
    } else if (a.type === 'pierce' && n !== undefined) rec.Pierce = n;
    else if (a.type === 'target' && n !== undefined) rec.Target = n;
    else if (a.type === 'condition') conditions.push(String(a.value));
    else notes.push(actionText(a, labels));
  }
  for (const [i, special] of (stat.special ?? []).entries()) notes.push(`Special ${i + 1}: ${special.map(a => actionText(a, labels)).filter(Boolean).join('; ')}`);
  if (flying) rec.Flying = true;
  if (conditions.length) rec.Conditions = conditions;
  if (stat.immunities?.length) rec.Immunities = stat.immunities;
  if (Object.keys(formulas).length) rec.Formulas = formulas;
  if (notes.filter(Boolean).length) rec.Notes = notes.filter(Boolean);
  return rec;
}

export function readMonster(doc: Json, labels: Labels, deckIds: number[]): ImportedMonsterClass[] {
  const id = String(doc.name);
  const base = (doc.baseStat ?? {}) as GStat;
  const stats = (doc.stats ?? []) as GStat[];
  const boss = doc.boss === true || base.type === 'boss';
  const name = labels.expand(labels.lookup(`monster.${id}`) ?? humanize(id));
  const flying = doc.flying === true;
  const levels = (type: string) => Array.from({ length: 8 }, (_, level) => {
    const s = stats.find(x => x.level === level && (x.type ?? base.type ?? 'normal') === type);
    if (!s) return {};
    const merged = { ...base, ...s, actions: s.actions ?? base.actions, immunities: s.immunities ?? base.immunities };
    return levelRecord(merged, flying, labels);
  });
  const count = Number(doc.standeeCount ?? doc.count ?? 6);
  if (boss) return [{ id, name, standeeLimit: count, deck: deckIds, levels: levels('boss'), eliteId: null }];
  const normal: ImportedMonsterClass = { id, name, standeeLimit: count, deck: deckIds, levels: levels('normal'), eliteId: `${id}:elite` };
  return [normal, { id: `${id}:elite`, name: `Elite ${name}`, standeeLimit: count, deck: deckIds, levels: levels('elite'), eliteId: null }];
}

/**
 * Whom a monster ability reaches, from its sub-actions: `Filter` (Self, Ally, Enemy), `Range` and `Target` (-1 for
 * all), in the Digital importer's keys. What it cannot place stays as `text`, which keeps the ability by hand.
 */
function readScope(subs: GAction[], labels: Labels, filter: string | string[]): { rec: Json; text: string[] } {
  const rec: Json = {}; const text: string[] = [];
  let chosen: string | string[] | null = null;
  for (const s of subs) {
    const v = String(s.value);
    let m: RegExpMatchArray | null;
    if (s.type === 'specialTarget' && v === 'self') chosen = 'Self';
    else if (s.type === 'specialTarget' && (m = v.match(/^(enemiesRange|alliesRangeAffect|selfAlliesRange):(\d+)$/))) {
      chosen = m[1] === 'enemiesRange' ? 'Enemy' : m[1] === 'alliesRangeAffect' ? 'Ally' : ['Self', 'Ally']; rec.Range = Number(m[2]); rec.Target = -1;
    } else if (s.type === 'specialTarget' && (v === 'enemiesAdjacent' || v === 'enemyAdjacent')) { chosen = 'Enemy'; rec.Range = 1; rec.Target = v === 'enemiesAdjacent' ? -1 : 1; }
    else if (s.type === 'specialTarget' && v === 'alliesAdjacentAffect') { chosen = 'Ally'; rec.Range = 1; rec.Target = -1; }
    else if (s.type === 'range' && typeof s.value === 'number' && !s.valueType) rec.Range = s.value;
    else if (s.type === 'target' && typeof s.value === 'number') rec.Target = s.value;
    else if (s.type === 'target' && v === '%game.target.all%') rec.Target = -1;
    else { const t = actionText(s, labels); if (t) text.push(t); }
  }
  rec.Filter = chosen ?? filter;
  return { rec, text };
}

export interface GhsMonsterCard {
  id: number; file: string; initiative: number; shuffle: boolean; name: string;
  data: { Abilities: Record<string, Json>; Consumes?: Record<string, { Elements: string[]; Abilities: Record<string, Json> }>; Infuse?: string[] };
}

/** A monster ability card: move and attack as changes to the base stats, everything else as text. */
export function readMonsterCard(doc: Json, id: number, deck: string, labels: Labels): GhsMonsterCard {
  const abilities: Record<string, Json> = {};
  const consumes: Record<string, { Elements: string[]; Abilities: Record<string, Json> }> = {};
  const infuse: string[] = [];
  const delta = (a: GAction) => (a.valueType === 'minus' || a.valueType === 'subtract' ? -Number(a.value) : Number(a.value));
  // "add"/"subtract" are bonuses to the ability they sit in (mostly inside a consume), not changes to the base stat.
  const bonus = (a: GAction) => a.valueType === 'add' || a.valueType === 'addition' || a.valueType === 'subtract';
  const one = (a: GAction): Json | null => {
    const subs = a.subActions ?? [];
    const plain = subs.filter(s => !(s.type === 'element' && s.valueType === 'minus'));
    if ((a.type === 'move' || a.type === 'attack') && typeof a.value === 'number' && !bonus(a)) {
      const rec: Json = { [a.type === 'move' ? 'Move' : 'Attack']: a.valueType ? delta(a) : Number(a.value) };
      if (!a.valueType) rec[a.type === 'move' ? 'MoveIsBase' : 'AttackIsBase'] = true;
      const extra: string[] = [];
      for (const s of plain) {
        if (s.type === 'range' && typeof s.value === 'number') { rec.Range = s.valueType ? delta(s) : s.value; if (!s.valueType) rec.RangeIsBase = true; }
        else if (s.type === 'target' && typeof s.value === 'number') rec.Target = s.value;
        else if (s.type === 'condition') rec.Conditions = [...((rec.Conditions as string[]) ?? []), String(s.value)];
        else if (s.type === 'pierce' && typeof s.value === 'number') rec.Pierce = s.value;
        else if ((s.type === 'push' || s.type === 'pull') && typeof s.value === 'number' && !s.valueType && !s.subActions?.length) rec[s.type === 'push' ? 'Push' : 'Pull'] = ((rec[s.type === 'push' ? 'Push' : 'Pull'] as number) ?? 0) + s.value;
        else if (s.type === 'jump') rec.Jump = true;
        else if (s.type === 'area') rec.AreaEffect = s.value;
        else { const t = actionText(s, labels); if (t) extra.push(t); }
      }
      if (extra.length) rec.Text = extra.join(', ');
      return rec;
    }
    // Bonuses inside a consume: they add to the card's attack ("Attack +2", "Range +1", "Target +1", "Push +2").
    if (bonus(a) && typeof a.value === 'number' && !subs.length) {
      const key = ({ attack: 'Attack', range: 'Range', target: 'Target', push: 'Push', pull: 'Pull', pierce: 'Pierce' } as Record<string, string>)[a.type];
      if (key) return { [key]: a.valueType === 'subtract' ? -a.value : a.value, Add: true };
    }
    // A pure push or pull: on the enemies adjacent (all or some), or within a range.
    if ((a.type === 'push' || a.type === 'pull') && typeof a.value === 'number' && !bonus(a)) {
      const scope = readScope(plain, labels, 'Enemy');
      return { [a.type === 'push' ? 'Push' : 'Pull']: a.value, ...scope.rec, ...(scope.text.length ? { Text: scope.text.join(', ') } : {}) };
    }
    if ((a.type === 'shield' || a.type === 'retaliate') && typeof a.value === 'number' && subs.some(s => s.type === 'specialTarget' && /^(self)?alliesRange/i.test(String(s.value)))) {
      const scope = readScope(plain, labels, 'Self');
      return { [a.type === 'shield' ? 'Shield' : 'Retaliate']: a.value, ...scope.rec, ...(scope.text.length ? { Text: scope.text.join(', ') } : {}) };
    }
    if ((a.type === 'shield' || a.type === 'retaliate') && typeof a.value === 'number') {
      const target = subs.find(s => s.type === 'specialTarget');
      const rec: Json = { [a.type === 'shield' ? 'Shield' : 'Retaliate']: a.value, Filter: !target || target.value === 'self' ? 'Self' : 'Allies' };
      const rest = plain.filter(s => s !== target).map(s => actionText(s, labels)).filter(Boolean);
      if (target && target.value !== 'self') rest.unshift(actionText(target, labels));
      if (rest.length) rec.Text = rest.join(', ');
      return rec;
    }
    if (a.type === 'heal' && typeof a.value === 'number' && !bonus(a)) {
      const scope = readScope(plain, labels, plain.some(s => s.type === 'range') ? ['Self', 'Ally'] : 'Self');
      return { Heal: a.value, ...scope.rec, ...(scope.text.length ? { Text: scope.text.join(', ') } : {}) };
    }
    // A condition on its own: a positive one on the monster or its allies, or a negative one on enemies in reach.
    if (a.type === 'condition' && typeof a.value === 'string' && /^[a-z]+$/.test(a.value) && !bonus(a)) {
      const scope = readScope(plain, labels, 'Self');
      // With a range but no named target the card means those it helps or hurts: allies for a positive condition, enemies for a negative one.
      if (!plain.some(s => s.type === 'specialTarget') && scope.rec.Range !== undefined) scope.rec.Filter = ['strengthen', 'invisible', 'bless', 'ward', 'regenerate', 'safeguard', 'dodge'].includes(a.value) ? 'Ally' : 'Enemy';
      return { [a.value[0].toUpperCase() + a.value.slice(1)]: true, ...scope.rec, ...(scope.text.length ? { Text: scope.text.join(', ') } : {}) };
    }
    // A monster summons monsters: the class, and normal or elite by the number of players.
    if (a.type === 'summon' && a.value === 'monsterStandee' && Array.isArray(a.valueObject) && a.valueObject.length === 1 && !subs.length) {
      const m = (a.valueObject[0] as { monster?: Json }).monster;
      if (m?.name) {
        const kind = (v: unknown) => (v === 'elite' ? 'elite' : v === 'normal' || v === 'boss' ? 'normal' : null);
        return { Summon: String(m.name), SummonTypes: m.type ? [kind(m.type), kind(m.type), kind(m.type)] : [kind(m.player2), kind(m.player3), kind(m.player4)] };
      }
    }
    const text = actionText({ ...a, subActions: plain }, labels);
    return text ? { Text: text } : null;
  };
  let n = 0;
  const walk = (actions: GAction[]) => {
    for (const a of actions) {
      if (a.type === 'element' && a.valueType !== 'minus') { infuse.push(...String(a.value).split(':')); continue; }
      if (a.type === 'element' && a.valueType === 'minus') {
        const inner: Record<string, Json> = {};
        (a.subActions ?? []).forEach((s, i) => { const r = one(s); if (r) inner[String(i + 1)] = r; });
        consumes[`c${Object.keys(consumes).length + 1}`] = { Elements: String(a.value).split(':'), Abilities: inner };
        continue;
      }
      if (wrappers.has(a.type) && a.type !== 'box') { walk(a.subActions ?? []); continue; }
      const rec = one(a);
      if (rec) abilities[String(++n)] = rec;
      for (const s of a.subActions ?? []) {
        if (s.type === 'element' && s.valueType === 'minus') {
          const inner: Record<string, Json> = {};
          (s.subActions ?? []).forEach((x, i) => { const r = one(x); if (r) inner[String(i + 1)] = r; });
          consumes[`c${Object.keys(consumes).length + 1}`] = { Elements: String(s.value).split(':'), Abilities: inner };
        }
      }
    }
  };
  walk((doc.actions ?? []) as GAction[]);
  return {
    id, file: `${deck}/${doc.cardId ?? id}`, name: String(doc.name ?? deck), initiative: Number(doc.initiative ?? 99), shuffle: doc.shuffle === true,
    data: { Abilities: abilities, ...(Object.keys(consumes).length ? { Consumes: consumes } : {}), ...(infuse.length ? { Infuse: infuse } : {}) },
  };
}

// ---- items ----------------------------------------------------------------

export function readGhsItem(doc: Json, edition: string, labels: Labels): ImportedItem {
  const id = `${edition}-${doc.id}`;
  const name = labels.lookup(`items.${id}`) ?? String(doc.name);
  const rows = ((doc.actions ?? []) as GAction[]).map(a => actionText(a, labels)).filter(Boolean);
  if (doc.resources) rows.push(`Craft: ${Object.entries(doc.resources as Json).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  if (doc.requiredItems) rows.push(`Requires items ${(doc.requiredItems as unknown[]).join(', ')}`);
  return {
    id, key: id, name, slot: String(doc.slot ?? 'small'), cost: Number(doc.cost ?? 0), count: Number(doc.count ?? 1),
    usage: doc.consumed ? 'Consumed' : doc.spent ? 'Spent' : doc.loss ? 'Lost' : doc.persistent ? 'Persistent' : 'Unrestricted',
    rarity: doc.random ? 'Random' : doc.blueprint ? 'Blueprint' : '', prosperity: Number(doc.unlockProsperity ?? 0), rows,
    ...(doc.slots ? { uses: Number(doc.slots) } : {}), ...(doc.minusOne ? { minusOne: Number(doc.minusOne) } : {}),
    ...(doc.persistent ? { persistent: true } : {}),
    ...(doc.resources ? { resources: doc.resources as Record<string, number> } : {}),
    ...(doc.requiredBuilding ? { requiredBuilding: String(doc.requiredBuilding), requiredBuildingLevel: Number(doc.requiredBuildingLevel ?? 1) } : {}),
    ...(doc.requiredItems ? { requiredItems: (doc.requiredItems as unknown[]).map(i => `${edition}-${i}`) } : {}),
  };
}

// ---- scenarios ------------------------------------------------------------

export interface GhsRoom { roomNumber: number; initial?: boolean; ref?: string; rooms?: number[]; monster?: Json[]; treasures?: unknown[]; objectives?: unknown[] }
/** Which figures a rule looks at: characters, monsters, objectives, all or enemies, by name pattern. */
export interface RuleIdentifier { type: string; name?: string; number?: string }
export interface RuleFigure { identifier: RuleIdentifier; type: string; value?: string | number; scenarioEffect?: boolean }
export interface RuleSpawn { monster: Json; count?: string | number; marker?: string; summon?: boolean }
/**
 * A scenario or section special rule as Secretariat encodes it. `round` is an
 * expression over R (round) and C (characters). Rules fire at the start of a
 * round (`start`), whenever their checks hold (`always`) or at the end of the
 * round; `once` rules fire a single time.
 */
export interface ScenarioRule {
  id: string; section: string | null; round: string; start: boolean; always: boolean; once: boolean; note: string;
  spawns: RuleSpawn[]; elements: { type: string; state: string }[]; figures: RuleFigure[]; sections: string[];
  finish: 'won' | 'lost' | null; requires: string[]; disable: string[];
}
/** A scenario objective token or escort: a figure with health (a formula in C and L) and no ability deck. */
export interface ImportedObjective { id: string; name: string; health: string | number; escort: boolean; initiative: number | null; room: string; hexes: Hex[]; count: string | number; notes: string[] }
export interface GhsScenario extends ImportedScenario {
  edition: string; index: string; notes: string[]; lootDeck: Record<string, number> | null;
  /** 'generated' placeholder rooms, or a real layout ('tts' from a Tabletop Simulator mod, 'book' digitized from the scenario book). */
  layout: 'generated' | 'tts' | 'book';
  unlocks: string[]; links: string[]; rewards: unknown; sectionRooms: Record<string, string[]>;
  rules: ScenarioRule[]; objectives: ImportedObjective[];
  /** Key of this scenario's page in story.json, when the books were imported. */
  bookIndex?: string;
}

const placement = (m: Json): [Placement, Placement, Placement, Placement] => {
  const t = (v: unknown): Placement => (v === 'elite' ? 'elite' : v === 'normal' || v === 'boss' ? 'normal' : null);
  if (m.type) { const p = t(m.type); return [p, p, p, p]; }
  const two = t(m.player2);
  return [two, two, t(m.player3), t(m.player4)];
};

const ring = (center: Hex, radius: number): Hex[] => {
  const out: Hex[] = [];
  for (let q = -radius; q <= radius; q++) for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) out.push({ q: center.q + q, r: center.r + r });
  return out;
};
const dist = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));

/**
 * Placeholder geometry: each room is a hexagonal floor of radius 3 or 4 in a
 * row, joined to the previous one by a door. Characters start on the first
 * room's left edge; monsters fill each room from its far side.
 */
type LayoutObjective = Omit<ImportedObjective, 'room' | 'hexes'>;
export function layoutRooms(rooms: { id: string; name: string; parent: string | null; initial: boolean; monsters: Json[]; treasures: number; objectives?: LayoutObjective[] }[]) {
  const outRooms: ImportedRoom[] = []; const monsters: ImportedMonster[] = []; const props: ImportedProp[] = []; const starts: Hex[] = [];
  const objectives: ImportedObjective[] = [];
  let x = 0;
  rooms.forEach((room, k) => {
    const radius = room.monsters.length + room.treasures > 14 ? 4 : 3;
    if (k > 0) x += radius + 1;
    const center = { q: x, r: 0 };
    const tiles = ring(center, radius);
    if (k > 0) {
      const door = { q: x - radius - 1, r: 0 };
      tiles.push(door);
      outRooms[k - 1].tiles.push(door);
      outRooms[k - 1].walls = outRooms[k - 1].walls.filter(w => w.q !== door.q || w.r !== door.r);
      props.push({ kind: 'door', prefab: 'Door', hex: door, hexes: [door], room: room.id, rotation: 0, byPartySize: ['normal', 'normal', 'normal', 'normal'] });
    }
    const walls = ring(center, radius + 1).filter(h => dist(h, center) === radius + 1 && !(k > 0 && h.q === x - radius - 1 && h.r === 0));
    outRooms.push({ id: room.id, name: room.name, parent: room.parent, revealed: room.initial, tiles, walls });
    // Far side first for monsters; the first room's near side for starts.
    const free = ring(center, radius).sort((a, b) => b.q - a.q || Math.abs(a.r) - Math.abs(b.r));
    if (k === 0) {
      const near = ring(center, radius).filter(h => h.q - center.q <= -radius + 1).sort((a, b) => a.q - b.q || Math.abs(a.r) - Math.abs(b.r));
      starts.push(...near.slice(0, 6));
    }
    const taken = new Set(starts.map(h => `${h.q},${h.r}`));
    const pick = () => { const h = free.find(f => !taken.has(`${f.q},${f.r}`)); if (h) taken.add(`${h.q},${h.r}`); return h ?? center; };
    for (const m of room.monsters) {
      // "living-corpse:+1" is a Living Corpse one level above the scenario level.
      const [classId, offset] = String(m.name).split(':');
      monsters.push({ classId, hex: pick(), room: room.id, byPartySize: placement(m), ...(offset ? { levelOffset: Number(offset) || 0 } : {}) });
    }
    for (const o of room.objectives ?? []) {
      // Room for up to four tokens; the count formula decides how many appear.
      const most = Math.max(1, ...[1, 2, 3, 4].map(c => evalFormula(o.count, c, 1)));
      objectives.push({ ...o, room: room.id, hexes: Array.from({ length: Math.min(6, most) }, () => pick()) });
    }
    for (let t = 0; t < room.treasures; t++) {
      const hex = pick();
      props.push({ kind: 'chest', prefab: 'Chest', hex, hexes: [hex], room: room.id, rotation: 0, byPartySize: ['normal', 'normal', 'normal', 'normal'] });
    }
    x += radius;
  });
  return { rooms: outRooms, monsters, props, starts, objectives };
}

/** A scenario plus the rooms its sections add (sections whose `parent` is this scenario). */
export function readScenario(doc: Json, sections: Json[], edition: string, labels: Labels): GhsScenario {
  const index = String(doc.index);
  // Solo scenarios reuse campaign numbers, so their title comes from their own name.
  const title = (doc.solo ? undefined : labels.lookup(`scenario.title.${edition}.${index}`)) ?? String(doc.name ?? `Scenario ${index}`);
  const rooms: Parameters<typeof layoutRooms>[0] = [];
  const sectionRooms: Record<string, string[]> = {};
  const addRooms = (from: Json, prefix: string, initialRooms: boolean) => {
    const defs = (from.objectives ?? []) as Json[];
    for (const r of (from.rooms ?? []) as GhsRoom[]) {
      const id = `${prefix}${r.roomNumber}`;
      if (rooms.some(x => x.id === id)) continue;
      // Room objectives refer to the scenario's objective list: 1 or "1:[Math.min(C-1,2)]" (index:count).
      const objectives = (r.objectives ?? []).flatMap((ref, k): LayoutObjective[] => {
        const [index, count] = String(ref).split(':');
        const def = defs[Number(index) - 1];
        if (!def) return [];
        const name = labels.expand(String(def.name ?? 'Objective'));
        return [{
          id: `${id}-o${k}`, name, health: (def.health ?? 1) as string | number, escort: def.escort === true,
          initiative: typeof def.initiative === 'number' ? def.initiative : null, count: count ?? 1,
          notes: ((def.actions ?? []) as GAction[]).map(a => actionText(a, labels)).filter(Boolean),
        }];
      });
      rooms.push({
        id, name: r.ref ? `Room ${r.roomNumber} (${r.ref})` : `Room ${r.roomNumber}`, parent: rooms[rooms.length - 1]?.id ?? null,
        initial: initialRooms && r.initial === true, monsters: (r.monster ?? []) as Json[], treasures: (r.treasures ?? []).length, objectives,
      });
    }
  };
  addRooms(doc, 'r', true);
  for (const s of sections) {
    const before = rooms.length;
    addRooms(s, `s${String(s.index).replace(/\W/g, '_')}-`, false);
    if (rooms.length > before) sectionRooms[String(s.index)] = rooms.slice(before).map(r => r.id);
  }
  if (!rooms.length) rooms.push({ id: 'r1', name: 'Room 1', parent: null, initial: true, monsters: [], treasures: 0 });
  if (!rooms.some(r => r.initial)) rooms[0].initial = true;
  const layout = layoutRooms(rooms);
  const notes: string[] = [];
  const ruleText = labels.lookup(`scenario.rules.${edition}.${index}`);
  if (ruleText) notes.push(labels.expand(ruleText));
  for (const r of (doc.rules ?? []) as Json[]) if (typeof r.note === 'string') notes.push(labels.expand(r.note));
  const rules: ScenarioRule[] = [];
  const readRules = (from: Json, section: string | null) => ((from.rules ?? []) as Json[]).forEach((r, i) => {
    rules.push({
      id: `${section ?? 'scenario'}:${i}`, section, round: String(r.round ?? 'true'), start: r.start === true, always: r.always === true,
      once: r.once === true, note: typeof r.note === 'string' ? labels.expand(r.note) : '',
      spawns: (r.spawns ?? []) as RuleSpawn[], elements: (r.elements ?? []) as { type: string; state: string }[],
      figures: ((r.figures ?? []) as RuleFigure[]).map(f => ({ ...f, identifier: { ...f.identifier, ...(f.identifier?.name ? { name: f.identifier.name } : {}) } })),
      sections: ((r.sections ?? []) as unknown[]).map(String), finish: r.finish === 'won' || r.finish === 'lost' ? r.finish : null,
      requires: ((r.requiredGlobalAchievements ?? []) as unknown[]).map(String),
      disable: ((r.disableRules ?? []) as Json[]).map(d => `${d.section ? String(d.scenario) : 'scenario'}:${d.index}`),
    });
  });
  readRules(doc, null);
  for (const s of sections) readRules(s, String(s.index));
  return {
    // Solo scenarios share numbers with campaign scenarios: give them their own IDs.
    id: doc.solo ? `solo-${String(doc.solo)}` : index.replace(/\W/g, '_'), file: `${edition}/scenarios/${index}`,
    title: doc.solo ? `Solo: ${title}` : `${index} ${title}`,
    rooms: layout.rooms, monsters: layout.monsters, props: layout.props, starts: layout.starts,
    winObjectives: [], loseObjectives: ['All characters exhausted'],
    scaleToPartyLevel: true,
    edition, index, notes, lootDeck: (doc.lootDeckConfig as Record<string, number>) ?? null, layout: 'generated',
    unlocks: ((doc.unlocks ?? []) as unknown[]).map(String), links: ((doc.links ?? doc.forcedLinks ?? []) as unknown[]).map(String),
    rewards: doc.rewards ?? null, sectionRooms, rules, objectives: layout.objectives,
  };
}

// ---- loot deck (Frosthaven) ------------------------------------------------

/** Frosthaven's loot cards: [type, value for 4 / 3 / 2 characters] (Secretariat's game/model/data/Loot.ts). */
export const FH_LOOT_CARDS: [string, number, number, number][] = [
  ...Array(12).fill(['money', 1, 1, 1]), ...Array(6).fill(['money', 2, 2, 2]), ...Array(2).fill(['money', 3, 3, 3]),
  ...['arrowvine', 'arrowvine', 'axenut', 'axenut', 'corpsecap', 'corpsecap', 'flamefruit', 'flamefruit', 'rockroot', 'rockroot', 'snowthistle', 'snowthistle']
    .map(t => [t, 1, 1, 1] as [string, number, number, number]),
  ...['hide', 'lumber', 'metal'].flatMap(t => [
    [t, 1, 2, 2], [t, 1, 2, 2], [t, 1, 2, 2], [t, 1, 1, 2], [t, 1, 1, 2], [t, 1, 1, 2], [t, 1, 1, 1], [t, 1, 1, 1],
  ] as [string, number, number, number][]),
  ['random_item', 1, 1, 1], ['special1', 1, 1, 1], ['special2', 1, 1, 1],
];

// ---- real layouts -------------------------------------------------------------

const hkey = (h: Hex) => `${h.q},${h.r}`;

/**
 * Replaces a scenario's placeholder geometry with a real layout. Layout rooms
 * keep Secretariat's room IDs by room number, so section rules and reveals
 * still line up; a door that names a section reads it when opened.
 */
export function applyLayout(sc: GhsScenario, layout: ScenarioLayout, monsterIds: Set<string>, problems: string[]): GhsScenario {
  const idFor = (number: string) => sc.rooms.find(r => r.id === `r${number}` || r.id.endsWith(`-${number}`))?.id ?? `t${number}`;
  const initial = new Set(sc.rooms.filter(r => r.revealed).map(r => r.id));
  const firstRoom = layout.rooms.find(r => r.start.length)?.number ?? layout.rooms[0]?.number ?? '1';
  const rooms: ImportedRoom[] = layout.rooms.map(r => {
    const id = idFor(r.number);
    return { id, name: `Room ${r.number}${r.tiles.length ? ` (${[...new Set(r.tiles)].join(', ')})` : ''}`, parent: null,
      revealed: initial.size ? initial.has(id) : r.number === firstRoom, tiles: r.floor, walls: r.walls };
  });
  if (!rooms.some(r => r.revealed)) rooms.find(r => r.id === idFor(firstRoom))!.revealed = true;
  const monsters: ImportedMonster[] = [];
  const props: ImportedProp[] = [];
  const objectives: ImportedObjective[] = [];
  // Scenario-specific monster IDs Secretariat uses ("the-prime-demon-scenario-25" for "prime-demon").
  const own = [...new Set(sc.monsters.map(m => m.classId))];
  const simple = (t: string) => t.toLowerCase().replace(/[^a-z]/g, '');
  /** Close enough to be the same name ("Cherith" / "Chereth"): same letters bar one. */
  const near = (a: string, b: string) => {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
    let diff = 0; for (let k = 0; k < Math.max(a.length, b.length); k++) if (a[k] !== b[k]) diff++;
    return diff <= 1;
  };
  for (const r of layout.rooms) {
    const room = idFor(r.number);
    for (const m of r.monsters) {
      // Try the name as given, its aliases, then without a scenario-number suffix ("cave-bear-58").
      const bare = m.name.replace(/-\d+$/, '').replace(/^the-/, '');
      const names = [m.name, ...(m.aliases ?? []), m.name.replace(/-\d+$/, ''), m.name.replace(/^the-/, '')];
      // The scenario's own variant first ("the-prime-demon-scenario-25" over the generic "prime-demon").
      const classId = own.find(id => monsterIds.has(id) && /-scenario-/.test(id) && (id.includes(bare) || names.some(n => id.includes(n))))
        ?? names.find(n => monsterIds.has(n))
        ?? own.find(id => monsterIds.has(id) && id.includes(bare));
      if (!classId) {
        // Not a monster: a scenario objective or ally (graves, pillars, villagers, escorts), on the board
        // whatever the party size. Secretariat gives its health and whether it is an escort.
        const base = simple(bare);
        const def = sc.objectives.find(o => near(simple(o.name).replace(/\d.*$/, ''), base) || simple(o.name).startsWith(base));
        const name = def?.name ?? bare.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        objectives.push({ id: `${room}-m${objectives.length}`, name, health: def?.health ?? 1, escort: def?.escort ?? false, initiative: def?.initiative ?? null, room, hexes: [m.hex], count: 1, notes: def?.notes ?? [] });
        if (!def) problems.push(`scenario ${sc.index}: objective ${name} has no health in the data (set to 1)`);
        continue;
      }
      monsters.push({ classId, hex: m.hex, room, byPartySize: m.byPartySize, ...(m.levelOffset ? { levelOffset: m.levelOffset } : {}) });
    }
    for (const p of r.props) {
      props.push({ kind: p.kind, prefab: p.name, hex: p.hexes[0], hexes: p.hexes, room, rotation: 0, byPartySize: p.byPartySize ?? ['normal', 'normal', 'normal', 'normal'], ...(p.treasure ? { treasure: p.treasure } : {}) });
    }
    r.objectives.forEach((o, k) => objectives.push({ id: `${room}-o${k}`, name: o.name, health: o.health, escort: o.escort, initiative: null, room, hexes: o.hexes.slice(0, 1), count: 1, notes: [] }));
  }
  for (const d of layout.doors) {
    // The door belongs to the room it opens into (the later one).
    const into = d.rooms.length > 1 ? idFor(d.rooms[d.rooms.length - 1]) : rooms[0].id;
    props.push({ kind: 'door', prefab: d.name, hex: d.hex, hexes: [d.hex], room: into, rotation: 0, byPartySize: ['normal', 'normal', 'normal', 'normal'], ...(d.section ? { section: d.section } : {}) } as ImportedProp);
  }
  const starts = layout.rooms.flatMap(r => r.start);
  const floor = new Set(layout.rooms.flatMap(r => r.floor.map(hkey)));
  const off = monsters.filter(m => !floor.has(hkey(m.hex)));
  if (off.length) problems.push(`scenario ${sc.index}: ${off.length} monsters off the floor`);
  // Section rooms in the layout that Secretariat attached to sections.
  const sectionRooms: Record<string, string[]> = {};
  for (const [sec, ids] of Object.entries(sc.sectionRooms)) sectionRooms[sec] = ids.filter(id => rooms.some(r => r.id === id));
  // A door's section reveals the room the door opens into.
  for (const d of layout.doors) {
    if (!d.section || d.rooms.length < 2) continue;
    const into = idFor(d.rooms[d.rooms.length - 1]);
    sectionRooms[d.section] = [...new Set([...(sectionRooms[d.section] ?? []), into])];
  }
  const goal = layout.goal?.type === 'defeat-all' ? ['Kill all enemies'] : sc.winObjectives;
  const notes = [...sc.notes];
  if (layout.goal?.section) notes.push(`When the goal is met, read section ${layout.goal.section}.`);
  return { ...sc, rooms, monsters, props, objectives, starts: starts.length ? starts : sc.starts, sectionRooms, winObjectives: goal, notes, layout: layout.source === 'tts' ? 'tts' : 'book' };
}
