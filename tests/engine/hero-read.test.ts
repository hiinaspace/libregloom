// The structured reader for character card halves: hand-written halves in both import shapes,
// and (when the private imports are cached) the counts of what the engine runs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CardHalf, ImportedCard, ImportedClass } from '../../src/import/digital';
import { isStartingLevel, readHalf } from '../../src/engine/hero-read';
import { coverage } from '../../tools/hero-coverage';

const digital = (abilities: Record<string, unknown>, extra: Partial<CardHalf> = {}): CardHalf => ({ rows: [], abilities, xp: 0, lost: false, ...extra });
const tree = (actions: unknown[], extra: Partial<CardHalf> = {}): CardHalf => ({ rows: [], abilities: {}, xp: 0, lost: false, actions: actions as CardHalf['actions'], ...extra });

test('Digital: a move with jump, an attack with range, pierce, a condition and a push', () => {
  const r = readHalf(digital({ BMove: { Move: { Amount: 4, Jump: true } }, TAttack: { Attack: { Amount: 3, Pierce: 2 }, Range: 4, Conditions: 'Stun', Push: 1 } }));
  assert.deepEqual(r.acts[0], { kind: 'move', value: 4, mode: 'jump' });
  assert.deepEqual(r.acts[1], { kind: 'attack', value: 3, range: 4, targets: 1, pierce: 2, conditions: ['stun'], curse: false, push: 1, pull: 0, xpEach: 0, self: [], melee: false });
  assert.ok(r.items.every(i => i.auto));
});

test('Digital: an area pattern with an enhancement spot, attack all adjacent, and a merged move-and-attack', () => {
  const area = readHalf(digital({ TAttack: { Attack: 2, AreaEffect: '0,0,G|1,1,R|2,0,R|1,-1,R|-1,1,E' } }));
  const a = area.acts[0];
  assert.equal(a.kind, 'attack');
  assert.ok(a.kind === 'attack' && a.area?.melee && a.area.hexes.length === 3 && a.targets === 1);
  const all = readHalf(digital({ TAttack: { Attack: 2, Target: -1 } }));
  assert.ok(all.acts[0].kind === 'attack' && all.acts[0].targets === 'all');
  const merged = readHalf(digital({ BMoveAttack: { MergedMoveAttack: { Abilities: { BMove: { Move: 3 }, BAttack: { Attack: 2, AllTargetsOnMovePath: true } } } } }));
  assert.deepEqual(merged.acts.map(x => x.kind), ['move', 'attack']);
  assert.ok(merged.acts[1].kind === 'attack' && merged.acts[1].trail === 'moved' && merged.acts[1].targets === 'all');
});

test('Digital: heal and shield on allies and self, loot, summon, and what is left by hand', () => {
  const r = readHalf(digital({
    A: { Heal: 3, Range: 2, Filter: ['Self', 'Ally'] }, B: { Shield: 1, Filter: 'Self' }, C: { Loot: 1, Target: -1 }, D: { Summon: 'GreenAdderID' },
    E: { ControlActor: { Abilities: {} }, Range: 1 },
  }));
  assert.deepEqual(r.acts.map(x => x.kind), ['heal', 'defence', 'loot', 'summon', 'manual']);
  assert.ok(r.acts[0].kind === 'heal' && r.acts[0].ally && r.acts[0].self && r.acts[0].range === 2);
  assert.equal(r.items.filter(i => !i.auto).length, 1);
});

test('Digital: consume lines come from the card rows, any element or a named one, with XP', () => {
  const r = readHalf(digital({ T: { Attack: 2, Range: 3 } }, { rows: ['Attack 2', 'Consume [Any]: +1 Attack [Attack], [XP1]', 'Consume [Fire] or [Light]: WOUND [Wound]'], infuse: ['Ice'] }));
  assert.equal(r.consumes.length, 2);
  assert.ok(r.consumes[0].any && r.consumes[0].bonus.attack === 1 && r.consumes[0].bonus.xp === 1);
  assert.deepEqual(r.consumes[1].elements, ['fire', 'light']);
  assert.deepEqual(r.consumes[1].bonus.conditions, ['wound']);
  assert.deepEqual(r.infuse, ['ice']);
});

