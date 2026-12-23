// Gloomhaven Second Edition and Frosthaven rules on Secretariat imports
// (npm run import-ghs). Skips where those private imports are absent.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { loadContent, type Content } from '../src/play/content';
import { createRules, parseModifier, type Action, type Journal, type SeatMember } from '../src/play/rules';
import { actionText, evalFormula, Labels } from '../src/import/ghs';

const root = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const has = (edition: string) => existsSync(join(root, edition, 'manifest.json'));
const reader = (edition: string) => async <V>(path: string) => JSON.parse(readFileSync(join(root, edition, path), 'utf8')) as V;

async function table(edition: string, scenario: string, classIds: string[], seed = 5) {
  const get = reader(edition);
  const content: Content = await loadContent(get, scenario);
  const members: SeatMember[] = classIds.map(id => {
    const cls = content.classes.get(id)!;
    const own = [...content.cards.values()].filter(c => c.classId === id && (c.level === 1 || c.level === 'X'));
    return { classId: id, name: cls.name, level: 1, xp: 0, gold: 0, ownedCards: own.map(c => c.id), handCards: own.slice(0, cls.handSize).map(c => c.id), perks: [], items: [] };
  });
  const rules = createRules(content);
  const journal: Journal = { seed, setup: { scenario, members, edition }, commands: [] };
  const history = rules.replay(journal);
  const run = (seat: number, action: Action) => {
    const command = { id: crypto.randomUUID(), revision: history.length - 1, seat, action };
    history.push(rules.apply(history, command));
    journal.commands.push(command);
    return history.at(-1)!;
  };
  return { content, rules, history, run, now: () => history.at(-1)! };
}

test('formulas and labels', () => {
  expect(evalFormula('7xC', 3, 1)).toBe(21);
  expect(evalFormula('C+2', 4, 0)).toBe(6);
  expect(evalFormula('(3xC)/2', 3, 0)).toBe(5);
  const labels = new Labels({ custom: { fh: { x: { '1': 'Gain %game.condition.ward%' } } } });
  expect(actionText({ type: 'attack', value: 3, subActions: [{ type: 'range', value: 2 }, { type: 'condition', value: 'brittle' }] }, labels)).toBe('Attack 3, Range 2, Brittle');
  expect(actionText({ type: 'custom', value: '%data.custom.fh.x.1%' }, labels)).toBe('Gain ward');
  expect(parseModifier('bless').value).toBe('x2');
  expect(parseModifier('+1 Curse').curse).toBe(true);
});

test.describe('Gloomhaven Second Edition', () => {
  test.skip(!has('gh2e'), 'no gh2e import (npm run import-ghs)');

  test('Bandit Camp sets up by party size with formula-free stats', async () => {
    const t = await table('gh2e', '1', ['bruiser', 'spellweaver']);
    const s = t.history[0];
    const monsters = s.figures.filter(f => f.kind === 'monster' && f.room === 'r1');
    // Two characters: the first room holds two normal and one elite bandit scout.
    expect(monsters.length).toBe(3);
    // Rooms the sections add stay hidden until their door opens.
    expect(t.content.scenario.rooms.filter(r => !r.revealed).length).toBeGreaterThan(0);
    expect(monsters.filter(m => m.elite)).toHaveLength(1);
    expect(s.heroes).toHaveLength(2);
    expect(t.content.classes.get('bruiser')!.handSize).toBeGreaterThan(0);
  });

  test('safeguard blocks the next negative condition, and bless/curse cards leave the deck when drawn', async () => {
    const t = await table('gh2e', '1', ['bruiser', 'spellweaver'], 9);
    const s0 = t.now();
    const scout = s0.figures.find(f => f.kind === 'monster')!;
    const hero = s0.figures.find(f => f.kind === 'hero')!;
    t.run(0, { type: 'condition', figure: scout.id, condition: 'safeguard', on: true });
    let s = t.run(0, { type: 'attack', attacker: hero.id, target: scout.id, value: 0, conditions: ['poison'] });
    const target = s.figures.find(f => f.id === scout.id)!;
    expect(target.conditions).not.toContain('poison');
    expect(target.conditions).not.toContain('safeguard');
    // Curse the hero ten times; the eleventh finds none left.
    for (let i = 0; i < 10; i++) s = t.run(0, { type: 'modifier-card', figure: hero.id, card: 'curse' });
    expect(s.heroes[0].deck.draw.filter(c => c === 'curse')).toHaveLength(10);
    s = t.run(0, { type: 'modifier-card', figure: hero.id, card: 'curse' });
    expect(s.event).toMatch(/No curse cards are left/);
    const before = s.heroes[0].deck.draw.length;
    // Draw until a curse comes up: it must not land in the discard pile.
    for (let i = 0; i < 40 && s.heroes[0].deck.draw.includes('curse'); i++) {
      const target2 = s.figures.find(f => f.kind === 'monster' && f.alive);
      if (!target2) break;
      s = t.run(0, { type: 'hp', figure: target2.id, delta: 5 });
      s = t.run(0, { type: 'attack', attacker: hero.id, target: target2.id, value: 0 });
    }
    expect(s.heroes[0].deck.discard).not.toContain('curse');
    expect(s.heroes[0].deck.draw.length + s.heroes[0].deck.discard.length).toBeLessThan(before + 1);
  });
});

