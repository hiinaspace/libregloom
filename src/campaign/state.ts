// The group's own campaign state between scenarios. It is seeded once from
// the private Digital import and then changed only by logged commands, so
// every edit can be undone through the same history and rollback model as
// the table session. Digital's save is never written.
import type { ImportedCampaign, ImportedParty, PartyMember, QuestStatus } from '../import/digital';
import {
  CHECKS_PER_PERK, MAX_LEVEL, cardLevel, handProblems, levelUpChoices, maxHp, nextLevelXp, sellPrice,
} from './rules';
import type { CampaignRules } from './data';
import { applyOutpost, newOutpost, outpostActions, RESOURCES, type Enhancement, type Outpost, type OutpostAction } from './outpost';
import { applyProgress, applyRewards, availableQuests, inSupply, lootTreasure, prosperityLevelOf, readCrossedSections, readSection, personalQuest, progressActions, questName, type ProgressAction } from './progress';

export const STATE_FORMAT = 'libregloom-campaign';
export const STATE_VERSION = 1;

export interface Member {
  id: string; name: string; classId: string; level: number; xp: number; gold: number;
  /** Battle-goal checkmarks toward the next perk (0-2). */
  checks: number;
  /** Perks earned but not yet ticked. */
  perkPoints: number;
  /** Ticks per perk ID. */
  perks: Record<string, number>;
  ownedCards: number[];
  hand: number[];
  /** Owned item IDs (an item may be owned twice); `equipped` is a subset by index. */
  items: string[];
  equipped: string[];
  active: boolean;
  retired: boolean;
  notes: string;
  /** Frosthaven: the character's own materials and herbs. */
  resources?: Record<string, number>;
  enhancements?: Enhancement[];
  /** Personal quest card and progress per requirement. */
  personalQuest?: string; pqProgress?: number[];
  /** Battle goal chosen for the next scenario. */
  battleGoal?: string;
  /** Masteries achieved (indices into the class's list). */
  masteries?: number[];
  /** Who plays the character: retired characters give their player's next character perk marks. */
  player?: string;
  /** Donated to the Great Oak this City Phase. */
  donated?: boolean;
  /** Left the campaign without fulfilling the quest (does not count toward the player's perk marks). */
  abandoned?: boolean;
  /** Frosthaven trial card the character is attempting. */
  trial?: number;
}

export interface CampaignState {
  format: typeof STATE_FORMAT; version: number;
  name: string;
  prosperityXp: number; reputation: number; donations: number; partyGold: number;
  scenarios: Record<string, QuestStatus>;
  achievements: { id: string; name: string; type: string }[];
  members: Member[];
  /** Where the state came from, for the sheet header. */
  source: { kind: 'digital-import' | 'file' | 'empty'; campaign: string; importedAt?: string };
  notes: string;
  /** Frosthaven's outpost: calendar, morale, supply, buildings and event decks (GH2E keeps its event decks and inspiration here too). */
  outpost?: Outpost;
  /** GH2E faction reputation (-10 to 12, or 20 once a faction's envelope opens) and imbuement. */
  factions?: Record<string, number>; factionUnlocks?: string[]; imbuement?: number;
  /** Campaign sections read (prosperity, reputation, retirement, ...). */
  sectionsRead?: string[];
  /** Classes unlocked beyond the starting ones; absent in saves from before class unlocks (every class open). */
  unlockedClasses?: string[];
  /** Personal quests added to the deck, and those completed by retirement. */
  unlockedQuests?: string[]; completedQuests?: string[];
  /** Numbered treasures looted, and item designs added to the supply. */
  treasures?: string[]; unlockedItems?: string[];
  /** Frosthaven: pets in the stable, the trial in play and those passed, challenges kept and completed, favors. */
  pets?: string[]; trials?: { next: number; passed: number[] };
  challenges?: { active: number[]; done: number[] }; favors?: Record<string, number>;
}

