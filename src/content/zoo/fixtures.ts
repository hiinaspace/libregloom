// The rules zoo: small original boards, each isolating one mechanic so the
// table's presentation of it can be checked at a glance. Names, numbers and
// layouts are Libregloom's own. Maps use the token format in src/debug/fixture.ts.
import type { Fixture, FixtureFigure, Zones } from '../../engine/fixture';
import { heroFixtures } from './hero-fixtures';

type Spot = [number, number];
const rope = (at: Spot, extra: Partial<FixtureFigure> = {}): FixtureFigure =>
  ({ id: 'rope', name: 'Ropewright', kind: 'hero', seat: 0, at, hp: 9, maxHp: 10, initiative: 27, look: 'knight', ...extra });
const scribe = (at: Spot, extra: Partial<FixtureFigure> = {}): FixtureFigure =>
  ({ id: 'scribe', name: 'Ember Scribe', kind: 'hero', seat: 1, at, hp: 7, maxHp: 8, initiative: 35, look: 'mage', ...extra });
const monk = (at: Spot, extra: Partial<FixtureFigure> = {}): FixtureFigure =>
  ({ id: 'monk', name: 'Gravel Monk', kind: 'hero', seat: 2, at, hp: 11, maxHp: 12, initiative: 58, look: 'human', ...extra });
const hound = (n: number, at: Spot, extra: Partial<FixtureFigure> = {}): FixtureFigure =>
  ({ id: `hound-${n}`, name: `Gravel Hound ${n}`, kind: 'monster', group: 'Gravel Hound', standee: n, at, hp: 5, initiative: 44, look: 'orc', ...extra });
const crawler = (n: number, at: Spot, extra: Partial<FixtureFigure> = {}): FixtureFigure =>
  ({ id: `crawler-${n}`, name: `Mire Crawler ${n}`, kind: 'monster', group: 'Mire Crawler', standee: n, at, hp: 4, initiative: 62, look: 'skeleton', ...extra });
const wisp = (n: number, at: Spot, extra: Partial<FixtureFigure> = {}): FixtureFigure =>
  ({ id: `wisp-${n}`, name: `Lantern Wisp ${n}`, kind: 'monster', group: 'Lantern Wisp', standee: n, at, hp: 3, initiative: 19, flying: true, look: 'skeleton', ...extra });

const hands: Record<'rope' | 'scribe' | 'monk', Partial<Zones>> = {
  rope: { hand: ['hook-and-haul', 'shoulder-check', 'vault-the-gap', 'anchor-line', 'rope-bridge'] },
  scribe: { hand: ['cinder-fan', 'ink-bolt', 'burning-sentence', 'searing-glyph', 'smoke-script'] },
  monk: { hand: ['stone-skin', 'thorn-mantle', 'call-the-cairn', 'quiet-fist', 'grinding-step', 'rubble-rain', 'second-wind'] },
};
const open = (cols: number, rows: number) => Array.from({ length: rows }, () => Array(cols).fill('.').join(' '));

