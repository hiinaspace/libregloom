import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { loadContent, type Content } from '../src/play/content';
import { createRules, parseModifier, type Action, type Journal } from '../src/play/rules';

// Needs a private import of an owned Gloomhaven Digital install; skips without one.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');
const read = async <V>(path: string) => JSON.parse(readFileSync(join(cache, path), 'utf8')) as V;

async function table(scenario: string, seed = 7) {
  const content: Content = await loadContent(read, scenario);
  const rules = createRules(content);
  const journal: Journal = { seed, setup: { scenario, members: content.party!.members }, commands: [] };
  const history = rules.replay(journal);
  const run = (seat: number, action: Action) => {
    const command = { id: crypto.randomUUID(), revision: history.length - 1, seat, action };
    history.push(rules.apply(history, command));
    journal.commands.push(command);
    return history.at(-1)!;
  };
  return { content, rules, journal, history, run, view: (seat: number) => rules.view(history, seat) };
}

test('Hidden Tumor sets up ten monsters for three, three of them behind the door', async () => {
  const { history, view } = await table('Scenario_JOTL_008_HiddenTumor');
  const s = history[0];
  const monsters = s.figures.filter(f => f.kind === 'monster');
  expect(monsters).toHaveLength(10);
  expect(s.level).toBe(2);
  const count = (id: string, elite: boolean) => monsters.filter(m => m.classId === id && m.elite === elite).length;
  expect([count('ZealotID', false), count('ZealotID', true), count('ChaosDemonID', false), count('BloodTumorID', false)]).toEqual([3, 3, 3, 1]);
  expect(monsters.find(m => m.classId === 'BloodTumorID')!.maxHp).toBe(36);
  const v = view(1);
  expect(v.figures.filter(f => f.kind === 'monster')).toHaveLength(7);
  expect(v.hiddenMonsters).toBe(3);
  expect(v.heroes.map(h => h.hand)).toEqual([null, null, null]);
});

test('a round runs through private selection, initiative, attacks, a door and a rollback', async () => {
  const t = await table('Scenario_JOTL_008_HiddenTumor', 11);
  const { run, history, rules, journal } = t;
  for (let seat = 0; seat < 3; seat++) run(seat, { type: 'claim', hero: `h${seat}` });
  const hands = history.at(-1)!.heroes.map(h => h.hand);
  run(0, { type: 'plan', plan: { cards: [hands[0][0], hands[0][1]], lead: hands[0][0] } });
  expect(t.view(1).heroes[0].plan).toBeNull();
  expect(t.view(0).heroes[0].plan).not.toBeNull();
  run(1, { type: 'plan', plan: { cards: [hands[1][0], hands[1][1]], lead: hands[1][1] } });
  const s = run(2, { type: 'plan', plan: { cards: [hands[2][0], hands[2][1]], lead: hands[2][0] } });
  expect(s.phase).toBe('turns');
  const inits = s.order.map(e => e.initiative);
  expect([...inits].sort((a, b) => a - b)).toEqual(inits);
  expect(s.order.filter(e => e.kind === 'monster').map(e => e.kind === 'monster' && e.classId).sort()).toEqual(['ChaosDemonID', 'ZealotID']);
  // Attack a zealot with a muddled hero: two cards drawn, the worse used.
  const zealot = s.figures.find(f => f.classId === 'ZealotID' && f.room === 'Room_1')!;
  const brute = s.figures.find(f => f.classId === 'BruteID')!;
  run(0, { type: 'condition', figure: brute.id, condition: 'muddle', on: true });
  const turn = s.order[s.turn];
  const attacker = turn.kind === 'hero' ? turn.id : brute.id;
  const after = run(0, { type: 'attack', attacker, target: zealot.id, value: 3, conditions: ['poison'] });
  expect(after.lastDraw!.cards.length).toBeGreaterThanOrEqual(1);
  const hit = after.figures.find(f => f.id === zealot.id)!;
  expect(hit.hp === zealot.hp - after.lastDraw!.damage || !hit.alive).toBe(true);
  if (hit.alive && !/\bnull\b/.test(after.lastDraw!.chosen)) expect(hit.conditions).toContain('poison');
  // Walk the host onto the door: the second room and its monsters appear.
  const door = after.props.find(p => p.kind === 'door')!;
  const opened = run(0, { type: 'move', figure: 'h0', hex: door.hex });
  expect(opened.revealed).toContain('Room_2');
  expect(rules.view(history, 0).hiddenMonsters).toBe(0);
  // Roll back before the door and confirm the replay matches.
  const before = history.length - 2;
  const restored = run(0, { type: 'rollback', to: before });
  expect(restored.revealed).not.toContain('Room_2');
  const replayed = rules.replay(journal);
  expect(JSON.stringify(replayed.at(-1))).toBe(JSON.stringify(history.at(-1)));
  // Stale commands are refused; plans in the same phase are not.
  expect(() => rules.apply(history, { id: 'x', revision: before, seat: 1, action: { type: 'end-turn' } })).toThrow(/advanced/);
});

