// A saved line: the actions that take one dealt table to its end. A table is its seed and setup, so the key is their hash.
import { createHash } from 'node:crypto';
import { loadContent } from '../../src/play/content';
import { createRules, type Journal } from '../../src/play/rules';
import { nodeFetch } from './node-fetch';
import type { Played } from './smartplay';

export interface SavedLine { result: string; round: number; played: Played[] }
export const lineKey = (j: Journal) => createHash('sha256').update(JSON.stringify([j.seed, j.setup])).digest('hex').slice(0, 12);

/** The rules and history of a journal over a private import folder. */
export async function openJournal(dir: string, journal: Journal) {
  const content = await loadContent(nodeFetch(dir), journal.setup.scenario);
  const rules = createRules(content);
  return { content, rules, history: rules.replay(journal) };
}
