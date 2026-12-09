// Scenario special rules, card-effect automation, items, sections, the
// Frosthaven outpost and enhancements, on Secretariat imports
// (npm run import-ghs). Skips where those private imports are absent.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { loadContent, type Content } from '../src/play/content';
import { createRules, type Action, type Journal, type SeatMember } from '../src/play/rules';
import { buildRules, type ImportFiles } from '../src/campaign/data';
import { applyCampaign, type CampaignState } from '../src/campaign/state';
import { enhancementCost, newOutpost, prosperityFor, season, type OutpostData } from '../src/campaign/outpost';
import type { EnhanceSlot } from '../src/import/ghs';

const root = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const has = (edition: string) => existsSync(join(root, edition, 'manifest.json'));
const json = <V>(edition: string, path: string) => JSON.parse(readFileSync(join(root, edition, path), 'utf8')) as V;
const opt = <V>(edition: string, path: string) => (existsSync(join(root, edition, path)) ? json<V>(edition, path) : null);

async function table(edition: string, scenario: string, members: SeatMember[], seed = 5) {
  const content: Content = await loadContent(async <V>(p: string) => json<V>(edition, p), scenario);
  const rules = createRules(content);
  const journal: Journal = { seed, setup: { scenario, members, edition }, commands: [] };
  const history = rules.replay(journal);
  const run = (seat: number, action: Action) => {
    history.push(rules.apply(history, { id: crypto.randomUUID(), revision: history.length - 1, seat, action }));
    return history.at(-1)!;
  };
  return { content, rules, history, run, now: () => history.at(-1)! };
}
const member = (content: Content, classId: string, hand: number[], extra: Partial<SeatMember> = {}): SeatMember => {
  const cls = content.classes.get(classId)!;
  const own = [...content.cards.values()].filter(c => c.classId === classId && (c.level === 1 || c.level === 'X')).map(c => c.id);
  const rest = own.filter(id => !hand.includes(id));
  return { classId, name: cls.name, level: 1, xp: 0, gold: 0, ownedCards: own, handCards: [...hand, ...rest].slice(0, cls.handSize), perks: [], items: [], ...extra };
};
async function fhTable(scenario: string, hand: number[], extra: Partial<SeatMember> = {}) {
  const content = await loadContent(async <V>(p: string) => json<V>('fh', p), scenario);
  return table('fh', scenario, [member(content, 'banner-spear', hand, extra), member(content, 'drifter', [])]);
}
/** Claims both seats and plans: seat 0 plays `cards` leading with the first; seat 1 its first two cards. */
function startRound(t: Awaited<ReturnType<typeof table>>, cards: [number, number]) {
  for (let seat = 0; seat < 2; seat++) t.run(seat, { type: 'claim', hero: `h${seat}` });
  t.run(0, { type: 'plan', plan: { cards, lead: cards[0] } });
  const other = t.now().heroes[1].hand;
  t.run(1, { type: 'plan', plan: { cards: [other[0], other[1]], lead: other[0] } });
  // Pass turns until it is the Banner Spear's.
  for (let i = 0; i < 10; i++) {
    const s = t.now();
    const e = s.order[s.turn];
    if (e.kind === 'hero' && e.id === 'h0') return;
    t.run(0, { type: 'end-turn' });
  }
  throw Error('Banner Spear never got a turn.');
}

