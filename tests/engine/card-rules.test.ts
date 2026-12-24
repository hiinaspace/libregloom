// Plain-sentence card abilities: bonuses and guards that stay with a character, damage around it, and
// extras on an attack. The cards are made up (the same mechanics, original wording), written as
// Secretariat action trees so they go through the reader real cards do. Headless.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hexKey } from '../../src/hex';
import { type Card, type Fixture, type FixtureFigure } from '../../src/engine/fixture';
import { readHalf } from '../../src/engine/hero-read';
import { readSentence } from '../../src/engine/text-rules';
import type { GAction } from '../../src/import/ghs';
import { distance } from '../../src/engine/geometry';
import { cardId, offer, onHeroTurn, table } from './helpers';

const say = (text: string): GAction => ({ type: 'custom', value: '', text });
const mark = (...v: string[]): GAction => ({ type: 'concatenation', value: '', subActions: v.map(x => ({ type: 'card', value: x })) });
const melee = (n: number, ...subs: GAction[]): GAction => ({ type: 'attack', value: n, subActions: subs });
const shoot = (n: number, range: number): GAction => ({ type: 'attack', value: n, subActions: [{ type: 'range', value: range }] });
const move = (n: number): GAction => ({ type: 'move', value: n });
const half = (text: string, actions: GAction[], extra: Partial<Card['top']> = {}) => ({ text, actions, ...extra });

const cards: Card[] = [
  { id: 'rl-boost', name: 'Whetstone', initiative: 20, top: half('Persistent, two uses: +2 Attack to melee attacks.', [say('On your next two melee attacks, add +2 Attack.'), mark('slot', 'slotXp:1')], { persistent: true, uses: 2 }), bottom: half('Move 2', [move(2)]) },
  { id: 'rl-aura', name: 'Fervour', initiative: 22, top: half('Round: +1 Attack to melee.', [say('Add +1 Attack to all your melee attacks this round.'), mark('round')], { active: 'Round' }), bottom: half('Move 2', [move(2)]) },
  { id: 'rl-doubler', name: 'Overdrive', initiative: 24, top: half('Round: double the next attack.', [say('Double the value of your next attack.'), mark('round')], { active: 'Round' }), bottom: half('Move 2', [move(2)]) },
  { id: 'rl-ward', name: 'Hardened Skin', initiative: 26, top: half('Persistent, two uses: negate damage.', [say('On the next two sources of damage you would suffer, negate that damage.'), mark('slot', 'slotXp:1')], { persistent: true, uses: 2 }), bottom: half('Move 2', [move(2)]) },
  { id: 'rl-brace', name: 'Brace', initiative: 28, top: half('Persistent, two uses: shield against attacks.', [say('On the next two sources of damage from attacks targeting you, gain Shield 2, Retaliate 1 for the attack.'), mark('slot', 'slotXp:1')], { persistent: true, uses: 2 }), bottom: half('Move 2', [move(2)]) },
  { id: 'rl-mist', name: 'Bewildering Mist', initiative: 30, top: half('Round: attacks against you have disadvantage.', [say('All attacks targeting you gain Disadvantage this round.'), mark('round')], { active: 'Round' }), bottom: half('Move 2', [move(2)]) },
  { id: 'rl-quake', name: 'Quake', initiative: 32, top: half('Adjacent enemies suffer 2.', [say('All adjacent enemies suffer 2 damage.')]), bottom: half('Everyone adjacent suffers 1.', [say('All adjacent allies and enemies suffer 1 damage.')]) },
  { id: 'rl-flank', name: 'Pincer', initiative: 34, top: half('Attack 2; +2 and XP beside an ally.', [melee(2), say('Add +2 Attack and gain Experience if the target is adjacent to any of your allies.')]), bottom: half('Attack 2, target 2; XP for each.', [melee(2, { type: 'target', value: 2 }), say('Gain Experience for each enemy targeted.')]) },
  { id: 'rl-snipe', name: 'Pot Shot', initiative: 36, top: half('Attack 2.', [melee(2)]), bottom: half('Attack 3, range 4.', [shoot(3, 4)]) },
  { id: 'rl-jab', name: 'Jab', initiative: 38, top: half('Move 2', [move(2)]), bottom: half('Attack 2', [melee(2)]) },
  { id: 'rl-pause', name: 'Pause', initiative: 90, top: half('Attack 1', [melee(1)]), bottom: half('Move 1', [move(1)]) },
];
const hero = (id: string, name: string, seat: number, at: [number, number], extra: Partial<FixtureFigure> = {}): FixtureFigure => ({ id, name, kind: 'hero', seat, at, hp: 12, maxHp: 12, initiative: 30, look: 'knight', ...extra });
const hound = (n: number, at: [number, number]): FixtureFigure => ({ id: `hound-${n}`, name: `Gravel Hound ${n}`, kind: 'monster', group: 'Gravel Hound', standee: n, at, hp: 40, initiative: 44, look: 'orc' });
const arena = (): Fixture => ({
  schema: 1, id: 'card-rules', title: 'Card rules', category: 'Character turns', look: 'knight', heroes: 'auto', cards,
  map: Array.from({ length: 6 }, () => Array(10).fill('.').join(' ')),
  figures: [hero('rope', 'Ropewright', 0, [2, 2]), hero('scribe', 'Ember Scribe', 1, [3, 3]), hound(1, [3, 2]), hound(2, [1, 2]), hound(3, [7, 2])],
  hands: { rope: { hand: cards.map(c => c.id) }, scribe: { hand: ['rl-pause', 'rl-snipe', ...cards.map(c => c.id).filter(c => c !== 'rl-pause' && c !== 'rl-snipe')] } },
});
const play = (keys: [string, string]) => onHeroTurn(table(arena()), 'rope', keys);
const half_ = (t: ReturnType<typeof table>, key: string, h: 'top' | 'bottom') => t.act({ type: 'use', card: cardId(t, key), half: h });
const attackOn = (t: ReturnType<typeof table>, ...targets: string[]) => t.act({ type: 'hero', step: { kind: 'attack', targets } });
const rope = (t: ReturnType<typeof table>) => t.state().heroes.find(h => h.id === 'rope')!;
const baseOf = (event: string, target: string) => Number(new RegExp(`attacks ${target}: (\\d+)`).exec(event)?.[1]);

