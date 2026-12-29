import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { PlayView } from '../src/play/rules';
import type { Hex } from '../src/hex';
import { newWindow } from './windows';

// Helpers shared by the play-*.spec.ts files: a three-seat table in three tabs.
export const shots = process.env.LIBREGLOOM_PLAY_SCREENSHOTS;

export type Seat = { page: Page; seat: number };
export const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
export const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
export const key = ({ q, r }: Hex) => `${q},${r}`;
export const near = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

export async function settled(seats: Seat[]) {
  // Every seat shows the same, latest revision.
  // The host may still be applying a command, so compare against its live revision, not one read earlier.
  for (const s of seats) await expect.poll(async () => (await viewOf(s.page))?.revision === (await viewOf(seats[0].page))?.revision, { timeout: 15_000 }).toBe(true);
  for (const s of seats) await ready(s.page);
  return (await viewOf(seats[0].page))!;
}

/** The host's room link, read from its Table drawer (the anchor opens it in a new tab; the tests open it in their own). */
export async function roomLink(page: Page) {
  const link = page.locator('#seats a[data-testid="room-open"]');
  await expect(link).toBeAttached({ timeout: 15_000 });
  return new URL((await link.getAttribute('href'))!, page.url()).href;
}
/** Opens the room link in a tab: a name, then the table. The address becomes the player's own link, which `page.url()` then returns. */
export async function joinRoom(page: Page, url: string, name: string) {
  await page.goto(url);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join' }).click();
  await ready(page);
  await expect.poll(() => page.url()).toContain('.p.');
  return page.url();
}

/** GM mode belongs to the host, so a seat that plays a GM move acts through the host page of the table opened last. */
let hostPage: Page | null = null;
// A worker runs several tests: a host page left over from an earlier one is closed, and is not this table's host.
const hostFor = (page: Page) => (hostPage && !hostPage.isClosed() ? hostPage : page);
export async function openTable(context: BrowserContext, page: Page, scenario: string) {
  hostPage = page;
  await page.goto(`/play.html?scenario=${scenario}&monsters=off&heroes=off`);
  await expect(page.getByRole('button', { name: 'Host this scenario' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/lobby-${scenario}.png` });
  await page.getByRole('button', { name: 'Host this scenario' }).click();
  await ready(page);
  const room = await roomLink(page);
  const seats: Seat[] = [{ page, seat: 0 }];
  // One at a time: players are numbered as they arrive, and the table gives each the character of that number.
  for (const n of [2, 3]) {
    const guest = await newWindow(context);
    await joinRoom(guest, room, `Guest ${n}`);
    seats.push({ page: guest, seat: n - 1 });
  }
  const names = (await viewOf(page))!.heroes.map(h => h.name);
  for (const [i, s] of seats.entries()) {
    // Claims live in the Table drawer: it opens by itself for a guest, and the host opens it from its button.
    const tab = s.page.locator('[data-drawer="table-panel"]');
    if (i === 0) await tab.click();
    await s.page.getByRole('button', { name: `Play ${names[i]}` }).click();
    if (i === 0) await tab.click();
    await expect(s.page.locator('#you h2')).toContainText(names[i]);
  }
  for (const s of seats) await s.page.getByRole('button', { name: 'Top view' }).click();
  return seats;
}

/** Clicks a control that sends one command and waits until the host has applied it. */
export async function step(page: Page, control: ReturnType<Page['getByRole']>) {
  const before = (await viewOf(page))!.revision;
  await control.click();
  // A half that could consume an element asks first; the old unchecked box meant "do not consume".
  const skip = page.getByRole('button', { name: 'Play without consuming' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(before);
}

/** Placing a figure on any hex is a GM move now: switch GM mode on first. */
export async function gm(page: Page) {
  page = hostFor(page);
  const toggle = page.locator('#gm-toggle');
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
}
/** GM edits wait for Commit; play on after committing them. */
export async function commitGm(page: Page) {
  page = hostFor(page);
  const commit = page.getByRole('button', { name: 'Commit changes' });
  // Only the host stages GM edits; a guest's edit goes straight to the journal.
  if (!(await commit.isVisible())) return;
  await commit.click();
  await expect(commit).toBeHidden();
  // GM mode pauses everyone else's play, so leave it once the ruling is in.
  const toggle = page.locator('#gm-toggle');
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
}
/** A GM moves a piece by dragging it: press on the figure's hex, carry it to the hex, let go. (A click never moves a piece.) */
export async function dragFigure(page: Page, from: Hex, to: Hex) {
  page = hostFor(page);
  const at = (hex: Hex) => page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
  const [a, b] = [await at(from), await at(to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}
export async function clickHex(page: Page, hex: Hex) {
  const at = await page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
  await page.mouse.click(at.x, at.y);
}

/** Puts a card in each slot (the lead first) with the keyboard's way: 1 for the primary slot, 2 for the secondary. Dragging is the same choice, and has its own tests. */
export async function pickTwo(page: Page, lead: string, second: string) {
  for (const [name, key] of [[lead, '1'], [second, '2']] as const) {
    await page.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, initiative`) }).focus();
    await page.keyboard.press(key);
  }
  await expect(page.locator('.pick-zone.filled')).toHaveCount(2);
}

