// GM edits, rulings and rollback on fixture tables, and the Salt Vault played
// to victory on the play engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextMonsterAction } from '../../src/engine/monster-turn';
import type { Action } from '../../src/play/rules';
import { offer, onHeroTurn, onMonsterTurn, table } from './helpers';

test('an immobilized jump reports why it cannot move', () => {
  const t = table('hero-moves');
  t.act({ type: 'condition', figure: 'rope', condition: 'immobilize', on: true });
  onHeroTurn(t, 'rope', ['hero-vault', 'hero-stride']);
  t.act({ type: 'use', card: [...t.content.cards.values()].find(c => c.key === 'hero-vault')!.id, half: 'bottom' });
  const choice = offer(t)!.choice;
  assert.equal(choice?.kind, 'move');
  assert.deepEqual(choice?.hexes, []);
  assert.equal(choice?.kind === 'move' ? choice.note : undefined, 'Immobilized: Jump does not bypass immobilize.');
});

test('summons only enter on their owner\'s turn', () => {
  const t = table('hero-support');
  const def = t.content.summons.get('rope:pebble-sprite')!;
  const hex = { q: t.fig('rope').hex.q + 1, r: t.fig('rope').hex.r };
  assert.throws(() => t.act({ type: 'summon', owner: 'rope', summon: def.id, hex }), /owner's turn/);
});

test('only the host reorders initiative, and dead groups leave the visible track', () => {
  const t = table('hero-moves');
  for (const h of t.state().heroes) t.act({ type: 'plan', hero: h.id, plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] } });
  const index = t.state().turn + 1;
  assert.throws(() => t.act({ type: 'swap-order', index }, 1), /Only the host can reorder initiative/);
  t.act({ type: 'swap-order', index });
  const group = t.fig('hound-1').classId;
  t.act({ type: 'gm', edit: { kind: 'remove', figure: 'hound-1' } });
  const v = t.rules.view(t.history, 0);
  assert.ok(!v.order.some(e => e.kind === 'monster' && e.classId === group));
  assert.ok(v.order.every(e => Number.isInteger(e.index)));
});

test('GM can find and revive an exhausted hero in the view', () => {
  const t = table('conditions-gallery');
  t.act({ type: 'gm', edit: { kind: 'hp', figure: 'rope', hp: 0 } });
  assert.ok(t.rules.view(t.history, 0).defeated.some(f => f.id === 'rope' && f.kind === 'hero'));
  t.act({ type: 'gm', edit: { kind: 'revive', figure: 'rope', hp: 3 } });
  assert.equal(t.fig('rope').alive, true);
  assert.equal(t.state().heroes.find(h => h.id === 'rope')!.exhausted, false);
});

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
  const defence = t.rules.view(t.history, 0).figures;
  assert.deepEqual(defence.find(f => f.id === 'rope')!.defence, { shield: 0, retaliate: 1 }, 'the board gets active passive defence too');
  assert.deepEqual(defence.find(f => f.id === 'hound-1')!.defence, { shield: 2, retaliate: 2 }, 'printed monster defence is included for bars and status chips');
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

test('an incoming manual attack waits for its target to use or skip an eligible shield item', () => {
  const t = table('shield-and-retaliate');
  const hero = t.state().heroes.find(h => h.id === 'rope')!;
  hero.items = [{ id: 'test-shield', name: 'Heater Shield', slot: 'one hand', usage: 'Spent', state: 'ready', used: 0, uses: 0,
    rows: ['When you suffer damage from an attack, gain Shield 1 for the attack.'] }];
  const hp = t.fig('rope').hp;
  const offered = t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 4, force: ['+0'] });
  assert.deepEqual(offered.pendingDefence?.items.map(x => [x.name, x.shield]), [['Heater Shield', 1]]);
  assert.equal(offered.lastDraw, null, 'no modifier is drawn before the defender answers');
  const resolved = t.act({ type: 'defend', items: [0] });
  assert.equal(resolved.pendingDefence, undefined);
  assert.equal(resolved.lastDraw?.damage, 3, 'the chosen shield reduces this attack only');
  assert.equal(t.fig('rope').hp, hp - 3);
  assert.equal(t.state().heroes.find(h => h.id === 'rope')!.items![0].state, 'spent');

  const skipped = table('shield-and-retaliate');
  skipped.state().heroes.find(h => h.id === 'rope')!.items = [{ id: 'test-shield', name: 'Heater Shield', slot: 'one hand', usage: 'Spent', state: 'ready', used: 0, uses: 0,
    rows: ['When you suffer damage from an attack, gain Shield 1 for the attack.'] }];
  const hpSkipped = skipped.fig('rope').hp;
  skipped.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 4, force: ['+0'] });
  skipped.act({ type: 'defend' });
  assert.equal(skipped.fig('rope').hp, hpSkipped - 4, 'skipping leaves the item ready and the attack unmodified');
  assert.equal(skipped.state().heroes.find(h => h.id === 'rope')!.items![0].state, 'ready');
});

