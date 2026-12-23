// Short rest (rulebook p. 36): the character loses one random discarded card and takes the rest back; to keep the
// lost card they may suffer 1 damage and lose a different random one instead, once per short rest. Headless.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { table } from './helpers';

function resting() {
  const t = table('hero-moves');
  const h = t.state().heroes[0];
  for (const card of h.hand.slice(0, 4)) t.act({ type: 'zone', hero: h.id, card, to: 'discard' });
  return { t, id: h.id };
}
const hero = (t: ReturnType<typeof table>, id: string) => t.state().heroes.find(x => x.id === id)!;

test('short rest: the lost card is random, the others return to the hand', () => {
  const { t, id } = resting();
  const before = [...hero(t, id).discard];
  assert.ok(before.length >= 2);
  t.act({ type: 'short-rest', hero: id });
  const h = hero(t, id);
  assert.equal(h.lost.length, 1);
  assert.ok(before.includes(h.lost[0]));
  assert.equal(h.discard.length, 0);
  assert.ok(before.filter(c => c !== h.lost[0]).every(c => h.hand.includes(c)));
  assert.throws(() => t.act({ type: 'short-rest', hero: id }), /two cards in your discard pile/, 'no second short rest this round');
});

test('short rest: the redraw costs 1 damage, keeps the first card and may be taken once', () => {
  const { t, id } = resting();
  t.act({ type: 'short-rest', hero: id });
  const first = hero(t, id).lost[0];
  const hp = t.fig(id).hp;
  t.act({ type: 'short-rest', hero: id, redraw: true });
  const h = hero(t, id);
  assert.equal(t.fig(id).hp, hp - 1);
  assert.equal(h.lost.length, 1, 'still one lost card');
  assert.notEqual(h.lost[0], first, 'a different card is lost');
  assert.ok(h.hand.includes(first), 'the first card is back in the hand');
  assert.equal(h.shortRest?.redrawn, true);
  const revision = t.history.length;
  assert.throws(() => t.act({ type: 'short-rest', hero: id, redraw: true }), /once/);
  assert.throws(() => t.act({ type: 'short-rest', hero: id, redraw: true }, 0), /once/, 'the host cannot repeat it either');
  assert.equal(t.history.length, revision, 'a refused redraw changes nothing');
  assert.equal(t.fig(id).hp, hp - 1);
  assert.equal(hero(t, id).lost.length, 1);
});

test('short rest: no redraw without a short rest, and none once the character has chosen cards', () => {
  const { t, id } = resting();
  assert.throws(() => t.act({ type: 'short-rest', hero: id, redraw: true }), /once|right after/);
  t.act({ type: 'short-rest', hero: id });
  const h = hero(t, id);
  t.act({ type: 'plan', plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] }, hero: id });
  assert.throws(() => t.act({ type: 'short-rest', hero: id, redraw: true }), /before you choose cards/);
});

test('short rest: refused with two cards left in all, since the one it leaves can neither be played nor rested', () => {
  const { t, id } = resting();
  for (const card of [...hero(t, id).hand]) t.act({ type: 'zone', hero: id, card, to: 'lost' });
  for (const card of hero(t, id).discard.slice(2)) t.act({ type: 'zone', hero: id, card, to: 'lost' });
  assert.deepEqual([hero(t, id).hand.length, hero(t, id).discard.length], [0, 2]);
  for (const seat of [0, 1]) assert.match(t.rules.allows(t.history, { seat, action: { type: 'short-rest', hero: id } }) ?? '', /long rest instead/);
  const saved = t.rules.apply(t.history, { id: 'old', revision: t.history.length - 1, seat: 0, action: { type: 'short-rest', hero: id } });
  assert.equal(saved.heroes.find(h => h.id === id)!.hand.length, 1, 'a table saved with such a rest still opens');
  t.act({ type: 'plan', plan: { rest: true }, hero: id });
});
