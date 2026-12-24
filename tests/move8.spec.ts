// Round 8, moving and reading the board: a move is drawn by dragging the figure (a click never moves a piece), attack targets show
// who is selectable and who is selected, the initiative bar shows and selects what it stands for, and a monster's and a hero's turn
// cards share one layout in the figure panel. The rules of a drawn path are checked headlessly in tests/engine/draw-path.test.ts.
// LIBREGLOOM_SHOTS=<dir> saves 1440x900 screenshots.
import { openTable } from './play-helpers';
import { expect, test, type Page } from '@playwright/test';
import { zooDeck, bundledFixture } from '../src/content/zoo';
import type { Action, PlayView } from '../src/play/rules';
import { hexKey, type Hex } from '../src/hex';

const shots = process.env.LIBREGLOOM_SHOTS;
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const submit = (page: Page, action: Action) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), action);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const draft = (page: Page) => page.evaluate(() => (window as unknown as { playDraw(): { route: Hex[]; why?: string; live?: boolean } | null }).playDraw());
const screenOf = (page: Page, hex: Hex) => page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
async function open(page: Page, name: string, query = '') {
  await page.goto(`/play.html?fixture=${name}&host=1&monsterDelay=0${query}`);
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  // A zoo fixture opens in GM mode, where any piece drags anywhere; the plain rules are what these tests are about.
  const gm = page.locator('#gm-toggle');
  if ((await gm.getAttribute('aria-pressed')) === 'true') await gm.click();
}
async function toRope(page: Page, name: string, keys: [string, string]) {
  const fixture = bundledFixture(name)!;
  const cardOf = (key: string) => [...zooDeck, ...(fixture.cards ?? [])].filter((c, i, all) => all.findIndex(x => x.id === c.id) === i).findIndex(c => c.id === key) + 1;
  for (const hero of fixture.figures.filter(f => f.kind === 'hero')) {
    const hand = fixture.hands![hero.id]!.hand!;
    const cards = (hero.id === 'rope' ? keys : hand.slice(0, 2)).map(cardOf) as [number, number];
    await submit(page, { type: 'plan', plan: { cards, lead: cards[0] }, hero: hero.id });
  }
  for (let guard = 0; guard < 8; guard++) {
    const v = (await viewOf(page))!;
    if (v.current?.kind === 'hero' && v.current.id === 'rope') return;
    await submit(page, { type: 'end-turn' });
    await page.waitForFunction(n => (window as unknown as { playView(): PlayView }).playView().revision > n, v.revision);
  }
}
/** Presses on a figure and drags through the hexes, in order, with the pointer held; releases on the last (or leaves the button down when `hold`). */
async function drag(page: Page, from: Hex, through: Hex[], hold = false) {
  const start = await screenOf(page, from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const h of through) { const at = await screenOf(page, h); await page.mouse.move(at.x, at.y, { steps: 4 }); }
  if (!hold) await page.mouse.up();
}
const RING = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([q, r]) => ({ q, r }));
const around = (c: Hex, i: number): Hex => ({ q: c.q + RING[((i % 6) + 6) % 6].q, r: c.r + RING[((i % 6) + 6) % 6].r });
type Move = Extract<NonNullable<NonNullable<PlayView['hero']>['choice']>, { kind: 'move' }>;
/** Three neighbours in a row around the figure that cost one point each, in ring order (each touches the next, the last also touches the figure). */
function ringOfThree(v: PlayView, me: Hex): Hex[] {
  const c = v.hero!.choice as Move;
  const cheap = new Set(c.hexes.filter(o => o.cost === 1).map(o => hexKey(o.hex)));
  for (let i = 0; i < 6; i++) { const r = [around(me, i), around(me, i + 1), around(me, i + 2)]; if (r.every(h => cheap.has(hexKey(h)))) return r; }
  throw Error('no free ring of three beside the figure');
}
async function strideTurn(page: Page) {
  await open(page, 'zoo/hero-moves');
  await toRope(page, 'zoo/hero-moves', ['hero-stride', 'hero-vault']);
  await page.getByRole('button', { name: 'Use bottom of Stride' }).click();
  await expect(page.locator('.hero-step')).toBeVisible();
  return (await viewOf(page))!;
}

