// GM edits, rulings and rollback on fixture tables, and the Salt Vault played
// to victory on the play engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Action } from '../../src/play/rules';
import { table } from './helpers';

test('GM edits are journal commands, logged as rulings, and roll back like any command', () => {
  const t = table('conditions-gallery');
  t.act({ type: 'gm', edit: { kind: 'hp', figure: 'rope', hp: 3 }, reason: 'testing' });
  assert.equal(t.fig('rope').hp, 3);
  t.act({ type: 'condition', figure: 'hound-1', condition: 'muddle', on: true, reason: 'GM' }, 1);
  t.act({ type: 'gm', edit: { kind: 'place', figure: { id: 'hound-9', kind: 'monster', classId: 'gravel-hound', hex: { q: 3, r: 2 }, hp: 2 } } });
  t.act({ type: 'gm', edit: { kind: 'terrain', hex: { q: 2, r: 4 }, terrain: 'trap' } });
  const log = t.rules.view(t.history, 0).log.map(l => l.text);
  assert.match(log[1], /^GM: Ropewright HP 9 → 3\/10\. \(ruling by seat 1: testing\)/);
  assert.match(log[2], /gains muddle.*ruling by seat 2/);
  assert.match(log[3], /^GM: placed Gravel Hound \d+ at \(3, 2\) \(2 HP\)/);
  assert.match(log[4], /^GM: \(2, 4\) is trap/);
  assert.ok(t.state().figures.some(f => f.id === 'hound-9' && f.alive));
  // Restore the table before the HP edit: the edits after it fall away but stay in the log as a branch.
  const s = t.act({ type: 'rollback', to: 0 });
  assert.equal(t.fig('rope').hp, 9);
  assert.ok(!s.figures.some(f => f.id === 'hound-9'));
  assert.match(s.event!, /Host restored revision 0/);
  const v = t.rules.view(t.history, 0);
  assert.deepEqual(v.log.map(l => l.active), [true, false, false, false, false, true]);
});

test('every GM edit kind applies and refuses bad input', () => {
  const t = table('door-and-reveal');
  const gm = (edit: Extract<Action, { type: 'gm' }>['edit']) => t.act({ type: 'gm', edit });
  gm({ kind: 'teleport', figure: 'scribe', hex: { q: 1, r: 3 } });
  assert.deepEqual(t.fig('scribe').hex, { q: 1, r: 3 });
  gm({ kind: 'elite', figure: 'crawler-1', elite: true });
  assert.equal(t.fig('crawler-1').elite, true);
  gm({ kind: 'initiative', classId: 'mire-crawler', initiative: 12 });
  assert.equal(t.state().initiatives?.['mire-crawler'], 12);
  gm({ kind: 'coins', hex: { q: 0, r: 0 }, coins: 2 });
  assert.equal(t.state().props.filter(p => p.kind === 'loot' && !p.gone).reduce((n, p) => n + (p.value ?? 0), 0), 2);
  const door = t.state().props.find(p => p.kind === 'door')!;
  const s = gm({ kind: 'door', hex: door.hex, open: true });
  assert.ok(s.revealed.includes('B'));
  assert.match(s.event!, /Revealed Room B: Elite Mire Crawler 1, Mire Crawler 2/);
  gm({ kind: 'round', round: 4 });
  assert.equal(t.state().round, 4);
  gm({ kind: 'remove', figure: 'crawler-2' });
  assert.equal(t.fig('crawler-2').alive, false);
  gm({ kind: 'revive', figure: 'crawler-2', hp: 1 });
  assert.equal(t.fig('crawler-2').hp, 1);
  gm({ kind: 'end-round' });
  assert.equal(t.state().round, 5);
  assert.throws(() => gm({ kind: 'teleport', figure: 'scribe', hex: { q: 40, r: 40 } }), /not floor/);
  assert.throws(() => gm({ kind: 'hp', figure: 'nobody', hp: 1 }), /not on the table/);
  assert.throws(() => t.act({ type: 'gm', edit: { kind: 'bogus' } as never }), /Unknown edit/);
  const p = table('persistent-and-lost');
  const anchor = p.state().heroes.find(h => h.id === 'rope')!.active[0];
  assert.equal(p.state().heroes.find(h => h.id === 'rope')!.uses?.[anchor], 1);
  p.act({ type: 'gm', edit: { kind: 'uses', hero: 'rope', card: anchor, uses: 0 } });
  p.act({ type: 'zone', hero: 'rope', card: anchor, to: 'discard', reason: 'last use spent' });
  assert.ok(p.state().heroes.find(h => h.id === 'rope')!.discard.includes(anchor));
  const c = table('dense-p90');
  c.act({ type: 'gm', edit: { kind: 'counter', id: 'clear', progress: 4 } });
  assert.equal(c.state().counters?.[0].progress, 4);
});

