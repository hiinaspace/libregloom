// Monster turns run by the engine: the driver plays ordinary journal commands, the
// reducer resolves them through the same move and attack code as by hand, and the
// players decide only what the rules leave open. Headless; no browser.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Fixture } from '../../src/engine/fixture';
import { hexToOffset } from '../../src/engine/fixture';
import { nextMonsterAction, readCard, runMonsters } from '../../src/engine/monster-turn';
import { loadContent, type ScenarioIndexEntry } from '../../src/play/content';
import { createRules, type Action, type Journal, type PlayState, type SeatMember } from '../../src/play/rules';
import type { ImportedCard, ImportedClass, ImportedParty } from '../../src/import/digital';
import { nodeFetch } from '../../tools/lib/node-fetch';
import { onMonsterTurn, table } from './helpers';

const figure = (id: string, kind: 'hero' | 'monster', at: [number, number], extra: Record<string, unknown> = {}) =>
  ({ id, name: id.replace(/-/g, ' '), kind, at, hp: 10, ...(kind === 'monster' ? { group: 'Pack', initiative: 40 } : { seat: 0 }), ...extra }) as Fixture['figures'][number];
const board = (rows: string[]): string[] => rows;
const fx = (id: string, map: string[], figures: Fixture['figures']): Fixture => ({ schema: 1, id: `test/${id}`, title: id, category: 'Test', look: id, map, figures });
const run = (t: ReturnType<typeof table>, force = false) => runMonsters(t.content, t.rules, t.state, a => t.act(a), { force });
/** Runs the group's turn to its end, taking the first option wherever the rules leave a choice. */
function playOut(t: ReturnType<typeof table>) {
  for (let guard = 0; guard < 40; guard++) {
    run(t);
    const pending = t.rules.view(t.history, 0).monsters.turn?.pending;
    if (!pending) return;
    t.act({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: pending.options[0].value } });
  }
  throw Error('the turn did not finish');
}
const log = (t: ReturnType<typeof table>) => t.rules.view(t.history, 0).log.map(l => l.text);

test('a group acts elites first, each figure moves and attacks, and the turn ends on its own', () => {
  const t = onMonsterTurn(table(fx('pack', board(['. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .']), [
    figure('rope', 'hero', [5, 1], { hp: 12 }),
    figure('pack-1', 'monster', [1, 1], { move: 3, attack: 2 }),
    figure('pack-2', 'monster', [1, 3], { move: 3, attack: 2, elite: true }),
  ])), 'pack');
  playOut(t);
  const steps = t.journal.commands.map(c => (c.action.type === 'monster' ? c.action.step.kind : c.action.type));
  assert.equal(steps.filter(k => k === 'plan').length, 2);
  assert.equal(steps.at(-1), 'end-turn');
  const text = log(t);
  const plans = text.filter(l => / acts\b/.test(l));
  assert.match(plans[0], /^Elite pack 2 acts/, 'elites go first');
  assert.match(plans[1], /^pack 1 acts/);
  assert.ok(text.some(l => /attacks rope: 2, draws/.test(l)), 'attacks use the ordinary resolution with a modifier draw');
  assert.ok(t.fig('pack-2').hex.q !== 1 || t.fig('pack-2').hex.r !== 3, 'the elite moved');
  assert.equal(t.state().monsterTurn, undefined);
});

test('a monster crosses a trap on its route and springs it', () => {
  // The only way to the hero is through the trap in the one-hex corridor.
  const t = onMonsterTurn(table(fx('trap', board(['# # # # # # #', '. . ^ . . . .', '# # # # # # #']), [
    figure('rope', 'hero', [5, 1]), figure('pack-1', 'monster', [0, 1], { move: 4, attack: 1 }),
  ])), 'pack');
  run(t);
  assert.ok(log(t).some(l => /Trap sprung/.test(l)), log(t).join('\n'));
  assert.equal(t.state().props.find(p => p.kind === 'trap')!.gone, true);
  assert.equal(t.fig('pack-1').hp, 10 - 3, 'trap damage hit the monster');
});

