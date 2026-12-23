// Two isolated browser profiles meet through the WebSocket relay (relay/): the host on the play table, a guest by invitation.
// Skipped unless LIBREGLOOM_RELAY_URL names a relay (wss://... for the deployed one, ws://127.0.0.1:8787 for `wrangler dev`);
// the dev server under test must be built with the same VITE_RELAY_URL (the dev server inherits it from this process).
import { expect, test, type Page } from '@playwright/test';
import type { PlayView } from '../src/play/rules';
import { joinRoom, pickTwo, roomLink } from './play-helpers';

const relayUrl = process.env.LIBREGLOOM_RELAY_URL;
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });

async function choose(page: Page) {
  const v = (await viewOf(page))!;
  const me = v.heroes.find(h => h.seat === v.seat)!;
  await pickTwo(page, me.hand![1].name, me.hand![0].name);
  await page.getByRole('button', { name: /^Ready/ }).click();
}

test.skip(!relayUrl, 'set LIBREGLOOM_RELAY_URL (and run the app with the same VITE_RELAY_URL)');

test('isolated browser profiles meet through the WebSocket relay and survive a host reload', async ({ browser }) => {
  test.setTimeout(120_000);
  const [host, guest, third] = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  try {
    const hostPage = await host.newPage();
    await hostPage.goto('/play.html?fixture=salt-vault');
    await hostPage.getByLabel('Online (friends on other networks)').check();
    await hostPage.getByRole('button', { name: 'Host this table' }).click();
    await ready(hostPage);
    const roomUrl = await roomLink(hostPage);
    const guestPage = await guest.newPage();
    const thirdPage = await third.newPage();
    await joinRoom(guestPage, roomUrl, 'Guest');
    await joinRoom(thirdPage, roomUrl, 'Third');
    for (const p of [guestPage, thirdPage]) await choose(p);
    await expect.poll(async () => (await viewOf(hostPage))!.heroes.filter(h => h.ready).length, { timeout: 30_000 }).toBe(2);
    await hostPage.reload();
    await ready(hostPage);
    expect(await roomLink(hostPage)).toBe(roomUrl);
    await choose(hostPage);
    for (const p of [guestPage, thirdPage]) await expect.poll(async () => (await viewOf(p))?.phase, { timeout: 60_000 }).toBe('turns');
  } finally {
    await Promise.all([host.close(), guest.close(), third.close()]);
  }
});
