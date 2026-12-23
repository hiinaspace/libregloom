// The Salt Vault on the play table: three seats over local WebRTC, a
// reconnecting seat, one owner per seat, host undo, and online invitations
// through Trystero (a controlled relay unless LIBREGLOOM_PUBLIC_RELAYS is set).
// Ported from the retired Salt Vault table's session and online specs.
import { expect, test, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';
import type { PlayView } from '../src/play/rules';
import { joinRoom, pickTwo, roomLink } from './play-helpers';
import { newWindow } from './windows';

const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });

async function hostVault(page: Page, online = false) {
  await page.goto('/play.html?fixture=salt-vault');
  if (online) await page.getByLabel('Online (friends on other networks)').check();
  await page.getByRole('button', { name: 'Host this table' }).click();
  await ready(page);
  // Fixture tables open in GM mode, which stages the host's own plays; these specs play the journal directly.
  const gmToggle = page.locator('#gm-toggle');
  if ((await gmToggle.getAttribute('aria-pressed')) === 'true') await gmToggle.click();
  return () => roomLink(page);
}

async function choose(page: Page) {
  const v = (await viewOf(page))!;
  const me = v.heroes.find(h => h.seat === v.seat)!;
  await pickTwo(page, me.hand![1].name, me.hand![0].name);
  await page.getByRole('button', { name: /^Ready/ }).click();
}

test('three seats play the Salt Vault, a seat reconnects and the host undoes an attack', async ({ page, context }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const invite = await hostVault(page);
  await expect(page.locator('#zoo-title')).toHaveText('The Salt Vault');
  const roomUrl = await invite();
  let guest = await newWindow(context);
  const third = await newWindow(context);
  // Players are numbered as they arrive, and the table gives each the character of that number.
  const guestUrl = await joinRoom(guest, roomUrl, 'Guest');
  await joinRoom(third, roomUrl, 'Third');
  await expect(guest.locator('#you h2')).toContainText('Lantern Adept');
  await expect(third.locator('#you h2')).toContainText('Tide Runner');
  // Hands stay private.
  expect((await viewOf(guest))!.heroes.map(h => h.hand === null)).toEqual([true, false, true]);
  for (const p of [page, guest]) await choose(p);
  for (const p of [page, guest]) await expect.poll(async () => (await viewOf(p))!.heroes.filter(h => h.ready).length).toBe(2);
  // Seat 2 drops and comes back to the same table, its choice kept.
  const before = JSON.stringify(await viewOf(guest));
  await guest.close();
  guest = await newWindow(context);
  await guest.goto(guestUrl);
  await ready(guest);
  expect(JSON.stringify(await viewOf(guest))).toBe(before);
  await choose(third);
  await expect.poll(async () => (await viewOf(page))!.phase).toBe('turns');
  // Initiative: the lowest card leads; the guardians act at 55.
  const v = (await viewOf(page))!;
  expect(v.order.filter(e => e.kind === 'monster').map(e => e.initiative)).toEqual([55, 55]);
  // Whoever acts first plays the top half (Strike) and attacks a guardian.
  const first = v.order[0];
  expect(first.kind).toBe('hero');
  const seatPage = [page, guest, third][v.heroes.find(h => h.id === (first as { id: string }).id)!.seat!];
  const lead = (v.heroes.find(h => h.id === (first as { id: string }).id)!.plan as { cards: { name: string; id: number }[]; lead: number });
  await seatPage.getByRole('button', { name: `Use top of ${lead.cards.find(c => c.id === lead.lead)!.name}` }).click();
  await expect.poll(async () => (await viewOf(page))!.pendingAttack).not.toBeNull();
  const husk = (await viewOf(seatPage))!.figures.find(f => f.id === 'husk')!;
  await seatPage.evaluate(h => (window as unknown as { playScene: { screenOf(h: unknown): { x: number; y: number } } }).playScene.screenOf(h), husk.hex)
    .then(at => seatPage.mouse.click(at.x, at.y));
  const attack = seatPage.getByRole('button', { name: 'Attack Ash Husk' });
  await expect(attack).toBeVisible();
  const revision = (await viewOf(page))!.revision;
  await attack.click();
  await expect.poll(async () => (await viewOf(page))!.revision).toBe(revision + 1);
  await expect(page.locator('#game-log')).toContainText('attacks Ash Husk');
  // The host undoes it: the attack and its draw leave the active branch.
  await page.getByRole('button', { name: 'Undo last' }).click();
  await expect.poll(async () => (await viewOf(third))!.figures.find(f => f.id === 'husk')!.hp).toBe(7);
  await expect(page.locator('#game-log li.undone')).not.toHaveCount(0);
  // The journal replays to the same table after a reload.
  const figures = JSON.stringify((await viewOf(page))!.figures);
  await page.reload();
  await ready(page);
  expect(JSON.stringify((await viewOf(page))!.figures)).toBe(figures);
  expect(errors).toEqual([]);
});

