// The campaign beyond a single character sheet: Gloomhaven Second Edition's
// faction reputation, the Great Oak, imbuement and inspiration; personal
// quests and retirement; class unlocks; battle goals; treasures; campaign
// sections and their rewards; Frosthaven's pets, trials, challenges and favors.
//
// Rules follow the Gloomhaven (2025) rulebook's City Phase and campaign sheet
// and, where it is silent or for Frosthaven, Gloomhaven Secretariat's
// CampaignManager, RetirementManager, PersonalQuestManager and
// TreasureManager. Every random draw happens in the page and arrives in the
// command, so a saved campaign replays the same way.
import type { CampaignRules } from './data';
import type { CampaignState, Member } from './state';
import { newOutpost, prosperityFor, RESOURCES, type Outpost } from './outpost';

// ---- data -----------------------------------------------------------------------

export interface PQRequirement { name: string; counter: number | string; autotrack?: string; requires?: number[]; hidden?: boolean; checkbox?: string[] }
export interface PersonalQuestData {
  cardId: string; altId?: string; unlockCharacter?: string; unlockPQ?: string; unlockBuilding?: string; openEnvelope?: string;
  requirements: PQRequirement[];
}
export interface SectionData {
  index: string; title?: string; conclusion?: boolean; retirement?: string; rewards?: Record<string, unknown>;
  customText?: string; unlocks?: string[]; parent?: string;
}
export interface Named { name: string; text: string; parts: string[] }
export interface ProgressData {
  personalQuests: PersonalQuestData[];
  battleGoals: { cardId: string; name: string; checks?: number }[];
  /** Treasure rewards by number (1-based), as "item:142|gold:30". */
  treasures: string[];
  sections: Map<string, SectionData>;
  campaign: {
    factions?: string[];
    prosperitySections?: Record<string, string>;
    imbuementSections?: Record<string, string>;
    reputationSections?: { faction: string; value: number; section: string; requires?: string[] }[];
  } | null;
  pets: { id: string; cardId: number }[];
  trials: { cardId: number }[];
  challenges: { cardId: number }[];
  favors: { name: string; points: number }[];
  scenarioRewards: Map<string, { rewards?: Record<string, unknown>; unlocks?: string[]; random?: boolean }>;
  labels: {
    personalQuests: Record<string, Named>; battleGoals: Record<string, Named>; pets: Record<string, Named>;
    trials: Record<string, Named>; challenges: Record<string, Named>; favors: Record<string, Named>;
    treasures: Record<string, string>; factions: Record<string, string>; achievements: Record<string, string>;
  };
}

/** Section the GH2E campaign sheet says to read when the first character retires. */
const FIRST_RETIREMENT: Record<string, string> = { gh2e: '68.4' };
/** Inspiration a retiring character spends to complete a second personal quest. */
const EXTRA_QUEST_COST: Record<string, number> = { gh2e: 12, fh: 15 };

// ---- commands ------------------------------------------------------------------

export type ProgressAction =
  | { type: 'faction'; faction: string; delta: number }
  | { type: 'party-track'; field: 'donations' | 'imbuement' | 'prosperity' | 'reputation'; delta: number }
  | { type: 'donate'; member: string }
  | { type: 'read-section'; section: string }
  | { type: 'unlock-class'; classId: string; locked?: boolean }
  | { type: 'personal-quest'; member: string; quest: string | null }
  | { type: 'pq-progress'; member: string; requirement: number; value: number }
  | { type: 'retire'; member: string; extraQuest?: string; scenario?: string; item?: string; abandon?: boolean }
  | { type: 'battle-goal'; member: string; goal: string | null }
  | { type: 'treasure'; treasure: string; member: string; scenario?: string; item?: string }
  | { type: 'mastery'; member: string; mastery: number; on: boolean }
  | { type: 'pet'; pet: string; on: boolean }
  | { type: 'trial'; member: string; passed?: boolean }
  | { type: 'challenge'; challenge: number; state: 'active' | 'done' | null }
  | { type: 'favor'; favor: string; delta: number };

export const progressActions: readonly string[] = ['faction', 'party-track', 'donate', 'read-section', 'unlock-class', 'personal-quest', 'pq-progress',
  'retire', 'battle-goal', 'treasure', 'mastery', 'pet', 'trial', 'challenge', 'favor'];

// ---- derived values -------------------------------------------------------------

/** Prosperity checkmarks including Great Oak donations and imbuement (GH2E, Secretariat's prosperityTicks). */
export function prosperityChecks(state: CampaignState, ruleset: string) {
  if (ruleset !== 'gh2e') return state.prosperityXp;
  return state.prosperityXp + Math.floor(Math.min(state.donations, 100) / 5) + Math.floor(Math.min((state.imbuement ?? 0) + 5, 80) / 10);
}
export const prosperityLevelOf = (state: CampaignState, ruleset: string) => prosperityFor(ruleset, prosperityChecks(state, ruleset));

/** Gold a new character starts with: 10 × prosperity + 15 (GH2E) or + 20 (Frosthaven); 15 × (level + 1) in the original. */
export function startingGold(state: CampaignState, ruleset: string, level = 1) {
  const p = prosperityLevelOf(state, ruleset);
  return ruleset === 'gh2e' ? 10 * p + 15 : ruleset === 'fh' ? 10 * p + 20 : 15 * (level + 1);
}

