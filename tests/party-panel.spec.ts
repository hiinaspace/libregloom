// The party panel: every character's hit points and experience in one place, your own as tabs, and the modifier deck behind a button.
import { expect, test, type Page } from '@playwright/test';
import type { PlayView } from '../src/play/rules';

const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView }).playView());
const open = async (page: Page, state: string) => { await page.goto(`/play.html#bench=${state}`); await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 }); };

test('everyone is listed with hit points and experience, and a row opens that character', async ({ page }) => {
  await open(page, 'cards-three-heroes');
  const v = await viewOf(page), rows = page.locator('#you .party-row');
  await expect(rows).toHaveCount(3);
  for (const [i, x] of v.heroes.entries()) {
    await expect(rows.nth(i)).toContainText(x.name);
    await expect(rows.nth(i).locator('.hp')).toContainText(`${x.hp}/${x.maxHp}`);
    await expect(rows.nth(i).locator('.xp')).toContainText(`${x.xp} XP`);
  }
  await rows.nth(2).click();
  await expect(page.locator('#you h2')).toContainText(v.heroes[2].name);
  await expect(page.locator('#tray .card-list.hand')).toContainText(v.heroes[2].hand![0].name);
  await page.evaluate(id => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'xp', hero: id, delta: 3 }), v.heroes[2].id);
  await expect(rows.nth(2).locator('.xp')).toContainText('3 XP');
  await page.locator('#you .deck-btn').focus();
  await expect(page.locator('.deck-pop')).toContainText(v.heroes[2].name);
});

test('a guest sees the whole party but opens only their own character', async ({ page }) => {
  await open(page, 'guest-joins');
  await expect(page.locator('#you h2')).toBeVisible({ timeout: 15_000 });
  const v = await viewOf(page), name = await page.locator('#you h2').textContent();
  await expect(page.locator('#you .party-row')).toHaveCount(v.heroes.length);
  await expect(page.locator('#you .hero-tab')).toHaveCount(v.controls.length);
  const other = v.heroes.find(x => !v.controls.includes(x.id))!;
  await page.locator('#you .party-row', { hasText: other.name }).click();
  await expect(page.locator('#inspect h2')).toContainText(other.name);
  await expect(page.locator('#you h2')).toHaveText(name!);
});

test('the initiative stays in the middle of a card when it is not your turn', async ({ page }) => {
  await open(page, 'monster-tie');
  const cards = page.locator('.committed-cards .gcard');
  await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) {
    const a = (await card.boundingBox())!, b = (await card.locator('.gc-badge').boundingBox())!;
    expect(Math.abs(a.x + a.width / 2 - b.x - b.width / 2)).toBeLessThan(2);
  }
});