const fixtures: Fixture[] = [
  {
    schema: 1, id: 'push-into-trap', title: 'Push into a trap', category: 'Forced movement',
    look: 'Preview Shoulder Check’s push on Gravel Hound 1: every end hex is farther from the Ropewright, and one route crosses the trap. Confirming logs the push and the trap in one entry.',
    map: ['. . . . . . .', '. . . . ^ . .', '. . . . . . .', '. . # . . . .', '. . . . . . .'],
    figures: [rope([2, 2]), hound(1, [3, 2]), hound(2, [5, 4]), scribe([1, 4]), monk([0, 1])],
    hands, focus: { figure: 'rope', card: 'shoulder-check', half: 'top', tool: 'push', target: 'hound-1' },
  },
  {
    schema: 1, id: 'pull-around-obstacle', title: 'Pull around an obstacle', category: 'Forced movement',
    look: 'Hook and Haul pulls 2 from range 3. Each step must get closer, so the obstacle column bends the only routes.',
    map: ['. . . . . . .', '. . . # . . .', '. . . # . . .', '. . . . . . .', '. . . . . . .'],
    figures: [rope([1, 3]), crawler(1, [4, 2]), crawler(2, [5, 4]), scribe([0, 1]), monk([0, 4])],
    hands, focus: { figure: 'rope', card: 'hook-and-haul', half: 'top', tool: 'pull', target: 'crawler-1' },
  },
  {
    schema: 1, id: 'jump-over-obstacles', title: 'Jump over obstacles', category: 'Movement',
    look: 'Shoulder Check’s Move 3 with jump passes over the rock wall and the hound. Compare with a plain Move 3, and note the warning for landing on the trap.',
    map: ['. . . . . . .', '. # # . . . .', '. . # ^ . . .', '. # . . . . .', '. . . . . . .'],
    figures: [rope([0, 2]), hound(1, [1, 2]), hound(2, [5, 1]), scribe([0, 4]), monk([0, 0])],
    hands, focus: { figure: 'rope', card: 'shoulder-check', half: 'bottom', tool: 'jump' },
  },
  {
    schema: 1, id: 'flying-over-hazards', title: 'Flying over hazards', category: 'Movement',
    look: 'Smoke Script’s Move 3 with flying crosses the hazard field and the trap without notes. The Lantern Wisps fly too: they hover over a shadow disc and say “flying” in the inspector.',
    map: ['. . . . . . .', '. ~ ~ ~ . . .', '. ~ ^ ~ . . .', '. ~ ~ ~ . . .', '. . . . . . .'],
    figures: [scribe([0, 2]), wisp(1, [2, 2]), wisp(2, [5, 3]), rope([0, 0]), monk([0, 4])],
    hands, focus: { figure: 'scribe', card: 'smoke-script', half: 'bottom', tool: 'fly' },
  },
  {
    schema: 1, id: 'difficult-and-hazardous', title: 'Difficult and hazardous terrain', category: 'Terrain',
    look: 'Grinding Step’s Move 3 enters difficult terrain at 2 per hex. Routes over the hazardous hex and trap are listed in the preview before you confirm.',
    map: ['. . : : . . .', '. . : : . . .', '. . : : ~ ^ .', '. . . . ~ . .', '. . . . . . .'],
    figures: [monk([1, 1]), hound(1, [6, 0]), rope([0, 3]), scribe([0, 4])],
    hands, focus: { figure: 'monk', card: 'grinding-step', half: 'bottom', tool: 'move' },
  },
  {
    schema: 1, id: 'aoe-wedge', title: 'Melee area wedge', category: 'Area and targeting',
    look: 'Cinder Fan covers three hexes in front of the Scribe. Rotate it with R or the turn buttons: enemies inside turn coral, the Gravel Monk inside stays untargeted.',
    map: ['. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .'],
    figures: [scribe([2, 2]), hound(1, [3, 2]), hound(2, [3, 1]), monk([4, 2]), hound(3, [5, 3]), rope([0, 4])],
    hands, focus: { figure: 'scribe', card: 'cinder-fan', half: 'top', tool: 'aoe' },
  },
  {
    schema: 1, id: 'aoe-ranged-burst', title: 'Ranged burst', category: 'Area and targeting',
    look: 'Rubble Rain’s seven-hex burst is anchored on a hex within range 2 and in sight. Earth is strong, so the preview offers to consume it.',
    map: ['. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .', '. . . . . . .'],
    figures: [monk([1, 2]), crawler(1, [4, 2]), crawler(2, [3, 3]), crawler(3, [3, 1]), rope([2, 1]), crawler(4, [6, 4]), scribe([0, 4])],
    elements: { earth: 'strong' }, hands, focus: { figure: 'monk', card: 'rubble-rain', half: 'top', tool: 'aoe', anchor: [3, 2] },
  },
  {
    schema: 1, id: 'range-and-targets', title: 'Range and multiple targets', category: 'Area and targeting',
    look: 'Rope Bridge hits two targets within range 2. One hound is out of range and one is behind the wall; only the two legal ones can be picked.',
    map: ['. . . . . . .', '. . . - . . .', '. . . - . . .', '. . . . . . .', '. . . . . . .'],
    figures: [rope([1, 2]), hound(1, [2, 2]), hound(2, [2, 3]), hound(3, [5, 3]), hound(4, [4, 1]), scribe([0, 4]), monk([0, 0])],
    hands, focus: { figure: 'rope', card: 'rope-bridge', half: 'top', tool: 'attack' },
  },
  {
    schema: 1, id: 'line-of-sight', title: 'Line of sight around walls', category: 'Area and targeting',
    look: 'Measure from the Ember Scribe: each hex reports range and a green or red sight line. Walls block sight; the rock obstacle does not.',
    map: ['. . . . . . . .', '. . . - - . . .', '. . . # . . . .', '. . . . - . . .', '. . . . - . . .'],
    figures: [scribe([0, 2]), wisp(1, [5, 0]), crawler(1, [2, 3]), crawler(2, [6, 2]), hound(1, [6, 4]), rope([0, 4]), monk([0, 0])],
    hands, focus: { figure: 'scribe', tool: 'measure', target: 'crawler-2' },
  },
  {
    schema: 1, id: 'conditions-gallery', title: 'Every condition', category: 'Conditions',
    look: 'Each figure carries one condition, and the Gravel Monk carries four. Every chip should be readable at the default zoom and match the inspector.',
    map: open(8, 5),
    figures: [
      rope([1, 1], { conditions: ['strengthen'] }), scribe([3, 1], { conditions: ['invisible'] }),
      monk([5, 1], { conditions: ['poison', 'wound', 'muddle', 'strengthen'] }),
      hound(1, [1, 3], { conditions: ['poison'] }), hound(2, [3, 3], { conditions: ['wound'] }),
      hound(3, [5, 3], { conditions: ['immobilize'] }), crawler(1, [2, 4], { conditions: ['disarm'] }),
      crawler(2, [4, 4], { conditions: ['stun'] }), crawler(3, [6, 4], { conditions: ['muddle'] }),
    ],
    hands, focus: { figure: 'monk' },
  },
  {
    schema: 1, id: 'poison-and-wound', title: 'Poison and wound', category: 'Conditions',
    look: 'Attack the poisoned, wounded hound: the log adds +1 for poison. Start its turn: wound deals 1. Heal the poisoned Monk: poison clears and no HP returns.',
    map: open(7, 4),
    figures: [rope([2, 1]), hound(1, [3, 1], { conditions: ['poison', 'wound'] }), monk([2, 2], { hp: 6, conditions: ['poison'] }), scribe([0, 3])],
    hands, focus: { figure: 'rope', card: 'shoulder-check', half: 'top', tool: 'attack', target: 'hound-1' },
  },
  {
    schema: 1, id: 'stun-disarm-immobilize', title: 'Stun, disarm and immobilize', category: 'Conditions',
    look: 'The immobilized crawler has no move destinations. In GM mode, attacking with the stunned or disarmed hound is refused with the rule that stops it.',
    map: open(7, 4),
    figures: [monk([2, 1]), hound(1, [3, 1], { conditions: ['stun'] }), hound(2, [2, 2], { conditions: ['disarm'] }), crawler(1, [5, 2], { conditions: ['immobilize'] }), rope([0, 3]), scribe([0, 0])],
    hands, focus: { figure: 'crawler-1', tool: 'move' },
  },
  {
    schema: 1, id: 'invisible-muddle-strengthen', title: 'Invisible, muddle and strengthen', category: 'Conditions',
    look: 'Monsters cannot target the invisible Scribe. The strengthened Ropewright attacks with advantage and the muddled hound with disadvantage; the log says which.',
    map: open(7, 4),
    figures: [scribe([2, 1], { conditions: ['invisible'] }), hound(1, [3, 1], { conditions: ['muddle'] }), rope([3, 2], { conditions: ['strengthen'] }), hound(2, [4, 2]), monk([0, 3])],
    hands, focus: { figure: 'rope', card: 'shoulder-check', half: 'top', tool: 'attack', target: 'hound-2' },
  },
  {
    schema: 1, id: 'shield-and-retaliate', title: 'Shield and retaliate', category: 'Defence',
    look: 'The elite hound has shield 2 and retaliate 2. Attack it from adjacent: the log subtracts the shield and the retaliation hits back. Anchor Line gives the Ropewright retaliate 1.',
    map: open(7, 4),
    figures: [rope([2, 1], { retaliate: 1 }), hound(1, [3, 1], { elite: true, hp: 8, shield: 2, retaliate: 2 }), hound(2, [5, 2], { shield: 1 }), monk([1, 2], { shield: 2 }), scribe([0, 3])],
    hands: { ...hands, rope: { hand: ['hook-and-haul', 'shoulder-check', 'vault-the-gap', 'rope-bridge'], active: [{ card: 'anchor-line', half: 'top', uses: 2 }] } },
    focus: { figure: 'rope', card: 'shoulder-check', half: 'top', tool: 'attack', target: 'hound-1' },
  },
  {
    schema: 1, id: 'elements', title: 'Infuse and consume elements', category: 'Elements',
    look: 'Fire and light are strong, ice is waning. Ink Bolt offers to consume fire; End round makes strong elements wane and waning ones inert.',
    map: open(7, 4),
    figures: [scribe([1, 1]), hound(1, [4, 1]), rope([1, 2]), monk([0, 3])],
    elements: { fire: 'strong', light: 'strong', ice: 'waning' },
    hands, focus: { figure: 'scribe', card: 'ink-bolt', half: 'top', tool: 'attack', target: 'hound-1' },
  },
  {
    schema: 1, id: 'summons', title: 'Summons', category: 'Summons',
    look: 'The Cairn Sprite belongs to the Gravel Monk: it wears the Monk’s colour, acts just before the Monk on the track, and Call the Cairn stays active while it lives.',
    map: open(7, 4),
    figures: [monk([2, 1]), { id: 'cairn-1', name: 'Cairn Sprite', kind: 'summon', owner: 'monk', at: [3, 1], hp: 4, look: 'skeleton' }, hound(1, [5, 1]), rope([1, 3]), scribe([0, 0])],
    hands: { ...hands, monk: { hand: ['stone-skin', 'thorn-mantle', 'quiet-fist', 'grinding-step', 'rubble-rain', 'second-wind'], active: [{ card: 'call-the-cairn', half: 'top' }] } },
    focus: { figure: 'cairn-1' },
  },
  {
    schema: 1, id: 'door-and-reveal', title: 'Door and room reveal', category: 'Exploration',
    look: 'Room B is hidden behind the door. Step the Ropewright onto the door, or use Open door: the room and its two crawlers appear, and the log names them.',
    map: ['A. A. A. A. - B. B. B.', 'A. A. A. A. A| B. B. B.', 'A. A. A. A. - B. B. B.', 'A. A. A. A. - B. B. B.'],
    hidden: ['B'],
    figures: [rope([3, 1]), crawler(1, [6, 0]), crawler(2, [6, 2]), scribe([1, 2]), monk([0, 0])],
    hands, focus: { figure: 'rope', card: 'hook-and-haul', half: 'bottom', tool: 'move' },
  },
  {
    schema: 1, id: 'loot', title: 'Loot', category: 'Exploration',
    look: 'Coins sit on four hexes. Move onto one and use Loot here; the coin leaves the board and the hero’s purse shows the total.',
    map: ['. . . $ . . .', '. $ . . . . .', '. . . . $ . .', '. . $ . . . .'],
    figures: [rope([1, 2]), scribe([0, 0]), monk([5, 3])],
    hands, focus: { figure: 'rope', card: 'rope-bridge', half: 'bottom', tool: 'move' },
  },
  {
    schema: 1, id: 'persistent-and-lost', title: 'Persistent and lost cards', category: 'Cards',
    look: 'Anchor Line has one use left and Searing Glyph three. Spend the last use: the card leaves the active area for the discard or lost pile its half names.',
    map: open(7, 4),
    figures: [rope([2, 1], { retaliate: 1 }), scribe([3, 2]), hound(1, [4, 1]), monk([0, 3])],
    hands: {
      ...hands,
      rope: { hand: ['hook-and-haul', 'shoulder-check'], active: [{ card: 'anchor-line', half: 'top', uses: 1 }], discard: ['vault-the-gap'], lost: ['rope-bridge'] },
      scribe: { hand: ['cinder-fan', 'ink-bolt', 'smoke-script'], active: [{ card: 'searing-glyph', half: 'top', uses: 3 }], lost: ['burning-sentence'] },
    },
    focus: { figure: 'rope' },
  },
  {
    schema: 1, id: 'long-rest', title: 'Long rest', category: 'Cards',
    look: 'The Monk has one card in hand and four discarded. Long rest asks which discard to lose, returns the rest to hand and heals 2.',
    map: open(7, 4),
    figures: [monk([2, 1], { hp: 7 }), rope([4, 2]), scribe([0, 3]), hound(1, [6, 0])],
    hands: { ...hands, monk: { hand: ['second-wind'], discard: ['stone-skin', 'thorn-mantle', 'quiet-fist', 'grinding-step'], lost: ['call-the-cairn', 'rubble-rain'] } },
    focus: { figure: 'monk' },
  },
  {
    schema: 1, id: 'exhaustion', title: 'Exhaustion', category: 'Cards',
    look: 'The Ember Scribe has one card in hand and one discarded, so it can neither play two cards nor rest and shows as exhausted. The Ropewright is at 1 HP.',
    map: open(7, 4),
    figures: [scribe([2, 1]), rope([3, 2], { hp: 1 }), hound(1, [4, 2]), monk([0, 3])],
    hands: { ...hands, scribe: { hand: ['ink-bolt'], discard: ['cinder-fan'], lost: ['burning-sentence', 'searing-glyph', 'smoke-script'] } },
    focus: { figure: 'scribe' },
  },
  {
    schema: 1, id: 'initiative-ties', title: 'Initiative ties', category: 'Turn order',
    look: 'Two characters tie at 27, the Monk ties a monster group at 33, and two monster groups tie at 50. The track marks each tie and how it breaks.',
    map: open(8, 4),
    figures: [rope([1, 1], { initiative: 27 }), scribe([2, 2], { initiative: 27 }), monk([1, 3], { initiative: 33 }),
      hound(1, [5, 1], { initiative: 33 }), hound(2, [6, 2], { initiative: 33 }), crawler(1, [5, 3], { initiative: 50 }), wisp(1, [7, 0], { initiative: 50 })],
    hands, focus: {},
  },
  {
    schema: 1, id: 'elites', title: 'Elites and standees', category: 'Monsters',
    look: 'Gravel Hounds 2 and 4 are elite: gold rings, listed first in their group. Toggle elite in the inspector and the ring and order follow.',
    map: open(8, 4),
    figures: [hound(1, [4, 1]), hound(2, [5, 1], { elite: true, hp: 8 }), hound(3, [5, 2]), hound(4, [6, 2], { elite: true, hp: 8 }),
      crawler(1, [6, 0]), rope([1, 1]), scribe([1, 2]), monk([0, 3])],
    hands, focus: { figure: 'hound-2' },
  },
];

