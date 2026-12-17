// Area patterns as cards print them: "0,0,G|1,1,R" cells with an attacker (G) and hit (R) hexes.
import type { Hex } from '../hex';

/**
 * An area pattern from a card. Digital writes `x,y,G|x,y,R` on a doubled grid (G: the attacker, R: a hex hit);
 * Secretariat writes `(x,y,active)|(x,y,target)` on odd-row offsets. Patterns turn and flip freely in the
 * solver, so only the shape matters; ranged patterns have no attacker hex.
 */
export function parseArea(value: unknown, enhance = false): { hexes: Hex[]; melee: boolean } | null {
  const cells = String(value).split('|').map(x => x.trim()).filter(Boolean).map(x => {
    const m = x.match(/^\(?\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*([A-Za-z]+)\s*\)?$/);
    if (!m) return null;
    const [x1, y1] = [Number(m[1]), Number(m[2])];
    const p = x.startsWith('(') ? { q: x1 - (y1 - (y1 & 1)) / 2, r: y1 } : { q: (x1 - y1) / 2, r: y1 };
    return { ...p, t: m[3].toLowerCase() };
  });
  if (!cells.length || cells.some(c => !c || !Number.isInteger(c.q))) return null;
  const pts = cells as { q: number; r: number; t: string }[];
  const active = pts.filter(p => p.t === 'g' || p.t === 'active');
  const hit = pts.filter(p => p.t === 'r' || p.t === 'target');
  // Enhancement spots (E, enhance) are marked on a character's pattern; they are no part of the area.
  const spots = enhance ? pts.filter(p => p.t === 'e' || p.t === 'enhance') : [];
  if (active.length > 1 || !hit.length || active.length + hit.length + spots.length !== pts.length) return null;
  const origin = active[0] ?? hit[0];
  return { hexes: hit.map(p => ({ q: p.q - origin.q, r: p.r - origin.r })), melee: active.length === 1 };
}