export type CampaignAction =
  | { type: 'recruit'; name: string; classId: string; gold?: number; player?: string; personalQuest?: string }
  | OutpostAction
  | ProgressAction
  | { type: 'level-up'; member: string; card: number; perk: string | null }
  | { type: 'set-hand'; member: string; cards: number[] }
  | { type: 'tick-perk'; member: string; perk: string }
  | { type: 'untick-perk'; member: string; perk: string }
  | { type: 'gold'; member: string; delta: number; note?: string }
  | { type: 'buy'; member: string; item: string; price?: number }
  | { type: 'sell'; member: string; item: string; price?: number }
  | { type: 'add-item'; member: string; item: string }
  | { type: 'remove-item'; member: string; item: string }
  | { type: 'equip'; member: string; item: string; on: boolean }
  | { type: 'record-scenario'; scenario: string; success: boolean;
    results: Record<string, { xp: number; gold: number; checks: number; resources?: Record<string, number> }>;
    /** Numbered treasures looted at the table, each with its character (and any random draw for it). */
    treasures?: { treasure: string; member: string; scenario?: string; item?: string }[];
    unlock: string[]; prosperity: number; reputation: number;
    /** Also apply the scenario's own rewards from the import (gold, prosperity, items, reputation...); reward items go to itemsTo. */
    applyRewards?: boolean; itemsTo?: string;
    /** Conclusion sections read on a win (a scenario with several endings names the one the table reached). */
    conclusions?: string[] }
  | { type: 'set-scenario'; scenario: string; status: QuestStatus }
  | { type: 'override'; path: string; value: unknown; note?: string }
  | { type: 'rollback'; to: number };

export interface Revision { state: CampaignState; event: string; parent: number | null }

