// Loads a fixture (src/engine/fixture.ts) into the play engine: the map becomes
// rooms, doors and terrain props; characters, monsters and summons become
// figures with the fixture's HP, conditions and positions; hands become card
// zones. The result is ordinary Content, so the same reducer, journal, game log
// and rollback run fixture tables, imported scenarios and the Salt Vault.
// No DOM, three.js or network access.
import { hexKey, type Hex } from '../hex';
import type { ImportedCard, ImportedClass, ImportedMonsterClass, ImportedProp, ImportedScenario } from '../import/digital';
import type { HalfEffect, ImportedSummon } from '../import/ghs';
import type { Content, MonsterCard } from '../play/content';
import { BASE_DECK, createRules, shuffle, type Condition, type Element, type Figure, type Hero, type Journal, type PlayState } from '../play/rules';
import { previewFocus } from './geometry';
import { hexToOffset, offsetToHex, validateFixture, writeMap, type Card, type CardHalfSpec, type Fixture, type FixtureFigure, type Tile } from './fixture';

const near: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];
const elementLevel = { inert: 0, waning: 1, strong: 2 } as const;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'monster';
/** A monster's group: its `group`, or its name without the standee number. */
export const groupOf = (f: FixtureFigure) => slug(f.group ?? f.name.replace(/\s*\d+$/, ''));

function effects(spec: CardHalfSpec): HalfEffect[] {
  const a = spec.action ?? {};
  const out: HalfEffect[] = [];
  const consume = a.consume?.length;
  if (a.attack !== undefined) {
    out.push({ type: 'attack', value: a.attack, range: a.range ?? 0, target: a.targets ?? 1, pierce: a.pierce ?? 0,
      conditions: consume ? [] : [...(a.conditions ?? [])], push: a.push ?? 0, pull: a.pull ?? 0, area: Boolean(a.aoe), all: false });
  }
  if (a.move !== undefined) out.push({ type: 'move', value: a.move, jump: Boolean(a.jump), teleport: false });
  if (a.shield) out.push({ type: 'shield', value: a.shield, self: true, range: 0 });
  if (a.retaliate) out.push({ type: 'retaliate', value: a.retaliate, self: true, range: 0 });
  if (a.heal) out.push({ type: 'heal', value: a.heal, self: true, range: 0 });
  if (a.loot) out.push({ type: 'loot', value: a.loot });
  if (consume) out.push({ type: 'consume', elements: [...a.consume!], bonus: { conditions: [...(a.conditions ?? [])] }, effects: [] });
  return out;
}

function importedCard(card: Card, id: number): ImportedCard {
  const half = (h: CardHalfSpec) => ({
    rows: [h.text], abilities: h.action ?? null, xp: h.action?.xp ?? 0, lost: Boolean(h.lost),
    ...(h.persistent ? { active: 'Persistent' as const } : {}), ...(h.action?.infuse?.length ? { infuse: [...h.action.infuse] } : {}),
    effects: effects(h),
  });
  return { id, key: card.id, name: card.name, classId: '', level: 1, initiative: card.initiative, top: half(card.top), bottom: half(card.bottom) };
}

/**
 * Builds play-engine Content from a fixture and the zoo deck. Card ids are
 * numbered in deck order, then the fixture's own cards.
 */