test('the arena is laid out as the cases below assume', () => {
  const t = play(['rl-snipe', 'rl-pause']);
  assert.equal(distance(t.fig('rope').hex, t.fig('hound-1').hex), 1);
  assert.equal(distance(t.fig('rope').hex, t.fig('hound-2').hex), 1);
  assert.equal(distance(t.fig('scribe').hex, t.fig('hound-1').hex), 1, 'the Scribe stands beside the first hound');
  assert.ok(distance(t.fig('rope').hex, t.fig('hound-3').hex) > 3);
  assert.notEqual(hexKey(t.fig('hound-1').hex), hexKey(t.fig('hound-2').hex));
});

test('reader: sentences become rules, damage and extras; anything else stays by hand', () => {
  const bonus = readSentence('On your next three ranged attack abilities, add +1 Range and poison.', 'Persistent');
  assert.deepEqual(bonus?.[0], { kind: 'rule', rule: { kind: 'bonus', to: 'attack', count: 3, ranged: true, add: { attack: 0, move: 0, range: 1, target: 0, pierce: 0, heal: 0, double: false, conditions: ['poison'], curse: false } } });
  assert.equal(readSentence('On your next three ranged attack abilities, add +1 Range.', null), null, 'a bonus needs a card that stays in play');
  assert.equal(readSentence('On your next two attacks, add a pony.', 'Persistent'), null);
  assert.deepEqual(readSentence('All adjacent allies suffer 3 damage.', null), [{ kind: 'damage', amount: 3, who: 'allies' }]);
  assert.deepEqual(readSentence('Suffer 2 damage', null), [{ kind: 'damage', amount: 2, who: 'self' }]);
  assert.deepEqual(readSentence('Add +3 Attack if the target is adjacent to none of its allies.', null), [{ kind: 'extras', bothAdvantage: false, extras: [{ when: 'alone', attack: 3, xp: 0, conditions: [] }] }]);
  assert.deepEqual(readSentence('Negate the next damage you would suffer this round.', 'Round'), [{ kind: 'rule', rule: { kind: 'negate', count: 1, min: 1 } }]);
  assert.deepEqual(readSentence('On the next four sources of 3 or more damage you would suffer, negate the damage.', 'Persistent'), [{ kind: 'rule', rule: { kind: 'negate', count: 4, min: 3 } }]);
  const aug = readSentence('Augment Augment, Add poison, muddle to all your melee attacks.', 'Persistent');
  assert.equal((aug?.[0] as { rule: { count: number | null } }).rule.count, null);
});