const memberId = (m: Pick<PartyMember, 'name' | 'classId'>) => `${m.classId.replace(/ID$/, '').toLowerCase()}-${m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/** Seeds campaign state from the Digital import. */
export function seedFromImport(party: ImportedParty, campaign: ImportedCampaign | null, importedAt?: string): CampaignState {
  const selected = new Set(party.members.map(memberId));
  // Party slots first, in Digital's order, then the bench.
  const roster = [...party.members, ...(party.roster ?? []).filter(m => !selected.has(memberId(m)))];
  const members = roster.map((m): Member => {
    const perks: Record<string, number> = {};
    for (const id of m.perks) perks[id] = (perks[id] ?? 0) + 1;
    return {
      id: memberId(m), name: m.name, classId: m.classId, level: m.level, xp: m.xp, gold: m.gold,
      checks: m.perkChecks ?? 0, perkPoints: m.perkPoints ?? 0, perks,
      ownedCards: [...m.ownedCards], hand: [...m.handCards],
      items: [...m.items, ...(m.boundItems ?? [])], equipped: [...m.items],
      active: selected.has(memberId(m)), retired: false, notes: '',
    };
  });
  const scenarios: Record<string, QuestStatus> = {};
  for (const q of campaign?.quests ?? []) if (q.scenario) scenarios[q.scenario] = q.status;
  return {
    format: STATE_FORMAT, version: STATE_VERSION, name: party.campaign,
    prosperityXp: campaign?.prosperityXp ?? party.prosperityXp ?? 0,
    reputation: campaign?.reputation ?? party.reputation ?? 0,
    donations: campaign?.donations ?? 0, partyGold: campaign?.partyGold ?? party.partyGold ?? 0,
    scenarios,
    achievements: (campaign?.achievements ?? []).filter(a => a.achieved && a.type !== 'Trophy').map(({ id, name, type }) => ({ id, name, type })),
    members,
    source: { kind: 'digital-import', campaign: party.campaign, importedAt },
    notes: '',
  };
}

const int = (v: unknown, what: string) => {
  if (!Number.isSafeInteger(v)) throw Error(`${what} must be a whole number.`);
  return v as number;
};

function memberOf(state: CampaignState, id: string) {
  const m = state.members.find(x => x.id === id);
  if (!m) throw Error('Unknown character.');
  return m;
}
const withMember = (state: CampaignState, id: string, change: (m: Member) => Member): CampaignState =>
  ({ ...state, members: state.members.map(m => (m.id === id ? change(m) : m)) });

/** Applies one command and returns the new state with a log line. Throws with a player-facing message when the command breaks a rule. */
export function applyCampaign(state: CampaignState, action: CampaignAction, rules: CampaignRules): { state: CampaignState; event: string } {
  switch (action.type) {
    case 'level-up': {
      const m = memberOf(state, action.member);
      const next = nextLevelXp(m.level);
      if (m.level >= MAX_LEVEL || next === null) throw Error(`${m.name} is already level ${MAX_LEVEL}.`);
      // Prosperity levelling (GH2E, Frosthaven): below half the prosperity level (rounded up) a character may level
      // without the XP, which is then set to the new level's requirement (rulebook p. 53).
      const byProsperity = m.xp < next && (rules.ruleset === 'gh2e' || rules.ruleset === 'fh') && m.level < Math.ceil(prosperityLevelOf(state, rules.ruleset) / 2);
      if (m.xp < next && !byProsperity) throw Error(`${m.name} needs ${next} XP to reach level ${m.level + 1}.`);
      const level = m.level + 1;
      const card = rules.cards.get(action.card);
      if (!card || !levelUpChoices([...rules.cards.values()], m.classId, m.ownedCards, level).some(c => c.id === card.id)) {
        throw Error(`Choose a new ${rules.className(m.classId)} card of level ${level} or lower.`);
      }
      let perks = m.perks;
      let perkPoints = m.perkPoints + 1;
      let perkText = '';
      if (action.perk) {
        perks = tickPerk(m, action.perk, rules);
        perkPoints -= 1;
        perkText = `, perk “${rules.perks.get(action.perk)!.text}”`;
      }
      const hp = maxHp(rules.classes.get(m.classId)!, level);
      return {
        state: withMember(state, m.id, x => ({ ...x, level, ownedCards: [...x.ownedCards, card.id], perks, perkPoints, xp: byProsperity ? next : x.xp })),
        event: `${m.name} reached level ${level} (${hp} HP): added ${card.name}${perkText}.`,
      };
    }
    case 'set-hand': {
      const m = memberOf(state, action.member);
      const cls = rules.classes.get(m.classId);
      if (!Array.isArray(action.cards) || !cls) throw Error('Invalid hand.');
      const cards = action.cards.map(c => int(c, 'Card'));
      const problems = handProblems(cards, m.ownedCards, rules.cards, cls.handSize, m.level);
      if (problems.length) throw Error(problems[0]);
      return { state: withMember(state, m.id, x => ({ ...x, hand: cards })), event: `${m.name} chose a hand of ${cards.length} cards.` };
    }
    case 'tick-perk': {
      const m = memberOf(state, action.member);
      if (m.perkPoints < 1) throw Error(`${m.name} has no perk to spend.`);
      const perks = tickPerk(m, action.perk, rules);
      return {
        state: withMember(state, m.id, x => ({ ...x, perks, perkPoints: x.perkPoints - 1 })),
        event: `${m.name} took perk “${rules.perks.get(action.perk)!.text}”.`,
      };
    }
    case 'untick-perk': {
      const m = memberOf(state, action.member);
      if (!m.perks[action.perk]) throw Error('That perk is not ticked.');
      const perks = { ...m.perks, [action.perk]: m.perks[action.perk] - 1 };
      if (!perks[action.perk]) delete perks[action.perk];
      return {
        state: withMember(state, m.id, x => ({ ...x, perks, perkPoints: x.perkPoints + 1 })),
        event: `${m.name} unticked perk “${rules.perks.get(action.perk)?.text ?? action.perk}” (correction).`,
      };
    }
    case 'gold': {
      const m = memberOf(state, action.member);
      const delta = int(action.delta, 'Gold');
      if (m.gold + delta < 0) throw Error(`${m.name} has only ${m.gold} gold.`);
      return {
        state: withMember(state, m.id, x => ({ ...x, gold: x.gold + delta })),
        event: `${m.name} ${delta >= 0 ? 'gained' : 'spent'} ${Math.abs(delta)} gold${action.note ? ` (${action.note})` : ''}.`,
      };
    }
    case 'buy': case 'sell': case 'add-item': case 'remove-item': {
      const m = memberOf(state, action.member);
      const item = rules.items.get(action.item);
      if (!item) throw Error('Unknown item.');
      // Frosthaven items are crafted from resources, not bought; crafting is not modelled yet.
      if (action.type === 'buy' && rules.outpost && item.cost === 0 && action.price === undefined) throw Error(`${item.name} has no shop price (it is crafted or found). Use Add instead.`);
      if (action.type === 'buy' && rules.progress && !inSupply(state, rules, item.id)) throw Error(`${item.name} is not in the shop yet (prosperity or a design unlocks it). Use Add for items found another way.`);
      const adding = action.type === 'buy' || action.type === 'add-item';
      const price = action.type === 'buy' ? int(action.price ?? item.cost, 'Price')
        : action.type === 'sell' ? int(action.price ?? sellPrice(item), 'Price') : 0;
      if (adding) {
        if (m.items.includes(item.id)) throw Error(`${m.name} already owns ${item.name}.`);
        if (price > m.gold) throw Error(`${item.name} costs ${price} gold; ${m.name} has ${m.gold}.`);
        const verb = action.type === 'buy' ? `bought ${item.name} for ${price} gold` : `added ${item.name}`;
        return { state: withMember(state, m.id, x => ({ ...x, gold: x.gold - price, items: [...x.items, item.id] })), event: `${m.name} ${verb}.` };
      }
      const at = m.items.indexOf(item.id);
      if (at < 0) throw Error(`${m.name} does not own ${item.name}.`);
      const verb = action.type === 'sell' ? `sold ${item.name} for ${price} gold` : `removed ${item.name}`;
      return {
        state: withMember(state, m.id, x => ({
          ...x, gold: x.gold + price, items: x.items.filter((_, i) => i !== at), equipped: x.equipped.filter(id => id !== item.id),
        })),
        event: `${m.name} ${verb}.`,
      };
    }
    case 'equip': {
      const m = memberOf(state, action.member);
      const item = rules.items.get(action.item);
      if (!item || !m.items.includes(item.id)) throw Error('Equip an item the character owns.');
      const equipped = action.on ? [...m.equipped.filter(id => id !== item.id), item.id] : m.equipped.filter(id => id !== item.id);
      return { state: withMember(state, m.id, x => ({ ...x, equipped })), event: `${m.name} ${action.on ? 'equipped' : 'unequipped'} ${item.name}.` };
    }
    case 'record-scenario': {
      const title = rules.scenarioTitle(action.scenario);
      if (!title) throw Error('Unknown scenario.');
      let next = state;
      const lines: string[] = [];
      for (const [id, r] of Object.entries(action.results ?? {})) {
        const m = memberOf(state, id);
        const xp = int(r.xp, 'XP'); const gold = int(r.gold, 'Gold'); const checks = int(r.checks, 'Checkmarks');
        if (xp < 0 || gold < 0 || checks < 0) throw Error('Scenario rewards cannot be negative; use a manual override.');
        const total = m.checks + checks;
        const res = Object.entries(r.resources ?? {}).filter(([k, v]) => RESOURCES.includes(k) && Number.isSafeInteger(v) && v > 0);
        next = withMember(next, id, x => ({
          ...x, xp: x.xp + xp, gold: x.gold + gold,
          ...(res.length ? { resources: res.reduce((all, [k, v]) => ({ ...all, [k]: (all[k] ?? 0) + v }), { ...(x.resources ?? {}) }) } : {}),
          checks: total % CHECKS_PER_PERK, perkPoints: x.perkPoints + Math.floor(total / CHECKS_PER_PERK),
        }));
        lines.push(`${m.name} +${xp} XP, +${gold} gold${checks ? `, +${checks} ✓` : ''}${res.length ? `, ${res.map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}`);
      }
      const scenarios = { ...next.scenarios };
      if (action.success) scenarios[action.scenario] = 'completed';
      for (const id of action.unlock ?? []) {
        if (!rules.scenarioTitle(id)) throw Error(`Unknown scenario ${id}.`);
        if (scenarios[id] !== 'completed') scenarios[id] = 'available';
      }
      next = {
        ...next, scenarios,
        prosperityXp: next.prosperityXp + int(action.prosperity ?? 0, 'Prosperity'),
        reputation: Math.max(-20, Math.min(20, next.reputation + int(action.reputation ?? 0, 'Reputation'))),
      };
      // Campaign upkeep: the scenario's own rewards, inspiration for a party under four (GH2E and Frosthaven),
      // and the end of this City Phase's battle goals and donations.
      const auto: string[] = [];
      if (action.success && action.applyRewards) {
        const rewards = rules.progress?.scenarioRewards.get(action.scenario)?.rewards;
        if (rewards) { const r = applyRewards(next, rewards, rules, undefined, undefined, action.itemsTo); next = r.state; auto.push(...r.notes); }
      }
      // Treasures are kept win or lose (a lost scenario keeps its experience, gold and treasure).
      for (const t of action.treasures ?? []) { const r = lootTreasure(next, { type: 'treasure', ...t }, rules); next = r.state; auto.push(r.event.replace(/\.$/, '')); }
      if (action.success) for (const id of action.conclusions ?? []) { const r = readSection(next, id, rules); next = r.state; auto.push(...r.notes.map(n => n.replace(/\.$/, ''))); }
      if (action.success && (rules.ruleset === 'gh2e' || rules.ruleset === 'fh')) {
        const bonus = Math.max(0, 4 - Object.keys(action.results ?? {}).length);
        if (bonus) {
          const o = next.outpost ?? newOutpost(rules.outpost);
          next = { ...next, outpost: { ...o, inspiration: o.inspiration + bonus } };
          auto.push(`inspiration +${bonus}`);
        }
      }
      if (next.members.some(m => m.battleGoal || m.donated)) next = { ...next, members: next.members.map(m => ({ ...m, battleGoal: undefined, donated: undefined })) };
      const settled = readCrossedSections(next, rules);
      next = settled.state;
      auto.push(...settled.notes);
      const extra = [
        ...auto,
        action.unlock?.length ? `unlocked ${action.unlock.map(id => rules.scenarioTitle(id)).join(', ')}` : '',
        action.prosperity ? `prosperity ${action.prosperity > 0 ? '+' : ''}${action.prosperity}` : '',
        action.reputation ? `reputation ${action.reputation > 0 ? '+' : ''}${action.reputation}` : '',
      ].filter(Boolean);
      return { state: next, event: `${action.success ? 'Won' : 'Lost'} ${title}: ${[...lines, ...extra].join('; ') || 'no rewards'}.` };
    }
    case 'recruit': {
      // A new level-1 character: owns the class's level-1 and X cards, holds the first hand-size of them.
      const cls = rules.classes.get(action.classId);
      const name = String(action.name ?? '').trim();
      if (!cls) throw Error('Choose a class.');
      if (!name || name.length > 40) throw Error('Give the character a name of up to 40 characters.');
      const owned = [...rules.cards.values()].filter(c => c.classId === cls.id && (c.level === 1 || c.level === '1' || c.level === 'X')).map(c => c.id);
      const ids = new Set(state.members.map(m => m.id));
      let id = `${cls.id}-${name.toLowerCase().replace(/\W+/g, '-')}`;
      for (let n = 2; ids.has(id); n++) id = `${cls.id}-${name.toLowerCase().replace(/\W+/g, '-')}-${n}`;
      const gold = int(action.gold ?? 0, 'Starting gold');
      if (state.unlockedClasses && cls.locked && !state.unlockedClasses.includes(cls.id)) throw Error(`The ${cls.name} class is still locked.`);
      // A player's new character gains one perk mark per character that player has retired (rulebook p. 56).
      const player = action.player?.trim() || undefined;
      const lineage = player ? state.members.filter(m => m.retired && !m.abandoned && m.player === player).length : 0;
      const quest = action.personalQuest ? personalQuest(rules, action.personalQuest) : undefined;
      if (action.personalQuest && (!quest || !availableQuests(state, rules).includes(quest))) throw Error('That personal quest is not in the available deck.');
      const member: Member = {
        id, name, classId: cls.id, level: 1, xp: 0, gold, checks: 0, perkPoints: lineage, perks: {},
        ownedCards: owned, hand: owned.slice(0, cls.handSize), items: [], equipped: [],
        active: state.members.filter(m => m.active && !m.retired).length < 4, retired: false, notes: '',
        ...(player ? { player } : {}), ...(quest ? { personalQuest: quest.cardId, pqProgress: quest.requirements.map(() => 0) } : {}),
      };
      return {
        state: { ...state, members: [...state.members, member] },
        event: `${name} the ${cls.name} joins the campaign${gold ? ` with ${gold} gold` : ''}${lineage ? ` and ${lineage} perk mark${lineage > 1 ? 's' : ''} from ${player}'s retired characters` : ''}${quest ? `, on the personal quest “${questName(rules, quest)}”` : ''}.`,
      };
    }
    case 'set-scenario': {
      const title = rules.scenarioTitle(action.scenario);
      if (!title || !['locked', 'available', 'completed'].includes(action.status)) throw Error('Unknown scenario or status.');
      return { state: { ...state, scenarios: { ...state.scenarios, [action.scenario]: action.status } }, event: `Marked ${title} ${action.status}.` };
    }
    case 'override': {
      const next = setPath(state, action.path, action.value);
      const problem = validateState(next);
      if (problem) throw Error(`Override rejected: ${problem}`);
      return { state: next, event: `Manual override: ${action.path} = ${JSON.stringify(action.value)}${action.note ? ` (${action.note})` : ''}.` };
    }
    default:
      if (outpostActions.includes((action as { type: string }).type)) return applyOutpost(state, action as OutpostAction, rules);
      if (progressActions.includes((action as { type: string }).type)) return applyProgress(state, action as ProgressAction, rules);
      throw Error('Unknown campaign action.');
  }
}