export function fixtureContent(fixture: Fixture, deck: Card[]): Content {
  const { tiles: allTiles } = validateFixture(fixture, deck);
  const tiles = allTiles.filter(t => t.terrain !== 'wall');
  const allCards = [...deck, ...(fixture.cards ?? []).filter(c => !deck.some(d => d.id === c.id))];
  const cardId = new Map(allCards.map((c, i) => [c.id, i + 1]));
  const cards = new Map(allCards.map((c, i) => [i + 1, importedCard(c, i + 1)]));
  // Wall hexes and icy terrain exist for the monster AI; the play table has no such terrain, so a wall hex is no floor and ice is plain floor.
  const byKey = new Map(tiles.map(t => [hexKey(t), t]));
  const hidden = fixture.hidden ?? [];

  // Rooms: a door hex belongs to its own room and to every room beside it, so opening it reveals them.
  const roomIds = [...new Set(tiles.map(t => t.room))].sort();
  const roomTiles = new Map(roomIds.map(r => [r, [] as Hex[]]));
  for (const t of tiles) {
    roomTiles.get(t.room)!.push({ q: t.q, r: t.r });
    if (t.door) for (const n of near) {
      const other = byKey.get(hexKey({ q: t.q + n.q, r: t.r + n.r }));
      if (other && other.room !== t.room && !roomTiles.get(other.room)!.some(h => hexKey(h) === hexKey(t))) roomTiles.get(other.room)!.push({ q: t.q, r: t.r });
    }
  }
  const everyone: ImportedProp['byPartySize'] = ['normal', 'normal', 'normal', 'normal'];
  const prop = (kind: string, t: Tile): ImportedProp => ({ kind, prefab: kind, hex: { q: t.q, r: t.r }, hexes: [{ q: t.q, r: t.r }], room: t.room, rotation: 0, byPartySize: everyone });
  const props: ImportedProp[] = tiles.flatMap(t => [
    ...(t.terrain === 'obstacle' ? [prop('obstacle', t)] : []), ...(t.terrain === 'trap' ? [prop('trap', t)] : []),
    ...(t.terrain === 'hazardous' ? [prop('hazard', t)] : []), ...(t.terrain === 'difficult' ? [prop('difficult', t)] : []),
    ...(t.door ? [prop('door', t)] : []), ...(t.loot ? Array.from({ length: t.loot }, () => prop('loot', t)) : []),
  ]);

  const heroes = fixture.figures.filter(f => f.kind === 'hero');
  const monsters = fixture.figures.filter(f => f.kind === 'monster');
  const groups = [...new Set(monsters.map(groupOf))];
  const monsterCards = new Map<number, MonsterCard>();
  const monsterClasses = new Map<string, ImportedMonsterClass>();
  const level = (f: FixtureFigure | undefined) => ({ Health: f?.maxHp ?? f?.hp ?? 1, Move: f?.move ?? 0, Attack: f?.attack ?? 0, Range: f?.range ?? 0, Shield: f?.shield ?? 0, Retaliate: f?.retaliate ?? 0, Flying: Boolean(f?.flying) });
  groups.forEach((g, i) => {
    const members = monsters.filter(f => groupOf(f) === g);
    const normal = members.find(f => !f.elite);
    const elite = members.find(f => f.elite);
    const id = 9000 + i;
    const card = fixture.ai?.card && members.some(f => f.id === fixture.ai!.figure) ? fixture.ai.card as MonsterCard['data'] : null;
    monsterCards.set(id, { id, file: g, initiative: members.find(f => f.initiative !== undefined)?.initiative ?? 50, shuffle: false, data: card });
    const name = members[0].group ?? members[0].name.replace(/\s*\d+$/, '');
    monsterClasses.set(g, { id: g, name, standeeLimit: 10, deck: [id], levels: Array(8).fill(level(normal ?? elite)), eliteId: `${g}-elite` });
    monsterClasses.set(`${g}-elite`, { id: `${g}-elite`, name: `${name} (elite)`, standeeLimit: 10, deck: [id], levels: Array(8).fill(level(elite ?? normal)), eliteId: null });
  });
  const classes = new Map<string, ImportedClass>(heroes.map(h => [h.id, { id: h.id, name: h.name, health: Array(9).fill(h.maxHp ?? h.hp), handSize: 10, cardIds: [] }]));
  const summons = new Map<string, ImportedSummon>();
  for (const h of heroes) for (const id of zoneCards(fixture, h.id)) {
    const card = allCards.find(c => c.id === id)!;
    for (const half of [card.top, card.bottom]) {
      const sm = half.action?.summon;
      if (sm) summons.set(`${h.id}:${slug(sm.name)}`, { id: `${h.id}:${slug(sm.name)}`, classId: h.id, name: sm.name, cardId: card.id, level: 1, health: sm.hp, attack: sm.attack ?? 0, movement: sm.move ?? 0, range: sm.range ?? 0, flying: false, notes: [] });
    }
  }

  const scenario: ImportedScenario & { trapDamage: number; layout: string } = {
    id: `fixture-${fixture.id.replace(/\//g, '-')}`, file: '', title: fixture.title,
    rooms: roomIds.map(r => ({ id: r, name: `Room ${r}`, parent: null, revealed: !hidden.includes(r), tiles: roomTiles.get(r)!, walls: [] })),
    monsters: [], props, starts: heroes.map(h => offsetToHex(...h.at)), winObjectives: fixture.win ?? [], loseObjectives: [],
    scaleToPartyLevel: false, trapDamage: fixture.trapDamage ?? 3, layout: 'fixture',
  };
  const counters = (fixture.objectives ?? []).map(o => ({ ...o }));

  function initial(seed: number): PlayState {
    const s = { rng: seed >>> 0 };
    const players = Math.max(1, Math.min(4, heroes.length));
    const roomOf = (hex: Hex) => byKey.get(hexKey(hex))?.room ?? roomIds[0];
    const state: PlayState = {
      scenarioId: scenario.id, title: fixture.title, players, level: 1, round: fixture.round ?? 1, phase: 'select', result: null,
      heroes: [], figures: [], props: [], revealed: roomIds.filter(r => !hidden.includes(r)),
      elements: { fire: 0, ice: 0, air: 0, earth: 0, light: 0, dark: 0 },
      monsterDecks: {}, monsterModifiers: { draw: [], discard: [], reshuffle: false },
      order: [], turn: 0, rng: 0, lastDraw: null, proposal: null,
    };
    for (const [e, v] of Object.entries(fixture.elements ?? {})) state.elements[e as Element] = elementLevel[v!];
    const taken = new Set(heroes.map(h => h.seat).filter(x => x !== undefined));
    let free = 0;
    for (const h of heroes) {
      const zones = fixture.hands?.[h.id] ?? {};
      const num = (ids: string[] | undefined) => (ids ?? []).map(id => cardId.get(id)!);
      const active = zones.active ?? [];
      // Heroes without a seat take the next free one, so every character has a player.
      let seat = h.seat ?? null;
      if (seat === null) { while (taken.has(free)) free++; seat = free < players ? free : null; if (seat !== null) taken.add(seat); }
      const hero: Hero = {
        id: h.id, seat, member: { classId: h.id, name: h.name, level: 1, xp: 0, gold: 0, ownedCards: [], handCards: num(zones.hand), perks: [], items: [], maxHp: h.maxHp ?? h.hp },
        className: h.name, level: 1, hand: num(zones.hand), discard: num(zones.discard), lost: num(zones.lost), active: active.map(a => cardId.get(a.card)!),
        xp: 0, coins: 0, exhausted: h.hp === 0, plan: null, used: [], rested: false, shortRest: null,
        deck: { draw: shuffle(s, BASE_DECK), discard: [], reshuffle: false },
      };
      if (active.length) {
        hero.activeHalves = Object.fromEntries(active.map(a => [cardId.get(a.card)!, a.half]));
        const persistent = active.filter(a => allCards.find(c => c.id === a.card)?.[a.half].persistent);
        if (persistent.length) hero.persistent = Object.fromEntries(persistent.map(a => [cardId.get(a.card)!, a.half]));
        const uses = active.filter(a => (a.uses ?? allCards.find(c => c.id === a.card)?.[a.half].uses) !== undefined);
        if (uses.length) hero.uses = Object.fromEntries(uses.map(a => [cardId.get(a.card)!, a.uses ?? allCards.find(c => c.id === a.card)![a.half].uses!]));
      }
      state.heroes.push(hero);
    }
    // Shield and retaliate a hero's active persistent cards already give are not counted twice.
    const persistentBonus = (h: Hero, type: 'shield' | 'retaliate') => Object.entries(h.persistent ?? {})
      .reduce((n, [id, half]) => n + (cards.get(Number(id))?.[half].effects ?? []).filter(e => e.type === type).reduce((m, e) => m + ('value' in e ? e.value : 0), 0), 0);
    const standees = new Map<string, number>();
    for (const f of fixture.figures) {
      const hex = offsetToHex(...f.at);
      const hero = state.heroes.find(h => h.id === f.id);
      const group = f.kind === 'monster' ? groupOf(f) : '';
      const standee = f.kind === 'monster' ? f.standee ?? (standees.get(group) ?? 0) + 1 : 0;
      if (f.kind === 'monster') standees.set(group, Math.max(standees.get(group) ?? 0, standee));
      const figure: Figure = {
        id: f.id, kind: f.kind, classId: f.kind === 'monster' ? group : f.kind === 'summon' ? `${f.owner ?? ''}:${slug(f.name)}` : f.id, name: f.name, hex, room: roomOf(hex),
        hp: f.hp, maxHp: f.maxHp ?? f.hp, elite: Boolean(f.elite), standee, alive: f.hp > 0, conditions: [...(f.conditions ?? [])] as Condition[], expiring: [],
        shield: f.kind === 'monster' ? 0 : Math.max(0, (f.shield ?? 0) - (hero ? persistentBonus(hero, 'shield') : 0)),
        retaliate: f.kind === 'monster' ? 0 : Math.max(0, (f.retaliate ?? 0) - (hero ? persistentBonus(hero, 'retaliate') : 0)),
        ...(f.owner ? { owner: f.owner } : {}), ...(f.look ? { look: f.look } : {}), ...(f.flying ? { flying: true } : {}),
        ...(f.kind === 'summon' ? { summon: { attack: 0, move: 0, range: 0, flying: Boolean(f.flying), notes: [] } } : {}),
      };
      state.figures.push(figure);
    }
    // The engine orders figures heroes first, as an imported setup does.
    state.figures.sort((a, b) => Number(a.kind !== 'hero') - Number(b.kind !== 'hero'));
    for (const g of groups) state.monsterDecks[g] = { draw: shuffle(s, monsterClasses.get(g)!.deck), discard: [], current: null };
    state.monsterModifiers = { draw: shuffle(s, BASE_DECK), discard: [], reshuffle: false };
    state.props = scenario.props.map((p, i) => ({ id: `p${i}`, kind: p.kind, prefab: p.prefab, hex: p.hex, hexes: p.hexes, room: p.room, rotation: 0, gone: false, open: false,
      ...(p.kind === 'loot' ? { value: 1 } : {}) }));
    if (counters.length) state.counters = counters.map(c => ({ ...c }));
    state.rng = s.rng;
    state.event = `Loaded ${fixture.title}.`;
    return state;
  }

  const content: Content = {
    scenario, classes, cards, monsters: monsterClasses, monsterCards, party: null, ruleset: 'gh', modernRules: false, summons, items: new Map(), story: null,
    fixture: { info: { id: fixture.id, title: fixture.title, category: fixture.category, look: fixture.look }, focus: fixture.focus, ai: fixture.ai, tiles, counters, initial,
      preview: state => (fixture.focus?.tool ? previewFocus(content, state, fixture.focus) : null) },
  };
  return content;
}