test('a move is drawn by dragging: the detour is the path played, the budget is shown, and confirm commits it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const v0 = await strideTurn(page);
  const me = v0.figures.find(f => f.id === 'rope')!.hex;
  const route = ringOfThree(v0, me);
  await expect(page.locator('#decision')).toContainText('drag your figure');
  await drag(page, me, route);
  // Staged, not played: the figure has not moved, the ghost and the line show, and the bar says what the path costs.
  const d = (await draft(page))!;
  expect(d.route.map(hexKey)).toEqual([me, ...route].map(hexKey));
  expect(d.live).toBe(false);
  await expect(page.locator('#decision')).toContainText('3 hexes, 3 of 4 points, 1 left');
  expect((await viewOf(page))!.revision).toBe(v0.revision);
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(me);
  expect(await page.evaluate(() => (window as unknown as { playScene: { markCount(): number } }).playScene.markCount())).toBeGreaterThan(2);
  await shot(page, 'move8-drawn-detour');
  // Something else at the table meanwhile (a note, a character changing hands) leaves the path alone.
  const staged = (await draft(page))!.route;
  await page.evaluate(() => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: 'Mind the trap.' }));
  await expect(page.locator('#game-log')).toContainText('Mind the trap.');
  expect((await draft(page))?.route).toEqual(staged);
  await page.getByRole('button', { name: 'Confirm move', exact: true }).click();
  await expect(page.locator('#game-log')).toContainText('Ropewright moves 3 hexes');
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(route[2]);
  expect(errors).toEqual([]);
});

test('a staged path is dropped when a figure moves meanwhile', async ({ page }) => {
  const v = await strideTurn(page); const me = v.figures.find(f => f.id === 'rope')!.hex; const route = ringOfThree(v, me);
  await drag(page, me, route);
  expect((await draft(page))?.route).toHaveLength(4);
  const taken = new Set([...v.figures.map(f => hexKey(f.hex)), ...v.board.props.flatMap(p => p.hexes.map(hexKey)), ...route.map(hexKey)]);
  const free = v.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles).find(h => !taken.has(hexKey(h)))!;
  const foe = v.figures.find(f => f.kind === 'monster')!;
  await page.locator('#gm-toggle').click(); // moving a figure by hand is GM mode's
  expect((await draft(page))?.route).toHaveLength(4);
  await page.evaluate(([figure, hex]) => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'gm', edit: { kind: 'teleport', figure, hex } }), [foe.id, free] as const);
  await expect.poll(async () => (await viewOf(page))!.figures.find(f => f.id === foe.id)!.hex).toEqual(free);
  await expect.poll(() => draft(page)).toBeNull();
});