function tickPerk(m: Member, perkId: string, rules: CampaignRules) {
  const perk = rules.perks.get(perkId);
  if (!perk || perk.classId !== m.classId) throw Error(`That perk is not on the ${rules.className(m.classId)} sheet.`);
  const ticks = m.perks[perk.id] ?? 0;
  if (ticks >= perk.available) throw Error(`“${perk.text}” has no box left.`);
  const perks = { ...m.perks, [perk.id]: ticks + 1 };
  const deck = rules.deckFor(m.classId, perks);
  if (deck.problems.length) throw Error(`Locked perk: ${deck.problems[0]}`);
  return perks;
}

/** JSON-pointer-ish path ("members/0/gold") set on a deep copy. */
export function setPath<V>(root: V, path: string, value: unknown): V {
  const parts = path.split('/').filter(Boolean);
  if (!parts.length) throw Error('Override needs a path.');
  const copy = structuredClone(root) as Record<string, unknown>;
  let node: Record<string, unknown> = copy;
  for (const part of parts.slice(0, -1)) {
    const child = node[part];
    if (!child || typeof child !== 'object') throw Error(`No field at ${path}.`);
    node = child as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  if (!(last in node) && !Array.isArray(node) && typeof node !== 'object') throw Error(`No field at ${path}.`);
  if (value === undefined) delete node[last]; else node[last] = value;
  return copy as V;
}

/** Shape check for imported files and overrides. Returns a problem or null. */
export function validateState(s: unknown): string | null {
  const st = s as CampaignState;
  if (!st || typeof st !== 'object' || st.format !== STATE_FORMAT) return 'not a Libregloom campaign file';
  if (!Number.isSafeInteger(st.version) || st.version > STATE_VERSION) return 'made by a newer Libregloom';
  for (const k of ['prosperityXp', 'reputation', 'donations', 'partyGold'] as const) if (!Number.isSafeInteger(st[k])) return `${k} must be a whole number`;
  if (typeof st.scenarios !== 'object' || !st.scenarios) return 'scenarios missing';
  if (!Array.isArray(st.members)) return 'members missing';
  const ids = new Set<string>();
  for (const m of st.members) {
    if (!m || typeof m.id !== 'string' || ids.has(m.id)) return 'member IDs must be unique';
    ids.add(m.id);
    for (const k of ['level', 'xp', 'gold', 'checks', 'perkPoints'] as const) if (!Number.isSafeInteger(m[k]) || m[k] < 0) return `${m.name}: ${k} must be a whole number ≥ 0`;
    if (m.level < 1 || m.level > MAX_LEVEL) return `${m.name}: level must be 1-${MAX_LEVEL}`;
    for (const k of ['ownedCards', 'hand', 'items', 'equipped'] as const) if (!Array.isArray(m[k])) return `${m.name}: ${k} must be a list`;
    if (!m.perks || typeof m.perks !== 'object') return `${m.name}: perks must be a map`;
  }
  return null;
}

// ---- history ---------------------------------------------------------------

/** One stored command, as in the table session: revision is the history length the author saw. */
export type CampaignCommand = { id: string; revision: number; seat: number; action: CampaignAction };
export type CampaignJournal = { base: CampaignState; commands: CampaignCommand[] };

/** Appends a command to the history, following session.ts: rollback restores an earlier revision as a new one. */
export function step(history: readonly Revision[], command: CampaignCommand, rules: CampaignRules): Revision {
  const revision = history.length - 1;
  const { action } = command;
  if (command.revision !== revision) throw Error('The campaign changed. Try again.');
  if (action.type === 'rollback') {
    const prior = history[action.to];
    if (!Number.isSafeInteger(action.to) || !prior || action.to >= revision) throw Error('Choose an earlier point in the log.');
    return { state: prior.state, parent: action.to, event: `Restored revision ${action.to}.` };
  }
  const { state, event } = applyCampaign(history[revision].state, action, rules);
  return { state, event, parent: revision };
}

export function replayCampaign(journal: CampaignJournal, rules: CampaignRules): Revision[] {
  const history: Revision[] = [{ state: journal.base, event: `Seeded from ${journal.base.source.kind === 'digital-import' ? 'the Digital import' : 'a file'} (${journal.base.name}).`, parent: null }];
  for (const command of journal.commands) history.push(step(history, command, rules));
  return history;
}

/** Revisions on the current branch, for greying out rolled-back entries. */
export function activeRevisions(history: readonly Revision[]) {
  const active = new Set<number>();
  for (let i: number | null = history.length - 1; i !== null && i >= 0; i = history[i].parent) active.add(i);
  return active;
}

/** Cards a member could put in a hand right now. */
export const playableCards = (m: Member, rules: CampaignRules) =>
  m.ownedCards.map(id => rules.cards.get(id)).filter((c): c is NonNullable<typeof c> => !!c && cardLevel(c) <= m.level);