export async function chooseCards(seats: Seat[], shot?: string) {
  for (const s of seats) {
    const v = (await viewOf(s.page))!;
    const me = v.heroes.find(h => h.seat === s.seat)!;
    if (me.exhausted) continue;
    const hand = me.hand!;
    if (hand.length < 2) { await s.page.getByRole('button', { name: 'Long rest' }).click(); await s.page.getByRole('button', { name: 'Confirm long rest' }).click(); continue; }
    await pickTwo(s.page, hand[0].name, hand[1].name);
    if (shots && shot && s.seat === 2) await s.page.screenshot({ path: `${shots}/${shot}.png` });
    await s.page.getByRole('button', { name: /^Ready/ }).click();
  }
  return settled(seats);
}

/** A free floor hex next to a figure, preferring ones nearest `from`. */
export function besideOf(v: PlayView, target: Hex, from: Hex) {
  const floor = new Set(v.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(key)));
  const blocked = new Set([...v.board.props.filter(p => p.kind === 'obstacle').flatMap(p => p.hexes.map(key)), ...v.figures.map(f => key(f.hex))]);
  const d = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  if (d(target, from) === 1) return null;
  return near.map(([dq, dr]) => ({ q: target.q + dq, r: target.r + dr }))
    .filter(h => floor.has(key(h)) && !blocked.has(key(h)))
    .sort((a, b) => d(a, from) - d(b, from))[0];
}

/** One hero turn: play both cards, walk up to the nearest monster and hit it, or walk through the next door. */
export async function heroTurn(s: Seat, attackValue?: number) {
  let v = (await viewOf(s.page))!;
  const me = v.heroes.find(h => h.seat === s.seat)!;
  if (me.plan && 'rest' in me.plan) {
    await s.page.locator('#tray .pile.discard [data-card]').first().press('Enter');
    await s.page.getByRole('button', { name: 'Lose it and rest' }).click();
    await expect(s.page.getByRole('button', { name: 'End turn' })).toBeVisible();
    await s.page.getByRole('button', { name: 'End turn' }).click();
    return;
  }
  const [a, b] = (me.plan as { cards: { name: string }[] }).cards;
  await step(s.page, s.page.getByRole('button', { name: `Use top of ${a.name}` }));
  await step(s.page, s.page.getByRole('button', { name: `Use bottom of ${b.name}` }));
  await expect(s.page.locator('#decision')).toContainText('Both halves played');
  v = (await viewOf(s.page))!;
  const hero = v.figures.find(f => f.id === me.id)!;
  const monsters = v.figures.filter(f => f.kind === 'monster');
  if (monsters.length) {
    const dist = (m: Hex) => Math.max(Math.abs(m.q - hero.hex.q), Math.abs(m.r - hero.hex.r), Math.abs(m.q + m.r - hero.hex.q - hero.hex.r));
    const target = monsters.sort((x, y) => dist(x.hex) - dist(y.hex))[0];
    const spot = besideOf(v, target.hex, hero.hex);
    if (spot) {
      await gm(s.page);
      await dragFigure(s.page, hero.hex, spot);
      await expect.poll(async () => key((await viewOf(s.page))!.figures.find(f => f.id === me.id)!.hex)).toBe(key(spot));
      await commitGm(s.page);
      await ready(s.page);
    }
    await clickHex(s.page, target.hex);
    const attack = s.page.getByRole('button', { name: `Attack ${target.label}` });
    await expect(attack).toBeVisible();
    if (attackValue !== undefined) await s.page.getByLabel('Attack value').fill(String(attackValue));
    const before = (await viewOf(s.page))!.revision;
    await attack.click();
    await expect.poll(async () => (await viewOf(s.page))!.revision).toBeGreaterThan(before);
  } else {
    // No monster in sight: open the next door.
    const door = v.board.props.find(p => p.kind === 'door' && !p.open && v.board.rooms.some(r => !r.revealed && r.tiles.some(t => key(t) === key(p.hex))));
    if (door) {
      await gm(s.page);
      await dragFigure(s.page, hero.hex, door.hex);
      await expect.poll(async () => (await viewOf(s.page))!.board.rooms.filter(r => r.revealed).length).toBeGreaterThan(v.board.rooms.filter(r => r.revealed).length);
      await commitGm(s.page);
    }
  }
  if ((await viewOf(s.page))!.result) return;
  await s.page.getByRole('button', { name: 'End turn' }).click();
}