/** A dense board at the P90 size measured in docs/campaign-packs.md: 6 rooms, about 200 hexes, 28 monsters. */
function denseBoard(): Fixture {
  const cols = 24;
  const rows = 9;
  const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill('-'));
  const letters = 'ABCDEF';
  let count = 0;
  // Two bands of three rooms; each room is 8 columns wide with gaps for walls.
  for (let room = 0; room < 6; room++) {
    const band = Math.floor(room / 3);
    const left = (room % 3) * 8;
    for (let r = band * 5; r < band * 5 + 4; r++) {
      for (let c = left; c < left + 8 && count < 204; c++) {
        const edge = c === left + 7 && r % 2 === 1;
        if (edge && room % 3 !== 2) continue;
        grid[r][c] = letters[room] + '.';
        count++;
      }
    }
  }
  for (let c = 0; c < cols && count < 204; c++) if (grid[4][c] === '-' && c % 3 !== 2) { grid[4][c] = 'A.'; count++; }
  const tiles: Spot[] = [];
  grid.forEach((row, r) => row.forEach((token, c) => { if (token !== '-') tiles.push([c, r]); }));
  const obstacles = [[3, 1], [11, 2], [19, 1], [4, 6], [12, 7], [20, 6]];
  for (const [c, r] of obstacles) grid[r][c] = grid[r][c][0] + '#';
  grid[2][8] = 'B~';
  grid[6][14] = 'E^';
  const taken = new Set(obstacles.map(([c, r]) => `${c},${r}`).concat(['8,2', '14,6']));
  const free = tiles.filter(([c, r]) => !taken.has(`${c},${r}`));
  const groups = ['Gravel Hound', 'Mire Crawler', 'Lantern Wisp', 'Salt Ghoul', 'Brine Archer'];
  const figures: FixtureFigure[] = [rope(free[0]), scribe(free[1]), monk(free[9])];
  const spaced = free.filter((_, i) => i > 12 && i % 6 === 0).slice(0, 28);
  spaced.forEach((at, i) => {
    const group = groups[i % groups.length];
    const standee = Math.floor(i / groups.length) + 1;
    figures.push({
      id: `${group.toLowerCase().replace(/ /g, '-')}-${standee}`, name: `${group} ${standee}`, kind: 'monster', group, standee, at,
      hp: 4 + (i % 4), elite: i % 7 === 3, initiative: 20 + (i % groups.length) * 11,
      conditions: i % 9 === 4 ? ['poison'] : i % 11 === 6 ? ['immobilize', 'wound'] : [],
      look: i % 2 ? 'skeleton' : 'orc', flying: group === 'Lantern Wisp',
    });
  });
  return {
    schema: 1, id: 'dense-p90', title: 'Dense board at P90 scale', category: 'Scale',
    look: 'Six rooms, 200 hexes and 28 monsters at once. Labels must not pile into an unreadable heap, and the initiative track has to fit.',
    map: grid.map(row => row.join(' ')), figures, hands,
    elements: { fire: 'strong', dark: 'waning' }, objectives: [{ id: 'clear', label: 'Clear the halls', progress: 3, target: 28 }],
    focus: {},
  };
}

