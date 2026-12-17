// Character turns in the browser: a played half is offered one action at a time, the board shows the legal hexes and
// targets, an area is placed and turned, and every pick is a logged command. The rules themselves are checked
// headlessly in tests/engine/hero-turn.test.ts. Set LIBREGLOOM_SHOTS=<dir> to save 1440x900 screenshots of a move
// choice, an area placement and a finished attack.
import { expect, test, type Page } from '@playwright/test';
import { zooDeck, bundledFixture } from '../src/content/zoo';
import type { Action, PlayView } from '../src/play/rules';
import type { Hex } from '../src/hex';

const shots = process.env.LIBREGLOOM_SHOTS;
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const submit = (page: Page, action: Action) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), action);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
async function open(page: Page, name: string) {
  await page.goto(`/play.html?fixture=${name}&host=1&monsterDelay=0`);
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
}
async function clickHex(page: Page, hex: Hex) {
  const at = await page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
  await page.mouse.click(at.x, at.y);
}
/** Selection for every hero (the rope takes the named cards and leads with the first), then passes turns until it is the rope's. */
async function toRope(page: Page, name: string, keys: [string, string]) {
  const fixture = bundledFixture(name)!;
  const id = (key: string) => [...zooDeck, ...(fixture.cards ?? [])].findIndex(c => c.id === key) + 1;
  const cardOf = (key: string) => [...zooDeck, ...(fixture.cards ?? [])].filter((c, i, all) => all.findIndex(x => x.id === c.id) === i).findIndex(c => c.id === key) + 1;
  void id;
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

test('a move: the table lights the legal hexes, shows the path of the one picked, and goes when asked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page, 'zoo/hero-moves');
  await toRope(page, 'zoo/hero-moves', ['hero-stride', 'hero-vault']);
  await page.getByRole('button', { name: 'Use bottom of Stride' }).click();
  const panel = page.locator('.hero-step');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('bottom of Stride');
  await expect(panel).toContainText('Move 4: click a green hex');
  const v = (await viewOf(page))!;
  const choice = v.hero!.choice as Extract<NonNullable<NonNullable<PlayView['hero']>['choice']>, { kind: 'move' }>;
  expect(choice.hexes.length).toBeGreaterThan(5);
  // A hex clear of every figure, so the click cannot land on a standee.
  const dist = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  const far = choice.hexes.filter(o => o.cost >= 2).sort((a, b) => Math.min(...v.figures.map(f => dist(b.hex, f.hex))) - Math.min(...v.figures.map(f => dist(a.hex, f.hex))))[0];
  await clickHex(page, far.hex);
  await expect(panel).toContainText(`Path of ${far.path.length - 1}`);
  await page.waitForFunction(() => document.querySelector('#stage')?.getAttribute('data-ready') === 'ready');
  await shot(page, 'hero-move-choice');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(page.locator('#game-log')).toContainText(`Ropewright moves ${far.path.length - 1} hex`);
  await expect(page.locator('.hero-step')).toHaveCount(0);
  expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(far.hex);
  expect(errors).toEqual([]);
});

test('an area: placed on the board, turned with Rotate, and every enemy under it is attacked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page, 'zoo/hero-areas');
  await toRope(page, 'zoo/hero-areas', ['hero-cleave', 'hero-burst']);
  await page.getByRole('button', { name: 'Use top of Cleave' }).click();
  const panel = page.locator('.hero-step');
  await expect(panel).toContainText('Turn the area to face your targets');
  await page.waitForFunction(() => document.querySelector('#stage')?.getAttribute('data-ready') === 'ready');
  await shot(page, 'hero-area-placement');
  const rotate = page.getByRole('button', { name: 'Rotate the area' });
  if (await rotate.isEnabled()) await rotate.click();
  await expect(panel.getByRole('button', { name: /^Attack \d enem/ })).toBeEnabled();
  await panel.getByRole('button', { name: /^Attack \d enem/ }).click();
  await expect(page.locator('#game-log')).toContainText('attacks Gravel Hound');
  await expect(page.locator('#turn .draw')).toContainText('attacks Gravel Hound');
  await page.waitForFunction(() => document.querySelector('#stage')?.getAttribute('data-ready') === 'ready');
  await shot(page, 'hero-attack-done');
  expect(errors).toEqual([]);
});

test('skipping an action asks nothing but is logged as a ruling when a reason is given', async ({ page }) => {
  await open(page, 'zoo/hero-attacks');
  await toRope(page, 'zoo/hero-attacks', ['hero-jab', 'hero-bolt']);
  await page.getByRole('button', { name: 'Use top of Jab' }).click();
  await page.getByLabel('Reason for skipping').fill('the table agreed');
  await page.getByRole('button', { name: 'Skip this action' }).click();
  await expect(page.locator('#game-log')).toContainText('skips Attack 2');
  await expect(page.locator('#game-log')).toContainText('ruling by seat 1: the table agreed');
  await page.getByRole('button', { name: 'End turn' }).click();
});