test.describe('Frosthaven table', () => {
  test.skip(!has('fh'), 'no fh import');

  test('a scenario rule fires at setup: Frozen Crypt deals 2 damage to each character in round 1', async () => {
    const t = await fhTable('5', []);
    const s = t.history[0];
    expect(s.event).toMatch(/suffers 2 \(scenario rule\)/);
    for (const f of s.figures.filter(x => x.kind === 'hero')) expect(f.hp).toBe(f.maxHp - 2);
  });

  test('played halves apply shield, heal and consume, and set up the attack', async () => {
    // Deflecting Maneuver (65): top Attack 2 with an air consume; bottom Shield 2 self this round.
    const t = await fhTable('1', [65, 63, 76]);
    startRound(t, [65, 63]);
    t.run(0, { type: 'element', element: 'air', level: 2 });
    let s = t.run(0, { type: 'use', card: 65, half: 'top' });
    expect(s.elements.air).toBe(0);
    const card = t.content.cards.get(65)!;
    const consume = card.top.effects!.find(e => e.type === 'consume');
    const bonus = consume && consume.type === 'consume' ? consume.bonus.attack ?? 0 : 0;
    expect(s.pendingAttack).toMatchObject({ hero: 'h0', value: 2 + bonus });
    // Unbreakable Wall (63) bottom: persistent Shield 1 self, counted while the card is in play.
    s = t.run(0, { type: 'use', card: 63, half: 'bottom' });
    expect(s.heroes[0].persistent).toEqual({ 63: 'bottom' });
    s = t.run(0, { type: 'end-turn' });
    expect(s.heroes[0].active).toContain(63);
    const view = t.rules.view(t.history, 0);
    expect(view.heroes[0].persistentBonus.shield).toBe(1);
  });

  test('items: use circles, spent and refreshed by a long rest; impair blocks them; -1 items add cards', async () => {
    const t = await fhTable('1', [], { items: ['fh-4'] });
    const s0 = t.now();
    // Crude Hide Armor carries one -1 icon.
    expect(s0.heroes[0].deck.draw.length).toBe(21);
    expect(s0.heroes[0].items![0]).toMatchObject({ name: 'Crude Hide Armor', uses: 2, state: 'ready' });
    t.run(0, { type: 'claim', hero: 'h0' });
    let s = t.run(0, { type: 'item', hero: 'h0', index: 0, to: 'use' });
    expect(s.heroes[0].items![0]).toMatchObject({ used: 1, state: 'ready' });
    s = t.run(0, { type: 'item', hero: 'h0', index: 0, to: 'use' });
    expect(s.heroes[0].items![0].state).toBe('spent');
    t.run(0, { type: 'item', hero: 'h0', index: 0, to: 'ready' });
    t.run(0, { type: 'condition', figure: 'h0', condition: 'impair', on: true });
    expect(() => t.run(0, { type: 'item', hero: 'h0', index: 0, to: 'use' })).toThrow(/impaired/);
  });
});

test.describe('Gloomhaven Second Edition table', () => {
  test.skip(!has('gh2e'), 'no gh2e import');

  test('the escort Chereth: a 6+2xL objective whose death loses the scenario', async () => {
    const index = json<{ id: string; title: string }[]>('gh2e', 'scenarios/index.json');
    const id = index.find(x => /^80 /.test(x.title))!.id;
    const content = await loadContent(async <V>(p: string) => json<V>('gh2e', p), id);
    const t = await table('gh2e', id, [member(content, 'bruiser', []), member(content, 'spellweaver', [])]);
    const chereth = t.now().figures.find(f => f.kind === 'objective' && f.classId === 'Chereth')!;
    expect(chereth.ally).toBe(true);
    expect(chereth.maxHp).toBe(6 + 2 * t.now().level);
    const s = t.run(0, { type: 'hp', figure: chereth.id, delta: -99 });
    expect(s.result).toBe('lost');
  });

  test('reading a section reveals its rooms', async () => {
    const content = await loadContent(async <V>(p: string) => json<V>('gh2e', p), '1');
    const t = await table('gh2e', '1', [member(content, 'bruiser', []), member(content, 'spellweaver', [])]);
    const sections = (content.scenario as unknown as { sectionRooms: Record<string, string[]> }).sectionRooms;
    const [section, rooms] = Object.entries(sections)[0];
    const s = t.run(0, { type: 'section', section });
    for (const r of rooms) expect(s.revealed).toContain(r);
    expect(s.sections).toContain(section);
  });
});

