// Bundled fixtures by name, without the browser: zoo/<id> for the rules zoo and
// salt-vault for the original encounter. Saved fixtures (local/<name>) live in
// the browser and are resolved by src/debug/zoo.ts.
import deck from './deck.json' with { type: 'json' };
import { zooFixtures } from './fixtures';
import { saltVault } from '../pack';
import { hexToOffset, type Card, type Fixture } from '../../engine/fixture';

export const zooDeck = deck.cards as Card[];
export { zooFixtures };

/** The Salt Vault's cards: Strike on top (range 3), Stride on the bottom. */
export const saltVaultCards: Card[] = saltVault.cards.map(c => ({
  id: `salt-${c.id}`, name: c.name, initiative: c.initiative,
  top: { text: `Strike ${c.strike}: ${c.strikeText}`, action: { attack: c.strike, range: 3 } },
  bottom: { text: `Stride ${c.stride}: ${c.strideText}`, action: { move: c.stride } },
}));

/**
 * The Salt Vault as a fixture: its room, opening positions, three heroes
 * holding the six original cards, and the two guardians. Win by defeating both.
 */
export function saltVaultFixture(): Fixture {
  const tiles = saltVault.room.tiles;
  const raw = tiles.map(hexToOffset);
  const minR = Math.min(...raw.map(([, r]) => r));
  const shiftR = minR - (minR & 1);
  const minC = Math.min(...raw.map(([c]) => c));
  // Shift in offset space by an even number of rows so the odd-row stagger is kept.
  const spot = (hex: { q: number; r: number }): [number, number] => {
    const [c, r] = hexToOffset(hex);
    return [c - minC, r - shiftR];
  };
  const shifted = tiles.map(spot);
  const height = Math.max(...shifted.map(([, r]) => r)) + 1;
  const width = Math.max(...shifted.map(([c]) => c)) + 1;
  const floor = new Set(tiles.map(t => spot(t).join(',')));
  const map = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => (floor.has(`${c},${r}`) ? '.' : '-')).join(' '));
  const [warden, adept, runner, sentinel, husk] = saltVault.room.starts.map(spot);
  const hand = { hand: saltVaultCards.map(c => c.id) };
  return {
    schema: 1, id: 'salt-vault', title: saltVault.room.title, category: 'Encounters',
    look: `${saltVault.room.objective} Three heroes each hold the six Strike and Stride cards; the guardians act at 55 and are run by the table.`,
    map, win: ['Kill all enemies'], cards: saltVaultCards,
    figures: [
      { id: 'warden', name: 'Salt Warden', kind: 'hero', seat: 0, at: warden, hp: 9, look: 'knight' },
      { id: 'adept', name: 'Lantern Adept', kind: 'hero', seat: 1, at: adept, hp: 8, look: 'mage' },
      { id: 'runner', name: 'Tide Runner', kind: 'hero', seat: 2, at: runner, hp: 8, look: 'human' },
      { id: 'sentinel', name: 'Vault Sentinel', kind: 'monster', group: 'Vault Sentinel', standee: 1, at: sentinel, hp: 5, initiative: 55, move: 1, attack: 2, look: 'orc' },
      { id: 'husk', name: 'Ash Husk', kind: 'monster', group: 'Ash Husk', standee: 1, at: husk, hp: 7, initiative: 55, move: 1, attack: 2, look: 'skeleton' },
    ],
    hands: { warden: hand, adept: hand, runner: hand },
  };
}

export const allZoo = () => [...zooFixtures, saltVaultFixture()];

/** A bundled fixture by name (zoo/<id>, <id> or salt-vault), or null. */
export function bundledFixture(name: string): Fixture | null {
  if (name === 'salt-vault') return saltVaultFixture();
  const [source, id] = name.split('/');
  if (source === 'zoo') return structuredClone(zooFixtures.find(f => f.id === id) ?? null);
  // An unqualified name is a zoo fixture's id.
  if (id === undefined) return structuredClone(zooFixtures.find(f => f.id === name) ?? null);
  return null;
}
