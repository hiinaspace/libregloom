// Replay: any log entry plays again on one screen only, the live table waits for it, the host's reset names what it undoes,
// and a guest replays from views the host sends. Uses the bundled rules-zoo boards, so it runs without a private import.
import { expect, test, type Page } from '@playwright/test';
import type { Action, PlayView } from '../src/play/rules';
import { joinRoom, roomLink } from './play-helpers';
import { newWindow } from './windows';

const shots = process.env.LIBREGLOOM_PLAY_SCREENSHOTS;
test.use({ viewport: { width: 1440, height: 900 } });
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
const send = (page: Page, action: Action) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), action);
/** One hand edit, committed as its own ruling (fixture tables open in GM mode, where a bare edit waits to be committed). */
const edit = (page: Page, e: unknown) => send(page, { type: 'gm-commit', actions: [{ type: 'gm', edit: e }], summary: ['edit'] } as unknown as Action);
const hexOf = async (page: Page, id: string) => (await viewOf(page))!.figures.find(f => f.id === id)!.hex;
async function open(page: Page, name: string) {
  await page.goto(`/play.html?fixture=${name}&host=1`);
  await ready(page);
  // Fixture tables open in GM mode, which stages every edit; these specs play the journal directly.
  if ((await page.locator('#gm-toggle').getAttribute('aria-pressed')) === 'true') await page.locator('#gm-toggle').click();
  await page.locator('[data-drawer="history-panel"]').click();
}
/** The revisions the page shows while a replay plays, until it ends. */
async function watchRevisions(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { seen: number[]; playView(): { revision: number } | null; seenTimer?: number };
    // Capture the initial revision even when the first click beats the 30 ms sample.
    const initial = w.playView();
    w.seen = initial ? [initial.revision] : [];
    w.seenTimer = window.setInterval(() => { const r = w.playView()?.revision; if (r !== undefined && w.seen.at(-1) !== r) w.seen.push(r); }, 30);
  });
  return () => page.evaluate(() => (window as unknown as { seen: number[] }).seen);
}

test('a ruling replays its changes on this screen, then returns to the live table', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page, 'zoo/conditions-gallery');
  const start = await hexOf(page, 'hound-1');
  await send(page, { type: 'attack', attacker: 'rope', target: 'hound-1', value: 1 });
  await send(page, { type: 'gm-commit', actions: [{ type: 'gm', edit: { kind: 'teleport', figure: 'hound-1', hex: { q: start.q + 3, r: start.r } } }], summary: ['Hound moved'], note: 'rule' });
  await expect.poll(async () => (await viewOf(page))!.revision).toBe(2);
  const live = (await viewOf(page))!;
  const seen = await watchRevisions(page);

  await page.getByRole('button', { name: 'Replay revision 2' }).click();
  const bar = page.locator('#replay-bar');
  await expect(bar).toContainText('Replaying revision 2');
  // The board first shows the state before the ruling: the hound where it stood.
  await expect.poll(async () => (await viewOf(page))!.revision).toBe(1);
  expect(await hexOf(page, 'hound-1')).toEqual(start);
  if (shots) await page.screenshot({ path: `${shots}/replay8-before.png` });
  // Then the ruling plays and holds on the result.
  await expect.poll(async () => (await viewOf(page))!.revision).toBe(2);
  expect(await hexOf(page, 'hound-1')).toEqual({ q: start.q + 3, r: start.r });
  if (shots) await page.screenshot({ path: `${shots}/replay8-after.png` });
  // Input to the live table is paused: a click on Restore does nothing, not even a confirm.
  await page.getByRole('button', { name: 'Restore revision 1' }).click({ force: true });
  await expect(page.locator('#reset-confirm')).toHaveCount(0);
  await expect(bar).toHaveCount(0, { timeout: 15_000 });
  expect(await seen()).toEqual([2, 1, 2]);
  expect((await viewOf(page))!.revision).toBe(live.revision);
  expect(await hexOf(page, 'hound-1')).toEqual({ q: start.q + 3, r: start.r });
  expect(errors).toEqual([]);
});

test('Stop ends a replay at once; the round replays step by step', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, 'zoo/conditions-gallery');
  await edit(page, { kind: 'hp', figure: 'rope', hp: 3 });
  await send(page, { type: 'attack', attacker: 'rope', target: 'hound-1', value: 1 });
  await expect.poll(async () => (await viewOf(page))!.revision).toBe(2);
  await page.getByRole('button', { name: 'Replay round' }).click();
  const bar = page.locator('#replay-bar');
  await expect(bar).toContainText('Step 1 of 2');
  await expect(bar).toContainText('Step 2 of 2', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(bar.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 15_000 });
  await bar.getByRole('button', { name: 'Previous step' }).click();
  await expect(bar).toContainText('Step 1 of 2');
  if (shots) await page.screenshot({ path: `${shots}/replay8-round.png` });
  await bar.getByRole('button', { name: 'Stop' }).click();
  await expect(bar).toHaveCount(0);
  expect((await viewOf(page))!.revision).toBe(2);
});