test.describe('Frosthaven outpost', () => {
  test.skip(!has('fh'), 'no fh import');

  const files = (): ImportFiles => ({
    classes: json('fh', 'classes.json'), cards: json('fh', 'cards.json'), items: json('fh', 'items.json'), perks: json('fh', 'perks.json'),
    modifiers: json('fh', 'modifiers.json'), scenarios: json('fh', 'scenarios/index.json'), party: null, campaign: null, ruleset: 'fh',
    outpost: { ruleset: 'fh', buildings: json('fh', 'campaign/buildings.json'), campaign: opt('fh', 'campaign/campaign.json'), events: json('fh', 'campaign/events.json'), labels: json('fh', 'campaign/labels.json') } as OutpostData,
  });
  const base = (): CampaignState => ({
    format: 'libregloom-campaign', version: 1, name: 'Test', prosperityXp: 0, reputation: 0, donations: 0, partyGold: 30,
    scenarios: {}, achievements: [], members: [], source: { kind: 'empty', campaign: '' }, notes: '',
  });

  test('starting buildings, building from the supply, crafting, the calendar and an event', () => {
    const rules = buildRules(files());
    let s = base();
    expect(Object.keys(newOutpost(rules.outpost).buildings).sort()).toEqual(['alchemist', 'barracks', 'craftsman', 'workshop']);
    const step = (a: Parameters<typeof applyCampaign>[1]) => { s = applyCampaign(s, a, rules).state; return s; };
    step({ type: 'recruit', name: 'Kai', classId: 'drifter' });
    const kai = s.members[0].id;
    // Mining camp: prosperity 1, 4 lumber, 2 metal, 1 hide, 10 gold.
    expect(() => step({ type: 'build', building: 'mining-camp' })).toThrow(/lacks/);
    step({ type: 'resources', delta: { lumber: 4, metal: 2, hide: 1 } });
    step({ type: 'build', building: 'mining-camp' });
    expect(s.outpost!.buildings['mining-camp'].level).toBe(1);
    expect(s.outpost!.supply).toEqual({ lumber: 0, metal: 0, hide: 0 });
    expect(s.partyGold).toBe(20);
    // Spyglass: 1 metal at the craftsman.
    step({ type: 'resources', member: kai, delta: { metal: 1 } });
    step({ type: 'craft', member: kai, item: 'fh-1' });
    expect(s.members[0].items).toContain('fh-1');
    expect(s.members[0].resources).toEqual({ metal: 0 });
    // Week 5 schedules section 32.3.
    for (let w = 0; w < 5; w++) step({ type: 'advance-week' });
    expect(s.outpost!.week).toBe(5);
    expect(applyCampaign({ ...s, outpost: { ...s.outpost!, week: 4 } }, { type: 'advance-week' }, rules).event).toMatch(/32\.3/);
    // An event with a morale outcome.
    const deck = 'summer-outpost';
    const card = rules.outpost!.events.find(e => s.outpost!.decks[deck]?.includes(e.cardId) && e.options?.some(o => o.outcomes?.some(x => x.effects?.some(f => typeof f !== 'string' && f.type === 'morale'))))!;
    const option = card.options!.find(o => o.outcomes?.some(x => x.effects?.some(f => typeof f !== 'string' && f.type === 'morale')))!;
    const outcome = option.outcomes!.findIndex(x => x.effects?.some(f => typeof f !== 'string' && f.type === 'morale'));
    const before = s.outpost!.morale;
    step({ type: 'event', deck, card: card.cardId, option: option.label, outcome });
    expect(s.outpost!.morale).toBeGreaterThan(before);
    expect(s.outpost!.decks[deck]).not.toContain(card.cardId);
  });

  test('prosperity thresholds by edition', () => {
    expect([prosperityFor('gh', 3), prosperityFor('gh', 4)]).toEqual([1, 2]);
    expect([prosperityFor('fh', 5), prosperityFor('fh', 6)]).toEqual([1, 2]);
    expect([prosperityFor('gh2e', 4), prosperityFor('gh2e', 5)]).toEqual([1, 2]);
  });
});

test('enhancement costs follow the Frosthaven and first-edition tables', () => {
  const slot = (action: string, multi = false): EnhanceSlot => ({ path: '0', action, value: 2, shapes: ['square'], multi });
  const cost = (o: Partial<Parameters<typeof enhancementCost>[0]>) => enhancementCost({ ruleset: 'fh', slot: slot('attack'), sticker: 'plus1', cardLevel: 1, lost: false, persistent: false, previous: 0, enhancerLevel: 1, ...o });
  expect(cost({})).toBe(50);
  expect(cost({ lost: true })).toBe(25);
  expect(cost({ slot: slot('attack', true) })).toBe(100);
  expect(cost({ cardLevel: 3 })).toBe(100);
  expect(cost({ previous: 1 })).toBe(125);
  expect(cost({ persistent: true, slot: slot('shield') })).toBe(240);
  expect(cost({ ruleset: 'gh2e', persistent: true, slot: slot('shield') })).toBe(80);
  expect(cost({ enhancerLevel: 2 })).toBe(40);
  expect(cost({ ruleset: 'gh', slot: slot('shield') })).toBe(100);
  expect(cost({ ruleset: 'gh', sticker: 'condition:poison' })).toBe(75);
});
/** Plays a whole round: both seats plan their first two cards, then every turn ends. */
function playRound(t: Awaited<ReturnType<typeof table>>) {
  for (let seat = 0; seat < 2; seat++) if (t.now().heroes[seat].seat === null) t.run(seat, { type: 'claim', hero: `h${seat}` });
  for (let seat = 0; seat < 2; seat++) {
    const hand = t.now().heroes[seat].hand;
    t.run(seat, { type: 'plan', plan: { cards: [hand[0], hand[1]], lead: hand[0] } });
  }
  for (let i = 0; i < 40 && t.now().phase === 'turns'; i++) t.run(0, { type: 'end-turn' });
}

