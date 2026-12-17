// The imported records a played scenario needs, loaded from the private
// Digital cache (src/import/digital.ts). Only the host loads them; guests
// receive what they need to see inside their seat views.
import type {
  ImportedCard, ImportedClass, ImportedItem, ImportedMonsterClass, ImportedParty, ImportedScenario,
} from '../import/digital';
import { importBase } from '../edition';
import type { ImportedSummon } from '../import/ghs';
import type { AiCase, FixtureInfo, Focus, Objective, Tile } from '../engine/fixture';
import type { PlayState } from './rules';

export interface MonsterAbility { [key: string]: unknown }
export interface MonsterCard {
  id: number; file: string; initiative: number; shuffle: boolean;
  data: { Abilities?: Record<string, MonsterAbility>; Consumes?: Record<string, { Elements?: string | string[]; Abilities?: Record<string, MonsterAbility> }>; Infuse?: string | string[] } | null;
}
export interface ScenarioIndexEntry { id: string; title: string; rooms: number; monsters: number }
export interface Manifest { buildId: string; importer?: number; gameplayFingerprint?: string; counts: Record<string, number>; problems: string[]; ruleset?: string; edition?: string; layout?: string }

/**
 * Which box's rules the table follows. Gloomhaven Digital and Secretariat's
 * "gh" are first-edition Gloomhaven; the others change conditions, loot and
 * modifier rules (see createRules).
 */
export type Ruleset = 'gh' | 'jotl' | 'gh2e' | 'fh' | 'cs' | 'fc' | 'toa' | string;

export interface Content {
  scenario: ImportedScenario;
  classes: Map<string, ImportedClass>;
  cards: Map<number, ImportedCard>;
  monsters: Map<string, ImportedMonsterClass>;
  monsterCards: Map<number, MonsterCard>;
  party: ImportedParty | null;
  ruleset: Ruleset;
  /**
   * True for imports that name their ruleset (Secretariat editions). The Digital
   * import and authored fixtures keep the rules they shipped with, so tables
   * saved before the GH2E/Frosthaven rules still replay to the same state.
   */
  modernRules?: boolean;
  summons: Map<string, ImportedSummon>;
  items?: Map<string, ImportedItem>;
  /** Scenario-book pages and section texts (npm run import-books). */
  story?: {
    scenarios: Record<string, string>; sections: Record<string, string>;
    /** Per scenario: goal, and the book page images it and its sections show. */
    site?: Record<string, { goal: string | null; scenarioPages: string[]; sectionPages: Record<string, BookPage>; conclusions?: BookPage[] }>;
  } | null;
  /** Where book page images are served (dev server). */
  edition?: string;
  /** A fixture table: its starting state replaces the scenario setup (src/engine/table.ts). */
  fixture?: { info: FixtureInfo; focus?: Focus; ai?: AiCase; tiles: Tile[]; counters: Objective[]; initial(seed: number): PlayState; preview?(state: PlayState): unknown };
}

/** A book page image; `crop` is the box (of a pw × ph page) holding just the part meant. */
export interface BookPage { src: string; crop?: { x: number; y: number; w: number; h: number; pw: number; ph: number } }

/** The import must carry importer 3's card text (nested rows, active bonuses). */
export const NEEDS_IMPORTER = 5;

/**
 * Reads one JSON file of an import by its path inside the import. Pages use
 * browserFetch (the dev server); Node tools and tests pass a file-system
 * reader (src/engine/node-fetch.ts). Content loading never touches either directly.
 */
export type Fetch = <V>(path: string) => Promise<V>;

export async function loadCatalog(get: Fetch) {
  const [manifest, index, party] = await Promise.all([
    get<Manifest>('manifest.json'), get<ScenarioIndexEntry[]>('scenarios/index.json'),
    get<ImportedParty>('party.json').catch(() => null),
  ]);
  return { manifest, index, party };
}

export async function loadContent(get: Fetch, scenarioId: string): Promise<Content> {
  if (!/^[\w-]+$/.test(scenarioId)) throw Error('Unknown scenario.');
  const [scenario, classes, cards, monsters, monsterCards, party, manifest, summons, items, story] = await Promise.all([
    get<ImportedScenario>(`scenarios/${scenarioId}.json`),
    get<ImportedClass[]>('classes.json'),
    get<ImportedCard[]>('cards.json'),
    get<ImportedMonsterClass[]>('monsters.json'),
    get<MonsterCard[]>('monster-cards.json'),
    get<ImportedParty>('party.json').catch(() => null),
    get<Manifest>('manifest.json').catch(() => null),
    get<ImportedSummon[]>('summons.json').catch(() => [] as ImportedSummon[]),
    get<ImportedItem[]>('items.json').catch(() => [] as ImportedItem[]),
    get<Content['story']>('story.json').catch(() => null),
  ]);
  return {
    scenario,
    ruleset: manifest?.ruleset ?? 'gh',
    modernRules: Boolean(manifest?.ruleset),
    summons: new Map(summons.map(x => [x.id, x])),
    edition: manifest?.edition,
    items: new Map(items.map(x => [x.id, x])),
    story,
    classes: new Map(classes.map(c => [c.id, c])),
    cards: new Map(cards.map(c => [c.id, c])),
    monsters: new Map(monsters.map(m => [m.id, m])),
    monsterCards: new Map(monsterCards.map(c => [c.id, c])),
    party,
  };
}

export const browserFetch = (base = importBase()): Fetch => async <V>(path: string) => {
  const response = await fetch(base + path);
  if (!response.ok) throw Error(`${path}: ${response.status}`);
  return response.json() as Promise<V>;
};
