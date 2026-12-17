// Saved tables keep replaying: a scripted journal per imported scenario is
// replayed and its whole history hashed, and the hashes must match the ones
// recorded with the engine before the merge (tests/engine/journal-digests.json,
// recorded at d22462a). Only hashes are stored; the private imports stay in
// ~/.cache/libregloom, and editions without an import here are skipped.
// Record: LIBREGLOOM_RECORD_DIGESTS=1 npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadContent, type ScenarioIndexEntry } from '../../src/play/content';
import { createRules, type Action, type Journal, type PlayState, type SeatMember } from '../../src/play/rules';
import type { ImportedCard, ImportedClass, ImportedParty } from '../../src/import/digital';
import { nodeFetch } from '../../tools/lib/node-fetch';

const cache = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const digestsFile = join(import.meta.dirname, 'journal-digests.json');
const recorded: Record<string, string> = existsSync(digestsFile) ? JSON.parse(readFileSync(digestsFile, 'utf8')) : {};
const record = Boolean(process.env.LIBREGLOOM_RECORD_DIGESTS);
const editions = ['digital', 'gh', 'jotl', 'gh2e', 'fh'];

async function party(dir: string): Promise<SeatMember[]> {
  const get = nodeFetch(dir);
  const imported = await get<ImportedParty>('party.json').catch(() => null);
  if (imported?.members.length) return imported.members.slice(0, 3) as SeatMember[];
  const [classes, cards] = await Promise.all([get<ImportedClass[]>('classes.json'), get<ImportedCard[]>('cards.json')]);
  return classes.filter(c => !c.locked).slice(0, 3).map(c => {
    const own = cards.filter(x => x.classId === c.id && (x.level === 1 || x.level === 'X' || x.level === '1'));
    return { classId: c.id, name: c.name, level: 1, xp: 0, gold: 0, ownedCards: own.map(x => x.id), handCards: own.slice(0, c.handSize).map(x => x.id), perks: [], items: [], maxHp: c.health[0] };
  });
}

/** Two rounds of a plain table: every hero plays its first two cards, attacks the first monster in sight, then ends its turn. */
function drive(rules: ReturnType<typeof createRules>, journal: Journal) {
  const history: PlayState[] = rules.replay(journal);
  const out: string[] = [];
  const tryAct = (action: Action, seat = 0) => {
    try { history.push(rules.apply(history, { id: `j${history.length}`, revision: history.length - 1, seat, action })); }
    catch (e) { out.push(`refused ${action.type}: ${(e as Error).message}`); }
  };
  for (let round = 0; round < 2; round++) {
    for (const h of history.at(-1)!.heroes) {
      if (h.exhausted) continue;
      tryAct({ type: 'plan', plan: h.hand.length >= 2 ? { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] } : { rest: true }, hero: h.id });
    }
    for (let guard = 0; guard < 30 && history.at(-1)!.phase === 'turns' && !history.at(-1)!.result; guard++) {
      const s = history.at(-1)!;
      const e = s.order[s.turn];
      if (e.kind === 'hero') {
        const h = s.heroes.find(x => x.id === e.id)!;
        if (h.plan && 'cards' in h.plan) {
          tryAct({ type: 'use', card: h.plan.lead, half: 'top' });
          const foe = history.at(-1)!.figures.find(f => f.kind === 'monster' && f.alive && history.at(-1)!.revealed.includes(f.room));
          if (foe) tryAct({ type: 'attack', attacker: h.id, target: foe.id, value: history.at(-1)!.pendingAttack?.value ?? 2 });
        } else if (h.discard.length) tryAct({ type: 'long-rest', lose: h.discard[0] });
      }
      const before = history.length;
      tryAct({ type: 'end-turn' });
      if (history.length === before) break;
    }
  }
  return { history, refused: out };
}

for (const edition of editions) {
  const dir = join(cache, edition);
  test(`saved ${edition} tables replay to the recorded states`, async t => {
    if (!existsSync(join(dir, 'manifest.json'))) {
      const how = edition === 'digital' ? 'npm run import-digital' : `npm run import-ghs -- --edition ${edition}`;
      t.diagnostic(`SKIPPED: no private ${edition} import at ${dir} (create it with: ${how})`);
      t.skip(`no private ${edition} import at ${dir}; run ${how}`);
      return;
    }
    const get = nodeFetch(dir);
    const index = await get<ScenarioIndexEntry[]>('scenarios/index.json');
    const members = await party(dir);
    const picks = [...index.slice(0, 4), ...index.filter(s => /Hidden Tumor|Black Barrow/.test(s.title))];
    const digests: Record<string, string> = {};
    for (const entry of picks) {
      const content = await loadContent(get, entry.id);
      const rules = createRules(content);
      const journal: Journal = { seed: 12345, setup: { scenario: entry.id, members, edition }, commands: [] };
      const { history, refused } = drive(rules, journal);
      const hash = createHash('sha256').update(JSON.stringify({ history, refused })).digest('hex');
      // Keyed by a hash of the scenario id, so no import data lands in the repo.
      digests[`${edition}/${createHash('sha256').update(entry.id).digest('hex').slice(0, 12)}`] = hash;
    }
    if (record) {
      const all = existsSync(digestsFile) ? JSON.parse(readFileSync(digestsFile, 'utf8')) : {};
      writeFileSync(digestsFile, JSON.stringify({ ...all, ...digests }, null, 2) + '\n');
      return;
    }
    const known = Object.keys(digests).filter(k => recorded[k]);
    assert.ok(known.length > 0, 'digests recorded for this edition');
    for (const k of known) assert.equal(digests[k], recorded[k], `${k} replays the same`);
  });
}