test('a path may loop back to the figure\'s own hex', async ({ page }) => {
  const v0 = await strideTurn(page);
  const me = v0.figures.find(f => f.id === 'rope')!.hex;
  const [a, b] = ringOfThree(v0, me);
  await drag(page, me, [a, b, me]);
  expect((await draft(page))!.route.map(hexKey)).toEqual([me, a, b, me].map(hexKey));
  await expect(page.getByRole('button', { name: 'Confirm move', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Confirm move', exact: true }).click();
  await expect(page.locator('#game-log')).toContainText('Ropewright moves 3 hexes');
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(me);
});

test('an enemy hex is refused as it is drawn, with the reason; dragging back retraces a step', async ({ page }) => {
  const v0 = await strideTurn(page);
  const me = v0.figures.find(f => f.id === 'rope')!.hex;
  const hound = v0.figures.find(f => f.id === 'hound-1')!.hex;
  // Walk toward the hound along the engine's own path to a hex beside it, then onto the hound itself.
  const c = v0.hero!.choice as Move;
  const dist = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  const beside = c.hexes.filter(o => dist(o.hex, hound) === 1).sort((x, y) => x.cost - y.cost)[0];
  await drag(page, me, [...beside.path.slice(1), hound], true);
  await expect(page.locator('#drag-note')).toContainText(/enemy/i);
  expect((await draft(page))!.route.map(hexKey)).toEqual(beside.path.map(hexKey));
  // Back onto the hex before the last one takes a step off the path.
  const prev = beside.path.at(-2)!;
  const at = await screenOf(page, prev);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  expect((await draft(page))!.route.map(hexKey)).toEqual(beside.path.slice(0, -1).map(hexKey));
  await shot(page, 'move8-refused-step');
  await page.mouse.up();
  // Over the budget is refused too: five steps cost five points.
  await page.getByRole('button', { name: 'Clear path' }).click();
  const far = [around(me, 0), around(me, 1), around(me, 2), around(me, 3), around(me, 4)];
  await drag(page, me, far, true);
  const d = (await draft(page))!;
  expect(d.route.length).toBeLessThanOrEqual(5);
  await page.mouse.up();
});

test('a click never moves a piece: it shows the shortest way and the figure stays until confirm', async ({ page }) => {
  const v0 = await strideTurn(page);
  const c = v0.hero!.choice as Move;
  const dist = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  const far = c.hexes.filter(o => o.cost >= 2).sort((a, b) => Math.min(...v0.figures.map(f => dist(b.hex, f.hex))) - Math.min(...v0.figures.map(f => dist(a.hex, f.hex))))[0];
  const at = await screenOf(page, far.hex);
  await page.mouse.click(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('#decision')).toContainText(`${far.path.length - 1} hex`);
  expect((await viewOf(page))!.revision).toBe(v0.revision);
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(v0.figures.find(f => f.id === 'rope')!.hex);
  await page.keyboard.press('Escape');
  expect(await draft(page)).toBeNull();
  // The keyboard's way to the same move: click shows it, Enter confirms.
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press('Enter');
  await expect(page.locator('#game-log')).toContainText('Ropewright moves');
});

test('by hand: a table that resolves cards itself still moves by drawn path, and a click on a hex only explains', async ({ page }) => {
  await open(page, 'zoo/hero-elements-hand');
  await toRope(page, 'zoo/hero-elements-hand', ['hero-kindle', 'hero-gust']);
  await submit(page, { type: 'use', card: 'basic', half: 'bottom' });
  await expect(page.locator('#decision')).toContainText('drag your figure along the path');
  const v0 = (await viewOf(page))!;
  const me = v0.figures.find(f => f.id === 'rope')!.hex;
  const free = RING.map((_, i) => around(me, i)).filter(h => v0.board.rooms.some(r => r.revealed && r.tiles.some(t => hexKey(t) === hexKey(h))) && !v0.figures.some(f => hexKey(f.hex) === hexKey(h)));
  expect(free.length).toBeGreaterThan(1);
  const at = await screenOf(page, free[0]);
  await page.mouse.click(at.x, at.y);
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(me);
  await drag(page, me, [free[0]]);
  await expect(page.locator('#decision')).toContainText('1 hex, 1 of 2 points');
  await page.getByTestId('confirm-move').click();
  await expect(page.locator('#game-log')).toContainText('moves 1 hex');
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(free[0]);
});

test('attack targets: a pickable figure is ringed and breathing, a picked one is solid and numbered, and the bar names them in order', async ({ page }) => {
  await open(page, 'zoo/hero-attacks');
  await toRope(page, 'zoo/hero-attacks', ['hero-bolt', 'hero-jab']);
  await page.getByRole('button', { name: 'Use top of Bolt' }).click();
  const v0 = (await viewOf(page))!;
  const c = v0.hero!.choice as Extract<NonNullable<NonNullable<PlayView['hero']>['choice']>, { kind: 'attack' }>;
  expect(c.targets.length).toBeGreaterThanOrEqual(2);
  const marks = () => page.evaluate(() => (window as unknown as { playScene: { targetMarks(): { selectable: number; picked: number } } }).playScene.targetMarks());
  expect(await marks()).toEqual({ selectable: c.targets.length, picked: 0 });
  await expect(page.locator('#decision')).toContainText('Selected: nobody yet');
  await shot(page, 'move8-targets-selectable');
  const [first, second] = c.targets;
  for (const id of [second, first]) {
    const f = v0.figures.find(x => x.id === id)!;
    const at = await screenOf(page, f.hex);
    await page.mouse.click(at.x, at.y);
  }
  const label = (id: string) => v0.figures.find(x => x.id === id)!.label;
  await expect(page.locator('#decision')).toContainText(`Selected: 1. ${label(second)}, 2. ${label(first)}`);
  expect(await marks()).toEqual({ selectable: c.targets.length - 2, picked: 2 });
  await shot(page, 'move8-targets-selected');
});

test('the initiative bar: pointing shows the cards and rings the figures, a click centres and selects', async ({ page }) => {
  await open(page, 'zoo/monster-round');
  const hand = bundledFixture('zoo/monster-round')!.hands!.rope!.hand!;
  await toRope(page, 'zoo/monster-round', [hand[0], hand[1]]);
  const v = (await viewOf(page))!;
  const monster = page.locator('#order li.monster').first();
  void v;
  await monster.hover();
  await expect(page.locator('#order-pop')).toBeVisible();
  await expect(page.locator('#order-pop .gcard')).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { playScene: { emphasized(): number } }).playScene.emphasized())).toBe(v.figures.filter(f => f.kind === 'monster' && f.alive).length);
  await shot(page, 'move8-order-monster');
  const hero = page.locator('#order li.hero').first();
  await hero.hover();
  await expect(page.locator('#order-pop .gcard')).toHaveCount(2);
  // The popup is pointer-reachable: moving from the initiative portrait onto a
  // card keeps it open and lets its individual icon explanations appear.
  await page.locator('#order-pop .gc-badge').first().hover();
  await expect(page.locator('#order-pop')).toBeVisible();
  await expect(page.locator('#gloss-tip .gt-name')).toHaveText('Initiative');
  await shot(page, 'move8-order-hero');
  await page.mouse.move(700, 600);
  await expect(page.locator('#order-pop')).toBeHidden();
  await monster.click();
  await expect(page.locator('#inspect')).toBeVisible();
  const f = (await viewOf(page))!.figures.find(x => x.kind === 'monster')!;
  await expect(page.locator('#inspect')).toHaveAttribute('data-figure', f.id);
});

