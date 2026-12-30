// The browser keeps a second copy of every hosted game by itself: a closed tab, lost local storage or a full one do not lose it.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readScenarioFile } from '../src/play/scenario-file';
import { hostAddressOf, ready, viewOf } from './play-helpers';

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

test('a crash that left an older game in local storage: the newer copy wins, through Continue and at the host address itself', async ({ page, context }) => {
  await host(page); await note(page, 'An early move.'); await kept(page, 'An early move.');
  // What Firefox has on disk when it is killed: local storage as it was some seconds ago, and the second copy as of the last move.
  const older = await page.evaluate(() => JSON.stringify(localStorage));
  await note(page, 'The last move.'); await kept(page, 'The last move.');
  const at = (await viewOf(page))!.revision, address = await hostAddressOf(page);
  await page.close();
  for (const way of ['continue', 'address']) {
    const back = await context.newPage(); await back.goto('/camp.html');
    await back.evaluate(o => { localStorage.clear(); for (const [k, v] of Object.entries(JSON.parse(o) as Record<string, string>)) localStorage.setItem(k, v); }, older);
    if (way === 'continue') await back.getByTestId('continue').getByRole('button', { name: 'Continue' }).first().click(); else await back.goto(address);
    await ready(back);
    await expect(back.locator('#game-log'), way).toContainText('The last move.');
    expect((await viewOf(back))!.revision).toBe(at);
    await back.close();
  }
  // And the other way round: a move that only local storage has is not undone by the copy.
  const last = await context.newPage(); await last.goto(address); await ready(last);
  await last.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new Error('no second copy'); }; });
  await note(last, 'Only in local storage.'); await expect(last.locator('#game-log')).toContainText('Only in local storage.');
  await last.reload(); await ready(last);
  await expect(last.locator('#game-log')).toContainText('Only in local storage.');
});

test('moves made while local storage is full are in the second copy', async ({ page, context }) => {
  await host(page); await note(page, 'There was room.'); await kept(page, 'There was room.');
  await page.evaluate(() => { let n = 1 << 20; for (let i = 0; n > 0; i++) { try { localStorage.setItem(`filler${i}`, 'x'.repeat(n)); } catch { n = n >> 1; } } });
  await note(page, 'There was none.'); await expect(page.getByTestId('save-warning')).toBeVisible(); await kept(page, 'There was none.');
  await expect(page.getByTestId('save-warning')).not.toContainText('backed up'); // nothing is lost from the second copy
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

test('the host opens the same game in a second tab: it is refused, the first plays on, and takes over with every move once the first is closed', async ({ page, context }) => {
  await host(page); await note(page, 'Before the second tab.'); await kept(page, 'Before the second tab.');
  const address = await hostAddressOf(page);
  for (const way of ['address', 'continue']) {
    const second = await context.newPage();
    if (way === 'address') await second.goto(address);
    else { await second.goto('/camp.html'); await second.getByTestId('continue').getByRole('button', { name: 'Continue' }).first().click(); }
    await expect(second.locator('#flow-end'), way).toContainText('This table is open in another tab', { timeout: 15_000 });
    await note(page, `Played on, ${way}.`); await kept(page, `Played on, ${way}.`);
    if (way === 'address') { await second.close(); continue; }
    const at = (await viewOf(page))!.revision;
    await page.close();
    await second.getByRole('button', { name: 'Try again' }).click(); await ready(second);
    await expect(second.locator('#game-log')).toContainText('Played on, continue.');
    expect((await viewOf(second))!.revision).toBe(at);
  }
});

test('a camp opened in a second tab is refused too', async ({ page, context }) => {
  await page.goto('/camp.html?bundled'); await page.getByLabel('Your name').fill('Hiral'); await page.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(page.getByTestId('camp')).toBeVisible({ timeout: 20_000 });
  const second = await context.newPage(); await second.goto(await hostAddressOf(page));
  await expect(second.locator('body')).toContainText('another tab', { timeout: 15_000 });
});