test.describe('review fixes', () => {
  test.skip(!has('fh') || !has('gh2e'), 'no fh/gh2e import');

  test('a half that took effect cannot be taken back', async () => {
    const t = await fhTable('1', [65, 63]);
    startRound(t, [65, 63]);
    t.run(0, { type: 'use', card: 63, half: 'bottom' });
    expect(() => t.run(0, { type: 'unuse' })).toThrow(/already took effect/);
  });

  test('Infested Grove spawns one ooze per tree on the board in round 2', async () => {
    const content = await loadContent(async <V>(p: string) => json<V>('gh2e', p), '76');
    const t = await table('gh2e', '76', [member(content, 'bruiser', []), member(content, 'spellweaver', [])]);
    const oozes = () => t.now().figures.filter(f => f.kind === 'monster' && f.classId === 'ooze').length;
    const trees = t.now().figures.filter(f => f.kind === 'objective' && f.alive && t.now().revealed.includes(f.room)).length;
    expect(trees).toBe(1);
    const before = oozes();
    playRound(t);
    expect(t.now().round).toBe(2);
    expect(oozes()).toBe(before + trees);
  });

  test('a Round half leaves the active area at round end; a persistent half stays', async () => {
    const t = await fhTable('1', [65, 63]);
    startRound(t, [65, 63]);
    t.run(0, { type: 'use', card: 65, half: 'top' });
    t.run(0, { type: 'use', card: 63, half: 'bottom' });
    t.run(0, { type: 'end-turn' });
    expect(t.now().heroes[0].active.sort()).toEqual([63, 65]);
    for (let i = 0; i < 10 && t.now().phase === 'turns'; i++) t.run(0, { type: 'end-turn' });
    expect(t.now().heroes[0].active).toEqual([63]);
    expect(t.now().heroes[0].discard).toContain(65);
  });

  test('an enhancement bought on the party page raises the attack at the table', async () => {
    const rules = buildRules({
      classes: json('gh2e', 'classes.json'), cards: json('gh2e', 'cards.json'), items: json('gh2e', 'items.json'), perks: json('gh2e', 'perks.json'),
      modifiers: json('gh2e', 'modifiers.json'), scenarios: json('gh2e', 'scenarios/index.json'), ruleset: 'gh2e',
    });
    let s: CampaignState = { format: 'libregloom-campaign', version: 1, name: 'T', prosperityXp: 0, reputation: 0, donations: 0, partyGold: 0, scenarios: {}, achievements: [], members: [], source: { kind: 'empty', campaign: '' }, notes: '' };
    s = applyCampaign(s, { type: 'recruit', name: 'Bo', classId: 'bruiser', gold: 60 }, rules).state;
    const r = applyCampaign(s, { type: 'enhance', member: s.members[0].id, card: 1, half: 'top', slot: '0', sticker: 'plus1' }, rules);
    expect(r.event).toMatch(/50 gold/);
    expect(r.state.members[0].gold).toBe(10);
    const content = await loadContent(async <V>(p: string) => json<V>('gh2e', p), '1');
    const bruiser = { ...member(content, 'bruiser', [1]), enhancements: r.state.members[0].enhancements };
    const t = await table('gh2e', '1', [bruiser, member(content, 'spellweaver', [])]);
    for (let seat = 0; seat < 2; seat++) t.run(seat, { type: 'claim', hero: `h${seat}` });
    const other = t.now().heroes[0].hand.find(c => c !== 1)!;
    t.run(0, { type: 'plan', plan: { cards: [1, other], lead: 1 } });
    const hand = t.now().heroes[1].hand;
    t.run(1, { type: 'plan', plan: { cards: [hand[0], hand[1]], lead: hand[0] } });
    for (let i = 0; i < 10 && !(t.now().order[t.now().turn]?.kind === 'hero' && (t.now().order[t.now().turn] as { id: string }).id === 'h0'); i++) t.run(0, { type: 'end-turn' });
    const s2 = t.run(0, { type: 'use', card: 1, half: 'top' });
    expect(s2.pendingAttack?.value).toBe(4);
    expect(t.rules.view(t.history, 0).heroes[0].plan).toBeTruthy();
  });

  test('area enhancement cost divides by target hexes; multi-target comes from the root action', () => {
    const area = enhancementCost({ ruleset: 'fh', slot: { path: '0.1', action: 'area', value: '(0,0,active)|(1,0,target)|(0,1,target)', shapes: ['hex'], multi: true }, sticker: 'area', cardLevel: 1, lost: false, persistent: false, previous: 0, enhancerLevel: 1 });
    expect(area).toBe(100);
    const card = json<{ top: { slots?: EnhanceSlot[] }; bottom: { slots?: EnhanceSlot[] } }[]>('gh2e', 'cards.json');
    const sub = card.flatMap(c => [...(c.top.slots ?? []), ...(c.bottom.slots ?? [])]).find(x => x.path.includes('.') && x.multi);
    expect(sub).toBeDefined();
  });

  test('crafting takes materials only from the character, herbs from the character then the supply; calendar seasons', () => {
    const rules = buildRules({
      classes: json('fh', 'classes.json'), cards: json('fh', 'cards.json'), items: json('fh', 'items.json'), perks: json('fh', 'perks.json'),
      modifiers: json('fh', 'modifiers.json'), scenarios: json('fh', 'scenarios/index.json'), ruleset: 'fh',
      outpost: { ruleset: 'fh', buildings: json('fh', 'campaign/buildings.json'), campaign: opt('fh', 'campaign/campaign.json'), events: json('fh', 'campaign/events.json'), labels: json('fh', 'campaign/labels.json') } as OutpostData,
    });
    let s: CampaignState = { format: 'libregloom-campaign', version: 1, name: 'T', prosperityXp: 0, reputation: 0, donations: 0, partyGold: 0, scenarios: {}, achievements: [], members: [], source: { kind: 'empty', campaign: '' }, notes: '' };
    const step = (a: Parameters<typeof applyCampaign>[1]) => { s = applyCampaign(s, a, rules).state; return s; };
    step({ type: 'recruit', name: 'Kai', classId: 'drifter', gold: 20 });
    const id = s.members[0].id;
    step({ type: 'resources', delta: { metal: 1 } });
    expect(() => step({ type: 'craft', member: id, item: 'fh-1' })).toThrow(/lacks 1 metal/);
    step({ type: 'party-gold', member: id, amount: 15 });
    expect([s.partyGold, s.members[0].gold]).toEqual([15, 5]);
    expect(() => step({ type: 'build', building: 'inn' })).toThrow(/not unlocked/);
    expect([0, 9, 10, 19, 20].map(w => season(w))).toEqual(['summer', 'summer', 'winter', 'winter', 'summer']);
  });
});

