// Imports Gloomhaven Secretariat's game data for one or more editions.
//
//   npm run import-ghs                       # gh2e and fh from ~/.cache/libregloom/src/ghs/data
//   npm run import-ghs -- --data DIR --edition gh2e --edition fh --edition gh --edition jotl
//
// The first run fetches the data itself (pass --no-fetch to skip); by hand that is
//   git clone --depth 1 --filter=blob:none --sparse https://github.com/Lurkars/gloomhavensecretariat ~/.cache/libregloom/src/ghs
//   git -C ~/.cache/libregloom/src/ghs sparse-checkout set data
//
// Each edition goes to its own private, CACHEDIR-tagged cache
// (~/.cache/libregloom/<edition>) in the Digital importer's format, so the dev
// server serves it at /private/<edition>/. Never commit or share it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { ImportedCard, ImportedMonsterClass } from '../src/import/digital';
import {
  GHS_IMPORTER_VERSION, Labels, STANDARD_DECK, className, readCard, readGhsClass, readGhsItem, readModifier, readMonster,
  readMonsterCard, readPerks, readScenario, readSummons, formulaSupported, applyLayout, type GhsMonsterCard, type ImportedSummon,
} from '../src/import/ghs';
import { IMPORTER_VERSION } from '../src/import/digital';
import type { ScenarioLayout } from '../src/import/tts';

/** Pages of the Frosthaven solo scenario book each solo scenario is printed on. */
const FH_SOLO_PAGES: Record<string, number[]> = {
  'Wonder of Nature': [2], 'Race Against the Clock': [3, 4], 'Scouting Ambush': [4, 5], 'The Dead of Night': [6],
  'Bones in the Dirt': [7], 'Divide and Conquer': [8, 9], 'Path of Ancestry': [9, 10], 'Crumbling Descent': [11, 12],
  'Tuning the Resonance': [12, 13], 'A Magnificent Trap': [14], 'A Collection of Suffering': [15], 'Fighting Snow with Snow': [16],
  'Under the Ice': [17, 18], 'Recharge': [18, 19], 'Boiler Room': [20, 21], 'Wet Work': [21, 22], 'Crash Against the Waves': [22, 23],
};

type Json = Record<string, unknown>;
const argv = process.argv.slice(2);
const opt = (name: string) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const data = resolve(opt('data')[0] ?? join(homedir(), '.cache/libregloom/src/ghs/data'));
const editions = opt('edition').length ? opt('edition') : ['gh2e', 'fh'];
const outRoot = resolve(opt('out')[0] ?? join(homedir(), '.cache/libregloom'));
const defaultData = join(homedir(), '.cache/libregloom/src/ghs/data');
if (!existsSync(data) && data === defaultData && !argv.includes('--no-fetch')) {
  // First run: a sparse, shallow clone of Secretariat's data folder (about 100 MB), tagged so backups skip it.
  const repo = dirname(data);
  console.log(`Fetching Gloomhaven Secretariat data into ${repo} ...`);
  mkdirSync(dirname(repo), { recursive: true });
  const tag = join(dirname(repo), 'CACHEDIR.TAG');
  if (!existsSync(tag)) writeFileSync(tag, 'Signature: 8a477f597d28d172789f06886806bc55\n# Libregloom: Gloomhaven Secretariat sources, refetched by npm run import-ghs.\n');
  execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/Lurkars/gloomhavensecretariat', repo], { stdio: 'inherit' });
  execFileSync('git', ['-C', repo, 'sparse-checkout', 'set', 'data'], { stdio: 'inherit' });
}
if (!existsSync(data)) throw Error(`No Secretariat data at ${data}. See the comment at the top of tools/import-ghs.ts.`);

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Json;
const list = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort() : []);
const allEditions = readdirSync(data).filter(d => existsSync(join(data, d, 'base.json')));

/** Merges two label trees; values in `b` win. */
function merge(a: Json, b: Json): Json {
  const out: Json = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? merge(out[k] as Json, v as Json) : v;
  return out;
}
// Every edition's English labels, so cross-edition references (a GH2E scenario
// with a Frosthaven monster) still resolve; spoiler labels hold card text.
let labelTree: Json = {};
for (const ed of allEditions) for (const f of [join(data, ed, 'label/en.json'), join(data, ed, 'label/spoiler/en.json')]) if (existsSync(f)) labelTree = merge(labelTree, read(f));

