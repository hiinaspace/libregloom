// The board of a play-engine table as tiles with terrain, doors and coins. Pure and free of the
// reducer, so that the reducer's own helpers (src/engine/hero-turn.ts) can read it.
import { hexKey } from '../hex';
import type { Content } from '../play/content';
import type { PlayState } from '../play/rules';
import type { Tile } from './fixture';

/** The board as tiles with terrain, doors and coins, for rule helpers and for saving. */
export function boardTiles(content: Content, s: PlayState): Tile[] {
  const tiles = new Map<string, Tile>();
  for (const room of content.scenario.rooms) for (const h of room.tiles) if (!tiles.has(hexKey(h))) tiles.set(hexKey(h), { q: h.q, r: h.r, room: room.id });
  // Fixture tiles keep their own room (a door belongs to the room it was drawn in).
  for (const t of content.fixture?.tiles ?? []) { const x = tiles.get(hexKey(t)); if (x) x.room = t.room; }
  for (const p of s.props) {
    if (p.gone) continue;
    // Obstacles can span several hexes (`hexes`); every other prop sits on its own.
    if (p.kind === 'obstacle') for (const h of p.hexes?.length ? p.hexes : [p.hex]) { const o = tiles.get(hexKey(h)); if (o) o.terrain = 'obstacle'; }
    const t = tiles.get(hexKey(p.hex));
    if (!t) continue;
    if (p.kind === 'trap') t.terrain = 'trap';
    else if (p.kind === 'hazard') t.terrain = 'hazardous';
    else if (p.kind === 'difficult') t.terrain = 'difficult';
    else if (p.kind === 'door') t.door = p.open ? 'open' : 'closed';
    else if (p.kind === 'loot') t.loot = (t.loot ?? 0) + (p.value ?? 1);
  }
  return [...tiles.values()];
}
