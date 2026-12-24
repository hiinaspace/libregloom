// The browser keeps a second copy of every hosted game by itself: a closed tab, lost local storage or a full one do not lose it.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readScenarioFile } from '../src/play/scenario-file';
import { ready, viewOf } from './play-helpers';

const note = (page: Page, text: string) => page.evaluate(t => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: t }), text);
const host = async (page: Page) => { await page.goto('/play.html?fixture=salt-vault&host'); await ready(page); };
/** Waits until the second copy holds a move, as a player would have by the time anything goes wrong. */
const kept = (page: Page, text: string) => expect.poll(() => page.evaluate(t => new Promise<boolean>(done => {
  const open = indexedDB.open('libregloom-autosave');
  open.onsuccess = () => { const all = open.result.transaction('sessions').objectStore('sessions').getAll(); all.onsuccess = () => { open.result.close(); done(JSON.stringify(all.result).includes(t)); }; };
}), text)).toBe(true);

test('a closed tab: Continue on the camp page opens the table at its last move, also when local storage is gone', async ({ page, context }) => {
  await page.goto('/camp.html'); await expect(page.getByRole('button', { name: 'Pitch camp' })).toBeVisible();
  await expect(page.getByTestId('continue')).toHaveCount(0); // nothing hosted yet, nothing offered
  await host(page); await note(page, 'Before the crash.'); await expect(page.locator('#game-log')).toContainText('Before the crash.'); await kept(page, 'Before the crash.');
  const before = (await viewOf(page))!;
  await page.close();
  for (const lose of [false, true]) {
    const back = await context.newPage(); await back.goto('/camp.html');
    if (lose) await back.evaluate(() => localStorage.clear());
    const card = back.getByTestId('continue'); await expect(card).toContainText(before.title); await expect(card).toContainText('just now');
    await card.getByRole('button', { name: 'Continue' }).first().click(); await ready(back);
    await expect(back.locator('#game-log')).toContainText('Before the crash.');
    expect((await viewOf(back))!.revision).toBe(before.revision);
    await back.close();
  }
});

test('moves made while local storage is full are in the second copy', async ({ page, context }) => {
  await host(page); await note(page, 'There was room.'); await kept(page, 'There was room.');
  await page.evaluate(() => { let n = 1 << 20; for (let i = 0; n > 0; i++) { try { localStorage.setItem(`filler${i}`, 'x'.repeat(n)); } catch { n = n >> 1; } } });
  await note(page, 'There was none.'); await expect(page.getByTestId('save-warning')).toBeVisible(); await kept(page, 'There was none.');
  await page.close();
  const back = await context.newPage(); await back.goto('/camp.html');
  await back.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('filler')) localStorage.removeItem(k); });
  await back.getByTestId('continue').getByRole('button', { name: 'Continue' }).first().click(); await ready(back);
  await expect(back.locator('#game-log')).toContainText('There was none.');
});

test('every scenario played can be saved to a file afterwards', async ({ page }) => {
  await host(page); await note(page, 'First game.'); await kept(page, 'First game.');
  await host(page); await note(page, 'Second game.'); await kept(page, 'Second game.');
  await page.goto('/camp.html'); const card = page.getByTestId('continue');
  await card.getByText('Earlier games').click();
  await expect(card.getByRole('button', { name: 'Save to a file' })).toHaveCount(2);
  const coming = page.waitForEvent('download'); await card.getByRole('button', { name: 'Save to a file' }).nth(1).click();
  const file = readScenarioFile(readFileSync((await (await coming).path())!, 'utf8'));
  expect(JSON.stringify(file.journal.commands)).toContain('First game.');
});