/** Highest reputation a faction can reach: 12 until its envelope opens, then 20. */
export const factionMax = (state: CampaignState, faction: string) => ((state.factionUnlocks ?? []).includes(faction) ? 20 : Math.max(12, state.factions?.[faction] ?? 0));

/** Classes open for new characters. Old saves without the list treat every class as open. */
export function classUnlocked(state: CampaignState, rules: CampaignRules, classId: string) {
  if (!state.unlockedClasses) return true;
  const cls = rules.classes.get(classId);
  return !!cls && (!cls.locked || state.unlockedClasses.includes(classId));
}
export const tracksClasses = (rules: CampaignRules) => [...rules.classes.values()].some(c => c.locked);

const pqKey = (q: PersonalQuestData) => q.cardId;
export function personalQuest(rules: CampaignRules, id: string | undefined) {
  return id ? rules.progress?.personalQuests.find(q => q.cardId === id || q.altId === id) : undefined;
}
/** Personal quests in the available deck: unlocked, not held by a character, not completed (Secretariat's availablePersonalQuests). */
export function availableQuests(state: CampaignState, rules: CampaignRules): PersonalQuestData[] {
  const all = rules.progress?.personalQuests ?? [];
  const targets = new Set(all.flatMap(q => (q.unlockPQ ? [q.unlockPQ] : [])));
  const held = new Set(state.members.flatMap(m => (m.personalQuest ? [m.personalQuest] : [])));
  const built = state.outpost?.buildings ?? {};
  return all.filter(q => {
    const unlocked = q.unlockBuilding ? Object.entries(built).some(([name, b]) => b.level > 0 && name === q.unlockBuilding)
      : !(targets.has(q.cardId) || (q.altId && targets.has(q.altId))) || (state.unlockedQuests ?? []).includes(q.cardId);
    return unlocked && !held.has(pqKey(q)) && !(state.completedQuests ?? []).includes(q.cardId);
  });
}
/** A requirement's target count; Frosthaven's "80+20xP" counts prosperity. */
export function requirementTarget(req: PQRequirement, state: CampaignState, ruleset: string) {
  if (typeof req.counter === 'number') return req.counter;
  const p = prosperityLevelOf(state, ruleset);
  const m = /^(\d+)\+(\d+)xP$/.exec(req.counter);
  return m ? Number(m[1]) + Number(m[2]) * p : Number(req.counter) || 1;
}
export function questDone(m: Member, rules: CampaignRules, state: CampaignState) {
  const q = personalQuest(rules, m.personalQuest);
  if (!q) return false;
  return q.requirements.every((r, i) => (m.pqProgress?.[i] ?? 0) >= requirementTarget(r, state, rules.ruleset));
}

export const treasureText = (rules: CampaignRules, n: string) => {
  const reward = rules.progress?.treasures[Number(n) - 1];
  return reward ? reward.split('|').map(p => describeReward(p, rules)).join(', ') : '';
};
function describeReward(part: string, rules: CampaignRules) {
  const [kind, value = ''] = part.split(':');
  const item = (id: string) => rules.items.get(`${rules.ruleset}-${id}`)?.name ?? `item ${id}`;
  switch (kind) {
    case 'item': case 'itemFh': return item(value);
    case 'itemBlueprint': return `the design for ${item(value)}`;
    case 'gold': case 'goldFh': return `${value} gold`;
    case 'experience': return `${value} XP`;
    case 'battleGoal': return `${value} battle-goal ✓`;
    case 'damage': return `suffer ${value} damage`;
    case 'condition': return value;
    case 'randomScenario': case 'randomScenarioFh': return 'a random side scenario';
    case 'randomItemDesign': return 'a random item design';
    case 'randomItemBlueprint': return 'a random item blueprint';
    case 'lootCards': return `draw ${value} loot cards`;
    case 'resource': return value.replace(/[-+]/, ' ');
    case 'custom': return rules.progress?.labels.treasures[value.replace(/^%data\.treasures\.[a-z0-9]+\./, '').replace(/%$/, '')] ?? 'see the treasure index';
    default: return `${kind}${value ? ` ${value}` : ''}`;
  }
}

// ---- reducer ----------------------------------------------------------------------

const int = (v: unknown, what: string) => { if (!Number.isSafeInteger(v)) throw Error(`${what} must be a whole number.`); return v as number; };
function memberOf(state: CampaignState, id: string) {
  const m = state.members.find(x => x.id === id);
  if (!m) throw Error('Unknown character.');
  return m;
}
const withMember = (state: CampaignState, id: string, change: (m: Member) => Member): CampaignState =>
  ({ ...state, members: state.members.map(m => (m.id === id ? change(m) : m)) });
const outpostOf = (state: CampaignState, rules: CampaignRules): Outpost => state.outpost ?? newOutpost(rules.outpost);
const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** Applies a progress command, then reads any section a track crossed. */
export function applyProgress(state: CampaignState, action: ProgressAction, rules: CampaignRules): { state: CampaignState; event: string } {
  const r = step(state, action, rules);
  const auto = readCrossedSections(r.state, rules);
  return { state: auto.state, event: [r.event, ...auto.notes].join(' ') };
}