// Monsters and decks across all editions, for scenarios that borrow from other boxes.
const monsterDocs = new Map<string, Json>();
const deckDocs = new Map<string, Json>();
for (const ed of allEditions) {
  for (const f of list(join(data, ed, 'monster'))) { const d = read(join(data, ed, 'monster', f)); if (!monsterDocs.has(`${ed}/${d.name}`)) monsterDocs.set(`${ed}/${d.name}`, d); }
  for (const f of list(join(data, ed, 'monster/deck'))) { const d = read(join(data, ed, 'monster/deck', f)); deckDocs.set(`${ed}/${d.name}`, d); }
}
const findMonster = (edition: string, name: string) => monsterDocs.get(`${edition}/${name}`) ?? [...monsterDocs.entries()].find(([k]) => k.endsWith(`/${name}`))?.[1];
const findDeck = (edition: string, name: string) => deckDocs.get(`${edition}/${name}`) ?? [...deckDocs.entries()].find(([k]) => k.endsWith(`/${name}`))?.[1];


/** Classes another box lets a new character take (crossover rules of both rulebooks). */
const CROSSOVER: Record<string, string[]> = { gh2e: ['fh'], fh: ['gh2e'] };
const CROSSOVER_OFFSET = 1_000_000;
const EDITION_NAMES: Record<string, string> = { gh2e: 'Gloomhaven 2E', fh: 'Frosthaven', gh: 'Gloomhaven', jotl: 'Jaws of the Lion' };

/**
 * Card corrections and new decks from transcription (~/.cache/libregloom/overrides/<edition>/<class>.json):
 * { "replace": [ability...], "rename": [{ cardId, to }], "add": [ability...] } in Secretariat's ability format.
 */
function deckAbilities(ed: string, doc: Json, problems: string[]): Json[] | null {
  const deckFile = join(data, ed, 'character/deck', `${String(doc.deck ?? doc.name)}.json`);
  const base = existsSync(deckFile) ? ((read(deckFile).abilities ?? []) as Json[]) : null;
  const overrideFile = join(outRoot, 'overrides', ed, `${String(doc.name)}.json`);
  if (!existsSync(overrideFile)) return base;
  const o = read(overrideFile) as { replace?: Json[]; rename?: { cardId: number; to: string; from?: string }[]; add?: Json[] };
  const out = (base ?? []).map(a => ({ ...a }));
  // Renames first, matched by old name where IDs repeat, so replacements can then match by name.
  for (const r of o.rename ?? []) { const a = out.find(x => x.cardId === r.cardId && (!r.from || x.name === r.from)); if (a) a.name = r.to; }
  for (const r of o.replace ?? []) {
    const at = out.findIndex(a => a.cardId === r.cardId && (a.name === r.name || !out.some(b => b !== a && b.cardId === r.cardId)));
    if (at >= 0) out[at] = r; else problems.push(`${doc.name}: override for card ${r.cardId} matches no card`);
  }
  // A transcribed card whose ID exists replaces the placeholder; others are added.
  for (const a of o.add ?? []) { const at = out.findIndex(x => x.cardId === a.cardId); if (at >= 0) out[at] = a; else out.push(a); }
  return out;
}

