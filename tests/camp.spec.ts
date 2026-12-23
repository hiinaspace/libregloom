import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { newWindow } from './windows';

// The camp over the bundled demo party and the bundled Salt Vault: no private import needed. Host and guests are tabs
// of one browser profile (local links run over BroadcastChannel, as in the Salt Vault specs).
const shots = process.env.LIBREGLOOM_CAMP_SCREENSHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

const VESSA = 'lantern-vessa-thornwick';
const ORRIN = 'grave-orrin-ashgrove';
const MIRELLE = 'tide-mirelle-dunmore';
type CampWindow = { campHost: { session(): { assign: Record<string, number>; ready: Record<string, boolean>; phase: string; last: { success: boolean; members: unknown[] } | null }; campaign(): { members: { id: string; xp: number }[]; scenarios: Record<string, string> }; room(): string } };
// The page can be settling the navigation back from a table: read again when the evaluate lands in the old document.
const session = async (page: Page) => {
  for (let tries = 0; ; tries++) {
    try { return await page.evaluate(() => (window as unknown as CampWindow).campHost.session()); } catch (error) { if (tries >= 4) throw error; await page.waitForTimeout(500); }
  }
};

async function pitch(page: Page) {
  await page.goto('/camp.html?bundled');
  await page.getByLabel('Your name').fill('Hiral');
  await page.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(page.getByTestId('camp')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as unknown as CampWindow).campHost));
}
async function join(context: BrowserContext, host: Page, seat: number, name: string, screenshot?: string) {
  // The one room link; players are numbered as they arrive, so `seat` is the order the joins are awaited in.
  const url = await host.evaluate(() => (window as unknown as CampWindow).campHost.room());
  void seat;
  const page = await newWindow(context);
  await page.goto(url);
  await expect(page.locator('.name-card')).toBeVisible();
  if (screenshot) await shot(page, screenshot);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('.camp .player-area.mine')).toContainText(name);
  return page;
}
const card = (page: Page, id: string) => page.locator(`.camp [data-member="${id}"]`);
const area = (page: Page, name: string) => page.locator(`.camp .player-area[aria-label="${name}'s area"]`);

