// How much of the characters' starting cards the engine runs by itself.
//
//   npm run hero-coverage                         # every import in ~/.cache/libregloom
//   npm run hero-coverage -- gh jotl --top 12     # some editions, longer list of what is left
//   npm run hero-coverage -- --classes            # also one line per class
//   LIBREGLOOM_CACHE=DIR npm run hero-coverage
//
// Per edition: the share of level-1 card-half actions (a move, an attack, a heal, a consume, an infuse ...)
// that the engine runs, against those it hands to the table as "resolve by hand", the cards that run
// entirely on their own, and the by-hand action kinds that remain most often. "before" is what the table
// applied before character abilities were automated (self shield, retaliate, heal and conditions, loot,
// consumed elements and the end-of-turn infusion; a played attack only filled in the resolver). It reads
// the imports through the same reader the engine uses (src/engine/hero-read.ts), so the numbers are what
// a table would do. Imports are private: nothing here prints card text.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ImportedCard, ImportedClass } from '../src/import/digital';
import { isStartingLevel, readHalf, type HalfRead, type Item } from '../src/engine/hero-read';

const argv = process.argv.slice(2);
const topAt = argv.indexOf('--top');
const top = topAt >= 0 ? Number(argv[topAt + 1]) || 10 : 10;
const asked = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--top');
const perClass = argv.includes('--classes');
const root = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const editions = asked.length ? asked : ['digital', 'gh', 'jotl', 'gh2e', 'fh'];
const read = <V>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as V;

export type Tally = { cards: number; halves: number; actions: number; auto: number; before: number; cardsAuto: number; cardsBefore: number; byHand: Map<string, number> };
const tally = (): Tally => ({ cards: 0, halves: 0, actions: 0, auto: 0, before: 0, cardsAuto: 0, cardsBefore: 0, byHand: new Map() });

/** Whether the table applied this by itself before heroes were automated. Digital halves carried no structured effects, so only infusion counted. */
export function legacyAuto(edition: string, act: HalfRead['acts'][number] | null, item: Item): boolean {
  if (item.kind.startsWith('infuse')) return item.auto;
  if (edition === 'digital' || !act) return item.kind.startsWith('consume') && edition !== 'digital';
  switch (act.kind) {
    case 'defence': return act.self && !act.ally;
    case 'heal': return act.self && !act.ally;
    case 'condition': return act.self && !act.enemy;
    case 'loot': return true;
    default: return false;
  }
}

export function add(t: Tally, edition: string, card: ImportedCard) {
  const halves = [card.top, card.bottom].map(readHalf);
  let all = true; let allBefore = true;
  t.cards++;
  for (const half of halves) {
    t.halves++;
    // Items: the actions in order, then consumes and infusions.
    half.items.forEach((it, i) => {
      const act = i < half.acts.length ? half.acts[i] : null;
      t.actions++;
      const before = legacyAuto(edition, act, it);
      if (before) t.before++; else allBefore = false;
      if (it.auto) t.auto++; else { all = false; t.byHand.set(it.kind, (t.byHand.get(it.kind) ?? 0) + 1); }
    });
  }
  if (all) t.cardsAuto++;
  if (allBefore) t.cardsBefore++;
}

/** Counts one import's level-1 character cards, in total and per class. */
export function coverage(dir: string, edition = ''): { total: Tally; classes: Map<string, Tally> } | null {
  if (!existsSync(join(dir, 'cards.json')) || !existsSync(join(dir, 'classes.json'))) return null;
  const cards = read<ImportedCard[]>(join(dir, 'cards.json'));
  const classes = read<ImportedClass[]>(join(dir, 'classes.json'));
  const total = tally(); const per = new Map<string, Tally>();
  for (const c of classes) {
    const t = tally();
    for (const card of cards) if (card.classId === c.id && isStartingLevel(card.level)) { add(t, edition, card); add(total, edition, card); }
    if (t.cards) per.set(c.name, t);
  }
  return { total, classes: per };
}

const pct = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(1)}%` : 'n/a');
const line = (name: string, t: Tally) => `${name}: ${t.cards} cards, ${t.actions} actions: before ${t.before} (${pct(t.before, t.actions)}), now ${t.auto} run by the engine (${pct(t.auto, t.actions)}); cards fully automatic ${t.cardsBefore} -> ${t.cardsAuto}/${t.cards} (${pct(t.cardsAuto, t.cards)})`;
if (process.argv[1] && /hero-coverage\.ts$/.test(process.argv[1])) {
  for (const edition of editions) {
    const c = coverage(join(root, edition), edition);
    if (!c) { console.log(`${edition}: skipped (no import in ${root})`); continue; }
    console.log(line(edition, c.total));
    const list = [...c.total.byHand.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top);
    console.log(`  by hand, most common first: ${list.map(([k, n]) => `${k} ${n}`).join('; ') || 'nothing'}`);
    if (perClass || ['gh', 'jotl', 'digital'].includes(edition)) {
      for (const [name, t] of [...c.classes.entries()].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${line(name, t)}`);
    }
  }
}
