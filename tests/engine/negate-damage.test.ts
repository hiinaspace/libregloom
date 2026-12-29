// A character hit by an attack may lose cards instead of suffering the damage (GH2E rulebook, "Damage"): one from the hand or two from the discard pile.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextMonsterAction } from '../../src/engine/monster-turn';
import { pauseGate } from '../../src/play/gm-stage';
import { table } from './helpers';

const hit = { type: 'attack', attacker: 'hound-1', target: 'rope', value: 4, force: ['+0'] } as const;
function asked() {
  const t = table('shield-and-retaliate'); t.state().negate = true;
  const h = t.state().heroes.find(x => x.id === 'rope')!; h.items = [];
  const all = [...h.hand, ...h.discard]; h.hand = all.slice(0, 2); h.discard = all.slice(2, 4);
  assert.equal(h.discard.length, 2, 'the fixture has enough cards');
  return { t, hp: t.fig('rope').hp, hand: [...h.hand], discard: [...h.discard], hero: () => t.state().heroes.find(x => x.id === 'rope')! };
}

test('the question names the damage, and suffering it is the attack as it always was', () => {
  const { t, hp } = asked();
  const s = t.act(hit);
  assert.equal(s.pendingDefence?.damage, 4); assert.equal(t.fig('rope').hp, hp, 'nothing is suffered yet');
  assert.equal(nextMonsterAction(t.content, t.rules, s), null);
  assert.throws(() => t.act({ type: 'end-turn' }), /Wait for the target/);
  t.act({ type: 'defend' });
  assert.equal(t.fig('rope').hp, hp - 4); assert.equal(t.state().pendingDefence, undefined);
});

test('one card from the hand, or two from the discard pile, negates the damage and is lost', () => {
  for (const from of ['hand', 'discard'] as const) {
    const { t, hp, hand, discard, hero } = asked();
    t.act(hit);
    const lose = from === 'hand' ? [hand[1]] : discard.slice(0, 2);
    t.act({ type: 'defend', lose });
    assert.equal(t.fig('rope').hp, hp); assert.equal(t.state().lastDraw?.damage, 0);
    assert.ok(lose.every(c => hero().lost.includes(c) && !hero()[from].includes(c)));
  }
});

test('other combinations are refused and leave the question open', () => {
  const { t, hand, discard } = asked();
  t.act(hit);
  for (const lose of [[discard[0]], hand, [hand[0], discard[0]], [...hand, ...discard], [999_999]]) assert.throws(() => t.act({ type: 'defend', lose }), /Lose one card from your hand/);
  assert.equal(t.state().pendingDefence?.damage, 4);
});

test('the modifier shown in the question is the one the attack then uses', () => {
  const { t, hp } = asked();
  const { force: _force, ...drawn } = hit;
  const damage = t.act(drawn).pendingDefence?.damage ?? 0;
  if (damage) t.act({ type: 'defend' });
  assert.equal(t.fig('rope').hp, Math.max(0, hp - damage));
});

test('a shield item is asked about first, then the damage that is left', () => {
  const { t, hp, hand, hero } = asked();
  hero().items = [{ id: 'shield', name: 'Heater Shield', slot: 'one hand', usage: 'Spent', state: 'ready', used: 0, uses: 0, rows: ['When you suffer damage from an attack, gain Shield 1 for the attack.'] }];
  assert.equal(t.act(hit).pendingDefence?.damage, undefined);
  assert.equal(t.act({ type: 'defend', items: [0] }).pendingDefence?.damage, 3);
  t.act({ type: 'defend', lose: [hand[0]] });
  assert.equal(t.fig('rope').hp, hp); assert.equal(hero().items![0].state, 'spent');
});

test('no question without the cards to pay, without damage, or on a table saved before the rule', () => {
  const none = asked(); none.hero().hand = []; none.hero().discard = none.discard.slice(0, 1);
  assert.equal(none.t.act(hit).pendingDefence, undefined); assert.equal(none.t.fig('rope').hp, none.hp - 4);
  const miss = asked(); assert.equal(miss.t.act({ ...hit, force: ['null'] }).pendingDefence, undefined);
  const old = asked(); delete old.t.state().negate;
  assert.equal(old.t.act(hit).pendingDefence, undefined); assert.equal(old.t.fig('rope').hp, old.hp - 4);
});

test('a long rest still ends when its discards were lost to negate damage', () => {
  const { t, discard, hero } = asked();
  const s = t.state(); s.phase = 'turns'; s.turn = 0; delete s.heroTurn;
  s.order = [{ kind: 'hero', id: 'rope', initiative: 99, second: 99 }];
  Object.assign(hero(), { plan: { rest: true }, rested: false, hand: [], discard: [...discard] });
  assert.throws(() => t.act({ type: 'long-rest' }), /Lose a card from your discard pile/, 'with discards one must be lost');
  t.act(hit); t.act({ type: 'defend', lose: discard });
  t.act({ type: 'long-rest' });
  assert.equal(hero().rested, true);
  t.act({ type: 'end-turn' });
});

test('a player cannot send the engine\'s own answer with an attack', () => {
  for (const forged of [{ negated: true }, { settled: true }, { negated: false }]) {
    const { t } = asked();
    assert.throws(() => t.act({ ...hit, ...forged }), /reserved for the rules engine/);
    assert.throws(() => t.act({ ...hit, ...forged }, 1), Error);
  }
});

test('a card chosen for this round cannot be lost, and is not asked about when it is all there is', () => {
  const { t, hp, hand, discard, hero } = asked();
  hero().plan = { cards: [hand[0], hand[1]], lead: hand[0] } as never; t.state().phase = 'turns';
  t.act(hit);
  assert.throws(() => t.act({ type: 'defend', lose: [hand[0]] }), /not one chosen for this round/);
  t.act({ type: 'defend', lose: discard });
  assert.equal(t.fig('rope').hp, hp);
  const only = asked(); only.hero().plan = { cards: [only.hand[0], only.hand[1]], lead: only.hand[0] } as never;
  only.t.state().phase = 'turns'; only.hero().discard = [];
  assert.equal(only.t.act(hit).pendingDefence, undefined, 'nothing it could pay with');
});

test('a guest may answer an attack while the host has GM mode on', () => {
  assert.equal(pauseGate(1, { type: 'defend' }, { gm: true }), null);
  assert.match(pauseGate(1, { type: 'attack' }, { gm: true }) ?? '', /adjusting the table/);
});

test('the character may change hands while the question is open, and the new player answers it', () => {
  const { t, hp } = asked();
  const attacked = t.act(hit).pendingDefence;
  for (const step of [{ type: 'release', hero: 'rope' }, { type: 'claim-all' }, { type: 'claim', hero: 'rope', seat: 2, keep: true }] as const) {
    assert.deepEqual(t.act(step).pendingDefence, attacked, `${step.type} leaves the question as it was`);
  }
  assert.throws(() => t.act({ type: 'defend' }, 1), /./, 'somebody else still cannot answer');
  t.act({ type: 'defend' }, 2);
  assert.equal(t.fig('rope').hp, hp - 4); assert.equal(t.state().pendingDefence, undefined);
});

test('the host can answer for another player, whose question it is', () => {
  const { t, hp } = asked();
  t.act({ type: 'release', hero: 'rope' }); t.act({ type: 'claim', hero: 'rope', seat: 2, keep: true });
  t.act(hit);
  t.act({ type: 'defend' }, 0);
  assert.equal(t.fig('rope').hp, hp - 4); assert.equal(t.state().pendingDefence, undefined);
});