function loadClasses(ed: string, prefix: string, offset: number, labels: Labels, problems: string[], suffix = '') {
  const cards: ImportedCard[] = []; const summons: ImportedSummon[] = [];
  const docs = list(join(data, ed, 'character')).map(f => read(join(data, ed, 'character', f)));
  const named = docs.map(d => ({ ...d, name: `${prefix}${String(d.name)}` }));
  const perks = named.map(d => readPerks(d, labels)).flat();
  docs.forEach((doc, n) => {
    const abilities = deckAbilities(ed, doc, problems);
    if (!abilities?.length) { problems.push(`${prefix}${doc.name}: no ability deck`); return; }
    for (const a of abilities) {
      const card = readCard(a, `${prefix}${String(doc.name)}`, labels, ed);
      card.id += offset;
      if (cards.some(c => c.id === card.id)) {
        // Stable across imports, so saved hands keep pointing at the same card.
        let id = 100000 + card.id;
        while (cards.some(c => c.id === id)) id += 100000;
        problems.push(`${prefix}${doc.name}: ${card.name} repeats card ID ${card.id}; renumbered ${id}`);
        card.id = id;
      }
      cards.push(card);
    }
    for (const sm of readSummons(named[n], abilities, labels)) {
      if (!formulaSupported(sm.health)) problems.push(`summon ${sm.id}: formula “${sm.health}” is not supported`);
      summons.push(sm);
    }
  });
  return { classes: named.filter(d => cards.some(c => c.classId === d.name)).map(d => {
    const orig = docs.find(x => `${prefix}${String(x.name)}` === d.name)!;
    return { ...readGhsClass(d, cards, labels), name: `${className(orig, labels)}${suffix}` };
  }), cards, perks, summons };
}

