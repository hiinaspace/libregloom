// Another player's move redraws the hand while this one is choosing cards.
import { expect, test, type Page } from '@playwright/test';
import { ready, viewOf } from './play-helpers';

const update = async (page: Page, text: string) => { await page.evaluate(t => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: t }), text); await expect(page.locator('#game-log')).toContainText(text); };
const start = async (page: Page) => {
  await page.goto('/play.html?fixture=salt-vault&host'); await ready(page);
  const gm = page.locator('#gm-toggle'); if ((await gm.getAttribute('aria-pressed')) === 'true') await gm.click();
  return (await viewOf(page))!.heroes.find(x => x.seat === 0)!.hand!.map(c => c.name);
};
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}, initiative`) });

test('the keyboard stays on its card', async ({ page }) => {
  const hand = await start(page);
  await card(page, hand[1]).focus(); await update(page, 'One.'); await page.keyboard.press('1');
  await card(page, hand[0]).focus(); await update(page, 'Two.'); await page.keyboard.press('2');
  await expect(page.locator('.pick-zone.filled')).toHaveCount(2);
});

test('a card pressed just before the move is still seen under the pointer, and lands', async ({ page }) => {
  const hand = await start(page);
  const from = (await card(page, hand[1]).boundingBox())!, to = (await page.locator('.pick-zone.primary').boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 10); await page.mouse.down(); await update(page, 'One.');
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  expect((await page.locator('.drag-ghost').boundingBox())!.width).toBeCloseTo(from.width, 0);
  await update(page, 'Two.'); await page.mouse.up();
  await expect(page.locator('.pick-zone.primary.filled')).toHaveCount(1);
});
