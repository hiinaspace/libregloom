// A browser whose storage is full must not stop the game: moves still count, and the host is told they are not being saved.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { readScenarioFile } from '../src/play/scenario-file';
import { ready } from './play-helpers';

/** Fills this origin's storage to the last character, or empties what it filled. */
const fill = (page: Page) => page.evaluate(() => {
  let n = 0;
  for (let size = 1 << 20; size >= 1; size >>= 1) for (;;) { try { localStorage.setItem(`filler:${n}`, 'x'.repeat(size)); n++; } catch { break; } }
});
const empty = (page: Page) => page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('filler:')) localStorage.removeItem(k); });
const note = (page: Page, text: string) => page.evaluate(t => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'note', text: t }), text);

test('a full browser storage does not stop the table, says so, and saving picks up again', async ({ page }) => {
  await page.goto('/play.html?fixture=salt-vault');
  await page.getByRole('button', { name: 'Host this table' }).click();
  await ready(page);
  const log = page.locator('#game-log'), warning = page.getByTestId('save-warning');
  await note(page, 'Saved note.');
  await expect(log).toContainText('Saved note.');
  await expect(warning).toHaveCount(0);

  await fill(page);
  await note(page, 'Note with no room left.');
  await expect(log).toContainText('Note with no room left.');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('not being saved');
  if (process.env.SAVE_SHOT) await page.screenshot({ path: process.env.SAVE_SHOT });

  await empty(page);
  await note(page, 'Room again.');
  await expect(warning).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(log).toContainText('Note with no room left.');
  await expect(log).toContainText('Room again.');
});

test('the file the warning asks for has the moves storage had no room for, and opens in another browser', async ({ page, browser }) => {
  await page.goto('/play.html?fixture=salt-vault');
  await page.getByRole('button', { name: 'Host this table' }).click();
  await ready(page);
  await note(page, 'Saved note.');
  await fill(page);
  await note(page, 'Note with no room left.');
  await expect(page.getByTestId('save-warning')).toBeVisible();
  await page.locator('[data-drawer="table-panel"]').click();
  const coming = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save scenario' }).click();
  const file = (await (await coming).path())!;
  const saved = readScenarioFile(readFileSync(file, 'utf8'));
  expect(saved.journal.commands.map(c => (c.action as { text?: string }).text).filter(Boolean)).toEqual(['Saved note.', 'Note with no room left.']);

  const elsewhere = await (await browser.newContext({ baseURL: new URL(page.url()).origin })).newPage();
  await elsewhere.goto('/play.html?fixture=salt-vault');
  await elsewhere.getByRole('button', { name: 'Host this table' }).click();
  await ready(elsewhere);
  await elsewhere.locator('[data-drawer="table-panel"]').click();
  const choose = elsewhere.waitForEvent('filechooser');
  await elsewhere.getByRole('button', { name: 'Load scenario…' }).click();
  await (await choose).setFiles(file);
  await elsewhere.getByRole('button', { name: 'Load it' }).click();
  await expect(elsewhere.locator('#game-log')).toContainText('Note with no room left.', { timeout: 20_000 });
  await elsewhere.context().close();
});

test('a camp keeps working with a full storage, and a new camp says why it cannot start', async ({ page }) => {
  await page.goto('/camp.html');
  await page.getByLabel('Your name').fill('Vessa');
  await page.getByLabel(/bundled demo party/).check();
  await page.getByRole('button', { name: 'Pitch camp' }).click();
  const chat = page.getByPlaceholder(/say|message|chat/i).first();
  await expect(chat).toBeVisible({ timeout: 20_000 });
  await fill(page);
  await chat.fill('Still here.');
  await chat.press('Enter');
  await expect(page.getByText('Still here.')).toBeVisible();
  await expect(page.getByTestId('save-warning')).toBeVisible();

  const other = await page.context().newPage();
  await other.goto('/camp.html');
  await other.getByLabel('Your name').fill('Bram');
  await other.getByLabel(/bundled demo party/).check();
  await other.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(other.getByText(/storage is full, so a new game cannot be saved/)).toBeVisible();
});