test('reader: a card keeps its rules in the half, counts them as run, and still counts an unread sentence as by hand', () => {
  const t = table(arena());
  const face = (key: string) => t.content.cards.get(cardId(t, key))!;
  const boost = readHalf(face('rl-boost').top);
  assert.deepEqual(boost.acts.map(a => a.kind), ['rule']);
  assert.deepEqual(boost.slots, [0, 1]);
  assert.ok(boost.items.every(i => i.auto));
  const odd = readHalf({ text: '', actions: [say('Do a little dance.')] } as never);
  assert.deepEqual(odd.acts.map(a => a.kind), ['manual']);
  const flank = readHalf(face('rl-flank').top);
  assert.deepEqual(flank.acts.map(a => a.kind), ['attack'], 'the sentence became extras on the attack');
  const both = readHalf(face('rl-flank').bottom);
  assert.equal((both.acts[0] as { xpEach: number }).xpEach, 1);
});

test('next N attacks: the bonus is folded into the covered ability, spends a use each time, pays the slot XP and loses the card with the last', () => {
  const t = play(['rl-boost', 'rl-jab']);
  const s = half_(t, 'rl-boost', 'top');
  assert.match(s.event!, /Whetstone adds \+2 attack to your next 2 melee attacks/);
  assert.equal(rope(t).uses![cardId(t, 'rl-boost')], 2);
  half_(t, 'rl-jab', 'bottom');
  assert.equal(offer(t)!.steps[0].text, 'Attack 4', 'the half shows its boosted value');
  const xp = rope(t).xp;
  const e = attackOn(t, 'hound-1').event!;
  assert.equal(baseOf(e, 'Gravel Hound 1'), 4);
  assert.match(e, /Whetstone: 1 use left/);
  assert.equal(rope(t).xp, xp, 'the first slot has no XP');
  t.act({ type: 'end-turn' });
  const id = cardId(t, 'rl-boost');
  assert.ok(rope(t).active.includes(id), 'the card stays in the active area');
  // Next round: another melee attack uses the last slot (1 XP) and the card is spent.
  while (t.state().phase === 'turns') t.act({ type: 'end-turn' });
  for (const h of t.state().heroes) {
    const cs = (h.id === 'rope' ? [cardId(t, 'rl-pause'), cardId(t, 'rl-flank')] : [h.hand[0], h.hand[1]]) as [number, number];
    t.act({ type: 'plan', plan: { cards: cs, lead: cs[0] }, hero: h.id }, 0);
  }
  for (let i = 0; i < 12; i++) {
    const e = t.state().order[t.state().turn];
    if (e?.kind === 'hero' && e.id === 'rope') break;
    t.act({ type: 'end-turn' });
  }
  half_(t, 'rl-pause', 'top');
  assert.equal(offer(t)!.steps[0].text, 'Attack 3');
  const before = rope(t).xp;
  const last = attackOn(t, 'hound-1').event!;
  assert.equal(baseOf(last, 'Gravel Hound 1'), 3);
  assert.match(last, /Whetstone: 0 uses left, \+1 XP\. The card is spent\./);
  assert.equal(rope(t).xp, before + 1);
  assert.ok(rope(t).lost.includes(id) || rope(t).discard.includes(id));
  assert.ok(!rope(t).active.includes(id));
  // And it no longer covers anything.
  t.act({ type: 'end-turn' });
});

test('a bonus covers only what it names: a ranged attack, or a move, is not a melee attack', () => {
  const t = play(['rl-boost', 'rl-snipe']);
  half_(t, 'rl-boost', 'top');
  half_(t, 'rl-snipe', 'bottom');
  assert.equal(offer(t)!.steps[0].text, 'Attack 3, range 4', 'a ranged attack is not boosted by a melee bonus');
  attackOn(t, 'hound-1');
  assert.equal(rope(t).uses![cardId(t, 'rl-boost')], 2, 'and the uses are still there');
});

test('a skipped ability does not spend a use', () => {
  const t = play(['rl-boost', 'rl-jab']);
  half_(t, 'rl-boost', 'top');
  half_(t, 'rl-jab', 'bottom');
  t.act({ type: 'hero', step: { kind: 'skip' } });
  assert.equal(rope(t).uses![cardId(t, 'rl-boost')], 2);
});

test('round bonus: every covered attack this round is boosted, with no uses to count, and it ends with the round', () => {
  const t = play(['rl-aura', 'rl-jab']);
  half_(t, 'rl-aura', 'top');
  half_(t, 'rl-jab', 'bottom');
  assert.equal(offer(t)!.steps[0].text, 'Attack 3');
  attackOn(t, 'hound-1');
  assert.ok(Object.keys(rope(t).ruleUses ?? {}).length === 0);
  t.act({ type: 'end-turn' });
  while (t.state().phase === 'turns') t.act({ type: 'end-turn' });
  assert.ok(!rope(t).active.includes(cardId(t, 'rl-aura')), 'a round bonus is gone at the end of the round');
});

