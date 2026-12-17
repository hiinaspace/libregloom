// What a card effect comes to on the board right now: who is healed, who is pushed and along which
// path, where a summon lands. The driver works this out and the table applies it, so the reducer
// only checks what it is given. Where the rules give the players a tie, the outcome is a pick.
//
// Rules followed (Gloomhaven rulebook "Monster Turns"; Frosthaven p. 41-43; GH2E/FH FAQ 5.1 and 5.8):
//  - a heal goes to the ally in range missing the most hit points;
//  - a positive condition goes to the closest ally that lacks it, then by initiative;
//  - a push or pull moves the target the greatest distance a legal path allows (FAQ 5.8: the path
//    must be chosen to move the target the maximum amount, which differs from first edition), and
//    only the target needs line of sight (FAQ 5.1: not every hex it is pushed into);
//  - a summon goes to an empty hex next to the summoner, as close to an enemy as possible.
import { hexKey, type Hex } from '../hex';
import type { Content } from '../play/content';
import type { Figure, PlayState } from '../play/rules';
import type { Direct, Extra, Outcome, PendingOption } from '../play/monster-state';
import { Grid } from './ai-grid';
import { Sight } from './ai-sight';
import { forced, boardOf, distance, neighbors, tileMap } from './geometry';
import { monsterRules, sceneFromBoard } from './monster-ai';
import type { AiRuleSetId } from './fixture';

const nameOf = (f: Figure) => (f.kind === 'monster' ? `${f.elite ? 'Elite ' : ''}${f.name}` : f.name);
const byId = (a: Figure, b: Figure) => a.id.localeCompare(b.id, undefined, { numeric: true });