test('automated monster attacks pause for defensive items, then resume the monster turn', () => {
  const t = table('shield-and-retaliate');
  t.state().heroes.find(h => h.id === 'rope')!.items = [0, 1].map(n => ({ id: `test-shield-${n}`, name: `Heater Shield ${n + 1}`, slot: 'one hand', usage: 'Spent' as const, state: 'ready' as const, used: 0, uses: 0,
    rows: ['When you suffer damage from an attack, gain Shield 1 for the attack.'] }));
  const classId = t.fig('hound-1').classId;
  onMonsterTurn(t, classId);
  // This fixture's bundled card is blank. Give the automated turn a simple
  // ranged attack so it reaches the defensive-item pause on a real card path.
  t.content.monsterCards.set(9000, { id: 9000, file: 'test', initiative: 40, shuffle: false,
    data: { Abilities: { attack: { Attack: 2, Range: 4, RangeIsBase: true, Target: 2, Text: 'Enemy One All', Push: 1, Filter: 'Enemy' } } } as never });
  const started = structuredClone(t.state());
  started.monsterDecks[classId].current = 9000;
  t.history[t.history.length - 1] = started;
  for (let i = 0; i < 8 && !t.state().pendingDefence; i++) {
    const action = nextMonsterAction(t.content, t.rules, t.state());
    assert.ok(action, 'the engine should advance to its attack');
    t.act(action!);
  }
  assert.equal(t.state().pendingDefence?.target, 'rope');
  assert.equal(nextMonsterAction(t.content, t.rules, t.state()), null, 'the driver waits for the target');
  t.act({ type: 'defend', items: [0] });
  assert.deepEqual(t.state().pendingDefence?.items.map(x => x.index), [1], 'a later hit still offers the remaining ready item');
  t.act({ type: 'defend', items: [1] });
  assert.equal(t.state().pendingDefence, undefined);
  assert.equal(t.state().monsterTurn?.queue?.filter(x => x.kind === 'force').length, 2, 'both paused hits retain their push effects');
  for (let i = 0; i < 32 && t.state().phase === 'turns'; i++) {
    const action = nextMonsterAction(t.content, t.rules, t.state());
    if (action) t.act(action);
    else {
      const pending = t.rules.view(t.history, 0).monsters.turn?.pending;
      if (!pending) break;
      t.act({ type: 'monster', step: { kind: 'pick', choice: pending.kind, value: pending.options[0].value } });
    }
  }
  assert.equal(t.state().monsterTurn, undefined, 'the deferred attack finishes after both retained pushes are chosen');
});

test('clients cannot forge attack-continuation fields or another character\'s defence', () => {
  const t = table('shield-and-retaliate');
  assert.throws(() => t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 2, auto: true }), /reserved for the rules engine/);
  assert.throws(() => t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 2, defend: [0] }), /reserved for the rules engine/);
  assert.throws(() => t.act({ type: 'defend' }, 1), /Only the target/);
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

// ---- a character who falls on their own turn ------------------------------------------------------------------------

test('a character exhausted on their own turn passes the turn on at once', () => {
  const t = table('exhaustion');
  t.act({ type: 'claim-all' }, 0);
  t.act({ type: 'gm', edit: { kind: 'end-round' }, reason: 'the first round is played' } as never, 0);
  const v0 = t.rules.view(t.history, 0);
  for (const h of v0.heroes.filter(x => !x.exhausted)) {
    t.act({ type: 'plan', plan: { cards: [h.hand![0].id, h.hand![1].id], lead: h.hand![0].id }, hero: h.id, own: true } as never, 0);
  }
  // Walk to the Ropewright's turn (1 HP) and let the hound's hit land on it.
  for (let i = 0; i < 4 && t.rules.view(t.history, 0).current?.kind === 'hero' && (t.rules.view(t.history, 0).current as { id: string }).id !== 'rope'; i++) t.act({ type: 'end-turn' }, 0);
  assert.equal((t.rules.view(t.history, 0).current as { id: string }).id, 'rope');
  t.act({ type: 'attack', attacker: 'hound-1', target: 'rope', value: 9 } as never, 0);
  const v = t.rules.view(t.history, 0);
  assert.equal(v.heroes.find(x => x.id === 'rope')!.exhausted, true);
  assert.equal(v.current?.kind, 'monster', 'the exhausted hero is no longer the one on turn');
  assert.match(t.state().event ?? '', /out of the round/);
});

test('a monster killed by retaliation after a defensive item does not hold up its group', () => {
  const t = table('shield-and-retaliate');
  t.state().heroes.find(h => h.id === 'rope')!.items = [{ id: 'test-shield', name: 'Heater Shield', slot: 'one hand', usage: 'Spent', state: 'ready', used: 0, uses: 0,
    rows: ['When you suffer damage from an attack, gain Shield 1 for the attack.'] }];
  const classId = t.fig('hound-1').classId;
  onMonsterTurn(t, classId);
  t.content.monsterCards.set(9001, { id: 9001, file: 'test', initiative: 40, shuffle: false,
    data: { Abilities: { attack: { Attack: 1, Range: 4, RangeIsBase: true, Target: 2, Text: 'Enemy One All', Filter: 'Enemy' } } } as never });
  const started = structuredClone(t.state());
  started.monsterDecks[classId].current = 9001;
  t.history[t.history.length - 1] = started;
  const step = () => { const a = nextMonsterAction(t.content, t.rules, t.state()); if (a) t.act(a); return Boolean(a); };
  for (let i = 0; i < 8 && !t.state().pendingDefence; i++) assert.ok(step());
  const attacker = t.state().pendingDefence!.attacker;
  t.fig(attacker).hp = 1; // the passive Retaliate 1 is enough
  t.act({ type: 'defend', items: [0] });
  assert.equal(t.fig(attacker).alive, false);
  assert.notEqual(t.state().monsterTurn?.figure, attacker, 'its turn is over');
  for (let i = 0; i < 32 && t.state().phase === 'turns'; i++) if (!step()) break;
  assert.notEqual(t.state().order[t.state().turn]?.kind === 'monster' && t.state().phase === 'turns' && !t.state().pendingDefence, true, 'the group finishes');
});