test('host and guests meet in camp, drag characters, ready up, play a scenario and return', async ({ page: host, context }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  host.on('pageerror', e => errors.push(e.message));
  await pitch(host);
  const vessa = await join(context, host, 1, 'Vessa', 'guest-name');
  const orrin = await join(context, host, 2, 'Orrin');
  vessa.on('pageerror', e => errors.push(e.message));
  orrin.on('pageerror', e => errors.push(e.message));

  // Everyone is at the fire, with presence.
  for (const name of ['Hiral', 'Vessa', 'Orrin']) await expect(area(host, name)).toBeVisible();
  await expect(host.locator('.camp .char-card')).toHaveCount(7); // five on the bench, the new-character card and one retired
  await expect(host.locator('.retired-row .char-card')).toHaveCount(1);
  await expect(host.getByTestId('start')).toBeDisabled();

  // A guest drags an unclaimed character into their own area.
  await card(vessa, VESSA).dragTo(vessa.locator('.camp .player-area.mine .pa-body'));
  await expect(area(host, 'Vessa').locator(`[data-member="${VESSA}"]`)).toBeVisible();
  expect((await session(host)).assign[VESSA]).toBe(1);
  // ... but not into someone else's area: the camp says why.
  await card(vessa, ORRIN).dragTo(area(vessa, 'Orrin').locator('.pa-body'));
  await expect(vessa.locator('.banner.err')).toContainText('Only the host');
  // The host assigns for anyone, and one player may hold several (solo style).
  await card(host, ORRIN).dragTo(area(host, 'Orrin').locator('.pa-body'));
  await expect(area(orrin, 'Orrin').locator(`[data-member="${ORRIN}"]`)).toBeVisible();
  await card(host, MIRELLE).dragTo(area(host, 'Hiral').locator('.pa-body'));
  expect((await session(host)).assign).toEqual({ [VESSA]: 1, [ORRIN]: 2, [MIRELLE]: 0 });
  // The keyboard route: a card's menu.
  await card(orrin, ORRIN).getByRole('button', { name: /Options for/ }).click();
  await orrin.getByRole('menuitem', { name: 'Back to the bench' }).click();
  await expect(orrin.locator('.camp .bench').locator(`[data-member="${ORRIN}"]`)).toBeVisible();
  await card(orrin, ORRIN).getByRole('button', { name: /Options for/ }).click();
  await orrin.getByRole('menuitem', { name: 'Play this character' }).click();
  await expect(area(host, 'Orrin').locator(`[data-member="${ORRIN}"]`)).toBeVisible();

  // The character modal: cards, modifier deck, perks, items; the owner edits, others only look.
  await card(vessa, VESSA).click();
  const modal = vessa.locator('dialog.char-modal');
  await expect(modal).toContainText('Ability cards');
  await expect(modal.getByTestId('hand')).toBeVisible();
  await expect(modal).toContainText('Attack modifier deck');
  await expect(modal).toContainText('Hold the Light');
  await shot(vessa, 'modal');
  await modal.locator('[data-perk="lantern-p3"] .perk-tile.open').first().click(); // Vessa has one perk point
  await expect(modal.locator('.perk-shelf [data-perk="lantern-p3"]')).toHaveCount(1);
  await expect(modal.locator('.deck-row[data-label="+1"]')).toHaveAttribute('data-count', '8');
  await shot(vessa, 'modal-edited');
  await modal.getByTestId('modal-close').click();
  await card(vessa, ORRIN).click();
  await expect(vessa.locator('dialog.char-modal')).toContainText('can change');
  await expect(vessa.locator('dialog.char-modal .cm-card[draggable=true]')).toHaveCount(0);
  await expect(vessa.locator('dialog.char-modal .inv-tile[draggable=true]')).toHaveCount(0);
  await vessa.keyboard.press('Escape');

  // The host picks the scenario; Start says when it is waiting for people.
  await host.getByRole('option', { name: /The Salt Vault/ }).click();
  await expect(host.getByTestId('start')).toHaveText('Start anyway');
  await expect(host.getByTestId('start-note')).toContainText('Waiting for');
  await shot(host, 'camp-assigned');
  await vessa.getByTestId('ready-1').click();
  await orrin.getByTestId('ready-2').click();
  await host.getByTestId('ready-0').click();
  await expect(host.getByTestId('start')).toHaveText('Start');
  await expect(host.getByTestId('start-note')).toHaveText('Everyone is ready.');
  await shot(host, 'camp-ready');

  // Start: the table opens for everyone, seated by the assignments, and chat comes along collapsed.
  await host.getByTestId('start').click();
  await expect(host.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(vessa.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(host.locator('.camp')).toBeHidden();
  await expect(vessa.locator('.camp')).toBeHidden();
  const views = async (p: Page) => p.evaluate(() => (window as unknown as { playView(): { controls: string[]; heroes: { name: string; seat: number | null }[] } | null }).playView());
  await expect.poll(async () => (await views(vessa))?.controls.length).toBe(1);
  expect((await views(host))!.controls.length).toBe(1);
  await expect.poll(async () => (await views(orrin))?.controls.length).toBe(1);
  await expect(host.locator('.chat.docked.closed')).toBeVisible();
  await shot(host, 'table-chat-collapsed');
  // Chat is a panel at the table too.
  await vessa.locator('.chat.docked .chat-head').click();
  await vessa.locator('.chat input').fill('over here');
  await vessa.locator('.chat input').press('Enter');
  await host.locator('.chat.docked .chat-head').click();
  await expect(host.locator('.chat .msg', { hasText: 'over here' })).toBeVisible();
  await shot(host, 'table-chat-open');

  // A win: everyone is offered the way back; the results land in the party.
  const before = await host.evaluate(() => (window as unknown as CampWindow).campHost.campaign().members.find(m => m.id === 'lantern-vessa-thornwick')!.xp);
  await host.locator('[data-drawer="table-panel"]').click();
  await host.getByRole('button', { name: 'Scenario won' }).click();
  await expect(vessa.getByTestId('return-to-camp')).toBeVisible();
  await expect(host.getByTestId('return-to-camp')).toBeVisible();
  await shot(host, 'table-won');
  await vessa.getByTestId('return-to-camp').click();
  await expect(host.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
  await expect(host.getByTestId('camp-result')).toContainText('won');
  await expect(vessa.getByTestId('camp-result')).toContainText('+', { timeout: 30_000 });
  // The characters show what they gained, +N beside the stat, until the banner is dismissed.
  await expect(card(host, VESSA).getByTestId('delta-xp')).toHaveText(/^\+\d+$/);
  await shot(host, 'camp-return-deltas');
  // The page can still be settling a navigation as the banner shows: read the campaign again until the evaluate lands.
  const read = () => host.evaluate(() => (window as unknown as CampWindow).campHost.campaign()).catch(() => null);
  await expect.poll(async () => (await read()) !== null).toBe(true);
  const after = (await read())!;
  expect(after.members.find(m => m.id === 'lantern-vessa-thornwick')!.xp).toBeGreaterThan(before);
  expect(after.scenarios['salt-vault']).toBe('completed');
  expect((await session(host)).phase).toBe('camp');
  expect((await session(host)).assign[VESSA]).toBe(1);
  await shot(host, 'camp-return');
  await host.getByTestId('camp-result').getByRole('button', { name: 'Dismiss' }).click();
  await expect(card(host, VESSA).getByTestId('delta-xp')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a guest who reloads lands back in camp, and a late guest lands at a running table', async ({ page: host, context }) => {
  test.setTimeout(120_000);
  await pitch(host);
  let vessa = await join(context, host, 1, 'Vessa');
  await card(vessa, VESSA).dragTo(vessa.locator('.camp .player-area.mine .pa-body'));
  await expect(area(host, 'Vessa').locator(`[data-member="${VESSA}"]`)).toBeVisible();
  // Reload: no name card, straight back into camp with the character still hers.
  await vessa.reload();
  await expect(vessa.locator('.camp .player-area.mine').locator(`[data-member="${VESSA}"]`)).toBeVisible({ timeout: 20_000 });
  await expect(vessa.locator('.name-card')).toHaveCount(0);
  // Start without anyone ready, then reload the guest mid-scenario: it lands at the table.
  await host.getByRole('option', { name: /The Salt Vault/ }).click();
  await host.getByTestId('start').click();
  await expect(host.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(vessa.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await vessa.reload();
  await expect(vessa.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(vessa.locator('.camp')).toBeHidden();
  // The host reloads too and finds its table where it was.
  await host.reload();
  await expect(host.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(host.locator('.camp')).toBeHidden();
  vessa = vessa;
});