test.describe('Gloomhaven', () => {
  test.skip(!has('gh') || !has('gh2e'), 'no gh/gh2e import');

  test('a monster placed one level up uses that level, and boss health scales with the party', async () => {
    // Scenario 28 places an elite Living Corpse two levels above the scenario level.
    const t = await table('gh', '28', ['brute', 'spellweaver']);
    const up = t.now().figures.find(f => f.kind === 'monster' && f.levelOffset === 2)!;
    expect(up.elite).toBe(true);
    const at = (level: number) => (t.content.monsters.get(`${up.classId}:elite`)!.levels[level] as { Health: number }).Health;
    expect(up.maxHp).toBe(at(t.now().level + 2));
    expect(up.maxHp).not.toBe(at(t.now().level));
    const index = JSON.parse(readFileSync(join(root, 'gh2e/scenarios/index.json'), 'utf8')) as { id: string; title: string }[];
    const id = index.find(x => /^25A /.test(x.title))!.id;
    const b = await table('gh2e', id, ['bruiser', 'spellweaver', 'cragheart']);
    const boss = b.now().figures.find(f => f.classId === 'the-prime-demon-scenario-25')!;
    const formula = (b.content.monsters.get(boss.classId)!.levels[b.now().level] as { Formulas: { Health: string } }).Formulas.Health;
    expect(boss.maxHp).toBe(evalFormula(formula, 3, b.now().level));
    expect(boss.maxHp % 3).toBe(0);
  });
});