function step(state: CampaignState, action: ProgressAction, rules: CampaignRules): { state: CampaignState; event: string } {
  const data = rules.progress;
  switch (action.type) {
    case 'faction': {
      const factions = data?.campaign?.factions ?? [];
      if (!factions.includes(action.faction)) throw Error('Unknown faction.');
      const now = state.factions?.[action.faction] ?? 0;
      const value = Math.max(-10, Math.min(factionMax(state, action.faction), now + int(action.delta, 'Change')));
      return { state: { ...state, factions: { ...state.factions, [action.faction]: value } }, event: `${factionName(rules, action.faction)} reputation ${value}.` };
    }
    case 'party-track': {
      const delta = int(action.delta, 'Change');
      if (action.field === 'reputation') return { state: { ...state, reputation: Math.max(-20, Math.min(20, state.reputation + delta)) }, event: `Reputation ${delta > 0 ? '+' : ''}${delta}.` };
      if (action.field === 'prosperity') return { state: { ...state, prosperityXp: Math.max(0, state.prosperityXp + delta) }, event: `Prosperity ${delta > 0 ? '+' : ''}${delta}.` };
      if (action.field === 'donations') return { state: { ...state, donations: Math.max(0, state.donations + delta) }, event: `Great Oak track ${delta > 0 ? '+' : ''}${delta} (correction).` };
      if (action.field === 'imbuement') return { state: { ...state, imbuement: Math.max(0, (state.imbuement ?? 0) + delta) }, event: `Imbuement ${delta > 0 ? '+' : ''}${delta}.` };
      throw Error('Unknown track.');
    }
    case 'donate': {
      // GH2E: 10 gold to the Temple of the Great Oak, once per City Phase, for two blessings next scenario.
      // Frosthaven: 10 gold to the temple (5 once it is built), Secretariat's donationCosts.
      const m = memberOf(state, action.member);
      const temple = state.outpost?.buildings.temple;
      if (rules.ruleset === 'fh' && (!temple?.level || temple.wrecked)) throw Error('Build the temple first.');
      if (m.donated && rules.ruleset !== 'gh') throw Error(`${m.name} has already donated this City Phase.`);
      const cost = rules.ruleset === 'fh' ? 5 : 10;
      if (m.gold < cost) throw Error(`${m.name} needs ${cost} gold to donate.`);
      const next = withMember({ ...state, donations: state.donations + 1 }, m.id, x => ({ ...x, gold: x.gold - cost, donated: true }));
      const fifth = rules.ruleset === 'gh2e' && (state.donations + 1) % 5 === 0;
      const where = rules.ruleset === 'gh2e' ? 'the Great Oak' : rules.ruleset === 'fh' ? 'the temple' : 'the Sanctuary of the Great Oak';
      const r = readCrossedSections(next, rules);
      return { state: r.state, event: [`${m.name} donated ${cost} gold to ${where} and starts the next scenario with two blessings${fifth ? '; the fifth mark gives 1 prosperity' : ''}.`, ...r.notes].join(' ') };
    }
    case 'read-section': {
      const r = readSection(state, String(action.section), rules);
      return { state: r.state, event: r.notes.join(' ') };
    }
    case 'unlock-class': {
      const cls = rules.classes.get(action.classId);
      if (!cls) throw Error('Unknown class.');
      const open = state.unlockedClasses ?? [];
      if (action.locked) return { state: { ...state, unlockedClasses: open.filter(c => c !== cls.id) }, event: `${cls.name} locked again (correction).` };
      return unlockClass(state, cls.id, rules);
    }
    case 'personal-quest': {
      const m = memberOf(state, action.member);
      if (action.quest === null) return { state: withMember(state, m.id, x => ({ ...x, personalQuest: undefined, pqProgress: undefined })), event: `${m.name} returned their personal quest to the deck.` };
      const q = personalQuest(rules, action.quest);
      if (!q) throw Error('Unknown personal quest.');
      if (!availableQuests(state, rules).includes(q)) throw Error('That personal quest is not in the available deck.');
      return { state: withMember(state, m.id, x => ({ ...x, personalQuest: q.cardId, pqProgress: q.requirements.map(() => 0) })), event: `${m.name} took the personal quest “${questName(rules, q)}”.` };
    }
    case 'pq-progress': {
      const m = memberOf(state, action.member);
      const q = personalQuest(rules, m.personalQuest);
      const req = q?.requirements[action.requirement];
      if (!q || !req) throw Error('That character has no such quest requirement.');
      const value = Math.max(0, int(action.value, 'Progress'));
      const progress = q.requirements.map((_, i) => m.pqProgress?.[i] ?? 0);
      progress[action.requirement] = value;
      const done = q.requirements.every((r, i) => progress[i] >= requirementTarget(r, state, rules.ruleset));
      return {
        state: withMember(state, m.id, x => ({ ...x, pqProgress: progress })),
        event: `${m.name}: ${questPart(rules, q, action.requirement)} ${value}/${requirementTarget(req, state, rules.ruleset)}.${done ? ` ${m.name} has fulfilled their personal quest and must retire.` : ''}`,
      };
    }
    case 'retire': return retire(state, action, rules);
    case 'battle-goal': {
      const m = memberOf(state, action.member);
      if (action.goal !== null && !data?.battleGoals.some(g => g.cardId === action.goal)) throw Error('Unknown battle goal.');
      return { state: withMember(state, m.id, x => ({ ...x, battleGoal: action.goal ?? undefined })), event: action.goal ? `${m.name} chose a battle goal.` : `${m.name} set their battle goal aside.` };
    }
    case 'treasure': return lootTreasure(state, action, rules);
    case 'mastery': {
      const m = memberOf(state, action.member);
      const cls = rules.classes.get(m.classId);
      const text = cls?.masteries?.[action.mastery];
      if (!text) throw Error('Unknown mastery.');
      const has = (m.masteries ?? []).includes(action.mastery);
      if (has === action.on) throw Error(action.on ? 'Mastery already achieved.' : 'Mastery not achieved.');
      if (!action.on && m.perkPoints < 1) throw Error(`${m.name} has already spent that perk mark; untick a perk first.`);
      return {
        state: withMember(state, m.id, x => ({ ...x, masteries: action.on ? [...(x.masteries ?? []), action.mastery] : (x.masteries ?? []).filter(i => i !== action.mastery), perkPoints: x.perkPoints + (action.on ? 1 : -1) })),
        event: action.on ? `${m.name} achieved the mastery “${text}” and gains a perk mark.` : `${m.name}: mastery “${text}” unmarked (correction).`,
      };
    }
    case 'pet': {
      const pet = data?.pets.find(p => p.id === action.pet);
      if (!pet) throw Error('Unknown pet.');
      const pets = action.on ? uniq([...(state.pets ?? []), pet.id]) : (state.pets ?? []).filter(p => p !== pet.id);
      return { state: { ...state, pets }, event: `${action.on ? 'Captured' : 'Released'} the ${petName(rules, pet.id)}.` };
    }
    case 'trial': {
      // The Hall of Revelry deals trials in deck order, one per character (Secretariat's TrialsManager).
      const m = memberOf(state, action.member);
      if (m.retired) throw Error(`${m.name} has left the campaign.`);
      const t = state.trials ?? { next: 0, passed: [] };
      const label = (id: number) => rules.progress?.labels.trials[String(id)]?.name ?? id;
      if (m.trial !== undefined) {
        const passed = action.passed ? uniq([...t.passed, m.trial]) : t.passed;
        const all = (data?.trials.length ?? 0) > 0 && passed.length >= (data?.trials.length ?? 0);
        return {
          state: withMember({ ...state, trials: { ...t, passed } }, m.id, x => ({ ...x, trial: undefined })),
          event: `${m.name} ${action.passed ? 'passed' : 'set aside'} the trial “${label(m.trial)}”.${all ? ' The trials deck is complete: read section 187.1.' : ''}`,
        };
      }
      const card = data?.trials[t.next];
      if (!card) throw Error('The trials deck is empty.');
      return { state: withMember({ ...state, trials: { ...t, next: t.next + 1 } }, m.id, x => ({ ...x, trial: card.cardId })), event: `${m.name} draws the trial “${label(card.cardId)}”.` };
    }
    case 'challenge': {
      if (!data?.challenges.some(c => c.cardId === action.challenge)) throw Error('Unknown challenge.');
      const c = state.challenges ?? { active: [], done: [] };
      const id = action.challenge;
      const next = { active: c.active.filter(x => x !== id), done: c.done.filter(x => x !== id) };
      if (action.state) next[action.state].push(id);
      const name = rules.progress?.labels.challenges[String(id)]?.name ?? id;
      const all = next.done.length >= (data?.challenges.length ?? Infinity);
      return { state: { ...state, challenges: next }, event: `Challenge “${name}” ${action.state === 'done' ? 'completed' : action.state === 'active' ? 'kept' : 'returned to the deck'}.${all ? ' The challenge deck is complete: read section 190.1.' : ''}` };
    }
    case 'favor': {
      const favor = data?.favors.find(f => f.name === action.favor);
      if (!favor) throw Error('Unknown favor.');
      const n = Math.max(0, (state.favors?.[favor.name] ?? 0) + int(action.delta, 'Change'));
      return { state: { ...state, favors: { ...state.favors, [favor.name]: n } }, event: `${rules.progress?.labels.favors[favor.name]?.name ?? favor.name} favor ×${n}.` };
    }
  }
}

