// The evening's first minute, clicked as a person would (#29, #30): pitch a camp, press "Copy room link", open what was
// copied in another browser profile, join, start, and both reach the table. No link is read from the page's insides.
//
// Also runs in Firefox (npm run verify:firefox; the cluster suite does), and in Chromium against a deployed build (headless
// Firefox has no WebGL, which a real build needs):
//   LIBREGLOOM_URL=https://... npx playwright test tests/acceptance.spec.ts
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { testRelay } from './test-relay';

const deployed = process.env.LIBREGLOOM_URL;

async function profile(browser: import('@playwright/test').Browser, baseURL: string, relay: (c: BrowserContext) => Promise<unknown>) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  // What "Copy room link" puts on the clipboard, without needing the browser's permission to read it back.
  await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } }));
  if (!deployed) {
    // Web fonts and the like: a browser with no network waits a long time for them (Firefox, on the cluster, a minute).
    await context.route(u => u.hostname !== '127.0.0.1' && u.hostname !== 'localhost', r => r.abort());
    await relay(context);
  }
  return context;
}
const atTable = async (page: Page) => {
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 45_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { playView(): unknown }).playView() !== null)).toBe(true);
};

test('a friend joins by the copied room link and both reach the table', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const relay = testRelay(), url = deployed ?? baseURL!;
  const mine = await profile(browser, url, relay), theirs = await profile(browser, url, relay);
  const errors: string[] = [];
  try {
    const host = await mine.newPage(), guest = await theirs.newPage();
    for (const page of [host, guest]) page.on('pageerror', e => errors.push(e.message));
    await host.goto('./camp.html');
    await host.getByLabel('Your name').fill('Host');
    // The demo party needs no game files, which a fresh browser does not have.
    await host.getByRole('checkbox', { name: /bundled demo party/ }).check();
    const online = host.getByRole('checkbox', { name: /^Online/ });
    // A deployed site is online unless the host says otherwise. A dev server is not, and there the host has to tick it.
    if (/\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) await online.check();
    else await expect(online).toBeChecked();
    await host.getByRole('button', { name: 'Pitch camp' }).click();
    await host.getByRole('button', { name: 'Copy room link' }).click();
    const link = await host.evaluate(() => (window as unknown as { copied: string }).copied);
    expect(link).toContain('#seat=');

    await guest.goto(link);
    await guest.getByLabel('Your name').fill('Friend');
    await guest.getByRole('button', { name: 'Join' }).click();
    await expect(host.locator('.camp .player-area[aria-label="Friend\'s area"]')).toBeVisible({ timeout: 45_000 });
    // Each takes a character from its card's menu, and the host picks where to go.
    for (const [page, who] of [[host, 'Vessa'], [guest, 'Orrin']] as const) {
      await page.getByRole('button', { name: new RegExp(`Options for ${who}`) }).click();
      await page.getByRole('menuitem', { name: 'Play this character' }).click();
    }
    await host.getByRole('option', { name: /The Salt Vault/ }).click();
    await guest.getByTestId('ready-1').click();
    await host.getByTestId('ready-0').click();
    await expect(host.getByTestId('start')).toHaveText('Start');
    await host.getByTestId('start').click();
    await atTable(host);
    await atTable(guest);
    expect(errors).toEqual([]);
  } finally { await mine.close(); await theirs.close(); }
});