test('a tie pauses the turn for a pick; any seat may choose, then the engine carries on', () => {
  const t = onMonsterTurn(table(fx('tie', board(['. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .']), [
    figure('left', 'hero', [1, 2], { seat: 0 }), figure('right', 'hero', [5, 2], { seat: 1 }), figure('pack-1', 'monster', [3, 2], { move: 2, attack: 1 }),
  ])), 'pack');
  const first = run(t);
  assert.equal(first.at(-1)!.type, 'monster');
  const v = t.rules.view(t.history, 1);
  const pending = v.monsters.turn!.pending!;
  assert.equal(pending.kind, 'focus');
  assert.deepEqual(pending.options.map(o => o.value).sort(), ['left', 'right']);
  assert.equal(nextMonsterAction(t.content, t.rules, t.state()), null, 'the engine waits');
  assert.match(log(t).at(-1)!, /The table chooses the focus/);
  assert.throws(() => t.act({ type: 'monster', step: { kind: 'pick', choice: 'focus', value: 'nobody' } }, 1), /not one of the choices/);
  assert.throws(() => t.act({ type: 'monster', step: { kind: 'move' } }, 1), /host runs the monsters|no move/);
  t.act({ type: 'monster', step: { kind: 'pick', choice: 'focus', value: 'right' } }, 1);
  assert.match(log(t).at(-1)!, /Seat 2 chooses right as pack 1's focus/);
  const rest = run(t);
  assert.ok(rest.length >= 2);
  assert.ok(log(t).some(l => /^pack 1 attacks right/.test(l)));
  assert.equal(t.state().monsterTurn, undefined, 'the turn ended');
});

test('a tied destination is a choice too, and it narrows to the targets it reaches', () => {
  // Two hexes sit between the monster and the hero: both attack the same target.
  const t = onMonsterTurn(table(fx('dest', board(['. . . . .', '. . . . .', '. . . . .']), [
    figure('rope', 'hero', [1, 2]), figure('pack-1', 'monster', [1, 0], { move: 1, attack: 1 }),
  ])), 'pack');
  run(t);
  const p = t.rules.view(t.history, 0).monsters.turn!.pending!;
  assert.equal(p.kind, 'destination');
  assert.equal(p.options.length, 2);
  assert.ok(p.options.every(o => o.hex && o.ids!.includes('rope')));
  t.act({ type: 'monster', step: { kind: 'pick', choice: 'destination', value: p.options[1].value } }, 0);
  assert.match(log(t).at(-1)!, /chooses where pack 1 moves/);
  run(t);
  assert.ok(log(t).some(l => /^pack 1 attacks rope/.test(l)));
  assert.deepEqual(t.fig('pack-1').hex, p.options[1].hex);
});

test('rolling back an automated step holds the engine; Next and resume continue it', () => {
  const t = onMonsterTurn(table(fx('hold', board(['. . . . . . .', '. . . . . . .']), [
    figure('rope', 'hero', [5, 0]), figure('ink', 'hero', [6, 1], { seat: 1 }), figure('pack-1', 'monster', [0, 0], { move: 3, attack: 1 }),
  ])), 'pack');
  const before = t.history.length - 1;
  run(t);
  const moveRevision = t.history.findIndex(h => /moves \d+ hex/.test(h.event ?? ''));
  assert.ok(moveRevision > before);
  const s = t.act({ type: 'rollback', to: moveRevision - 1 });
  assert.equal(s.monsterHold, true);
  assert.equal(nextMonsterAction(t.content, t.rules, t.state()), null, 'on hold');
  // The host rules by hand instead, then resumes.
  t.act({ type: 'move', figure: 'pack-1', hex: { q: 1, r: 0 }, reason: 'host ruling' });
  assert.equal(nextMonsterAction(t.content, t.rules, t.state()), null);
  assert.throws(() => t.act({ type: 'monster', step: { kind: 'resume' } }, 1), /host runs|not on hold/);
  t.act({ type: 'monster', step: { kind: 'resume' } });
  assert.ok(nextMonsterAction(t.content, t.rules, t.state()));
  // A click on Next acts even while held.
  const held = table(fx('hold2', board(['. . . . . . .']), [figure('rope', 'hero', [5, 0]), figure('pack-1', 'monster', [0, 0], { move: 2, attack: 1 })]));
  onMonsterTurn(held, 'pack');
  const r = held.history.length - 1;
  runMonsters(held.content, held.rules, held.state, a => held.act(a), { limit: 1 });
  held.act({ type: 'rollback', to: r });
  assert.ok(nextMonsterAction(held.content, held.rules, held.state(), { force: true }));
});

test('step mode waits for each figure; off leaves the turn to the players', () => {
  const f = fx('modes', board(['. . . . . . .']), [
    figure('rope', 'hero', [4, 0], { hp: 30 }), figure('ink', 'hero', [6, 0], { hp: 30, seat: 1 }), figure('sage', 'hero', [5, 0], { hp: 30, seat: 2 }),
    figure('pack-1', 'monster', [3, 0], { move: 1, attack: 1 }), figure('pack-2', 'monster', [1, 0], { move: 1, attack: 1 }),
  ]);
  const off = onMonsterTurn(table(f), 'pack', 'off');
  assert.equal(nextMonsterAction(off.content, off.rules, off.state()), null);
  const t = onMonsterTurn(table(f), 'pack', 'step');
  assert.equal(nextMonsterAction(t.content, t.rules, t.state()), null, 'waits for Next before the first figure');
  run(t, true);
  assert.equal(t.state().monsterTurn?.done.length, 1, 'one figure acted');
  assert.equal(run(t).length, 0);
  assert.equal(t.rules.view(t.history, 0).monsters.mode, 'step');
  const mode = t.act({ type: 'monster-mode', mode: 'run' }, 2);
  assert.equal(mode.monsterMode, 'run');
  assert.match(mode.event!, /Seat 3 sets monster turns to run on their own/);
  run(t);
  assert.equal(t.state().monsterTurn, undefined, 'the second figure acted and the turn ended');
});

test('a played round replays from its journal to the same states, and old tables keep running monsters by hand', () => {
  const f = { ...fx('replay', board(['. . . . . . .', '. . . . . . .', '. . . . . . .']), [
    figure('rope', 'hero', [5, 1]), figure('pack-1', 'monster', [0, 0], { move: 3, attack: 2 }), figure('pack-2', 'monster', [0, 2], { move: 3, attack: 2, elite: true }),
  ]), hands: { rope: { hand: ['hook-and-haul', 'shoulder-check', 'vault-the-gap'] } } } satisfies Fixture;
  const t = table(f, 5);
  t.act({ type: 'plan', plan: { cards: [1, 2], lead: 1 }, hero: 'rope' });
  for (let guard = 0; guard < 24 && !t.state().result; guard++) {
    playOut(t);
    const e = t.state().order[t.state().turn];
    if (!e || t.state().phase !== 'turns') break;
    if (e.kind === 'hero') t.act({ type: 'end-turn' });
  }
  assert.equal(t.state().round, 2, 'the round ended after the monsters acted');
  assert.ok(log(t).some(l => /^Elite pack 2 acts/.test(l)));
  assert.ok(t.journal.commands.some(c => c.action.type === 'monster'));
  const again = t.rules.replay(structuredClone(t.journal));
  assert.equal(JSON.stringify(again), JSON.stringify(t.history), 'the journal alone rebuilds every state');
  // A table saved before the engine ran monsters has no mode, never starts one, and carries none of its fields.
  const legacy = structuredClone(t.journal);
  delete legacy.setup.monsters;
  legacy.commands = legacy.commands.filter(c => c.action.type !== 'monster' && c.action.type !== 'end-turn').slice(0, 1);
  const hist = t.rules.replay(legacy);
  assert.equal(hist.at(-1)!.monsterMode, undefined);
  assert.equal(nextMonsterAction(t.content, t.rules, hist.at(-1)!), null);
  assert.ok(!JSON.stringify(hist).includes('monsterTurn'));
});

test('the engine declines cards it cannot run and says so', () => {
  const t = table(fx('cards', board(['. . . .']), [figure('rope', 'hero', [3, 0]), figure('pack-1', 'monster', [0, 0], { move: 2, attack: 1 })]));
  const content = { ...t.content, fixture: undefined };
  const rules = createRules(content);
  const base = (abilities: Record<string, Record<string, unknown>>, extra: Record<string, unknown> = {}) => {
    content.monsterCards.set(9000, { id: 9000, file: 'x', initiative: 40, shuffle: false, data: { Abilities: abilities, ...extra } as never });
    const s = structuredClone(t.state());
    s.monsterDecks.pack.current = 9000;
    return readCard(content, rules, s, s.figures.find(f => f.id === 'pack-1')!);
  };
  const ok = base({ a: { Move: 1 }, b: { Attack: 1 } });
  assert.equal(ok.manual, null);
  assert.equal(ok.call!.move, 3, 'the card changes the stat line: move 2 + 1');
  assert.equal(ok.call!.attack!.value, 2, 'attack 1 + 1');
  assert.equal(base({ a: { Move: 1 }, b: { Heal: 2, Range: 3, Filter: ['Self', 'Ally'] } }).manual, null, 'a heal on allies in range is run by the engine now');
  assert.equal(base({ a: { Move: 1 }, b: { Heal: 2, Range: 3, Filter: ['Self', 'Ally'], Text: 'Strengthen' } }).manual?.length, 1, 'a heal with a rider the engine does not run stays by hand');
  assert.ok(base({ a: { Move: 1 } }, { Consumes: { c: { Elements: ['fire'], Abilities: { x: { Attack: 1 } } } } }).manual);
  assert.ok(base({ a: { Attack: 1 }, b: { Move: 2 } }).manual?.some(l => /attacks before it moves/.test(l)));
  assert.ok(base({ a: { Attack: 1, AreaEffect: '(0,1,target)' } }).manual);
  assert.ok(base({ a: { Attack: 1, Text: 'Push 2' } }).manual);
  assert.ok(base({ a: { Attack: 1, Conditions: ['Poison'] }, b: { Move: -1 } }).manual, 'attack before move');
  const adj = base({ a: { Move: 0 }, b: { Attack: 1, Text: 'Enemies Adjacent' } });
  assert.equal(adj.call?.attack?.targets, 'all');
  const cond = base({ a: { Move: 1 }, b: { Attack: 0, Conditions: ['Poison', 'Curse'] } });
  assert.deepEqual(cond.call?.attack?.conditions, ['poison']);
  assert.equal(cond.call?.attack?.curse, true);
  assert.equal(base({ a: { Move: 1, Jump: true } }).call?.mode, 'jump');
});

test('a card with effects the engine does not run is handed to the table, with the lines to resolve', () => {
  const t = onMonsterTurn(table(fx('manual', board(['. . . . .']), [figure('rope', 'hero', [4, 0]), figure('pack-1', 'monster', [0, 0], { move: 2, attack: 1 })])), 'pack');
  t.act({ type: 'monster', step: { kind: 'manual', lines: ['Heal 2, Range 3', 'Consume fire: Attack +1'] } });
  assert.match(log(t).at(-1)!, /^Pack: resolve by hand: Heal 2, Range 3; Consume fire: Attack \+1\. The table cannot run this/);
  assert.equal(nextMonsterAction(t.content, t.rules, t.state()), null, 'the engine does not act on a hand-resolved turn');
  assert.deepEqual(t.rules.view(t.history, 0).monsters.turn!.manual, ['Heal 2, Range 3', 'Consume fire: Attack +1']);
  // The players use the ordinary controls, then end the turn.
  t.act({ type: 'move', figure: 'pack-1', hex: { q: 2, r: 0 } });
  t.act({ type: 'end-turn' });
  assert.equal(t.state().monsterTurn, undefined);
});

// The Monster Mover scenarios again, this time through the whole table: the engine plans from the
// play board, walks the route and attacks, and must end where the oracle says (or stop on a tie).
const aiDir = join(import.meta.dirname, 'monster-ai');
const corpus = readdirSync(aiDir).filter(f => /^aa-.*\.json$/.test(f)).sort().map(f => JSON.parse(readFileSync(join(aiDir, f), 'utf8')) as Fixture);
test('the engine ends each oracle scenario where the Monster Mover says, whichever way a tie is picked', () => {
  let ran = 0, paused = 0, unplayable = 0, branches = 0;
  const wrong: string[] = [];
  const key = (col: number, row: number, attacks: string[]) => `${col},${row}${attacks.length ? ` -> ${[...attacks].sort().join('+')}` : ''}`;
  for (const c of corpus) {
    const want = c.ai?.expect?.gh;
    // A table seats four characters; the few scenarios with more are covered by the planner's own suite.
    if (!want || c.ai?.skipped?.length || c.figures.filter(f => f.kind === 'hero').length > 4) continue;
    // The play table has no thin walls, wall hexes or ice (a wall hex is no floor, ice is plain floor), so those cases cannot be played on it.
    if (c.walls?.length || c.map.some(row => /(^|\s)[A-Z]?[=*]/.test(row))) { unplayable++; continue; }
    const expected = new Set(want.map(w => key(w.move[0], w.move[1], w.attacks)));
    // Heroes' initiatives go to the turn order, not the fixture (the table wants 1 to 99).
    const initiatives = Object.fromEntries(c.figures.filter(f => f.kind === 'hero' && f.initiative !== undefined).map(f => [f.id, f.initiative!]));
    const play = (picks: number[]) => {
      const t = table({ ...c, figures: c.figures.map(f => (f.kind === 'hero' ? { ...f, initiative: undefined } : f)) }, 3);
      onMonsterTurn(t, t.fig(c.ai!.figure).classId, 'run', initiatives);
      let options = 0;
      for (let guard = 0; guard < 8; guard++) {
        run(t);
        const pending = t.rules.view(t.history, 0).monsters.turn?.pending;
        if (!pending) break;
        options = options || pending.options.length;
        t.act({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: pending.options[Math.min(picks[guard] ?? 0, pending.options.length - 1)].value } });
      }
      const [col, row] = hexToOffset(t.fig(c.ai!.figure).hex);
      const attacked = t.journal.commands.flatMap(x => (x.action.type === 'monster' && x.action.step.kind === 'attack' ? [x.action.step.target] : []));
      return { got: key(col, row, attacked), options, state: t.state() };
    };
    ran++;
    const first = play([]);
    if (first.options) {
      paused++;
      if (expected.size < 2 && !c.ai!.expect!.gh!.length) wrong.push(`${c.id}: paused but the oracle has no answer`);
      for (let k = 0; k < first.options; k++) { branches++; const r = play([k]); if (!expected.has(r.got)) wrong.push(`${c.id} pick ${k}: ended ${r.got}; want ${[...expected].join(' | ')}`); }
    } else if (!expected.has(first.got)) wrong.push(`${c.id}: ended ${first.got}; want ${[...expected].join(' | ')}`);
  }
  console.log(`engine on the oracle scenarios: ${ran} run, ${paused} paused on a tie (${branches} branches), ${unplayable} need walls or ice the table lacks, ${wrong.length} differ`);
  assert.deepEqual(wrong, []);
  assert.ok(ran >= 80 && paused > 0);
});

