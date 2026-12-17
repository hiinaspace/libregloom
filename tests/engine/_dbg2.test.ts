import { test } from 'node:test';
import { cardId, offer, onHeroTurn, table } from './helpers';
test('dbg', () => {
  const t = onHeroTurn(table('hero-support'), 'rope', ['hero-call', 'hero-mend']);
  t.act({ type: 'use', card: cardId(t, 'hero-call'), half: 'bottom' });
  const c: any = offer(t)!.choice;
  t.act({ type: 'hero', step: { kind: 'summon', hex: c.hexes[0] } });
  console.log(JSON.stringify(t.state().figures.find(f => f.kind === 'summon')));
  for (let i = 0; i < 8 && t.state().phase === 'turns'; i++) t.act({ type: 'end-turn' });
  console.log(t.state().round, t.state().phase);
  onHeroTurn(t, 'rope', ['hero-hex', 'hero-pause']);
  t.act({ type: 'use', card: cardId(t, 'hero-hex'), half: 'bottom' });
  const done = t.act({ type: 'end-turn' });
  console.log(done.event, JSON.stringify(done.heroTurn));
});