for (const edition of editions) {
  const dir = join(data, edition);
  if (!existsSync(join(dir, 'base.json'))) throw Error(`Unknown edition ${edition}. Known: ${allEditions.join(', ')}`);
  const base = read(join(dir, 'base.json'));
  const problems: string[] = [];
  const classNames = new Map<string, string>();
  for (const ed of [edition, ...(CROSSOVER[edition] ?? [])]) {
    for (const f of list(join(data, ed, 'character'))) { const d = read(join(data, ed, 'character', f)); classNames.set(String(d.name), className(d, new Labels(labelTree))); }
  }
  const labels = new Labels(labelTree, classNames);

  // Characters, their cards, perks and summons; then the crossover classes of
  // the other box (both rulebooks: any unlocked class from another Gloomhaven
  // game can be chosen for a new character).
  const own = loadClasses(edition, '', 0, labels, problems);
  const cross = (CROSSOVER[edition] ?? []).map((ed, k) => loadClasses(ed, `${ed}:`, CROSSOVER_OFFSET * (k + 1), labels, problems, ` (${EDITION_NAMES[ed] ?? ed})`));
  const classes = [...own.classes, ...cross.flatMap(c => c.classes)];
  const cards = [...own.cards, ...cross.flatMap(c => c.cards)];
  const perks = [...own.perks, ...cross.flatMap(c => c.perks)];
  const summons = [...own.summons, ...cross.flatMap(c => c.summons)];

  // Scenarios (with the rooms their sections add) and the monsters they use.
  const sectionDocs = list(join(dir, 'sections')).map(f => read(join(dir, 'sections', f)));
  const scenarios = list(join(dir, 'scenarios')).map(f => read(join(dir, 'scenarios', f))).map(doc => {
    // A section's "parent" names its scenario; parentSections only says which section led to it.
    const own = sectionDocs.filter(s => String(s.parent ?? '') === String(doc.index));
    return readScenario(doc, own, edition, labels);
  });
  // Real layouts (Tabletop Simulator mod or digitized scenario book) replace the generated maps.
  const layoutFile = join(outRoot, 'tts', edition, 'layouts.json');
  if (existsSync(layoutFile)) {
    const layouts = JSON.parse(readFileSync(layoutFile, 'utf8')) as Record<string, ScenarioLayout>;
    const known = new Set([...monsterDocs.values()].map(d => String(d.name)));
    // The site's maps number their treasure chests; a map from elsewhere borrows those numbers room by room
    // where they cannot be confused (one chest in the room, or every chest there the same number).
    const siteFile = join(outRoot, 'tts', edition, 'site-layouts.json');
    const siteLayouts = existsSync(siteFile) ? JSON.parse(readFileSync(siteFile, 'utf8')) as Record<string, ScenarioLayout> : {};
    const numberChests = (layout: ScenarioLayout, site: ScenarioLayout | undefined) => {
      if (!site || layout.source === 'site') return;
      for (const room of layout.rooms) {
        const mine = room.props.filter(p => p.kind === 'chest' && !p.treasure);
        const theirs = site.rooms.find(r => r.number === room.number)?.props.filter(p => p.kind === 'chest' && p.treasure && /^\d+$/.test(p.treasure)) ?? [];
        const numbers = [...new Set(theirs.map(p => p.treasure!))];
        if (mine.length && mine.length === theirs.length && numbers.length === 1) for (const p of mine) p.treasure = numbers[0];
        else if (mine.length === 1 && theirs.length === 1) mine[0].treasure = theirs[0].treasure;
      }
      // Rooms may be split differently (the site puts the opening tiles in one room): a scenario with a single
      // numbered chest on both maps, or chests all of one number, matches as a whole.
      const mine = layout.rooms.flatMap(r => r.props.filter(p => p.kind === 'chest' && !p.treasure));
      const all = site.rooms.flatMap(r => r.props.filter(p => p.kind === 'chest' && p.treasure && /^\d+$/.test(p.treasure)));
      const used = new Set(layout.rooms.flatMap(r => r.props.flatMap(p => (p.kind === 'chest' && p.treasure ? [p.treasure] : []))));
      const left = all.filter(p => !used.has(p.treasure!));
      const numbers = [...new Set(left.map(p => p.treasure!))];
      if (mine.length && numbers.length === 1 && (mine.length === left.length || mine.length === 1)) for (const p of mine) p.treasure = numbers[0];
    };
    let applied = 0;
    // Match by name (A/B variants share a map), using the number to break ties; solo scenarios are keyed by class.
    const norm = (t: string) => t.toLowerCase().replace(/\b[ab]$/, '').replace(/[^a-z]/g, '');
    const byName = new Map<string, ScenarioLayout[]>();
    for (const l of Object.values(layouts)) byName.set(norm(l.name), [...(byName.get(norm(l.name)) ?? []), l]);
    scenarios.forEach((sc, n) => {
      const name = sc.title.replace(/^Solo: /, '').replace(/^\S+ /, sc.title.startsWith('Solo: ') ? '' : '').trim();
      const plain = sc.title.startsWith('Solo: ') ? sc.title.slice(6) : sc.title.slice(sc.index.length + 1);
      void name;
      const options = byName.get(norm(plain)) ?? [];
      const layout = options.find(l => l.index === sc.index || l.index === sc.index.replace(/[AB]$/, '')) ?? (options.length === 1 ? options[0] : undefined)
        // Site exports key scenarios by their book number, so trust the number when names differ (variants such as "23A (Demons)").
        ?? (layouts[sc.index]?.source === 'site' && !sc.title.startsWith('Solo: ') ? layouts[sc.index] : undefined);
      if (!layout) return;
      numberChests(layout, siteLayouts[layout.index]);
      scenarios[n] = { ...applyLayout(sc, layout, known, problems), bookIndex: layout.index };
      applied++;
    });
    console.log(`${edition}: ${applied} scenarios use real layouts from ${layoutFile}`);
  }
  // Rule expressions the table cannot read never fire: list them.
  for (const sc of scenarios) for (const r of sc.rules) {
    const exprs = [r.round, ...r.figures.filter(f => ['damage', 'heal', 'setHp', 'killed'].includes(f.type)).map(f => f.value).filter(v => v !== undefined && v !== 'all'), ...r.spawns.map(x => x.count).filter(v => v !== undefined)] as (string | number)[];
    for (const e of exprs) if (!formulaSupported(e)) problems.push(`scenario ${sc.index} rule ${r.id}: “${e}” cannot be evaluated; the rule does not fire`);
  }
  const used = new Set<string>(list(join(dir, 'monster')).map(f => f.replace(/\.json$/, '')));
  for (const s of scenarios) for (const m of s.monsters) used.add(m.classId);

  const monsters: ImportedMonsterClass[] = [];
  const monsterCards: GhsMonsterCard[] = [];
  const deckCards = new Map<string, number[]>();
  let nextCard = 1;
  for (const name of [...used].sort()) {
    const doc = findMonster(edition, name);
    if (!doc) { problems.push(`monster ${name}: not in Secretariat data`); continue; }
    const deckName = String(doc.deck ?? doc.name);
    if (!deckCards.has(deckName)) {
      const deck = findDeck(edition, deckName);
      if (!deck) problems.push(`monster ${name}: no ability deck ${deckName}`);
      const ids: number[] = [];
      for (const a of (deck?.abilities ?? []) as Json[]) { const id = nextCard++; ids.push(id); monsterCards.push(readMonsterCard(a, id, deckName, labels)); }
      deckCards.set(deckName, ids);
    }
    const read = readMonster(doc, labels, deckCards.get(deckName)!);
    for (const m of read) for (const level of m.levels) for (const f of Object.values(((level as { Formulas?: Record<string, string> }).Formulas) ?? {})) {
      if (!formulaSupported(f)) problems.push(`monster ${m.id}: formula “${f}” is not supported; the stat reads 0`);
    }
    monsters.push(...read);
  }

  // Items, attack modifiers and campaign data.
  const items = existsSync(join(dir, 'items.json')) ? (JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8')) as Json[]).map(i => readGhsItem(i, edition, labels)) : [];
  const labelsUsed = new Set<string>(['bless', 'curse', ...STANDARD_DECK, ...perks.flatMap(p => [...p.add, ...p.remove])]);
  const modifiers = { cards: [...labelsUsed].map(l => readModifier(l)), decks: [{ id: 'Standard', monster: false, reducedRandomness: false, cards: STANDARD_DECK }, { id: 'Monster', monster: true, reducedRandomness: false, cards: STANDARD_DECK }] };
  for (const p of perks) for (const r of p.remove) if (!STANDARD_DECK.includes(r) && !perks.some(q => q.classId === p.classId && q.add.includes(r))) problems.push(`${p.id}: removes “${r}”, which nothing adds`);

  const out = join(outRoot, edition);
  const stage = `${out}.staging-${process.pid}`;
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(join(stage, 'scenarios'), { recursive: true });
  mkdirSync(join(stage, 'campaign'), { recursive: true });
  const write = (file: string, value: unknown) => writeFileSync(join(stage, file), JSON.stringify(value));
  write('classes.json', classes);
  write('cards.json', cards);
  write('summons.json', summons);
  write('monsters.json', monsters);
  write('monster-cards.json', monsterCards);
  for (const s of scenarios) write(`scenarios/${s.id}.json`, s);
  // Random side scenarios (unlocked by random draws: treasures, retirements).
  const randomScenarios = new Set(list(join(dir, 'scenarios')).map(f => read(join(dir, 'scenarios', f))).filter(d => d.random === true).map(d => String(d.index)));
  write('scenarios/index.json', scenarios.map(s => ({
    id: s.id, title: s.title, rooms: s.rooms.length, monsters: s.monsters.length,
    // Campaign: what winning gives and opens (Secretariat's scenario rewards and unlocks).
    ...(s.rewards ? { rewards: s.rewards } : {}), ...(s.unlocks?.length ? { unlocks: s.unlocks } : {}),
    ...(randomScenarios.has(s.index) ? { random: true } : {}),
  })));
  write('items.json', items);
  write('perks.json', perks);
  write('modifiers.json', modifiers);
  // Campaign-layer data the table does not use yet, kept as Secretariat wrote it.
  for (const f of ['campaign', 'events', 'buildings', 'battle-goals', 'personal-quests', 'treasures', 'pets', 'challenges', 'trials', 'favors']) {
    if (existsSync(join(dir, `${f}.json`))) write(`campaign/${f}.json`, JSON.parse(readFileSync(join(dir, `${f}.json`), 'utf8')));
  }
  // Sections with their names and custom reward text in English (the rest of the rewards stay as Secretariat wrote them).
  write('campaign/sections.json', sectionDocs.map(d => {
    const rewards = d.rewards as Json | undefined;
    return { ...d, title: labels.expand(String(d.name ?? '')), ...(rewards?.custom ? { customText: labels.expand(String(rewards.custom)) } : {}) };
  }));
  // Story text extracted from the books you own (npm run import-books).
  const booksFile = join(outRoot, 'tts', edition, 'books.json');
  const siteStoryFile = join(outRoot, 'tts', edition, 'site-story.json');
  if (existsSync(booksFile) || existsSync(siteStoryFile)) {
    const books = existsSync(booksFile) ? JSON.parse(readFileSync(booksFile, 'utf8')) : { scenarios: {}, sections: {} };
    // Scenario goals and the book pages each scenario and section shows (as images in the private cache).
    const site = existsSync(siteStoryFile) ? JSON.parse(readFileSync(siteStoryFile, 'utf8')) : {};
    // Solo scenarios' pages in the solo book (the site's map pages do not list them), by title.
    if (edition === 'fh') for (const sc of scenarios) {
      const pages = FH_SOLO_PAGES[sc.title.replace(/^Solo: /, '')];
      if (pages && sc.bookIndex) site[sc.bookIndex] = { goal: null, scenarioPages: pages.map(n => `solo/${String(n).padStart(3, '0')}.webp`), sectionPages: {}, conclusions: [] };
    }
    write('story.json', { ...books, site });
  }
  // Event and building text for the outpost (label/events/en.json and the buildings labels).
  const eventLabels = existsSync(join(dir, 'label/events/en.json')) ? ((read(join(dir, 'label/events/en.json')).events as Json)?.[edition] ?? {}) : {};
  // Campaign text, expanded to English: personal quests, battle goals, Frosthaven's pets, trials, challenges and favors.
  const node = (path: string): Json => (path.split('.').reduce<unknown>((n, k) => (n && typeof n === 'object' ? (n as Json)[k] : undefined), labelTree) as Json) ?? {};
  const named = (tree: Json) => Object.fromEntries(Object.entries(tree).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => {
    const entry = v as Json;
    const parts = Object.entries(entry).filter(([k]) => k !== '' && /^\d+$/.test(k)).map(([, t]) => labels.expand(String(t)));
    return [id, { name: labels.expand(String(entry[''] ?? id)), text: labels.expand(String(entry.text ?? '')), parts }];
  }));
  write('campaign/labels.json', {
    events: eventLabels, buildings: (labelTree.buildings as Json) ?? {},
    personalQuests: named(node(`personalQuest.${edition}`)), battleGoals: named(node('battleGoals')),
    pets: named(node('pets')), trials: named(node(`trials.${edition}`)), challenges: named(node(`challenges.${edition}`)), favors: named(node(`favors.${edition}`)),
    treasures: Object.fromEntries(Object.entries(node(`treasures.${edition}`)).map(([k, v]) => [k, labels.expand(String(v))])),
    factions: node(`factions.${edition}`), achievements: Object.fromEntries(Object.entries(node('globalAchievements')).map(([k, v]) => [k, labels.expand(String(typeof v === 'object' ? (v as Json)[''] ?? k : v))])),
  });
  write('manifest.json', {
    format: 'libregloom-ghs-import', importer: IMPORTER_VERSION, ghsImporter: GHS_IMPORTER_VERSION, edition, buildId: `ghs-${edition}`,
    ruleset: edition, conditions: base.conditions ?? [], newAmStyle: base.newAmStyle === true,
    gameplayFingerprint: `ghs-${edition}-${GHS_IMPORTER_VERSION}`,
    importedAt: new Date().toISOString(), layout: scenarios.some(x => x.layout !== 'generated') ? 'real' : 'generated', problems,
    counts: { classes: classes.length, cards: cards.length, summons: summons.length, monsters: monsters.length, monsterCards: monsterCards.length, scenarios: scenarios.length, items: items.length, perks: perks.length },
  });
  writeFileSync(join(stage, 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n# Libregloom private import of Gloomhaven Secretariat data. Regenerable; do not back up or share.\n');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(dirname(out), { recursive: true });
  renameSync(stage, out);
  console.log(`${edition}: ${classes.length} classes, ${cards.length} cards, ${monsters.length} monster classes, ${monsterCards.length} monster cards, ${scenarios.length} scenarios, ${items.length} items, ${perks.length} perks → ${out}`);
  for (const p of problems.slice(0, 12)) console.log(`  problem: ${p}`);
  if (problems.length > 12) console.log(`  ... ${problems.length - 12} more in manifest.json`);
}
