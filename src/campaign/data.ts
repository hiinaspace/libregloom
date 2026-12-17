// Rules data the campaign layer needs, built from the private Digital import.
import type {
  ImportedCampaign, ImportedCard, ImportedClass, ImportedItem, ImportedModifier, ImportedModifierDeck, ImportedParty, ImportedPerk,
} from '../import/digital';
import { modifierDeck, type ModifierDeck } from './rules';
import { editionName, editionOfBase, importBase, importCommand } from '../edition';
import type { BuildingData, EventCard, OutpostData } from './outpost';
import type { ProgressData, SectionData } from './progress';

export interface ImportFiles {
  classes: ImportedClass[]; cards: ImportedCard[]; items: ImportedItem[]; perks: ImportedPerk[];
  modifiers: { cards: ImportedModifier[]; decks: ImportedModifierDeck[] };
  scenarios: { id: string; title: string }[];
  party: ImportedParty | null; campaign: ImportedCampaign | null; importedAt?: string;
  /** Secretariat imports: the box's rules and its outpost data. */
  ruleset?: string; outpost?: OutpostData | null;
  /** Secretariat imports: personal quests, battle goals, treasures, sections and the Frosthaven extras. */
  progress?: ProgressData | null;
}

export interface CampaignRules {
  classes: Map<string, ImportedClass>;
  cards: Map<number, ImportedCard>;
  items: Map<string, ImportedItem>;
  perks: Map<string, ImportedPerk>;
  modifiers: Map<string, ImportedModifier>;
  standardDeck: ImportedModifierDeck;
  scenarios: Map<string, string>;
  className(id: string): string;
  scenarioTitle(id: string): string | undefined;
  classPerks(classId: string): ImportedPerk[];
  deckFor(classId: string, ticks: Record<string, number>): ModifierDeck;
  ruleset: string;
  outpost: OutpostData | null;
  progress: ProgressData | null;
}

export function buildRules(files: Pick<ImportFiles, 'classes' | 'cards' | 'items' | 'perks' | 'modifiers' | 'scenarios'> & Partial<Pick<ImportFiles, 'ruleset' | 'outpost' | 'progress'>>): CampaignRules {
  const classes = new Map(files.classes.map(c => [c.id, c]));
  const perks = new Map(files.perks.map(p => [p.id, p]));
  const standardDeck = files.modifiers.decks.find(d => d.id === 'Standard');
  if (!standardDeck) throw Error('The import has no standard attack modifier deck. Re-run the import (npm run import-digital or npm run import-ghs).');
  const scenarios = new Map(files.scenarios.map(s => [s.id, s.title]));
  const classPerks = (classId: string) => files.perks.filter(p => p.classId === classId).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  return {
    classes, perks, standardDeck, scenarios,
    cards: new Map(files.cards.map(c => [c.id, c])),
    items: new Map(files.items.map(i => [i.id, i])),
    modifiers: new Map(files.modifiers.cards.map(m => [m.id, m])),
    className: id => classes.get(id)?.name ?? id.replace(/ID$/, ''),
    scenarioTitle: id => scenarios.get(id),
    classPerks,
    deckFor: (classId, ticks) => modifierDeck(standardDeck, classPerks(classId), ticks),
    ruleset: files.ruleset ?? 'gh',
    outpost: files.outpost ?? null,
    progress: files.progress ?? null,
  };
}

export const IMPORT_BASE = importBase();

/** Fetches the private import the dev server serves. Throws with a readable message when it is missing or too old. */
export async function fetchImport(base = IMPORT_BASE): Promise<ImportFiles> {
  const get = async <V>(path: string, optional = false): Promise<V | null> => {
    const response = await fetch(base + path);
    if (!response.ok) {
      if (optional) return null;
      const edition = editionOfBase(base);
      throw Error(`${path} is missing from the ${editionName(edition)} import (${response.status}). Run "${importCommand(edition)}", then reload.`);
    }
    return response.json() as Promise<V>;
  };
  const manifest = await get<{ importer: number; importedAt: string; ruleset?: string }>('manifest.json');
  const [classes, cards, items, perks, modifiers, scenarios, party, campaign] = await Promise.all([
    get<ImportedClass[]>('classes.json'), get<ImportedCard[]>('cards.json'), get<ImportedItem[]>('items.json'),
    get<ImportedPerk[]>('perks.json'), get<ImportFiles['modifiers']>('modifiers.json'), get<{ id: string; title: string }[]>('scenarios/index.json'),
    get<ImportedParty>('party.json', true), get<ImportedCampaign>('campaign.json', true),
  ]);
  // Outpost data from a Secretariat import (Frosthaven has buildings and event decks).
  const [buildings, campaignData, events, labels] = await Promise.all([
    get<BuildingData[]>('campaign/buildings.json', true), get<OutpostData['campaign']>('campaign/campaign.json', true),
    get<EventCard[]>('campaign/events.json', true), get<OutpostData['labels']>('campaign/labels.json', true),
  ]);
  type Raw = Record<string, unknown>;
  const [quests, goals, treasures, sections, pets, trials, challenges, favors] = await Promise.all([
    get<ProgressData['personalQuests']>('campaign/personal-quests.json', true), get<ProgressData['battleGoals']>('campaign/battle-goals.json', true),
    get<string[]>('campaign/treasures.json', true), get<SectionData[]>('campaign/sections.json', true),
    get<ProgressData['pets']>('campaign/pets.json', true), get<ProgressData['trials']>('campaign/trials.json', true),
    get<ProgressData['challenges']>('campaign/challenges.json', true), get<ProgressData['favors']>('campaign/favors.json', true),
  ]);
  const scenarioIndex = scenarios as ({ id: string; title: string; rewards?: Raw; unlocks?: string[]; random?: boolean })[] | null;
  const allLabels = (labels ?? {}) as Raw;
  const progress: ProgressData | null = quests || sections ? {
    personalQuests: quests ?? [], battleGoals: goals ?? [], treasures: treasures ?? [],
    sections: new Map((sections ?? []).map(x => [String(x.index), x])),
    campaign: campaignData as ProgressData['campaign'], pets: pets ?? [], trials: trials ?? [], challenges: challenges ?? [], favors: favors ?? [],
    scenarioRewards: new Map((scenarioIndex ?? []).map(x => [x.id, { rewards: x.rewards, unlocks: x.unlocks, random: x.random }])),
    labels: Object.fromEntries(['personalQuests', 'battleGoals', 'pets', 'trials', 'challenges', 'favors', 'treasures', 'factions', 'achievements']
      .map(k => [k, (allLabels[k] ?? {})])) as unknown as ProgressData['labels'],
  } : null;
  const ruleset = manifest?.ruleset ?? 'gh';
  return {
    classes: classes!, cards: cards!, items: items!, perks: perks!, modifiers: modifiers!, scenarios: scenarios!,
    party, campaign, importedAt: manifest?.importedAt, ruleset,
    progress,
    outpost: buildings || campaignData || events ? { ruleset, buildings: buildings ?? [], campaign: campaignData, events: events ?? [], labels: labels ?? { events: {}, buildings: {} } } : null,
  };
}
