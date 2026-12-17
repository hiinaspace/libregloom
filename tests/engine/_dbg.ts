import { runMonsters } from '../../src/engine/monster-turn';
import { onMonsterTurn, table } from './helpers';
const figure = (id: string, kind: 'hero' | 'monster', at: [number, number], extra: Record<string, unknown> = {}) =>
  ({ id, name: id.replace(/-/g, ' '), kind, at, hp: 10, ...(kind === 'monster' ? { group: 'Pack', initiative: 40 } : { seat: 0 }), ...extra }) as any;
const t = onMonsterTurn(table({ schema: 1, id: 'test/x', title: 'x', category: 'T', look: 'x', map: ['. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .'], figures: [
    figure('rope', 'hero', [5, 1], { hp: 12 }),
    figure('pack-1', 'monster', [1, 1], { move: 3, attack: 2 }),
    figure('pack-2', 'monster', [1, 3], { move: 3, attack: 2, elite: true }),
  ] } as any), 'pack');
const played = runMonsters(t.content, t.rules, t.state, a => t.act(a));
console.log(played.map(a => a.type === 'monster' ? a.step.kind : a.type));
for (const l of t.rules.view(t.history, 0).log) console.log(l.revision, l.text);