const factionName = (rules: CampaignRules, f: string) => rules.progress?.labels.factions[f] ?? f;
const petName = (rules: CampaignRules, id: string) => rules.progress?.labels.pets[`${rules.ruleset}-${id}`]?.name ?? `pet ${id}`;
export const questName = (rules: CampaignRules, q: PersonalQuestData) => rules.progress?.labels.personalQuests[q.cardId]?.name ?? rules.progress?.labels.personalQuests[q.altId ?? '']?.name ?? `Quest ${q.cardId}`;
export function questPart(rules: CampaignRules, q: PersonalQuestData, i: number) {
  const label = rules.progress?.labels.personalQuests[q.cardId] ?? rules.progress?.labels.personalQuests[q.altId ?? ''];
  return label?.parts[i] ?? `Requirement ${i + 1}`;
}

function unlockClass(state: CampaignState, classId: string, rules: CampaignRules): { state: CampaignState; event: string } {
  const cls = rules.classes.get(classId);
  if (!cls) return { state, event: `Unlock ${classId} (not in this import).` };
  if ((state.unlockedClasses ?? []).includes(cls.id) || (!cls.locked && state.unlockedClasses)) return { state, event: `${cls.name} was already unlocked.` };
  let next: CampaignState = { ...state, unlockedClasses: uniq([...(state.unlockedClasses ?? []), cls.id]) };
  // A new class adds its events to the city and road decks (character unlockEvent, "city:C-74|city:C-75").
  const added: string[] = [];
  if (cls.unlockEvent) {
    const o = outpostOf(next, rules);
    const decks = { ...o.decks };
    for (const ref of cls.unlockEvent.split('|')) {
      const [deck, card] = ref.split(':');
      if (deck && card && !(decks[deck] ?? []).includes(card)) { decks[deck] = [...(decks[deck] ?? []), card]; added.push(card); }
    }
    next = { ...next, outpost: { ...o, decks } };
  }
  return { state: next, event: `Unlocked the ${cls.name} class${added.length ? ` (events ${added.join(', ')} join the decks)` : ''}.` };
}