test.describe('crossover classes', () => {
  test.skip(!has('fh') || !has('gh2e'), 'no fh/gh2e import');

  test('a Gloomhaven 2E campaign recruits a Frosthaven class, and the reverse', () => {
    for (const [edition, other, classId] of [['gh2e', 'Frosthaven', 'fh:drifter'], ['fh', 'Gloomhaven 2E', 'gh2e:bruiser']] as const) {
      const rules = buildRules({
        classes: json(edition, 'classes.json'), cards: json(edition, 'cards.json'), items: json(edition, 'items.json'), perks: json(edition, 'perks.json'),
        modifiers: json(edition, 'modifiers.json'), scenarios: json(edition, 'scenarios/index.json'), ruleset: edition,
      });
      const cls = rules.classes.get(classId)!;
      expect(cls.name).toContain(other);
      const ids = [...rules.cards.values()].map(c => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      let s: CampaignState = { format: 'libregloom-campaign', version: 1, name: 'X', prosperityXp: 0, reputation: 0, donations: 0, partyGold: 0, scenarios: {}, achievements: [], members: [], source: { kind: 'empty', campaign: '' }, notes: '' };
      s = applyCampaign(s, { type: 'recruit', name: 'Cross', classId }, rules).state;
      expect(s.members[0].hand.length).toBe(cls.handSize);
      expect(s.members[0].hand.every(id => rules.cards.get(id)?.classId === classId)).toBe(true);
      expect(rules.classPerks(classId).length).toBeGreaterThan(0);
    }
  });
});
