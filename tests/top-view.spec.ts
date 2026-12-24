import { expect, test, type Page } from '@playwright/test';

type W = { playScene: { camera: { position: { toArray(): number[] } }; orbit: { target: { toArray(): number[] } } } };
const eye = (page: Page) => page.evaluate(() => { const s = (window as unknown as W).playScene; return [...s.camera.position.toArray(), ...s.orbit.target.toArray()].map(n => Math.round(n * 100) / 100); });

test('leaving the top view goes back to where the player was looking from', async ({ page }) => {
  await page.goto('/play.html?fixture=salt-vault&host=1');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  // The player's own view: panned and zoomed a little.
  await page.mouse.move(900, 330); await page.mouse.wheel(0, -200);
  const still = async () => { let was = ''; await expect.poll(async () => { const now = String(await eye(page)); const same = now === was; was = now; return same; }, { intervals: [200] }).toBe(true); return eye(page); };
  const before = await still(); const button = page.getByRole('button', { name: 'Top view' });
  await button.click(); await expect(button).toHaveAttribute('aria-pressed', 'true');
  const above = await still(); expect(above).not.toEqual(before); expect(Math.abs(above[0] - above[3])).toBeLessThan(.05);
  await button.click(); await expect(button).toHaveAttribute('aria-pressed', 'false');
  const after = await still(); after.forEach((n, i) => expect(n).toBeCloseTo(before[i], 1));
});