/** Reads a campaign section once: marks it and applies its rewards. */
export function readSection(state: CampaignState, id: string, rules: CampaignRules): { state: CampaignState; notes: string[] } {
  const section = rules.progress?.sections.get(id);
  if ((state.sectionsRead ?? []).includes(id)) return { state, notes: [`Section ${id} was already read.`] };
  let next: CampaignState = { ...state, sectionsRead: [...(state.sectionsRead ?? []), id] };
  const notes = [`Read section ${id}${section?.title ? ` (${section.title})` : ''}.`];
  const opened = (section?.unlocks ?? []).filter(x => rules.scenarioTitle(x) && next.scenarios[x] !== 'completed');
  if (opened.length) {
    next = { ...next, scenarios: { ...next.scenarios, ...Object.fromEntries(opened.map(x => [x, 'available' as const])) } };
    notes.push(`Unlocked ${opened.map(x => rules.scenarioTitle(x)).join(', ')}.`);
  }
  if (section?.rewards) {
    const r = applyRewards(next, section.rewards, rules, section.customText);
    next = r.state;
    if (r.notes.length) notes.push(`${r.notes.map(n => n.replace(/\.+$/, '')).join('; ')}.`);
  }
  return { state: next, notes };
}

/** Sections the prosperity, imbuement and faction tracks reach for the first time (GH2E campaign sheet). */
export function readCrossedSections(state: CampaignState, rules: CampaignRules): { state: CampaignState; notes: string[] } {
  const c = rules.progress?.campaign;
  if (!c || rules.ruleset !== 'gh2e') return { state, notes: [] };
  let next = state;
  const notes: string[] = [];
  for (let guard = 0; guard < 10; guard++) {
    const read = new Set(next.sectionsRead ?? []);
    const due: string[] = [];
    const checks = prosperityChecks(next, rules.ruleset);
    // "Prosperity 3" (key 11) is read on the box that starts level 3, past 11 marks.
    for (const [at, section] of Object.entries(c.prosperitySections ?? {})) if (checks > Number(at) && !read.has(section)) due.push(section);
    for (const [at, section] of Object.entries(c.imbuementSections ?? {})) if ((next.imbuement ?? 0) >= Number(at) && !read.has(section)) due.push(section);
    for (const r of c.reputationSections ?? []) {
      if (!/^\d+\.\d+$/.test(r.section) || read.has(r.section)) continue;
      const value = next.factions?.[r.faction] ?? 0;
      const done = (r.requires ?? []).every(id => next.scenarios[id] === 'completed');
      if (value >= r.value && done) due.push(r.section);
    }
    if (!due.length) break;
    for (const id of uniq(due)) {
      const r = readSection(next, id, rules);
      next = r.state;
      notes.push(...r.notes);
    }
  }
  return { state: next, notes };
}