test('reopening a player\'s link while the former tab lingers gives it one stable owner', async ({ page, context }) => {
  const invite = await hostVault(page);
  const former = await newWindow(context);
  const url = await joinRoom(former, await invite(), 'Guest');
  const replacement = await newWindow(context);
  await replacement.goto(url);
  await ready(replacement);
  await expect(former.locator('#flow-end')).toContainText('opened in another tab');
  await choose(replacement);
  await expect.poll(async () => (await viewOf(page))!.heroes.find(h => h.seat === 1)!.ready).toBe(true);
});

interface Event {
  id: string;
  kind: number;
  created_at: number;
  tags: string[][];
}
interface Filter {
  kinds?: number[];
  since?: number;
  '#x'?: string[];
}
function testRelay() {
  const history = new Map<string, Event>();
  const sockets = new Map<WebSocketRoute, Map<string, Filter>>();
  function deliver(socket: WebSocketRoute, id: string, filter: Filter, event: Event) {
    if (filter.kinds && !filter.kinds.includes(event.kind)) return;
    if (filter.since && event.created_at < filter.since) return;
    if (filter['#x'] && !event.tags.some(([key, val]) => key === 'x' && filter['#x']!.includes(val))) return;
    socket.send(JSON.stringify(['EVENT', id, event]));
  }
  return async (context: BrowserContext) => {
    await context.routeWebSocket('ws://127.0.0.1:4189/', socket => {
      const subscriptions = new Map<string, Filter>();
      sockets.set(socket, subscriptions);
      socket.onClose(() => { sockets.delete(socket); });
      socket.onMessage(msg => {
        const [action, arg, filter] = JSON.parse(String(msg));
        if (action === 'REQ') {
          subscriptions.set(arg, filter);
          for (const event of history.values()) deliver(socket, arg, filter, event);
          socket.send(JSON.stringify(['EOSE', arg]));
        } else if (action === 'CLOSE') {
          subscriptions.delete(arg);
        } else if (action === 'EVENT') {
          const event: Event = arg;
          socket.send(JSON.stringify(['OK', event.id, true, '']));
          if (history.has(event.id)) return;
          history.set(event.id, event);
          for (const [client, filters] of sockets) {
            for (const [id, wanted] of filters) deliver(client, id, wanted, event);
          }
        }
      });
    });
  };
}

test('online invitations reconnect isolated browser profiles through Trystero', async ({ browser }) => {
  test.setTimeout(90_000);
  const relay = testRelay();
  const [host, guest, third] = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  try {
    if (!process.env.LIBREGLOOM_PUBLIC_RELAYS) await Promise.all([host, guest, third].map(relay));
    const hostPage = await host.newPage();
    const invite = await hostVault(hostPage, true);
    const roomUrl = await invite();
    let guestPage = await guest.newPage();
    const thirdPage = await third.newPage();
    const guestInvite = await joinRoom(guestPage, roomUrl, 'Guest');
    await joinRoom(thirdPage, roomUrl, 'Third');
    for (const p of [guestPage, thirdPage]) await choose(p);
    await expect.poll(async () => (await viewOf(hostPage))!.heroes.filter(h => h.ready).length, { timeout: 20_000 }).toBe(2);
    await guestPage.close();
    // A guest opened from the host's browser must have its own identity too.
    guestPage = await newWindow(host);
    await guestPage.goto(guestInvite);
    await ready(guestPage);
    await expect.poll(async () => (await viewOf(guestPage))!.heroes.find(h => h.seat === 1)!.ready, { timeout: 20_000 }).toBe(true);
    await hostPage.reload();
    await ready(hostPage);
    expect(await invite()).toBe(roomUrl);
    await choose(hostPage);
    for (const p of [guestPage, thirdPage]) await expect.poll(async () => (await viewOf(p))?.phase, { timeout: 45_000 }).toBe('turns');
  } finally {
    await Promise.all([host.close(), guest.close(), third.close()]);
  }
});