test('doubling: the next attack counts twice after the additions, once', () => {
  const t = play(['rl-doubler', 'rl-jab']);
  half_(t, 'rl-doubler', 'top');
  half_(t, 'rl-jab', 'bottom');
  assert.equal(offer(t)!.steps[0].text, 'Attack 4');
  attackOn(t, 'hound-1');
  t.act({ type: 'end-turn' });
});

test('negate: the next sources of damage are negated, whatever their strength, and the third lands', () => {
  const t = play(['rl-ward', 'rl-snipe']);
  half_(t, 'rl-ward', 'top');
  const hp = () => t.fig('rope').hp;
  const start = hp();
  for (const n of [1, 2]) {
    const e = t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 6 }).event!;
    assert.match(e, /Hardened Skin negates the \d+ damage/, `source ${n}`);
    assert.equal(hp(), start);
  }
  assert.equal(rope(t).uses![cardId(t, 'rl-ward')], 0);
  const last = t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 6 }).event!;
  assert.doesNotMatch(last, /negates/);
  assert.ok(hp() < start);
});

test('shield and retaliate for the next attacks against the character, spent per attack', () => {
  const t = play(['rl-brace', 'rl-snipe']);
  half_(t, 'rl-brace', 'top');
  const h0 = t.fig('hound-1').hp;
  const e = t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 3 }).event!;
  assert.match(e, /shield 2/);
  assert.equal(t.fig('hound-1').hp, h0 - 1, 'retaliate 1 hits the attacker');
  assert.equal(rope(t).uses![cardId(t, 'rl-brace')], 1);
});

test('disadvantage: attacks against the character are drawn twice and the worse is kept, until the round ends', () => {
  const t = play(['rl-mist', 'rl-snipe']);
  half_(t, 'rl-mist', 'top');
  const e = t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 3 }).event!;
  assert.match(e, /\(disadvantage/);
});

test('damage around the character: enemies only, or allies as well; shield does not help', () => {
  const t = play(['rl-quake', 'rl-pause']);
  t.act({ type: 'bonus', figure: 'hound-1', shield: 5, retaliate: 0 });
  const near = [t.fig('hound-1').hp, t.fig('hound-2').hp, t.fig('hound-3').hp];
  const e = half_(t, 'rl-quake', 'top').event!;
  assert.equal(t.fig('hound-1').hp, near[0] - 2, 'shield does not stop it');
  assert.equal(t.fig('hound-2').hp, near[1] - 2);
  assert.equal(t.fig('hound-3').hp, near[2], 'the far hound is not touched');
  assert.equal(t.fig('scribe').hp, 12, 'allies are spared by the enemies-only half');
  assert.match(e, /Quake is resolved/);
  const u = play(['rl-quake', 'rl-pause']);
  half_(u, 'rl-quake', 'bottom');
  assert.equal(u.fig('hound-1').hp, 39);
  assert.equal(u.fig('rope').hp, 12, 'the character is not an adjacent figure');
});

test('extras by target spot: +2 Attack and XP beside an ally; none when the target stands apart', () => {
  const t = play(['rl-flank', 'rl-snipe']);
  half_(t, 'rl-flank', 'top');
  const xp = rope(t).xp;
  const e = attackOn(t, 'hound-1').event!;
  assert.equal(baseOf(e, 'Gravel Hound 1'), 4, 'hound 1 stands beside the Scribe');
  assert.equal(rope(t).xp, xp + 1);
  const u = play(['rl-flank', 'rl-snipe']);
  half_(u, 'rl-flank', 'top');
  const e2 = attackOn(u, 'hound-2').event!;
  assert.equal(baseOf(e2, 'Gravel Hound 2'), 2);
  assert.equal(rope(u).xp, xp);
});

test('XP for each enemy attacked', () => {
  const t = play(['rl-flank', 'rl-snipe']);
  half_(t, 'rl-flank', 'bottom');
  const xp = rope(t).xp;
  attackOn(t, 'hound-1', 'hound-2');
  assert.equal(rope(t).xp, xp + 2);
});

test('a consume the table applies by hand says what the element buys', () => {
  const fire = (gain?: string) => readHalf({ text: '', actions: [{ type: 'element', value: 'fire', valueType: 'minus', subActions: gain ? [{ type: 'concatenation', value: '', subActions: [{ type: 'custom', value: '', text: gain }] }] : [] }] } as never)
    .acts.filter(a => a.kind === 'manual').map(a => (a as { text: string }).text);
  assert.deepEqual(fire('Gain a small flag this round.'), ['Consume fire: Gain a small flag this round.']);
  for (const text of fire()) assert.equal(text, 'Consume fire');
});
