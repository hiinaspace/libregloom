// Party control: a seat may play several characters, the host may run every unclaimed one, and old
// saved tables keep their meaning (a plain claim still gives a seat exactly one character).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Action } from '../../src/play/rules';
import { table } from './helpers';

const plans = (t: ReturnType<typeof table>, seat: number, own = false) => {
  for (const h of t.state().heroes.filter(x => !x.exhausted && !x.plan)) {
    t.act({ type: 'plan', plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] }, hero: h.id, ...(own ? { own: true } : {}) }, seat);
  }
};
const seats = (t: ReturnType<typeof table>) => t.state().heroes.map(h => h.seat);
const log = (t: ReturnType<typeof table>) => t.rules.view(t.history, 0).log.map(l => l.text);

test('a plain claim still releases the seat\'s other character (saved tables replay as before)', () => {
  const t = table('push-into-trap');
  assert.deepEqual(seats(t), [0, 1, 2]);
  t.act({ type: 'claim', hero: 'monk', seat: 0 });
  assert.deepEqual(seats(t), [null, 1, 0], 'seat 0 gave up the Ropewright for the Monk');
});

test('claim with keep gives a seat several characters', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim', hero: 'scribe', seat: 0, keep: true });
  t.act({ type: 'claim', hero: 'monk', seat: 0, keep: true });
  assert.deepEqual(seats(t), [0, 0, 0]);
  assert.match(log(t).at(-1)!, /ruling by seat 1: reassigned by the host/, 'taking a held character is logged as a ruling');
  assert.deepEqual(t.rules.view(t.history, 0).controls, ['rope', 'scribe', 'monk']);
  assert.deepEqual(t.rules.view(t.history, 1).controls, []);
});

test('claim-all is solo in one command, host only, and logged as a ruling when it takes characters', () => {
  const t = table('push-into-trap');
  assert.throws(() => t.act({ type: 'claim-all' }, 1), /Only the host/);
  t.act({ type: 'claim-all' });
  assert.deepEqual(seats(t), [0, 0, 0]);
  assert.match(log(t).at(-1)!, /Seat 1 plays every character \(ruling by seat 1/);
  t.act({ type: 'claim-all', seat: 2 });
  assert.deepEqual(seats(t), [2, 2, 2]);
});

test('a seat sees the hand of every character it controls and no one else\'s', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim-all', seat: 1 });
  const mine = t.rules.view(t.history, 1);
  assert.equal(mine.heroes.length, 3);
  for (const h of mine.heroes) assert.ok(h.hand && h.hand.length > 0, `${h.name}'s hand is visible to its seat`);
  for (const h of t.rules.view(t.history, 2).heroes) assert.equal(h.hand, null, 'another seat sees no hands');
});

test('a guest seat with two characters plans for each by name, and not for anyone else\'s', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim', hero: 'monk', seat: 1, keep: true });
  assert.deepEqual(seats(t), [0, 1, 1].map((x, i) => (i === 2 ? 1 : x)));
  const first = t.state().heroes.find(h => h.id === 'scribe')!;
  assert.throws(() => t.act({ type: 'plan', plan: { cards: [first.hand[0], first.hand[1]], lead: first.hand[0] }, hero: 'rope' }, 1), /not your character/);
  for (const id of ['scribe', 'monk']) {
    const h = t.state().heroes.find(x => x.id === id)!;
    t.act({ type: 'plan', plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] }, hero: id }, 1);
    assert.ok(t.state().heroes.find(x => x.id === id)!.plan, `${id} is ready`);
  }
  assert.equal(t.state().phase, 'select', 'the Ropewright has not chosen');
});

test('a host who has taken no character runs every unclaimed one without rulings', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim-all' });
  t.act({ type: 'claim-all', seat: 2 }); // hand them away, then release all: nobody holds a seat
  for (const h of t.state().heroes) h.seat = null;
  const v = t.rules.view(t.history, 0);
  assert.deepEqual(v.controls, ['rope', 'scribe', 'monk'], 'the host runs everyone nobody has claimed');
  assert.ok(v.heroes.every(h => h.hand), 'and sees their hands');
  plans(t, 0, true);
  assert.equal(t.state().phase, 'turns');
  assert.ok(!log(t).some(l => /absent player/.test(l)), 'solo choices are not rulings');
});

test('a solo round: every turn, whichever hero is active, is played by the one seat', () => {
  const t = table('push-into-trap');
  t.act({ type: 'claim-all' });
  plans(t, 0, true);
  const order = t.state().order.filter(e => e.kind === 'hero').map(e => (e as { id: string }).id);
  assert.equal(order.length, 3);
  const seen: string[] = [];
  for (let i = 0; i < 12 && t.state().phase === 'turns'; i++) {
    const e = t.state().order[t.state().turn];
    if (e.kind === 'hero') {
      seen.push(e.id);
      const h = t.state().heroes.find(x => x.id === e.id)!;
      const card = (h.plan as { cards: number[] }).cards[0];
      t.act({ type: 'use', card, half: 'top' } as Action);
      assert.equal(t.state().heroes.find(x => x.id === e.id)!.used.length, 1);
    }
    t.act({ type: 'end-turn' });
  }
  assert.deepEqual(seen.sort(), [...order].sort(), 'each hero took its turn');
});

test('the host can reassign a hero mid-round and it is logged as a ruling', () => {
  const t = table('push-into-trap');
  plans(t, 0);
  t.act({ type: 'claim', hero: 'rope', seat: 2, keep: true });
  assert.equal(t.state().heroes.find(h => h.id === 'rope')!.seat, 2);
  assert.equal(t.state().heroes.find(h => h.id === 'monk')!.seat, 2, 'seat 3 kept its own');
  assert.match(log(t).at(-1)!, /ruling by seat 1: reassigned by the host/);
});