test('attacks subtract shield and retaliate; persistent cards are not counted twice; elements wane', () => {
  const t = table('shield-and-retaliate');
  // The Ropewright's retaliate 1 comes from the active Anchor Line.
  assert.equal(t.rules.view(t.history, 0).heroes.find(h => h.id === 'rope')!.persistentBonus.retaliate, 1);
  assert.equal(t.fig('rope').retaliate, 0);
  const before = { hound: t.fig('hound-1').hp, rope: t.fig('rope').hp };
  const s = t.act({ type: 'attack', attacker: 'rope', target: 'hound-1', value: 3 });
  const draw = s.lastDraw!;
  assert.equal(t.fig('hound-1').hp, Math.max(0, before.hound - Math.max(0, draw.result - 2)));
  if (t.fig('hound-1').alive) assert.equal(t.fig('rope').hp, before.rope - 2);
  assert.match(draw.text, /shield 2/);
  const e = table('elements');
  e.act({ type: 'gm', edit: { kind: 'end-round' } });
  assert.deepEqual([e.state().elements.fire, e.state().elements.light, e.state().elements.ice], [1, 1, 0]);
});

test('long rest loses the chosen card, returns the rest and heals 2', () => {
  const t = table('long-rest');
  const monk = () => t.state().heroes.find(h => h.id === 'monk')!;
  const lose = monk().discard[0];
  for (const h of t.state().heroes) {
    if (h.id === 'monk') t.act({ type: 'plan', plan: { rest: true }, hero: h.id });
    else t.act({ type: 'plan', plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] }, hero: h.id });
  }
  assert.equal(t.state().phase, 'turns');
  while (t.state().order[t.state().turn]?.kind !== 'hero' || (t.state().order[t.state().turn] as { id: string }).id !== 'monk') t.act({ type: 'end-turn' });
  t.act({ type: 'long-rest', lose });
  assert.ok(monk().lost.includes(lose));
  assert.equal(monk().discard.length, 0);
  assert.equal(t.fig('monk').hp, 9);
});

test('the Salt Vault plays to victory on the play engine', () => {
  const t = table('salt-vault', 3);
  assert.equal(t.state().players, 3);
  assert.deepEqual(t.state().heroes.map(h => h.seat), [0, 1, 2]);
  for (let round = 0; round < 12 && !t.state().result; round++) {
    for (const h of t.state().heroes) {
      if (h.exhausted) continue;
      const plan = h.hand.length >= 2 ? { cards: [h.hand[0], h.hand[1]] as [number, number], lead: h.hand[0] } : { rest: true as const };
      t.act({ type: 'plan', plan, hero: h.id }, h.seat!);
    }
    while (t.state().phase === 'turns' && !t.state().result) {
      const s = t.state();
      const e = s.order[s.turn];
      if (e.kind === 'hero') {
        const h = s.heroes.find(x => x.id === e.id)!;
        if (h.plan && 'rest' in h.plan) t.act({ type: 'long-rest', lose: h.discard[0] }, h.seat!);
        else {
          t.act({ type: 'use', card: (h.plan as { lead: number }).lead, half: 'top' }, h.seat!);
          const foe = t.state().figures.find(f => f.kind === 'monster' && f.alive);
          if (foe) t.act({ type: 'attack', attacker: h.id, target: foe.id, value: t.state().pendingAttack!.value }, h.seat!);
        }
        if (!t.state().result) t.act({ type: 'end-turn' }, h.seat!);
      } else t.act({ type: 'end-turn' }, 1);
    }
  }
  assert.equal(t.state().result, 'won');
  assert.match(t.state().event!, /All enemies are dead: scenario won/);
});