test('the host resets to a revision after a confirm that lists what it undoes', async ({ page }) => {
  await open(page, 'zoo/conditions-gallery');
  for (const hp of [5, 4, 3]) await edit(page, { kind: 'hp', figure: 'rope', hp });
  await expect.poll(async () => (await viewOf(page))!.revision).toBe(3);
  await page.getByRole('button', { name: 'Restore revision 1' }).click();
  const dialog = page.locator('#reset-confirm');
  await expect(dialog).toContainText('Reset the table to revision 1?');
  await expect(dialog).toContainText('2 entries will be undone');
  await expect(dialog.locator('ol li')).toHaveCount(2);
  if (shots) await page.screenshot({ path: `${shots}/replay8-reset.png` });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await viewOf(page))!.revision).toBe(3);
  await page.getByRole('button', { name: 'Restore revision 1' }).click();
  await page.locator('#reset-confirm').getByRole('button', { name: 'Reset to revision 1' }).click();
  await expect(page.locator('#game-log')).toContainText('Host restored revision 1.');
  expect((await viewOf(page))!.revision).toBe(4);
  // The undone entries stay in the log and can still be replayed.
  await expect(page.getByRole('button', { name: 'Replay revision 3' })).toBeVisible();
});

test('a guest replays from views the host sends; the host is not interrupted and a restore ends the replay', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto('/play.html?fixture=salt-vault');
  await page.getByRole('button', { name: 'Host this table' }).click();
  await ready(page);
  const guest = await newWindow(context);
  await joinRoom(guest, await roomLink(page), 'Guest');
  await expect.poll(async () => (await viewOf(guest))?.revision).toBe(0);
  const target = (await viewOf(page))!.figures.find(f => f.kind === 'monster')!;
  await edit(page, { kind: 'hp', figure: target.id, hp: target.hp - 1 });
  await edit(page, { kind: 'hp', figure: target.id, hp: target.hp - 2 });
  await expect.poll(async () => (await viewOf(guest))!.revision).toBe(2);
  await guest.locator('[data-drawer="history-panel"]').click();
  const seen = await watchRevisions(guest);
  await guest.getByRole('button', { name: 'Replay revision 1' }).click();
  await expect(guest.locator('#replay-bar')).toContainText('Replaying revision 1');
  await expect(page.locator('#replay-bar')).toHaveCount(0);
  // The table moves on while the guest watches: the guest sees it once the replay ends.
  await edit(page, { kind: 'hp', figure: target.id, hp: target.hp - 3 });
  await expect(guest.locator('#replay-bar')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await viewOf(guest))!.revision).toBe(3);
  const order = await seen();
  expect(order.indexOf(0)).toBeGreaterThanOrEqual(0);
  expect(order.indexOf(1)).toBeGreaterThan(order.indexOf(0));
  // A restore by the host ends a replay at once.
  await guest.getByRole('button', { name: 'Replay revision 2' }).click();
  await expect(guest.locator('#replay-bar')).toBeVisible();
  await send(page, { type: 'rollback', to: 1 });
  await expect(guest.locator('#replay-bar')).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(async () => (await viewOf(guest))!.revision).toBe(4);
});

test('replaying an attack on a real table (bench state): banner over the bar, draw pops, back to live', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/play.html#bench=replay-attack-draws');
  await ready(page);
  const live = (await viewOf(page))!.revision;
  await page.locator('#game-log li', { hasText: 'attacks' }).getByRole('button', { name: /^Replay/ }).click();
  await expect(page.locator('#replay-bar')).toContainText('Replaying revision');
  await expect(page.locator('#decision-wrap')).toHaveCSS('visibility', 'hidden');
  await expect.poll(async () => (await viewOf(page))!.revision).toBeLessThan(live);
  await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: `${shots}/replay8-attack.png` });
  await expect(page.locator('#replay-bar')).toHaveCount(0, { timeout: 20_000 });
  expect((await viewOf(page))!.revision).toBe(live);
  await expect(page.locator('#decision-wrap')).toHaveCSS('visibility', 'visible');
  expect(errors).toEqual([]);
});
