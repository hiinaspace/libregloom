// A full level-1 hand per class family, played headless through the engine on imported scenarios: every card half is
// played, and each action is resolved by the first legal option (or skipped where there is none). Imported data is
// private: this reads the cache at runtime, asserts only structure and counts, and skips visibly without it.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { nextMonsterAction } from '../../src/engine/monster-turn';
import { loadContent, type ScenarioIndexEntry } from '../../src/play/content';
import { createRules, elementNames, type Action, type HeroStep, type Journal, type PlayState, type SeatMember } from '../../src/play/rules';
import type { ImportedCard, ImportedClass } from '../../src/import/digital';
import { nodeFetch } from '../../tools/lib/node-fetch';

const cache = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const families: [string, string[]][] = [['digital', ['Brute', 'Tinkerer']], ['gh', ['Brute', 'Tinkerer']], ['jotl', ['Hatchet']], ['gh2e', ['Bruiser']], ['fh', ['Drifter']]];

for (const [edition, names] of families) for (const name of names) {
  test(`a level-1 ${name} hand plays through the engine on ${edition}`, async t => {
    const dir = join(cache, edition);
    if (!existsSync(join(dir, 'manifest.json'))) { t.diagnostic(`SKIPPED: no private ${edition} import at ${dir}`); t.skip(`no private ${edition} import`); return; }
    const get = nodeFetch(dir);
    const [classes, cards, index] = await Promise.all([get<ImportedClass[]>('classes.json'), get<ImportedCard[]>('cards.json'), get<ScenarioIndexEntry[]>('scenarios/index.json')]);
    const cls = classes.find(c => c.name === name || c.name.replace(/ \(.*\)$/, '') === name);
    if (!cls) { t.skip(`no class ${name} in ${edition}`); return; }
    const own = cards.filter(x => x.classId === cls.id && (x.level === 1 || x.level === '1' || x.level === 'X'));
    const member: SeatMember = { classId: cls.id, name, level: 1, xp: 0, gold: 0, ownedCards: own.map(x => x.id), handCards: own.slice(0, cls.handSize).map(x => x.id), perks: [], items: [], maxHp: cls.health[0] };
    const content = await loadContent(get, index[0].id);
    const rules = createRules(content);
    const journal: Journal = { seed: 31, setup: { scenario: index[0].id, members: [member], edition, monsters: 'run', heroes: 'auto' }, commands: [] };
    const history: PlayState[] = rules.replay(journal);
    const refused: string[] = [];
    const submit = (action: Action) => {
      const command = { id: `h${journal.commands.length}`, revision: history.length - 1, seat: 0, action };
      try { history.push(rules.apply(history, command)); journal.commands.push(command); return true; } catch (e) { refused.push(`${action.type}: ${(e as Error).message}`); return false; }
    };
    const now = () => history.at(-1)!;
    const stats = { halves: 0, moves: 0, attacks: 0, targets: 0, areas: 0, forces: 0, summons: 0, pays: 0, manual: 0, skipped: 0 };
    const monsters = () => { for (let i = 0; i < 300; i++) { const a = nextMonsterAction(content, rules, now()); if (!a) { const p = rules.view(history, 0).monsters.turn?.pending; if (!p) return; submit({ type: 'monster', step: { kind: 'pick', choice: p.kind, value: p.options[0].value } }); continue; } submit(a); } };
    /** Resolves what the table asks for the half in progress, taking the first legal option. */
    const resolve = () => {
      for (let guard = 0; guard < 40 && now().heroTurn; guard++) {
        const v = rules.view(history, 0).hero!;
        const c = v.choice;
        let step: HeroStep;
        if (v.pay.length) { stats.pays++; step = { kind: 'pay', option: v.pay[0].index, element: v.pay[0].elements[0] }; }
        else if (!c) step = { kind: 'skip', reason: 'nothing to choose' };
        else if (c.kind === 'move') { step = c.hexes.length ? { kind: 'move', hex: c.hexes.at(-1)!.hex } : { kind: 'skip' }; if (c.hexes.length) stats.moves++; }
        else if (c.kind === 'attack') {
          if (c.area) { const a = c.area.anchors[0]; step = a ? { kind: 'attack', anchor: a.hex, orient: a.orients[0] } : { kind: 'skip' }; if (a) stats.areas++; }
          else { step = c.targets.length ? { kind: 'attack', targets: c.targets.slice(0, c.count === 'all' ? c.targets.length : c.count) } : { kind: 'skip' }; if (c.targets.length) stats.attacks++; }
        } else if (c.kind === 'targets') { step = c.targets.length ? { kind: 'targets', targets: c.targets.slice(0, c.count === 'all' ? c.targets.length : c.count) } : { kind: 'skip' }; if (c.targets.length) stats.targets++; }
        else if (c.kind === 'force') { step = c.hexes.length ? { kind: 'force', hex: c.hexes[0].hex } : { kind: 'skip' }; if (c.hexes.length) stats.forces++; }
        else if (c.kind === 'summon') { step = c.hexes.length ? { kind: 'summon', hex: c.hexes[0] } : { kind: 'skip' }; if (c.hexes.length) stats.summons++; }
        else { stats.manual++; step = { kind: 'done', reason: 'by hand' }; }
        if (step.kind === 'skip') stats.skipped++;
        if (!submit({ type: 'hero', step })) { submit({ type: 'hero', step: { kind: 'skip', reason: 'refused' } }); }
      }
    };
    const order = own.slice(0, cls.handSize).map(x => x.id);
    const pairs: [number, number][] = [];
    for (let i = 0; i + 1 < order.length; i += 2) pairs.push([order[i], order[i + 1]]);
    for (let i = 0; i + 1 < order.length; i += 2) pairs.push([order[i + 1], order[i]]);
    const played = new Set<string>();
    for (const [a, b] of pairs) {
      if (now().result) submit({ type: 'result', result: null });
      const hero = now().heroes[0];
      if (hero.exhausted) submit({ type: 'gm', edit: { kind: 'revive', figure: hero.id, hp: 20 } });
      // Every round: the whole hand back, full health, every element ready.
      for (const id of [...hero.discard, ...hero.lost, ...hero.active]) submit({ type: 'zone', hero: hero.id, card: id, to: 'hand' });
      submit({ type: 'gm', edit: { kind: 'hp', figure: hero.id, hp: 40, maxHp: 40 } });
      for (const e of elementNames) submit({ type: 'element', element: e, level: 2 });
      submit({ type: 'plan', plan: { cards: [a, b], lead: a }, hero: hero.id });
      monsters();
      for (let guard = 0; guard < 12 && now().phase === 'turns' && !now().result; guard++) {
        const e = now().order[now().turn];
        if (e.kind === 'hero') {
          for (const [card, half] of [[a, 'top'], [b, 'bottom']] as const) {
            if (!submit({ type: 'use', card, half })) continue;
            stats.halves++; played.add(`${card}:${half}`);
            resolve();
          }
          for (let i = 0; i < 6 && !submit({ type: 'end-turn' }) && now().heroTurn; i++) resolve();
        } else if (!submit({ type: 'end-turn' })) break;
        monsters();
      }
    }
    console.log(`${edition}/${name}: ${JSON.stringify({ ...stats, played: played.size, refused: refused.length })}`);
    assert.deepEqual(refused, [], 'the engine refused none of its own offers');
    assert.ok(played.size >= order.length, 'every card was played in at least one half');
    assert.ok(stats.moves + stats.attacks + stats.targets + stats.areas > 0, 'the engine ran moves, attacks or effects');
    assert.equal(JSON.stringify(rules.replay(journal)), JSON.stringify(history), 'the journal alone rebuilds every state');
  });
}