test('Secretariat tree: attack with range, target and area; consume nested under an attack; jump; XP and lost markers', () => {
  const r = readHalf(tree([
    { type: 'attack', value: 2, subActions: [{ type: 'range', value: 3 }, { type: 'target', value: 2 }, { type: 'condition', value: 'wound' },
      { type: 'element', value: 'fire', valueType: 'minus', subActions: [{ type: 'attack', value: 1, valueType: 'add' }, { type: 'card', value: 'experience:1' }] }] },
    { type: 'move', value: 3, subActions: [{ type: 'jump', value: '' }] },
    { type: 'element', value: 'earth' },
    { type: 'card', value: 'experience:2' }, { type: 'card', value: 'lost' },
  ]));
  assert.deepEqual(r.acts.map(x => x.kind), ['attack', 'move']);
  assert.ok(r.acts[0].kind === 'attack' && r.acts[0].range === 3 && r.acts[0].targets === 2 && r.acts[0].conditions[0] === 'wound');
  assert.ok(r.acts[1].kind === 'move' && r.acts[1].mode === 'jump');
  assert.equal(r.consumes.length, 1);
  assert.ok(r.consumes[0].bonus.attack === 1 && r.consumes[0].bonus.xp === 1 && r.consumes[0].at === 0);
  assert.deepEqual(r.infuse, ['earth']);
  assert.equal(r.xp, 2);
  assert.ok(r.lost);
});

test('Secretariat tree: persistent bonus slots with XP, prose goes by hand, summon needs a name', () => {
  const r = readHalf(tree([
    { type: 'custom', value: '%x%', text: 'On the next three attacks, gain Shield 1.' },
    { type: 'concatenation', subActions: [{ type: 'card', value: 'persistent' }, { type: 'card', value: 'slot' }, { type: 'card', value: 'slotXp:1' }, { type: 'card', value: 'slotXp:1' }, { type: 'card', value: 'lost' }] },
    { type: 'summon', valueObject: { name: 'wolf', health: 3 } },
  ]));
  assert.equal(r.active, 'Persistent');
  assert.deepEqual(r.slots, [0, 1, 1]);
  assert.deepEqual(r.acts.map(x => x.kind), ['manual', 'summon']);
});

test('Secretariat tree: heal, shield and retaliate reach, forced movement and loot', () => {
  const r = readHalf(tree([
    { type: 'heal', value: 2, subActions: [{ type: 'range', value: 3 }] },
    { type: 'shield', value: 1, subActions: [{ type: 'specialTarget', value: 'self' }] },
    { type: 'push', value: 2, subActions: [{ type: 'specialTarget', value: 'enemiesAdjacent' }] },
    { type: 'loot', value: 1 },
  ]));
  assert.deepEqual(r.acts.map(x => x.kind), ['heal', 'defence', 'force', 'loot']);
  assert.ok(r.acts[2].kind === 'force' && r.acts[2].targets === 'all' && r.acts[2].range === 1);
});

const root = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
for (const edition of ['digital', 'gh', 'jotl', 'gh2e', 'fh']) {
  const dir = join(root, edition);
  const have = existsSync(join(dir, 'cards.json')) && (edition === 'digital' || JSON.parse(readFileSync(join(dir, 'cards.json'), 'utf8')).find((c: ImportedCard) => c.top.actions));
  test(`imported ${edition}: starting cards read, most actions run, nothing throws`, { skip: have ? false : `no ${edition} import with action trees in ${root}` }, () => {
    const c = coverage(dir, edition)!;
    assert.ok(c.total.cards >= (edition === 'jotl' ? 30 : 100), `${c.total.cards} cards`);
    assert.ok(c.total.auto / c.total.actions > 0.5, `${c.total.auto}/${c.total.actions} run`);
    assert.ok(c.total.auto > c.total.before, 'more than the table ran before');
    const classes = JSON.parse(readFileSync(join(dir, 'classes.json'), 'utf8')) as ImportedClass[];
    assert.ok(c.classes.size >= classes.filter(x => !x.locked).length - 3, 'every class has starting cards');
  });
}
test('level 1 means the starting cards', () => {
  assert.ok(isStartingLevel(1) && isStartingLevel('1') && !isStartingLevel('X') && !isStartingLevel(2));
});