/** Applies Secretariat-style rewards ({ gold: 15, prosperity: 1, events: ["city:C-83"], ... }); what it cannot apply it lists. */
export function applyRewards(state: CampaignState, rewards: Record<string, unknown>, rules: CampaignRules, customText?: string, only?: string[], recipient?: string): { state: CampaignState; notes: string[] } {
  let s = state;
  const notes: string[] = [];
  const party = () => s.members.filter(m => m.active && !m.retired);
  const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);
  const each = (field: 'gold' | 'xp' | 'checks', n: number) => {
    for (const m of party()) {
      s = withMember(s, m.id, x => {
        if (field !== 'checks') return { ...x, [field]: x[field] + n };
        const total = x.checks + n;
        return { ...x, checks: total % 3, perkPoints: x.perkPoints + Math.floor(total / 3) };
      });
    }
  };
  const outpost = () => outpostOf(s, rules);
  for (const [key, value] of Object.entries(rewards)) {
    if (only && !only.includes(key)) continue;
    switch (key) {
      case 'gold': each('gold', num(value)); notes.push(`each character +${num(value)} gold`); break;
      case 'experience': each('xp', num(value)); notes.push(`each character +${num(value)} XP`); break;
      case 'battleGoals': each('checks', num(value)); notes.push(`each character +${num(value)} ✓`); break;
      case 'prosperity': s = { ...s, prosperityXp: Math.max(0, s.prosperityXp + num(value)) }; notes.push(`prosperity ${num(value) > 0 ? '+' : ''}${num(value)}`); break;
      case 'reputation': s = { ...s, reputation: Math.max(-20, Math.min(20, s.reputation + num(value))) }; notes.push(`reputation ${num(value) > 0 ? '+' : ''}${num(value)}`); break;
      case 'reputationFactions':
        for (const ref of value as string[]) {
          const [f, d] = ref.split(':');
          const v = Math.max(-10, Math.min(factionMax(s, f), (s.factions?.[f] ?? 0) + Number(d)));
          s = { ...s, factions: { ...s.factions, [f]: v } };
          notes.push(`${factionName(rules, f)} ${Number(d) > 0 ? '+' : ''}${d}`);
        }
        break;
      case 'factionUnlock': s = { ...s, factionUnlocks: uniq([...(s.factionUnlocks ?? []), String(value)]) }; notes.push(`${factionName(rules, String(value))} reputation can reach 20`); break;
      case 'globalAchievements': case 'campaignSticker': case 'partyAchievements':
        for (const a of value as string[]) {
          if (s.achievements.some(x => x.id === a)) continue;
          s = { ...s, achievements: [...s.achievements, { id: a, name: rules.progress?.labels.achievements[a] ?? a.replace(/-/g, ' '), type: key === 'partyAchievements' ? 'Party' : 'Global' }] };
          notes.push(`achievement ${rules.progress?.labels.achievements[a] ?? a}`);
        }
        break;
      case 'lostGlobalAchievements': case 'lostPartyAchievements':
        s = { ...s, achievements: s.achievements.filter(x => !(value as string[]).includes(x.id)) }; notes.push(`lose ${(value as string[]).join(', ')}`); break;
      case 'events': case 'eventDecks': case 'removeEvents': case 'returnEvents': {
        const o = outpost();
        const decks = { ...o.decks };
        for (const ref of value as string[]) {
          const [deck, range] = ref.split(':');
          const cards = expandRange(range ?? '');
          decks[deck] = key === 'removeEvents' ? (decks[deck] ?? []).filter(c => !cards.includes(c)) : uniq([...(decks[deck] ?? []), ...cards]);
        }
        s = { ...s, outpost: { ...o, decks } };
        notes.push(`${key === 'removeEvents' ? 'remove' : 'add'} events ${(value as string[]).map(v => v.split(':')[1]).join(', ')}`);
        break;
      }
      case 'morale': case 'inspiration': case 'soldiers': case 'defense': {
        const o = outpost();
        const n = num(value);
        if (!Number.isFinite(n) || (typeof value === 'string' && !/^-?\d+$/.test(value))) { notes.push(`${key} ${String(value)} (resolve by hand)`); break; }
        const cap = key === 'morale' ? 20 : Infinity;
        s = { ...s, outpost: { ...o, [key]: Math.max(0, Math.min(cap, o[key] + n)) } };
        notes.push(`${key} ${n > 0 ? '+' : ''}${n}`);
        break;
      }
      case 'collectiveGold': s = { ...s, partyGold: s.partyGold + num(value) }; notes.push(`${num(value)} collective gold`); break;
      case 'collectiveResources': case 'resources': {
        const o = outpost();
        const supply = { ...o.supply };
        for (const r of value as { type: string; value: number }[]) if (RESOURCES.includes(r.type)) supply[r.type] = (supply[r.type] ?? 0) + r.value;
        s = { ...s, outpost: { ...o, supply } };
        notes.push(`${(value as { type: string; value: number }[]).map(r => `${r.value} ${r.type}`).join(', ')} to the supply`);
        break;
      }
      case 'items': if (recipient && s.members.some(m => m.id === recipient)) {
        // Reward items go to a character the table picks (Secretariat's finish dialog).
        const ids = (value as string[]).map(id => `${rules.ruleset}-${id.replace(/[-:].*$/, '')}`).filter(id => rules.items.has(id));
        const who = s.members.find(m => m.id === recipient)!;
        s = withMember(s, recipient, x => ({ ...x, items: [...x.items, ...ids.filter(id => !x.items.includes(id))] }));
        notes.push(`${who.name} gains ${ids.map(id => rules.items.get(id)!.name).join(', ')}`);
        break;
      }
      // falls through: no recipient, so the items join the supply
      case 'itemDesigns': case 'itemBlueprints': {
        const ids = (value as string[]).map(id => `${rules.ruleset}-${id.replace(/[-:].*$/, '')}`);
        s = { ...s, unlockedItems: uniq([...(s.unlockedItems ?? []), ...ids]) };
        notes.push(`${ids.map(id => rules.items.get(id)?.name ?? id).join(', ')} available to buy`);
        break;
      }
      case 'removeItem': s = { ...s, unlockedItems: (s.unlockedItems ?? []).filter(id => !(value as string[]).some(v => id === `${rules.ruleset}-${v}`)) }; notes.push(`items ${(value as string[]).join(', ')} leave the supply`); break;
      case 'unlockCharacter': { const r = unlockClass(s, String(value), rules); s = r.state; notes.push(r.event.replace(/\.$/, '')); break; }
      case 'pet': s = { ...s, pets: uniq([...(s.pets ?? []), String(value)]) }; notes.push(`captured the ${petName(rules, String(value))}`); break;
      case 'calendarSection': {
        const o = outpost();
        const scheduled = { ...o.scheduled };
        for (const ref of value as string[]) {
          const [section, weeks] = ref.split('-');
          const at = String(o.week + (Number(weeks) || 1));
          scheduled[at] = [...(scheduled[at] ?? []), section];
          notes.push(`read section ${section} in week ${at}`);
        }
        s = { ...s, outpost: { ...o, scheduled } };
        break;
      }
      case 'custom': notes.push(customText || 'see the book for the rest'); break;
      case 'hints': case 'overlayCampaignSticker': case 'overlaySticker': case 'overlayCustomText': case 'valueMapping': case 'ignoredBonus': case 'characterRetirementSkipEvents': case 'characterRetirement': break;
      default: notes.push(`${key.replace(/([A-Z])/g, ' $1').toLowerCase()}${typeof value === 'object' ? '' : ` ${String(value)}`} (resolve by hand)`);
    }
  }
  return { state: s, notes };
}