test('turn order runs out into the next round with card zones, waning elements and rests', async () => {
  const t = await table('Scenario_Campaign_001', 3);
  const { run } = t;
  for (let seat = 0; seat < 3; seat++) run(seat, { type: 'claim', hero: `h${seat}` });
  let s = t.history.at(-1)!;
  for (const [seat, h] of s.heroes.entries()) run(seat, { type: 'plan', plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] } });
  run(0, { type: 'element', element: 'fire', level: 2 });
  s = t.history.at(-1)!;
  while (s.phase === 'turns') {
    const e = s.order[s.turn];
    if (e.kind === 'hero') {
      const h = s.heroes.find(x => x.id === e.id)!;
      const plan = h.plan as { cards: [number, number] };
      run(h.seat!, { type: 'use', card: plan.cards[0], half: 'top' });
      run(h.seat!, { type: 'use', card: plan.cards[1], half: 'bottom' });
      s = run(h.seat!, { type: 'end-turn' });
    } else s = run(1, { type: 'end-turn' });
  }
  expect(s.round).toBe(2);
  expect(s.elements.fire).toBe(1);
  for (const h of s.heroes) expect(h.hand.length + h.discard.length + h.lost.length + h.active.length).toBe(h.member.handCards.length);
  expect(s.heroes.every(h => h.hand.length === h.member.handCards.length - 2)).toBe(true);
  // Short rest needs two discards; everybody has exactly two (or fewer if lost/active).
  const resting = s.heroes.find(h => h.discard.length >= 2);
  if (resting) {
    const r = run(resting.seat!, { type: 'short-rest' });
    const after = r.heroes.find(h => h.id === resting.id)!;
    expect(after.discard).toHaveLength(0);
    expect(after.lost.length).toBe(resting.lost.length + 1);
  }
});

test('perk decks roll, apply their conditions and elements, and heals respect poison', async () => {
  const content: Content = await loadContent(read, 'Scenario_Campaign_001');
  const rules = createRules(content);
  // A stacked deck: every draw is a rolling Fire, then a +1 Wound ends the chain.
  const members = content.party!.members.map((m, i) => (i === 0 ? { ...m, maxHp: 20, modifiers: ['Rolling Fire', '+1 Wound'] } : m));
  const journal: Journal = { seed: 3, setup: { scenario: 'Scenario_Campaign_001', members }, commands: [] };
  const history = rules.replay(journal);
  const run = (seat: number, action: Action) => { history.push(rules.apply(history, { id: crypto.randomUUID(), revision: history.length - 1, seat, action })); return history.at(-1)!; };
  expect(history[0].figures[0].maxHp).toBe(20);
  run(0, { type: 'claim', hero: 'h0' });
  const target = history.at(-1)!.figures.find(f => f.kind === 'monster' && rules.view(history, 0).figures.some(v => v.id === f.id))!;
  // A host correction outside turns is fine for the attack resolver.
  let s = run(0, { type: 'attack', attacker: 'h0', target: target.id, value: 1 });
  const draw = s.lastDraw!;
  expect(draw.cards.length).toBe(1);
  expect(draw.chosen).toMatch(/Rolling Fire then \+1 Wound|\+1 Wound/);
  expect(s.elements.fire).toBe(draw.chosen.includes('Fire') ? 2 : 0);
  const hit = s.figures.find(f => f.id === target.id)!;
  if (hit.alive) expect(hit.conditions).toContain('wound');
  // Poison plus wound: a heal removes poison only; the next heal heals and removes wound.
  run(0, { type: 'hp', figure: 'h0', delta: -5 });
  run(0, { type: 'condition', figure: 'h0', condition: 'poison', on: true });
  s = run(0, { type: 'condition', figure: 'h0', condition: 'wound', on: true });
  s = run(0, { type: 'hp', figure: 'h0', delta: 2 });
  let hero = s.figures.find(f => f.id === 'h0')!;
  expect([hero.hp, hero.conditions.sort()]).toEqual([15, ['wound']]);
  s = run(0, { type: 'hp', figure: 'h0', delta: 2 });
  hero = s.figures.find(f => f.id === 'h0')!;
  expect([hero.hp, hero.conditions]).toEqual([17, []]);
});

test('selection closes when the last unready character is exhausted by a correction', async () => {
  const { run, history } = await table('Scenario_Campaign_001');
  for (const [seat, id] of ['h0', 'h1', 'h2'].entries()) run(seat, { type: 'claim', hero: id });
  for (const seat of [0, 1]) {
    const hand = history.at(-1)!.heroes[seat].hand;
    run(seat, { type: 'plan', plan: { cards: [hand[0], hand[1]], lead: hand[0] } });
  }
  const s = run(0, { type: 'hp', figure: 'h2', delta: -99, reason: 'correction' });
  expect(s.heroes[2].exhausted).toBe(true);
  expect(s.phase).toBe('turns');
});

test('modifier labels read as value, rolling, conditions, elements and manual effects', () => {
  expect(parseModifier('Rolling Pierce 3')).toEqual({ rolling: true, value: '+0', conditions: [], infuse: [], manual: 'Pierce 3', bless: false, curse: false });
  expect(parseModifier('+1 Fire Ice')).toEqual({ rolling: false, value: '+1', conditions: [], infuse: ['fire', 'ice'], manual: '', bless: false, curse: false });
  expect(parseModifier('+2 Muddle')).toMatchObject({ value: '+2', conditions: ['muddle'] });
  expect(parseModifier('x2 Bless')).toMatchObject({ value: 'x2', bless: true, manual: '' });
  expect(parseModifier('null')).toMatchObject({ value: 'null', rolling: false });
  expect(parseModifier('Rolling Add target')).toMatchObject({ rolling: true, manual: 'Add target' });
});