// Imported scenarios, per edition: a few rounds with the monsters run by the engine. The imports are
// private and live outside the repository; an edition without one is skipped, visibly.
const cache = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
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
for (const edition of ['digital', 'gh', 'jotl', 'gh2e', 'fh']) {
  test(`monster turns run on imported ${edition} scenarios`, async t => {
    const dir = join(cache, edition);
    if (!existsSync(join(dir, 'manifest.json'))) {
      const how = edition === 'digital' ? 'npm run import-digital' : `npm run import-ghs -- --edition ${edition}`;
      t.diagnostic(`SKIPPED: no private ${edition} import at ${dir} (create it with: ${how})`);
      t.skip(`no private ${edition} import at ${dir}; run ${how}`);
      return;
    }
    const get = nodeFetch(dir);
    const index = await get<ScenarioIndexEntry[]>('scenarios/index.json');
    const members = await party(dir);
    const picks = [...index.slice(0, 5), ...index.filter(s => /Hidden Tumor|Black Barrow/.test(s.title))];
    const totals = { scenarios: 0, plans: 0, moves: 0, attacks: 0, manual: 0, choices: 0, defences: 0, refused: [] as string[] };
    for (const entry of picks) {
      const content = await loadContent(get, entry.id);
      const rules = createRules(content);
      const journal: Journal = { seed: 4242, setup: { scenario: entry.id, members, edition, monsters: 'run' }, commands: [] };
      const history: PlayState[] = rules.replay(journal);
      const submit = (action: Action, seat = 0) => {
        try { history.push(rules.apply(history, { id: `i${history.length}`, revision: history.length - 1, seat, action })); journal.commands.push({ id: `i${history.length}`, revision: history.length - 2, seat, action }); return true; }
        catch (e) { totals.refused.push(`${entry.id}: ${action.type}: ${(e as Error).message}`); return false; }
      };
      const engine = () => {
        for (let guard = 0; guard < 400; guard++) {
          const next = nextMonsterAction(content, rules, history.at(-1)!);
          if (next) { if (!submit(next)) return; continue; }
          // An attacked character with a ready defensive item is asked first: use it, then skip the next offer, and so on.
          const defence = history.at(-1)!.pendingDefence;
          if (defence) { totals.defences++; if (!submit({ type: 'defend', ...(totals.defences % 2 ? { items: [defence.items[0].index] } : {}) })) return; continue; }
          const pending = rules.view(history, 0).monsters.turn?.pending;
          if (!pending) return;
          totals.choices++;
          if (!submit({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: pending.options[0].value } }, 1)) return;
        }
        totals.refused.push(`${entry.id}: the engine did not stop`);
      };
      for (let round = 0; round < 3 && !history.at(-1)!.result; round++) {
        for (const h of history.at(-1)!.heroes) if (!h.exhausted) submit({ type: 'plan', plan: h.hand.length >= 2 ? { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] } : { rest: true }, hero: h.id });
        engine();
        for (let guard = 0; guard < 30 && history.at(-1)!.phase === 'turns' && !history.at(-1)!.result; guard++) {
          const s = history.at(-1)!;
          const e = s.order[s.turn];
          if (e.kind === 'hero') {
            const h = s.heroes.find(x => x.id === e.id)!;
            if (h.plan && 'cards' in h.plan) {
              submit({ type: 'use', card: h.plan.lead, half: 'top' });
              const foe = history.at(-1)!.figures.find(f => f.kind === 'monster' && f.alive && history.at(-1)!.revealed.includes(f.room));
              if (foe) submit({ type: 'attack', attacker: h.id, target: foe.id, value: history.at(-1)!.pendingAttack?.value ?? 2 });
            } else if (h.discard.length) submit({ type: 'long-rest', lose: h.discard[0] });
            // The attack may have exhausted the character (retaliate) and with them the round: there is no turn left to end.
            if (history.at(-1)!.phase !== 'turns') continue;
            if (!submit({ type: 'end-turn' })) break;
          } else {
            // A monster turn the engine left to the table (a card it cannot run): the table ends it by hand.
            if (!s.monsterTurn?.manual) { totals.refused.push(`${entry.id}: the engine stopped on a monster turn without saying why`); break; }
            totals.manual++;
            if (!submit({ type: 'end-turn' })) break;
          }
          engine();
        }
      }
      totals.scenarios++;
      for (const c of journal.commands) if (c.action.type === 'monster') {
        const k = c.action.step.kind;
        if (k === 'plan') totals.plans++; else if (k === 'move') totals.moves++; else if (k === 'attack') totals.attacks++;
      }
      assert.equal(JSON.stringify(rules.replay(journal)), JSON.stringify(history), `${entry.id}: the journal alone rebuilds every state`);
      assert.ok(!history.some(h => /could not plan/.test(h.event ?? '')), `${entry.id}: a plan failed`);
    }
    console.log(`monster turns on ${edition}: ${JSON.stringify({ ...totals, refused: totals.refused.length })}`);
    assert.deepEqual(totals.refused, []);
    assert.ok(totals.plans > 0 && totals.moves + totals.attacks > 0, 'the engine played monster steps');
  });
}

