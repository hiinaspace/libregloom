// How much of the monster ability cards the engine runs by itself.
//
//   npm run ai-coverage                       # every import in ~/.cache/libregloom
//   npm run ai-coverage -- gh2e fh --top 15   # some editions, longer list of what is left
//   LIBREGLOOM_CACHE=DIR npm run ai-coverage
//
// Per edition: the share of monster ability card actions (a move, an attack, a heal, a consume ...)
// that the engine runs, against those it hands to the table as "resolve by hand", the cards that
// run entirely on their own, and the by-hand action kinds that remain most often. It reads the
// imports through the same reader the engine uses (src/engine/card-read.ts), so the numbers are
// what a table would do. Imports are private: nothing here prints card text.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ImportedMonsterClass } from '../src/import/digital';
import type { MonsterCard } from '../src/play/content';
import { monsterStats } from '../src/play/text';
import { kindOf, readParts, type Item } from '../src/engine/card-read';

const argv = process.argv.slice(2);
const topAt = argv.indexOf('--top');
const top = topAt >= 0 ? Number(argv[topAt + 1]) || 10 : 10;
const asked = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--top');
const root = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const editions = (asked.length ? asked : ['digital', 'gh', 'jotl', 'gh2e', 'fh']);
const read = <V>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as V;

export type Coverage = { cards: number; actions: number; auto: number; cardsAuto: number; areaCards: number; areaCardsAuto: number; areaActions: number; areaActionsAuto: number; byHand: Map<string, number> };

/** Counts one import's monster cards. */
export function coverage(dir: string): Coverage | null {
  if (!existsSync(join(dir, 'monster-cards.json')) || !existsSync(join(dir, 'monsters.json'))) return null;
  const cards = read<MonsterCard[]>(join(dir, 'monster-cards.json'));
  const monsters = read<ImportedMonsterClass[]>(join(dir, 'monsters.json'));
  const out: Coverage = { cards: 0, actions: 0, auto: 0, cardsAuto: 0, areaCards: 0, areaCardsAuto: 0, areaActions: 0, areaActionsAuto: 0, byHand: new Map() };
  for (const card of cards) {
    // The card's monster class, at an ordinary level for three players; cards of a class with no stats are skipped.
    const owner = monsters.find(m => m.deck.includes(card.id) && !m.id.endsWith(':elite') && !/Elite/.test(m.id)) ?? monsters.find(m => m.deck.includes(card.id));
    if (!owner || !card.data) continue;
    const st = monsterStats(owner, 2, 3);
    const parts = readParts(card, st, st.flying, {
      elementReady: () => true, consumed: [], players: 3,
      resolveClass: id => (monsters.some(m => m.id === id) ? { classId: monsters.find(m => m.eliteId === id)?.id ?? id, elite: monsters.some(m => m.eliteId === id) } : null),
    });
    out.cards++;
    const hasArea = Object.values(card.data.Abilities ?? {}).some(a => a.AreaEffect !== undefined);
    if (hasArea) out.areaCards++;
    if (parts.call) { out.cardsAuto++; if (hasArea) out.areaCardsAuto++; }
    for (const it of parts.items) {
      out.actions++;
      if (it.auto) out.auto++; else out.byHand.set(it.kind, (out.byHand.get(it.kind) ?? 0) + 1);
      if (it.kind.startsWith('area attack')) { out.areaActions++; if (it.auto) out.areaActionsAuto++; }
    }
  }
  return out;
}

const pct = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(1)}%` : 'n/a');
if (process.argv[1] && /ai-coverage\.ts$/.test(process.argv[1])) {
  void kindOf; void (null as unknown as Item);
  for (const edition of editions) {
    const c = coverage(join(root, edition));
    if (!c) { console.log(`${edition}: skipped (no import in ${root})`); continue; }
    console.log(`${edition}: ${c.cards} cards, ${c.actions} actions: ${c.auto} run by the engine (${pct(c.auto, c.actions)}), ${c.actions - c.auto} by hand (${pct(c.actions - c.auto, c.actions)})`);
    console.log(`  cards that run entirely on their own: ${c.cardsAuto}/${c.cards} (${pct(c.cardsAuto, c.cards)})`);
    console.log(`  area attacks: ${c.areaActionsAuto}/${c.areaActions} actions run; ${c.areaCardsAuto}/${c.areaCards} cards with one run entirely on their own`);
    const list = [...c.byHand.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top);
    console.log(`  by hand, most common first: ${list.map(([k, n]) => `${k} ${n}`).join('; ') || 'nothing'}`);
  }
}