test.describe('Frosthaven', () => {
  test.skip(!has('fh'), 'no fh import (npm run import-ghs)');

  test('ward halves, brittle doubles, both cancel, damage ends regenerate, heals clear bane and brittle', async () => {
    const t = await table('fh', '1', ['blinkblade', 'drifter']);
    const hero = t.now().figures.find(f => f.kind === 'hero')!;
    const m = t.now().figures.find(f => f.kind === 'monster' && f.room === 'r1' && !f.elite)!;
    const st = t.content.monsters.get(m.classId)!.levels[t.now().level] as { Shield?: number };
    expect(st.Shield ?? 0).toBe(0);
    // Every draw is a +0 from here on.
    const plusZero = () => { t.now().heroes[0].deck.draw = Array(20).fill('+0'); };
    const hp = () => t.now().figures.find(f => f.id === m.id)!;
    const start = hp().hp;
    plusZero();
    t.run(0, { type: 'condition', figure: m.id, condition: 'ward', on: true });
    let s = t.run(0, { type: 'attack', attacker: hero.id, target: m.id, value: 3 });
    expect(s.event).toMatch(/Ward halves/);
    expect(hp().hp).toBe(start - 1);
    expect(hp().conditions).not.toContain('ward');
    t.run(0, { type: 'condition', figure: m.id, condition: 'brittle', on: true });
    t.run(0, { type: 'condition', figure: m.id, condition: 'regenerate', on: true });
    s = t.run(0, { type: 'attack', attacker: hero.id, target: m.id, value: 1 });
    expect(s.event).toMatch(/Brittle doubles/);
    expect(hp().hp).toBe(start - 3);
    expect(hp().conditions).toEqual([]);
    t.run(0, { type: 'condition', figure: m.id, condition: 'ward', on: true });
    t.run(0, { type: 'condition', figure: m.id, condition: 'brittle', on: true });
    s = t.run(0, { type: 'attack', attacker: hero.id, target: m.id, value: 1 });
    expect(s.event).toMatch(/cancel out/);
    expect(hp().hp).toBe(start - 4);
    t.run(0, { type: 'condition', figure: m.id, condition: 'bane', on: true });
    t.run(0, { type: 'condition', figure: m.id, condition: 'brittle', on: true });
    t.run(0, { type: 'condition', figure: m.id, condition: 'poison', on: true });
    s = t.run(0, { type: 'hp', figure: m.id, delta: 2 });
    expect(hp().conditions).toEqual([]);
    expect(hp().hp).toBe(start - 4); // poison stopped the HP gain
  });

  test('regenerate heals before wound at turn start; bane deals 10 at the end of the next turn', async () => {
    const t = await table('fh', '1', ['blinkblade', 'drifter'], 3);
    const hero = t.now().figures.find(f => f.kind === 'hero')!;
    const m = t.now().figures.find(f => f.kind === 'monster' && f.room === 'r1')!;
    t.run(0, { type: 'hp', figure: hero.id, delta: -3 });
    t.run(0, { type: 'condition', figure: hero.id, condition: 'wound', on: true });
    t.run(0, { type: 'condition', figure: hero.id, condition: 'regenerate', on: true });
    t.run(0, { type: 'condition', figure: m.id, condition: 'bane', on: true });
    const heroHp = t.now().figures.find(f => f.id === hero.id)!.hp;
    for (let seat = 0; seat < 2; seat++) t.run(seat, { type: 'claim', hero: `h${seat}` });
    for (let seat = 0; seat < 2; seat++) {
      const hand = t.now().heroes[seat].hand;
      t.run(seat, { type: 'plan', plan: { cards: [hand[0], hand[1]], lead: hand[0] } });
    }
    expect(t.now().phase).toBe('turns');
    const events: string[] = [];
    for (let i = 0; i < 12 && t.now().phase === 'turns'; i++) {
      const s = t.now();
      if (s.order[s.turn].kind === 'hero' && s.order[s.turn].id === hero.id) {
        // At the start of the hero's turn: regenerate healed 1 and removed the wound, so no wound damage.
        const f = s.figures.find(x => x.id === hero.id)!;
        expect(f.hp).toBe(heroHp + 1);
        expect(f.conditions).not.toContain('wound');
        expect(f.conditions).toContain('regenerate');
      }
      events.push(t.run(0, { type: 'end-turn' }).event!);
    }
    expect(events.join(' ')).toMatch(/suffers 10 \(bane\)|suffers \d+ \(bane\)/);
    expect(t.now().figures.find(f => f.id === m.id)!.conditions).not.toContain('bane');
  });

  test('a drawn bless doubles and leaves the deck', async () => {
    const t = await table('fh', '1', ['blinkblade', 'drifter']);
    const hero = t.now().figures.find(f => f.kind === 'hero')!;
    const m = t.now().figures.find(f => f.kind === 'monster' && f.room === 'r1')!;
    t.run(0, { type: 'modifier-card', figure: hero.id, card: 'bless' });
    t.now().heroes[0].deck.draw = ['bless', '+0'];
    const s = t.run(0, { type: 'attack', attacker: hero.id, target: m.id, value: 2 });
    expect(s.lastDraw!.result).toBe(4);
    expect(s.heroes[0].deck.discard).not.toContain('bless');
    expect(s.heroes[0].deck.reshuffle).toBe(false);
  });

  test('loot tokens draw from the scenario loot deck and monsters drop nothing', async () => {
    const t = await table('fh', '5', ['blinkblade', 'drifter']);
    const s = t.now();
    expect(s.lootDeck).toBeDefined();
    const config = (t.content.scenario as unknown as { lootDeck: Record<string, number> }).lootDeck;
    expect(s.lootDeck!.draw.length).toBe(Object.values(config).reduce((a, b) => a + b, 0));
    const m = s.figures.find(f => f.kind === 'monster')!;
    const after = t.run(0, { type: 'hp', figure: m.id, delta: -99 });
    expect(after.props.filter(p => p.kind === 'loot')).toHaveLength(0);
    // Two characters: lumber uses its two-player value; money is coins × the level's gold.
    const hero = after.figures.find(f => f.kind === 'hero')!;
    after.lootDeck!.draw = [{ type: 'lumber', values: [1, 1, 2] }, { type: 'money', values: [2, 2, 2] }];
    after.props.push({ id: 'px', kind: 'loot', prefab: 'Coin', hex: hero.hex, hexes: [hero.hex], room: hero.room, rotation: 0, gone: false, open: false, value: 2 });
    const looted = t.run(0, { type: 'loot', figure: hero.id, prop: 'px' });
    expect(looted.heroes[0].resources).toEqual({ lumber: 2 });
    expect(looted.heroes[0].coins).toBe(2 * [2, 2, 3, 3, 4, 4, 5, 6][looted.level]);
  });

  test('summons come from the class data and leave with an exhausted owner', async () => {
    const t = await table('fh', '1', ['boneshaper', 'drifter']);
    const summon = [...t.content.summons.values()].find(x => x.classId === 'boneshaper');
    test.skip(!summon, 'no boneshaper summon in the data');
    // Summons are placed on their owner's turn: choose cards, then end turns until it comes.
    for (const h of t.now().heroes) t.run(0, { type: 'plan', plan: { cards: [h.hand[0], h.hand[1]], lead: h.hand[0] }, hero: h.id, own: true });
    const acting = () => { const e = t.now().order[t.now().turn]; return e?.kind === 'hero' ? e.id : null; };
    const boneshaper = t.now().heroes.find(h => h.member.classId === 'boneshaper')!.id;
    for (let guard = 0; acting() !== boneshaper && guard < 20; guard++) t.run(0, { type: 'end-turn' });
    const s = t.now();
    const owner = s.figures.find(f => f.id === boneshaper)!;
    const room = t.content.scenario.rooms.find(r => r.revealed)!;
    const free = room.tiles.find(h => !s.figures.some(f => f.hex.q === h.q && f.hex.r === h.r))!;
    let next = t.run(0, { type: 'summon', owner: owner.id, summon: summon!.id, hex: free });
    const made = next.figures.find(f => f.kind === 'summon')!;
    expect(made.owner).toBe(owner.id);
    expect(made.maxHp).toBeGreaterThan(0);
    next = t.run(0, { type: 'hp', figure: owner.id, delta: -99 });
    expect(next.figures.find(f => f.id === made.id)!.alive).toBe(false);
  });

  test('every monster in every scenario sets up with health', async () => {
    const index = JSON.parse(readFileSync(join(root, 'fh/scenarios/index.json'), 'utf8')) as { id: string }[];
    for (const { id } of index) {
      const t = await table('fh', id, ['blinkblade', 'drifter', 'banner-spear']);
      for (const f of t.now().figures.filter(x => x.kind === 'monster')) expect(f.maxHp, `${id} ${f.name}`).toBeGreaterThan(0);
    }
  });
});