/** Whom and what an effect reaches on this table. */
export function planExtra(content: Content, rules: AiRuleSetId, s: PlayState, actorId: string, e: Extra): Outcome {
  const actor = s.figures.find(f => f.id === actorId);
  if (!actor?.alive) return { do: 'skip', why: 'the figure is gone' };
  const shown = (f: Figure) => f.alive && ((f.kind !== 'monster' && f.kind !== 'objective') || s.revealed.includes(f.room));
  const live = s.figures.filter(shown);
  const allies = live.filter(f => f.kind === 'monster').sort(byId);
  const foes = live.filter(f => f.kind === 'hero' || f.kind === 'summon' || (f.kind === 'objective' && f.ally)).sort(byId);
  const board = boardOf(content, s);
  const grid = new Grid(sceneFromBoard(board, actorId));
  const sight = new Sight(grid, monsterRules[rules].vertexSight);
  const sees = (f: Figure) => { const [a, b] = [grid.at(actor.hex), grid.at(f.hex)]; return a >= 0 && b >= 0 && (a === b || sight.los(a, b)); };
  const reach = (f: Figure, range: number) => distance(actor.hex, f.hex) <= range && sees(f);
  const initiativeOf = (f: Figure) => board.figures.find(x => x.id === f.id)?.initiative ?? 99;
  const pickFrom = (what: string, tied: Figure[], then: (f: Figure) => Direct, label: (f: Figure) => string): Outcome => tied.length === 1
    ? then(tied[0])
    : { do: 'pick', what, options: tied.map(f => ({ value: f.id, label: label(f), ids: [f.id], hex: f.hex, then: then(f) })) };

  switch (e.kind) {
    case 'heal': {
      const pool = [...(e.self ? [actor] : []), ...allies.filter(f => f.id !== actor.id)].filter(f => reach(f, e.range) && f.hp < f.maxHp);
      if (!pool.length) return { do: 'skip', why: 'no ally in range is hurt' };
      if (e.all) return { do: 'heal', amount: e.amount, targets: pool.map(f => f.id) };
      const most = Math.max(...pool.map(f => f.maxHp - f.hp));
      const tied = pool.filter(f => f.maxHp - f.hp === most);
      return pickFrom('the ally to heal', tied, f => ({ do: 'heal', amount: e.amount, targets: [f.id] }), f => `${nameOf(f)} (missing ${most})`);
    }
    case 'condition': {
      if (e.who === 'self') return { do: 'condition', condition: e.condition, targets: [actor.id] };
      if (e.who === 'enemies') {
        const hit = foes.filter(f => reach(f, e.range));
        return hit.length ? { do: 'condition', condition: e.condition, targets: hit.map(f => f.id) } : { do: 'skip', why: 'no enemy in range' };
      }
      const lacks = (f: Figure) => !f.conditions.includes(e.condition as never);
      const pool = [...(e.self ? [actor] : []), ...allies.filter(f => f.id !== actor.id)].filter(f => reach(f, e.range) && lacks(f));
      if (!pool.length) return { do: 'skip', why: 'every ally in range has it' };
      if (e.all) return { do: 'condition', condition: e.condition, targets: pool.map(f => f.id) };
      const close = Math.min(...pool.map(f => distance(actor.hex, f.hex)));
      let tied = pool.filter(f => distance(actor.hex, f.hex) === close);
      const first = Math.min(...tied.map(initiativeOf));
      tied = tied.filter(f => initiativeOf(f) === first);
      return pickFrom('the ally to affect', tied, f => ({ do: 'condition', condition: e.condition, targets: [f.id] }), f => `${nameOf(f)} (${close} away)`);
    }
    case 'defence': {
      const pool = [...(e.self ? [actor] : []), ...allies.filter(f => f.id !== actor.id)].filter(f => reach(f, e.range));
      return pool.length ? { do: 'defence', shield: e.shield, retaliate: e.retaliate, targets: pool.map(f => f.id) } : { do: 'skip', why: 'no ally in range' };
    }
    case 'force': {
      const target = e.target ? foes.find(f => f.id === e.target) : foes.filter(f => reach(f, e.range ?? 1) && !(e.done ?? []).includes(f.id))[0];
      if (!target) return { do: 'skip', why: e.target ? 'the target is gone' : 'no enemy left in reach' };
      const ends = forced(board, target.id, actor.hex, e.amount, e.how);
      const best = Math.max(0, ...[...ends.values()].map(r => r.cost));
      const longest = [...ends.values()].filter(r => r.cost === best && best > 0);
      if (!longest.length) return { do: 'skip', why: `${nameOf(target)} cannot be ${e.how === 'push' ? 'pushed' : 'pulled'}` };
      const goes = (path: Hex[]): Direct => ({ do: 'force', how: e.how, amount: e.amount, target: target.id, path });
      longest.sort((a, b) => hexKey(a.path.at(-1)!).localeCompare(hexKey(b.path.at(-1)!)));
      if (longest.length === 1) return goes(longest[0].path);
      return {
        do: 'pick', what: `where ${nameOf(target)} ends its ${e.how}`,
        options: longest.map(r => { const end = r.path.at(-1)!; return { value: hexKey(end), label: `(${end.q}, ${end.r})${r.notes.length ? `, ${r.notes.join(', ')}` : ''}`, hex: end, ids: [], then: goes(r.path) }; }),
      };
    }
    case 'summon': {
      const tiles = tileMap(board);
      const open = neighbors.map(d => ({ q: actor.hex.q + d.q, r: actor.hex.r + d.r })).filter(h => {
        const t = tiles.get(hexKey(h));
        // "Empty" means no overlay tile and no figure (GH2E/FH FAQ 5.1): traps, hazards, difficult terrain and obstacles do not count.
        return t && (board.revealed.includes(t.room) || t.door === 'open') && !t.terrain && t.door !== 'closed' && !live.some(f => hexKey(f.hex) === hexKey(h))
          && !s.props.some(p => !p.gone && p.kind === 'obstacle' && p.hexes.some(x => hexKey(x) === hexKey(h)));
      });
      if (!open.length) return { do: 'skip', why: 'no empty hex next to it' };
      const near = (h: Hex) => (foes.length ? Math.min(...foes.map(f => distance(h, f.hex))) : 0);
      const best = Math.min(...open.map(near));
      const tied = open.filter(h => near(h) === best).sort((a, b) => hexKey(a).localeCompare(hexKey(b)));
      const then = (hex: Hex): Direct => ({ do: 'summon', classId: e.classId, elite: e.elite, hex });
      if (tied.length === 1) return then(tied[0]);
      const options: (PendingOption & { then: Direct })[] = tied.map(h => ({ value: hexKey(h), label: `(${h.q}, ${h.r}), ${best} from an enemy`, hex: h, then: then(h) }));
      return { do: 'pick', what: 'where it is summoned', options };
    }
  }
}