/** A monster turn run by one seat: the first standee attacks the nearest character if one stands adjacent. */
export async function monsterTurn(s: Seat, attack: boolean) {
  const v = (await viewOf(s.page))!;
  const c = v.current as { classId: string; name: string };
  const standees = v.figures.filter(f => f.kind === 'monster' && f.classId === c.classId);
  const heroes = v.figures.filter(f => f.kind === 'hero');
  const adjacent = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r)) === 1;
  const pair = attack ? standees.flatMap(m => heroes.filter(h => adjacent(m.hex, h.hex)).map(h => [m, h] as const))[0] : undefined;
  if (pair) {
    const [m, h] = pair;
    await s.page.getByRole('button', { name: `Act with ${m.label}` }).click();
    // A click lands on the figure only once the scene has drawn it where the camera now looks; under a slow renderer the first click can miss, so click again until the attack form shows.
    await expect(async () => {
      await clickHex(s.page, h.hex);
      await expect(s.page.getByRole('button', { name: `Attack ${h.label}` })).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
    const before = v.revision;
    await s.page.getByRole('button', { name: `Attack ${h.label}` }).click();
    await expect.poll(async () => (await viewOf(s.page))!.revision).toBeGreaterThan(before);
    // A character with a ready defensive item is asked first; the host may answer for anyone.
    // Then, on tables with the rule, whether it suffers the damage.
    for (let v2 = (await viewOf(s.page))!; v2.pendingDefence; v2 = (await viewOf(s.page))!) {
      const host = hostFor(s.page);
      await host.getByRole('button', { name: /^(Skip defensive item|Suffer \d+ damage)$/ }).click();
      await expect.poll(async () => (await viewOf(s.page))!.revision).toBeGreaterThan(v2.revision);
    }
    if ((await viewOf(s.page))!.result) return;
  }
  await s.page.getByRole('button', { name: `End ${c.name} turn` }).click();
}

export async function playRound(seats: Seat[], options: { heroAttack?: number; monstersAttack: boolean }) {
  let v = await chooseCards(seats);
  expect(v.phase).toBe('turns');
  const round = v.round;
  while (v.round === round && !v.result) {
    const c = v.current!;
    if (c.kind === 'hero') {
      const seat = v.heroes.find(h => h.id === c.id)!.seat!;
      await heroTurn(seats[seat], options.heroAttack);
    } else await monsterTurn(seats[1], options.monstersAttack);
    v = await settled(seats);
  }
  return v;
}

/** Takes a character from the Table drawer (it opens by itself for a guest; otherwise this opens it, and closes it again). */
export async function takeHero(page: Page, name: string, host = false) {
  const tab = page.locator('[data-drawer="table-panel"]');
  const play = page.getByRole('button', { name: `Play ${name}` });
  await page.waitForTimeout(host ? 0 : 500);
  const opened = !(await play.isVisible());
  if (opened) await tab.click();
  await play.click();
  if (host || opened) { if (await play.count() === 0 && await page.locator('#seats').isVisible()) await tab.click(); }
  await expect(page.locator('#you h2')).toContainText(name);
}

/** The host's full address, code and all. The page takes the code out of the address bar, so it is read from the tab's own history entry. */
export const hostAddressOf = async (page: Page) => {
  const code = await page.evaluate(() => (history.state as { host?: string } | null)?.host);
  if (!code) throw Error('This page holds no host code.');
  return page.url().replace('#host', `#host=${code}`);
};
