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

for (const role of ['guest', 'host']) test(`a ${role} whose connection goes dead without closing finds the table again`, async ({ browser }) => {
  test.setTimeout(120_000);
  const [host, guest] = await Promise.all([browser.newContext(), browser.newContext()]);
  // Every relay socket opened before the cut passes nothing from then on, and neither side is told.
  const cuts: { dead: boolean }[] = [];
  await (role === 'host' ? host : guest).routeWebSocket(/\/room\//, ws => {
    const state = { dead: false }; cuts.push(state);
    const server = ws.connectToServer();
    ws.onMessage(m => { if (!state.dead) server.send(m); });
    server.onMessage(m => { if (!state.dead) ws.send(m); });
    ws.onClose(() => { if (!state.dead) void server.close(); });
  });
  try {
    const hostPage = await host.newPage(), guestPage = await guest.newPage();
    await hostPage.goto('/play.html?fixture=salt-vault');
    await hostPage.getByLabel('Online (friends on other networks)').check();
    await hostPage.getByRole('button', { name: 'Host this table' }).click();
    await ready(hostPage);
    await joinRoom(guestPage, await roomLink(hostPage), 'Guest');
    const note = (text: string) => hostPage.evaluate(t => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'note', text: t }), text);
    await note('Before the cut.');
    await expect(guestPage.locator('#game-log')).toContainText('Before the cut.');
    for (const c of cuts) c.dead = true;
    await note('During the cut.');
    await expect(guestPage.locator('#message')).toContainText('Lost the host', { timeout: 15_000 });
    await expect(guestPage.locator('#game-log')).toContainText('During the cut.', { timeout: 60_000 });
    await choose(guestPage);
    await expect.poll(async () => (await viewOf(hostPage))!.heroes.filter(h => h.ready).length, { timeout: 15_000 }).toBe(1);
  } finally { await Promise.all([host.close(), guest.close()]); }
});
