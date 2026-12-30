// The host is told when the second copy of a game (src/autosave.ts) cannot be written, once, until a write works again.
import { expect, test, type Page } from '@playwright/test';
import { ready } from './play-helpers';

const note = (page: Page, text: string) => page.evaluate(t => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'note', text: t }), text);
/** Every write to IndexedDB fails from now on, until `mend`. */
const breakBackup = (page: Page, name = 'UnknownError') => page.evaluate(n => {
  const w = window as unknown as { realPut?: IDBObjectStore['put']; failedPuts: number };
  w.realPut ??= IDBObjectStore.prototype.put; w.failedPuts = 0;
  IDBObjectStore.prototype.put = () => { w.failedPuts++; throw new DOMException('no second copy', n); };
}, name);
const mend = (page: Page) => page.evaluate(() => { IDBObjectStore.prototype.put = (window as unknown as { realPut: IDBObjectStore['put'] }).realPut; });
const failures = (page: Page) => page.evaluate(() => (window as unknown as { failedPuts: number }).failedPuts);
/** Counts the warnings ever put on the page. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { shown: number }; w.shown = 0;
  new MutationObserver(all => { for (const m of all) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.classList.contains('save-warning')) w.shown++; }).observe(document.body, { childList: true });
});
const shown = (page: Page) => page.evaluate(() => (window as unknown as { shown: number }).shown);

test('at the table: a failed backup is said once, stays through more failures, and clears on the next write that works', async ({ page }) => {
  await page.goto('/play.html?fixture=salt-vault&host');
  await ready(page);
  const warning = page.getByTestId('save-warning');
  await watch(page);
  await note(page, 'Backed up.');
  await expect(warning).toHaveCount(0);

  await breakBackup(page);
  await note(page, 'First failure.');
  await expect(warning).toContainText('not being backed up');
  await expect(warning).not.toContainText('disk space');
  expect((await warning.boundingBox())!.y).toBeLessThan(200); // the gap above the board
  const before = await failures(page);
  await note(page, 'Second failure.');
  await expect.poll(() => failures(page)).toBeGreaterThan(before);
  await expect(warning).toHaveCount(1);
  expect(await shown(page)).toBe(1);
  if (process.env.BACKUP_SHOT) await page.screenshot({ path: `${process.env.BACKUP_SHOT}-table.png` });

  await mend(page);
  await note(page, 'Works again.');
  await expect(warning).toHaveCount(0);

  await breakBackup(page, 'QuotaExceededError');
  await note(page, 'No disk left.');
  await expect(warning).toContainText('disk space');
});

test('in camp: a failed backup is said, and clears on the next write that works', async ({ page }) => {
  await page.goto('/camp.html?bundled');
  await page.getByLabel('Your name').fill('Vessa');
  await page.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(page.getByTestId('camp')).toBeVisible({ timeout: 20_000 });
  const warning = page.getByTestId('save-warning'), chat = page.getByPlaceholder(/say|message|chat/i).first();
  const say = async (text: string) => { await chat.fill(text); await chat.press('Enter'); await expect(page.getByText(text)).toBeVisible(); };
  await expect(warning).toHaveCount(0);
  await breakBackup(page);
  await say('No backup.');
  await expect(warning).toContainText('not being backed up');
  const box = (await warning.boundingBox())!; // at the bottom of the page, not over the characters
  expect(box.y + box.height).toBeGreaterThan(page.viewportSize()!.height - 20);
  if (process.env.BACKUP_SHOT) await page.screenshot({ path: `${process.env.BACKUP_SHOT}-camp.png` });
  await mend(page);
  await say('Backup again.');
  await expect(warning).toHaveCount(0);
});

test('a browser with no IndexedDB: the host is told once, and the notice goes away by itself', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }); });
  await page.clock.install();
  await page.goto('/play.html?fixture=salt-vault&host');
  await ready(page);
  const warning = page.getByTestId('save-warning');
  await expect(warning).toContainText('cannot keep a backup');
  await page.clock.fastForward(16_000);
  await expect(warning).toHaveCount(0);
  await note(page, 'Still playing.');
  await expect(page.locator('#game-log')).toContainText('Still playing.');
  await expect(warning).toHaveCount(0);
});