test('the figure panel: a monster and a hero show their turn cards in one layout', async ({ page }) => {
  await open(page, 'zoo/monster-round');
  const hand = bundledFixture('zoo/monster-round')!.hands!.rope!.hand!;
  await toRope(page, 'zoo/monster-round', [hand[0], hand[1]]);
  const box = async (who: string) => {
    await page.locator(`#order li[data-order="${who}"]`).click();
    const row = page.locator('#inspect .fp-cards');
    await expect(row).toBeVisible();
    return { cards: await row.locator('.gcard').count(), size: await row.locator('.gcard').first().boundingBox(), where: await row.boundingBox() };
  };
  const v = (await viewOf(page))!;
  const mon = await box(v.monsterClasses[0].classId);
  const hero = await box('rope');
  expect(mon.cards).toBe(1); expect(hero.cards).toBe(2);
  expect(hero.size!.width).toBeGreaterThanOrEqual(190);
  expect(Math.round(mon.size!.width)).toBe(Math.round(hero.size!.width));
  expect(Math.round(mon.where!.x)).toBe(Math.round(hero.where!.x));
  await shot(page, 'move8-panel-hero');
  await page.locator(`#order li[data-order="${v.monsterClasses[0].classId}"]`).click();
  await shot(page, 'move8-panel-monster');
});

test('the initiative bar drops a monster group as soon as its last figure dies, and not before', async ({ page }) => {
  await open(page, 'zoo/monster-round');
  const hand = bundledFixture('zoo/monster-round')!.hands!.rope!.hand!;
  await toRope(page, 'zoo/monster-round', [hand[0], hand[1]]);
  const v = (await viewOf(page))!;
  const classId = v.figures.find(f => f.kind === 'monster' && f.alive)!.classId;
  const group = v.figures.filter(f => f.kind === 'monster' && f.alive && f.classId === classId);
  const entry = page.locator(`#order li[data-order="${classId}"]`);
  const kill = (figure: string) => page.evaluate(id => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'gm', edit: { kind: 'hp', figure: id, hp: 0 } }), figure);
  expect(group.length).toBeGreaterThan(1);
  await expect(entry).toHaveCount(1);
  const gm = page.locator('#gm-toggle'), commit = page.getByRole('button', { name: 'Commit changes' });
  await gm.click();
  for (const [i, f] of group.slice(1).entries()) {
    await kill(f.id);
    await expect.poll(async () => (await viewOf(page))!.figures.filter(x => x.classId === classId && x.alive).length).toBe(group.length - 1 - i);
  }
  await commit.click();
  await expect(entry).toHaveCount(1);
  await kill(group[0].id);
  await commit.click();
  await expect(entry).toHaveCount(0);
  await expect(page.locator('#order li.hero').first()).toBeVisible();
});

test('a guest on turn when the scenario ends is no longer told how to move and attack', async ({ page, context }) => {
  test.setTimeout(60_000);
  const seats = await openTable(context, page, 'Scenario_Campaign_001');
  const submit = (p: Page, a: object) => p.evaluate(x => (window as unknown as { playSubmit(a: object): void }).playSubmit(x), a);
  for (const x of seats) { const h = (await viewOf(x.page))!.heroes.find(y => y.seat === x.seat)!; await submit(x.page, { type: 'plan', hero: h.id, plan: { cards: [h.hand![0].id, h.hand![1].id], lead: h.hand![0].id } }); }
  await expect.poll(async () => (await viewOf(page))!.phase).toBe('turns');
  // On to a guest's turn, whoever comes before.
  let guest: Page | undefined;
  await expect.poll(async () => {
    const v = (await viewOf(page))!, c = v.current; const seat = c?.kind === 'hero' ? v.heroes.find(h => h.id === c.id)!.seat : null;
    guest = seat ? seats.find(s => s.seat === seat)?.page : undefined;
    if (!guest) await submit(page, { type: 'end-turn' });
    return Boolean(guest);
  }, { timeout: 20_000 }).toBe(true);
  await submit(page, { type: 'result', result: 'won', reason: 'Declared by the table.' });
  await expect(guest!.locator('#decision')).toContainText('Scenario won.');
  await expect(guest!.locator('#decision')).not.toContainText('drag your figure');
});