/** Monster turns the engine runs: a round it plays through, and a tie it must hand to the players. */
const monsterTurns: Fixture[] = [
  {
    schema: 1, id: 'monster-round', title: 'A monster round', category: 'Monster turns',
    look: 'Two hounds close in on the party: the elite acts first, walks the route (a trap lies in the middle) and attacks with a modifier draw. Choose cards, end each hero turn, and watch the log.',
    map: ['. . . . . . . .', '. . . . . . . .', '. . . ^ . . . .', '. . . . . . . .', '. . . . . . . .', '. . . . . . . .'],
    figures: [rope([6, 3]), scribe([6, 1]), monk([6, 5]),
      hound(1, [0, 2], { move: 3, attack: 2, elite: true, hp: 7, initiative: 95 }), hound(2, [1, 4], { move: 3, attack: 2, initiative: 95 })],
    hands,
  },
  {
    schema: 1, id: 'monster-tie', title: 'A monster turn that ties', category: 'Monster turns',
    look: 'Two hexes sit between the hound and the Ropewright, so where it moves is the table’s choice. Click a gold hex or a button; any seat may choose, and the turn carries on.',
    map: ['. . . . .', '. . . . .', '. . . . .'],
    figures: [rope([1, 2]), scribe([4, 2]), hound(1, [1, 0], { move: 1, attack: 2, initiative: 95 })],
    hands,
  },
];


