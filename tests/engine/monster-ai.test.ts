// Monster AI against the hand-checked Monster Mover scenarios (tests/engine/monster-ai/NOTICE.md),
// plus the API's shape and the fixture-format extensions it needs. Headless; no browser.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundledFixture } from '../../src/content/zoo';
import { parseMap, writeMap, type AiRuleSetId, type Fixture } from '../../src/engine/fixture';
import { boardOf } from '../../src/engine/geometry';
import { actionOf, monsterRules, planMonster, runCase, sceneFromBoard, sceneFromFixture } from '../../src/engine/monster-ai';
import { table } from './helpers';

const dir = join(import.meta.dirname, 'monster-ai');
const cases = readdirSync(dir).filter(f => /^aa-.*\.json$/.test(f)).sort().map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture);
/** Oracle answers we believe are wrong or cannot represent, with the reason: a case listed here may fail without failing the suite. */
const disputed: Record<string, string> = {};

test('the converted corpus is whole', () => {
  assert.ok(cases.length >= 160, `${cases.length} converted scenarios`);
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
  for (const c of cases) assert.ok(c.ai?.source?.includes('MIT'), `${c.id} carries its attribution`);
});

const rulesets: AiRuleSetId[] = ['gh', 'jotl', 'fh'];
const summary: string[] = [];
for (const rule of rulesets) {
  test(`oracle scenarios under the ${rule} rules`, () => {
    let pass = 0, skipped = 0;
    const failures: string[] = [];
    for (const c of cases) {
      if (c.ai?.skipped?.length || !c.ai?.expect?.[rule]) { skipped++; continue; }
      const res = runCase(c, rule)!;
      if (res.pass) pass++;
      else if (!disputed[`${rule}:${c.id}`]) failures.push(`${c.id}: got ${res.got.join(' | ')}; want ${res.want.join(' | ')}`);
    }
    const run = cases.length - skipped;
    summary.push(`${rule}: pass ${pass}, fail ${failures.length}, disputed ${run - pass - failures.length}, skipped ${skipped}`);
    console.log(`monster AI oracle, ${rule} rules: pass ${pass} / ${run}, skipped ${skipped}`);
    assert.deepEqual(failures, []);
    assert.ok(pass / run >= 0.9, 'the gate: at least 90% of runnable scenarios pass');
  });
}

test('a plan says whether the players choose, and lists the options', () => {
  const byId = (id: string) => cases.find(c => c.id === `monster-ai/${id}`)!;
  // Scenario 1: two equally good destinations.
  const one = byId('aa-001');
  const plan = planMonster(sceneFromFixture(one), 'active', one.ai!.action, 'gh');
  assert.equal(plan.options.length, 2);
  assert.deepEqual(plan.choices, ['destination']);
  assert.equal(plan.focus?.tie, false);
  assert.ok(plan.options.every(o => o.path.length === 2 && o.cost === 1));
  // Scenario 9: tied focus is the players' choice.
  const nine = byId('aa-009');
  const tied = planMonster(sceneFromFixture(nine), 'active', nine.ai!.action, 'gh');
  assert.equal(tied.focus?.tie, true);
  assert.ok(tied.choices.includes('focus'));
  // Scenario 8: initiative breaks the tie, so nothing is left to choose.
  const eight = byId('aa-008');
  const lone = planMonster(sceneFromFixture(eight), 'active', eight.ai!.action, 'gh');
  assert.deepEqual(lone.choices, []);
  assert.equal(lone.options.length, 1);
  assert.deepEqual(lone.options[0].attacks, lone.focus!.ids);
  // Scenario 3: a monster that cannot shorten its path stays put.
  const three = byId('aa-003');
  const stay = planMonster(sceneFromFixture(three), 'active', three.ai!.action, 'gh');
  assert.equal(stay.options.length, 1);
  assert.equal(stay.options[0].path.length, 1);
});

test('rule sets are data, and the editions differ where the oracle says', () => {
  assert.deepEqual(monsterRules.gh2e, monsterRules.fh);
  assert.equal(monsterRules.gh.vertexSight, true);
  assert.equal(monsterRules.jotl.ignoreProximity, true);
  const six = cases.find(c => c.id === 'monster-ai/aa-006')!;
  const answer = (rule: AiRuleSetId) => planMonster(sceneFromFixture(six), 'active', six.ai!.action, rule).options.map(o => o.attacks.join());
  assert.notDeepEqual(answer('gh'), answer('jotl'));
  assert.deepEqual(answer('gh'), answer('fh'));
});

test('a stunned monster does nothing; an immobilized one attacks without moving', () => {
  const f = cases.find(c => c.id === 'monster-ai/aa-001')!;
  const stunned = planMonster(sceneFromFixture(f), 'active', f.ai!.action, 'gh', ['stun']);
  assert.equal(stunned.options.length, 1);
  assert.equal(stunned.options[0].path.length, 1);
  const stuck = planMonster(sceneFromFixture(f), 'active', f.ai!.action, 'gh', ['immobilize']);
  assert.equal(stuck.options.every(o => o.path.length === 1), true);
});

test('fixture format: icy and wall hexes and thin walls round-trip, and old maps are unchanged', () => {
  const map = ['. * =', '# ^ ~', ': . .'];
  assert.deepEqual(writeMap(parseMap(map)), ['. * =', '# ^ ~', ': . .']);
  const tiles = parseMap(map);
  assert.equal(tiles.find(t => t.terrain === 'icy')?.q, 1);
  assert.equal(tiles.filter(t => t.terrain === 'wall').length, 1);
  assert.throws(() => parseMap(['. ? .']));
  const zoo = bundledFixture('zoo/push-into-trap')!;
  assert.deepEqual(writeMap(parseMap(zoo.map)), zoo.map.map(r => r.trim().split(/\s+/).join(' ')));
});

test('plans run on play-engine tables: zoo fixtures and their boards', () => {
  const hound = bundledFixture('zoo/difficult-and-hazardous') ?? bundledFixture('zoo/push-into-trap')!;
  const monster = hound.figures.find(f => f.kind === 'monster')!;
  const action = { ...actionOf(hound, monster.id), move: 3, attack: 2 };
  const fromFixture = planMonster(sceneFromFixture(hound), monster.id, action, 'gh');
  assert.ok(fromFixture.options.length >= 1);
  const t = table(hound);
  const fromBoard = planMonster(sceneFromBoard(boardOf(t.content, t.state()), monster.id), monster.id, action, 'gh');
  assert.ok(fromBoard.options.length >= 1);
  assert.deepEqual(fromBoard.focus?.ids, fromFixture.focus?.ids);
});