function zoneCards(fixture: Fixture, hero: string) {
  const z = fixture.hands?.[hero] ?? {};
  return [...(z.hand ?? []), ...(z.discard ?? []), ...(z.lost ?? []), ...(z.active ?? []).map(a => a.card)];
}

/** A fixture table's journal: the fixture rides in the setup, so the table replays even if the fixture file changes later. */
export const fixtureJournal = (fixture: Fixture, seed = 1): Journal => ({ seed, setup: { scenario: `fixture-${fixture.id.replace(/\//g, '-')}`, members: [], fixture, monsters: 'run', ...(fixture.heroes ? { heroes: fixture.heroes } : {}) }, commands: [] });

/** The engine for a fixture: content, rules and its journal helpers. */
export function fixtureTable(fixture: Fixture, deck: Card[]) {
  const content = fixtureContent(fixture, deck);
  return { content, rules: createRules(content) };
}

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

/**
 * Writes the current table back out as a fixture, so a debugged state can be
 * saved and shared. Opened doors save as floor; coins keep their count.
 */
export function toFixture(content: Content, s: PlayState, id: string, title: string, deck: Card[]): Fixture {
  const tiles = boardTiles(content, s).map(t => (t.door === 'open' ? { ...t, door: undefined } : t));
  const rooms = [...new Set(tiles.map(t => t.room))];
  const keyOf = new Map([...content.cards.values()].map(c => [c.id, c.key]));
  const key = (n: number) => keyOf.get(n)!;
  const info = content.fixture?.info;
  const used = new Set<string>();
  const hands = Object.fromEntries(s.heroes.map(h => {
    const all = [...h.hand, ...h.discard, ...h.lost, ...h.active].map(key);
    all.forEach(c => used.add(c));
    return [h.id, { hand: h.hand.map(key), discard: h.discard.map(key), lost: h.lost.map(key),
      active: h.active.map(c => ({ card: key(c), half: h.activeHalves?.[c] ?? 'top', ...(h.uses?.[c] !== undefined ? { uses: h.uses[c] } : {}) })) }];
  }));
  const level = (n: number) => (n === 2 ? 'strong' : n === 1 ? 'waning' : 'inert');
  const stats = (f: Figure) => content.monsters.get(f.elite ? `${f.classId}-elite` : f.classId)?.levels[0] as { Shield?: number; Retaliate?: number } | undefined;
  return {
    schema: 1, id, title, category: info?.category ?? 'Saved', look: info?.look ?? title, map: writeMap(tiles),
    hidden: rooms.filter(r => !s.revealed.includes(r)), trapDamage: (content.scenario as { trapDamage?: number }).trapDamage ?? 3, round: s.round,
    figures: s.figures.filter(f => f.alive).map(f => {
      const hero = s.heroes.find(h => h.id === f.id);
      const shield = f.kind === 'monster' ? stats(f)?.Shield ?? 0 : f.shield;
      const retaliate = f.kind === 'monster' ? stats(f)?.Retaliate ?? 0 : f.retaliate;
      const group = f.kind === 'monster' ? content.monsters.get(f.classId)?.name : undefined;
      return {
        id: f.id, name: f.name, kind: f.kind === 'objective' ? 'monster' : f.kind, at: hexToOffset(f.hex), hp: f.hp, maxHp: f.maxHp,
        ...(f.conditions.length ? { conditions: f.conditions as FixtureFigure['conditions'] } : {}),
        ...(hero?.seat !== null && hero?.seat !== undefined ? { seat: hero.seat } : {}), ...(f.owner ? { owner: f.owner } : {}),
        ...(group ? { group, standee: f.standee, initiative: s.initiatives?.[f.classId] ?? content.monsterCards.get(content.monsters.get(f.classId)?.deck[0] ?? -1)?.initiative } : {}),
        ...(f.elite ? { elite: true } : {}), ...(shield ? { shield } : {}), ...(retaliate ? { retaliate } : {}),
        ...(f.flying ? { flying: true } : {}), ...(f.look ? { look: f.look } : {}),
      } satisfies FixtureFigure;
    }),
    hands,
    elements: Object.fromEntries(Object.entries(s.elements).filter(([, v]) => v).map(([e, v]) => [e, level(v)])),
    ...(s.counters?.length ? { objectives: s.counters.map(c => ({ ...c })) } : {}),
    cards: deck.filter(c => used.has(c.id)).length === used.size ? [] : [...used].filter(c => !deck.some(d => d.id === c)).map(c => {
      const card = [...content.cards.values()].find(x => x.key === c)!;
      const half = (h: typeof card.top) => ({ text: h.rows.join(' '), ...(h.lost ? { lost: true } : {}), ...(h.active === 'Persistent' ? { persistent: true } : {}), ...(h.abilities ? { action: h.abilities as CardHalfSpec['action'] } : {}) });
      return { id: c, name: card.name, initiative: card.initiative, top: half(card.top), bottom: half(card.bottom) };
    }),
    ...(content.scenario.winObjectives.length ? { win: [...content.scenario.winObjectives] } : {}),
  };
}