const blank = (cols: number, rows: number) => Array.from({ length: rows }, () => Array(cols).fill('.').join(' '));
/** A monster turn on a card written in the imports' own keys; the first group listed acts first. */
const cardTurn = (id: string, title: string, look: string, map: string[], figures: FixtureFigure[], card: NonNullable<Fixture['ai']>['card'], extra: Partial<Fixture> = {}): Fixture => ({
  schema: 1, id, title, category: 'Monster abilities', look, map, figures, hands, ai: { figure: figures.find(f => f.kind === 'monster')!.id, action: {}, card }, ...extra,
});
/** Monster ability cards beyond move and attack: area attacks, push and pull, ally heals and conditions, summons, elements. */
const monsterAbilities: Fixture[] = [
  cardTurn('monster-area', 'A monster area attack', 'The hound steps in and strikes a wedge of three hexes: the Ropewright and the Ember Scribe both stand in it, so each takes its own attack, with its own modifier draw. End a hero turn to watch it.',
    blank(8, 5), [rope([4, 2]), scribe([4, 3]), monk([7, 4]), hound(1, [1, 2], { move: 3, attack: 2, hp: 7, initiative: 5 })],
    { Abilities: { Move1: { Move: 3 }, Attack1: { Attack: 2, Range: 0, AreaEffect: '0,0,G|1,1,R|2,0,R|1,-1,R' } } }),
  cardTurn('monster-push-pull', 'A monster pushes and pulls', 'The hound shoves the Ropewright two hexes, as far as a legal path allows; where two paths are equally long the table picks where the push ends. The pull on the same card finishes after the push.',
    blank(8, 5), [rope([3, 2]), monk([6, 0]), hound(1, [2, 2], { move: 0, attack: 1, hp: 7, initiative: 5 })],
    { Abilities: { Attack1: { Attack: 1, Range: 0, Target: 1, Push: 2 }, Pull1: { Pull: 1, Range: 3, Target: -1, Filter: ['Enemy'] } } }),
  cardTurn('monster-ally-help', 'A monster heals and strengthens an ally', 'The crawler heals the hound, the ally missing the most hit points, then Strengthens an ally two hexes away; the hound and the wisp are equally near, so the one that acts first (the wisp) gets it. A true tie is the table’s choice.',
    blank(8, 4), [crawler(1, [1, 2], { hp: 4, initiative: 5 }), rope([7, 1]), hound(1, [2, 1], { hp: 2, maxHp: 5, initiative: 70 }), wisp(1, [3, 2], { hp: 2, maxHp: 3, initiative: 19 })],
    { Abilities: { Heal1: { Heal: 3, Range: 4, Target: 1, Filter: ['Ally'] }, Buff1: { Strengthen: true, Range: 4, Target: 1, Filter: ['Ally'] }, Attack1: { Attack: 1, Range: 0, Target: 1 } } }),
  cardTurn('monster-summon', 'A monster summons', 'The wisp calls a hound into an empty hex beside it, as close to the party as it can be. Several hexes equally near mean the table picks one. The summoned hound waits for the next round.',
    blank(8, 5), [wisp(1, [1, 2], { hp: 4, initiative: 5 }), rope([7, 2]), hound(1, [0, 4], { hp: 5, initiative: 80 })],
    { Abilities: { Summon1: { Summon: 'gravel-hound', Target: 1, TargetIsBase: true } } }),
  cardTurn('monster-elements', 'A monster consumes an element', 'Fire is strong, so the hounds consume it once between them and every hound hits harder this turn; the second hound needs none of its own. Without the element the same card is a plain attack.',
    blank(9, 3), [hound(1, [3, 1], { hp: 5, initiative: 5 }), rope([4, 1], { hp: 10 }), hound(2, [5, 1], { hp: 5, initiative: 5 })],
    { Abilities: { Attack1: { Attack: 2, Range: 0, Target: 1 } }, Consumes: { C1: { Elements: ['fire'], Abilities: { A: { Attack: 2, Add: true } } } } }, { elements: { fire: 'strong' } }),
];

export const zooFixtures: Fixture[] = [...fixtures, ...monsterTurns, ...monsterAbilities, ...heroFixtures, denseBoard()];
