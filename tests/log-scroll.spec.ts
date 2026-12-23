// The game log follows the newest entry, except while someone has scrolled up to read. Also: Game files say which address they belong to.
import { expect, test } from '@playwright/test';
import { ready } from './play-helpers';

test('the log opens at the newest entry and follows it, but keeps the place of someone reading back', async ({ page }) => {
  await page.goto('/play.html?fixture=salt-vault');
  await page.getByRole('button', { name: 'Host this table' }).click();
  await ready(page);
  const log = page.locator('#game-log');
  const note = async (text: string) => {
    await page.evaluate(t => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'note', text: t }), text);
    await expect(log).toContainText(text);
  };
  for (let i = 1; i <= 40; i++) await note(`Note ${i}.`);
  await page.getByRole('button', { name: 'Game log and rollback' }).click();
  await expect(log).toBeVisible();
  const fromEnd = () => log.evaluate(l => Math.round(l.scrollHeight - l.clientHeight - l.scrollTop));
  expect(await log.evaluate(l => l.scrollHeight - l.clientHeight)).toBeGreaterThan(200);
  await expect.poll(fromEnd).toBeLessThan(3);
  await note('Note 41.');
  await expect.poll(fromEnd).toBeLessThan(3);
  await log.evaluate(l => { l.scrollTop = 60; });
  await note('Note 42.');
  expect(await log.evaluate(l => l.scrollTop)).toBe(60);
  await log.evaluate(l => { l.scrollTop = l.scrollHeight; });
  await note('Note 43.');
  await expect.poll(fromEnd).toBeLessThan(3);
});

test('the Game files panel names the address the files belong to', async ({ page }) => {
  await page.goto('/camp.html');
  await expect(page.getByTestId('gf-origin')).toHaveText(new URL(page.url()).host);
  if (process.env.LINK_SHOT) { await page.getByTestId('game-files').scrollIntoViewIfNeeded(); await page.getByTestId('game-files').screenshot({ path: `${process.env.LINK_SHOT}/files.png` }); }
});