/** "C-29|C-35" → C-29 … C-35; "C-83" → [C-83]. */
function expandRange(range: string): string[] {
  const [a, b] = range.split('|');
  if (!b) return [a];
  const m = /^(.*?)(\d+)$/.exec(a); const n = /^(.*?)(\d+)$/.exec(b);
  if (!m || !n || m[1] !== n[1]) return [a, b];
  const width = m[2].length;
  const out: string[] = [];
  for (let i = Number(m[2]); i <= Number(n[2]); i++) out.push(`${m[1]}${String(i).padStart(width, '0')}`);
  return out;
}

function retire(state: CampaignState, action: Extract<ProgressAction, { type: 'retire' }>, rules: CampaignRules): { state: CampaignState; event: string } {
  const m = memberOf(state, action.member);
  if (m.retired) throw Error(`${m.name} has already retired.`);
  if (action.abandon) {
    // Abandoned (rulebook p. 56): the personal quest goes back to the deck, items to the supply, gold is lost.
    return { state: withMember(state, m.id, x => ({ ...x, retired: true, abandoned: true, active: false, gold: 0, items: [], equipped: [], personalQuest: undefined, pqProgress: undefined })), event: `${m.name} is abandoned; their personal quest returns to the deck.` };
  }
  // A character retires on fulfilling their quest, or at 585 XP once the quest deck ran out.
  const deckEmpty = !m.personalQuest && !availableQuests(state, rules).length;
  if (rules.progress?.personalQuests.length && !questDone(m, rules, state) && !(deckEmpty && m.xp >= 585)) {
    throw Error(`${m.name} has not fulfilled their personal quest. Abandon the character instead, or correct the quest progress.`);
  }
  const notes: string[] = [];
  const firstEver = !state.members.some(x => x.retired && !x.abandoned);
  // The character leaves: items return to the supply, gold is lost (rulebook p. 55).
  let s = withMember(state, m.id, x => ({ ...x, retired: true, active: false, gold: 0, items: [], equipped: [] }));
  const gain = rules.ruleset === 'gh' ? 1 : 2;
  s = { ...s, prosperityXp: s.prosperityXp + gain };
  notes.push(`prosperity +${gain}`);
  const completeQuest = (q: PersonalQuestData) => {
    if (q.unlockCharacter) {
      const cls = rules.classes.get(q.unlockCharacter);
      if (cls && cls.locked && !(s.unlockedClasses ?? []).includes(cls.id) && s.unlockedClasses) {
        const r = unlockClass(s, cls.id, rules); s = r.state; notes.push(r.event.replace(/\.$/, ''));
      } else {
        // Already unlocked: a random side scenario and a random item design instead (or 15 collective gold each).
        if (action.scenario && rules.scenarioTitle(action.scenario)) {
          s = { ...s, scenarios: { ...s.scenarios, [action.scenario]: s.scenarios[action.scenario] === 'completed' ? 'completed' : 'available' } };
          notes.push(`unlocked ${rules.scenarioTitle(action.scenario)}`);
        } else { s = { ...s, partyGold: s.partyGold + 15 }; notes.push('15 collective gold (no random scenario)'); }
        if (action.item && rules.items.has(action.item)) { s = { ...s, unlockedItems: uniq([...(s.unlockedItems ?? []), action.item]) }; notes.push(`${rules.items.get(action.item)!.name} design`); }
        else { s = { ...s, partyGold: s.partyGold + 15 }; notes.push('15 collective gold (no random item design)'); }
      }
    }
    if (q.unlockPQ) {
      const target = personalQuest(rules, q.unlockPQ);
      if (target) { s = { ...s, unlockedQuests: uniq([...(s.unlockedQuests ?? []), target.cardId]) }; notes.push(`personal quest “${questName(rules, target)}” joins the deck`); }
    }
    if (q.openEnvelope) notes.push(`open envelope ${q.openEnvelope.replace(':', ' or ')} if not yet opened`);
  };
  const quest = personalQuest(rules, m.personalQuest);
  if (quest) completeQuest(quest);
  s = { ...s, completedQuests: uniq([...(s.completedQuests ?? []), ...(quest ? [quest.cardId] : [])]) };
  if (action.extraQuest) {
    const extra = personalQuest(rules, action.extraQuest);
    const cost = EXTRA_QUEST_COST[rules.ruleset];
    if (!extra || !cost) throw Error('No second personal quest in this edition.');
    const o = outpostOf(s, rules);
    if (o.inspiration < cost) throw Error(`Completing a second quest costs ${cost} inspiration; the party has ${o.inspiration}.`);
    s = { ...s, outpost: { ...o, inspiration: o.inspiration - cost }, prosperityXp: s.prosperityXp + 2, completedQuests: uniq([...(s.completedQuests ?? []), extra.cardId]) };
    notes.push(`spent ${cost} inspiration on “${questName(rules, extra)}”: prosperity +2`);
    // Only the class unlock applies; the card's other instructions are ignored.
    if (extra.unlockCharacter && rules.classes.get(extra.unlockCharacter)?.locked) { const r = unlockClass(s, extra.unlockCharacter, rules); s = r.state; notes.push(r.event.replace(/\.$/, '')); }
  }
  // Sections: the class's retirement section once per class, the quest's own, the first retirement's.
  const sections = rules.progress ? [...rules.progress.sections.values()] : [];
  const own = sections.find(x => x.retirement === m.classId && x.conclusion);
  const pq = quest ? sections.find(x => x.retirement === `PQ-${quest.cardId}` && x.conclusion) : undefined;
  const skipClass = pq?.rewards?.characterRetirementSkipEvents !== undefined;
  const read = [firstEver ? FIRST_RETIREMENT[rules.ruleset] : undefined, skipClass ? undefined : own?.index, pq?.index].filter((x): x is string => !!x);
  for (const id of read) {
    if ((s.sectionsRead ?? []).includes(id)) continue;
    const r = readSection(s, id, rules); s = r.state; notes.push(...r.notes.map(n => n.replace(/\.+$/, '')));
  }
  return { state: s, event: `${m.name} retires${quest ? `, having completed “${questName(rules, quest)}”` : ''}: ${notes.join('; ')}.` };
}