test('a heal on the figure itself runs before it moves; a heal on allies is an effect of the card', () => {
  const t = onMonsterTurn(table(fx('heal', board(['. . . . . . .', '. . . . . . .', '. . . . . . .']), [figure('rope', 'hero', [3, 1]), figure('pack-1', 'monster', [0, 1], { move: 2, attack: 1, hp: 3, maxHp: 8 })])), 'pack');
  (t.content as { fixture?: unknown }).fixture = undefined;
  const card = (abilities: Record<string, Record<string, unknown>>) => {
    t.content.monsterCards.set(9000, { id: 9000, file: 'x', initiative: 40, shuffle: false, data: { Abilities: abilities } as never });
    const s = structuredClone(t.state()); s.monsterDecks.pack.current = 9000;
    t.history[t.history.length - 1] = s;
  };
  card({ a: { Heal: 2, Filter: 'Self' }, b: { Move: 0 }, c: { Attack: 0 } });
  playOut(t);
  const text = log(t);
  assert.ok(text.some(l => /^pack 1 heals 2, 5\/8 HP/.test(l)), text.join('\n'));
  assert.ok(text.findIndex(l => /heals 2/.test(l)) < text.findIndex(l => /moves \d/.test(l)), text.join('\n'));
  card({ a: { Heal: 2, Range: 3, RangeIsBase: true, Filter: ['Self', 'Ally'] } });
  assert.deepEqual(readCard(t.content, t.rules, t.state(), t.fig('pack-1')).call?.extras?.before, [{ kind: 'heal', amount: 2, range: 3, all: false, self: true }], 'a heal on allies in range is an effect of the card');
});
