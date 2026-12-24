// Marks: any player can drop one (Mark, optionally click the thing, a note), it is kept in this browser, a guest's reaches the host,
// and the export is a zip of JSON. Set LIBREGLOOM_FB7=<dir> to save 1440x900 screenshots.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { openTable, viewOf } from './play-helpers';

const out = process.env.LIBREGLOOM_FB7;
if (out) mkdirSync(out, { recursive: true });
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });

test.use({ viewport: { width: 1440, height: 900 } });

test('a mark: aim, note, kept in storage, listed, exported as a zip of JSON', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag');
  await ready(page);
  await page.waitForTimeout(800);
  await shot(page, 'mark-button');
  await page.locator('.fb-fab').click();
  await expect(page.locator('.fb-banner')).toContainText('Click what is wrong');
  await shot(page, 'mark-aim');
  await page.mouse.click(700, 380);
  await expect(page.locator('.fb-dialog')).toBeVisible();
  await page.locator('.fb-chip', { hasText: 'confusing' }).click();
  await page.locator('.fb-note').fill('The trap token did nothing when I clicked it');
  await shot(page, 'mark-dialog');
  await page.locator('.fb-dialog .fb-primary').click();
  await expect(page.locator('.fb-dialog')).toHaveCount(0);
  await expect(page.locator('.fb-count')).toHaveText('1');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? 'null'));
  expect(stored.marks).toHaveLength(1);
  expect(stored.marks[0]).toMatchObject({ note: 'The trap token did nothing when I clicked it', tag: 'confusing', role: expect.stringMatching(/host|solo/) });
  expect(stored.marks[0].pin.x).toBeGreaterThan(0);
  expect(stored.marks[0].trail.some((e: { kind: string }) => e.kind === 'click')).toBe(true);
  // No mouse-move stream and no typed text in the trail.
  expect(JSON.stringify(stored.marks[0].trail)).not.toContain('The trap token');
  expect(stored.marks[0].trail.every((e: { kind: string }) => e.kind !== 'move' && e.kind !== 'mousemove')).toBe(true);
  expect(stored.marks[0].image?.data.length ?? 0).toBeGreaterThan(500);

  await page.locator('.fb-list-btn').click();
  await expect(page.locator('.fb-panel li')).toHaveCount(1);
  await shot(page, 'mark-panel');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export zip' }).click();
  const file = await (await download).path();
  const zip = unzipSync(new Uint8Array(readFileSync(file)));
  const names = Object.keys(zip);
  expect(names).toEqual(expect.arrayContaining(['README.txt', 'manifest.json', 'errors.json', 'trail.json']));
  expect(names.some(n => /^marks\/001-.*\.json$/.test(n))).toBe(true);
  expect(names.some(n => /^marks\/001-.*\.(webp|png|jpg)$/.test(n))).toBe(true);
  expect(JSON.parse(strFromU8(zip['manifest.json'])).marks).toHaveLength(1);
});

test('Escape cancels aiming and Enter marks without pointing; deleting a mark removes it', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag');
  await ready(page);
  await page.locator('.fb-fab').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.fb-aim')).toHaveCount(0);
  await page.locator('.fb-fab').click();
  await page.keyboard.press('Enter');
  await page.locator('.fb-note').fill('no pin');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.fb-count')).toHaveText('1');
  await page.locator('.fb-list-btn').click();
  await page.locator('.fb-panel .fb-x[title="Delete this mark"]').click();
  await expect(page.locator('.fb-count')).toBeHidden();
});

test('a page error is kept even when nobody marks anything', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag');
  await ready(page);
  await page.evaluate(() => setTimeout(() => { throw new Error('boom from a test'); }, 0));
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? '{"errors":[]}').errors.length)).toBeGreaterThan(0);
});

test('a guest\'s mark reaches the host with its screenshot and is acknowledged', async ({ context, page }) => {
  const seats = await openTable(context, page, 'Scenario_Campaign_001');
  const guest = seats[1].page;
  await guest.locator('.fb-fab').click();
  await guest.keyboard.press('Enter');
  await guest.locator('.fb-note').fill('guest says: the door is odd');
  await guest.keyboard.press('Control+Enter');
  await expect(page.locator('.fb-toast')).toContainText('marked something');
  await expect(page.locator('.fb-toast')).toContainText('the door is odd');
  // Host and guest are two pages of one browser here, so they share this storage: wait for the host's copy (it says who sent it).
  const mark = () => page.evaluate(() => (JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? 'null').marks as { from?: { seat: number }; note: string; image?: unknown; revision: number }[]).find(m => m.note.includes('door is odd')));
  await expect.poll(async () => (await mark())?.from?.seat).toBe(1);
  const got = (await mark())!;
  expect(got.revision).toBe((await viewOf(guest))!.revision);
  await expect.poll(() => guest.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? 'null').marks.some((m: { sent?: boolean }) => m.sent))).toBe(true);
  await shot(page, 'host-got-mark');
});

test('a screenshot local storage had to let go is still in the export', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag'); await ready(page);
  await page.locator('.fb-fab').click(); await page.mouse.click(700, 380); await page.locator('.fb-note').fill('Look here'); await page.locator('.fb-dialog .fb-primary').click();
  await expect(page.locator('.fb-count')).toHaveText('1');
  await page.evaluate(() => { const k = 'libregloom-feedback:v1'; const s = JSON.parse(localStorage.getItem(k)!); delete s.marks[0].image; localStorage.setItem(k, JSON.stringify(s)); });
  await page.reload(); await ready(page);
  await page.locator('.fb-list-btn').click();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export zip' }).click();
  const names = Object.keys(unzipSync(new Uint8Array(readFileSync((await (await download).path())!))));
  expect(names.some(n => /^marks\/001-.*\.(webp|png|jpg)$/.test(n))).toBe(true);
});