export function lootTreasure(state: CampaignState, action: Extract<ProgressAction, { type: 'treasure' }>, rules: CampaignRules): { state: CampaignState; event: string } {
  const n = String(action.treasure);
  const reward = rules.progress?.treasures[Number(n) - 1];
  if (!reward) throw Error('Unknown treasure number.');
  if ((state.treasures ?? []).includes(n)) throw Error(`Treasure ${n} was already looted; each treasure is gained once.`);
  const m = memberOf(state, action.member);
  let s: CampaignState = { ...state, treasures: [...(state.treasures ?? []), n] };
  const notes: string[] = [];
  for (const part of reward.split('|')) {
    const [kind, value = ''] = part.split(':');
    const itemId = `${rules.ruleset}-${value}`;
    switch (kind) {
      case 'item': case 'itemFh': {
        const item = rules.items.get(itemId);
        if (!item) { notes.push(`item ${value} (add by hand)`); break; }
        // A second copy is sold at once (rulebook p. 57).
        if (m.items.includes(itemId)) { const g = Math.floor(item.cost / 2); s = withMember(s, m.id, x => ({ ...x, gold: x.gold + g })); notes.push(`${item.name}, already owned: sold for ${g} gold`); }
        else { s = withMember(s, m.id, x => ({ ...x, items: [...x.items, itemId] })); notes.push(item.name); }
        break;
      }
      case 'itemBlueprint': s = { ...s, unlockedItems: uniq([...(s.unlockedItems ?? []), itemId]) }; notes.push(`${rules.items.get(itemId)?.name ?? value} design`); break;
      case 'gold': case 'goldFh': { const g = Number(value) || 0; s = withMember(s, m.id, x => ({ ...x, gold: x.gold + g })); notes.push(`${g} gold`); break; }
      case 'experience': { const xp = Number(value) || 0; s = withMember(s, m.id, x => ({ ...x, xp: x.xp + xp })); notes.push(`${xp} XP`); break; }
      case 'battleGoal': {
        const c = Number(value) || 1;
        s = withMember(s, m.id, x => { const t = x.checks + c; return { ...x, checks: t % 3, perkPoints: x.perkPoints + Math.floor(t / 3) }; });
        notes.push(`${c} ✓`); break;
      }
      case 'randomScenario': case 'randomScenarioFh':
        if (action.scenario && rules.scenarioTitle(action.scenario)) { s = { ...s, scenarios: { ...s.scenarios, [action.scenario]: 'available' } }; notes.push(`unlocked ${rules.scenarioTitle(action.scenario)}`); }
        else notes.push('no random scenario left');
        break;
      case 'randomItemDesign': case 'randomItemBlueprint':
        if (action.item && rules.items.has(action.item)) { s = { ...s, unlockedItems: uniq([...(s.unlockedItems ?? []), action.item]) }; notes.push(`${rules.items.get(action.item)!.name} design`); }
        else notes.push('no random item design left');
        break;
      default: notes.push(describeReward(part, rules));
    }
  }
  return { state: s, event: `${m.name} looted treasure ${n}: ${notes.join(', ')}.` };
}

/** Random side scenarios not yet open, for random unlocks (Secretariat's drawRandomScenario). */
export function randomScenarioPool(state: CampaignState, rules: CampaignRules) {
  return [...(rules.progress?.scenarioRewards ?? new Map()).entries()].filter(([id, info]) => info.random && !state.scenarios[id]).map(([id]) => id);
}
/** Random item designs (and Frosthaven blueprints) not yet in the supply. */
export function randomItemPool(state: CampaignState, rules: CampaignRules, blueprint = false) {
  const open = new Set(state.unlockedItems ?? []);
  return [...rules.items.values()].filter(i => !open.has(i.id) && i.rarity === (blueprint ? 'Blueprint' : 'Random')).map(i => i.id);
}

/** Whether an item is in the shop: GH2E items open by prosperity, plus designs the campaign unlocked. */
export function inSupply(state: CampaignState, rules: CampaignRules, itemId: string) {
  const item = rules.items.get(itemId);
  if (!item) return false;
  if (rules.ruleset !== 'gh2e') return true;
  if ((state.unlockedItems ?? []).includes(itemId)) return true;
  return item.prosperity > 0 && item.prosperity <= prosperityLevelOf(state, rules.ruleset);
}
