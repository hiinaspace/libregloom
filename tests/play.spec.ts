import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { PlayView } from '../src/play/rules';
import type { Hex } from '../src/hex';

// Plays imported scenarios at a three-seat table in three tabs. Needs a
// private import of an owned Gloomhaven Digital install; skips without one.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');
const shots = process.env.LIBREGLOOM_PLAY_SCREENSHOTS;

type Seat = { page: Page; seat: number };
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
const key = ({ q, r }: Hex) => `${q},${r}`;
const near = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

async function settled(seats: Seat[]) {
  // Every seat shows the same, latest revision.
  const host = await viewOf(seats[0].page);
  for (const s of seats) await expect.poll(async () => (await viewOf(s.page))?.revision, { timeout: 15_000 }).toBe(host!.revision);
  for (const s of seats) await ready(s.page);
  return (await viewOf(seats[0].page))!;
}

async function openTable(context: BrowserContext, page: Page, scenario: string) {
  await page.goto(`/play.html?scenario=${scenario}&monsters=off&heroes=off`);
  await expect(page.getByRole('button', { name: 'Host this scenario' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/lobby-${scenario}.png` });
  await page.getByRole('button', { name: 'Host this scenario' }).click();
  await ready(page);
  const href = (n: number) => page.getByRole('link', { name: `Open seat ${n}` }).getAttribute('href');
  const seats: Seat[] = [{ page, seat: 0 }];
  for (const n of [2, 3]) {
    const guest = await context.newPage();
    await guest.goto(new URL((await href(n))!, page.url()).href);
    await ready(guest);
    seats.push({ page: guest, seat: n - 1 });
  }
  const names = (await viewOf(page))!.heroes.map(h => h.name);
  for (const [i, s] of seats.entries()) {
    await s.page.getByRole('button', { name: `Play ${names[i]}` }).click();
    await expect(s.page.locator('#you h2')).toContainText(names[i]);
  }
  for (const s of seats) await s.page.getByRole('button', { name: 'Top view' }).click();
  return seats;
}

/** Clicks a control that sends one command and waits until the host has applied it. */
async function step(page: Page, control: ReturnType<Page['getByRole']>) {
  const before = (await viewOf(page))!.revision;
  await control.click();
  await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(before);
}

async function clickHex(page: Page, hex: Hex) {
  const at = await page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
  await page.mouse.click(at.x, at.y);
}

async function chooseCards(seats: Seat[], shot?: string) {
  for (const s of seats) {
    const v = (await viewOf(s.page))!;
    const me = v.heroes.find(h => h.seat === s.seat)!;
    if (me.exhausted) continue;
    const hand = me.hand!;
    if (hand.length < 2) { await s.page.getByRole('button', { name: 'Long rest' }).click(); continue; }
    await s.page.getByRole('button', { name: `Select ${hand[0].name}` }).click();
    await expect(s.page.getByRole('button', { name: `Select ${hand[0].name}` })).toHaveAttribute('aria-pressed', 'true');
    await s.page.getByRole('button', { name: `Select ${hand[1].name}` }).click();
    if (shots && shot && s.seat === 2) await s.page.screenshot({ path: `${shots}/${shot}.png` });
    await s.page.getByRole('button', { name: /^Ready/ }).click();
  }
  return settled(seats);
}

/** A free floor hex next to a figure, preferring ones nearest `from`. */
function besideOf(v: PlayView, target: Hex, from: Hex) {
  const floor = new Set(v.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(key)));
  const blocked = new Set([...v.board.props.filter(p => p.kind === 'obstacle').flatMap(p => p.hexes.map(key)), ...v.figures.map(f => key(f.hex))]);
  const d = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  if (d(target, from) === 1) return null;
  return near.map(([dq, dr]) => ({ q: target.q + dq, r: target.r + dr }))
    .filter(h => floor.has(key(h)) && !blocked.has(key(h)))
    .sort((a, b) => d(a, from) - d(b, from))[0];
}

/** One hero turn: play both cards, walk up to the nearest monster and hit it, or walk through the next door. */
async function heroTurn(s: Seat, attackValue?: number) {
  let v = (await viewOf(s.page))!;
  const me = v.heroes.find(h => h.seat === s.seat)!;
  if (me.plan && 'rest' in me.plan) {
    await s.page.getByRole('button', { name: 'Lose it and rest' }).click();
    await expect(s.page.getByRole('button', { name: 'End turn' })).toBeVisible();
    await s.page.getByRole('button', { name: 'End turn' }).click();
    return;
  }
  const [a, b] = (me.plan as { cards: { name: string }[] }).cards;
  await step(s.page, s.page.getByRole('button', { name: `Use top of ${a.name}` }));
  await step(s.page, s.page.getByRole('button', { name: `Use bottom of ${b.name}` }));
  await expect(s.page.locator('#turn')).toContainText('Both halves played');
  v = (await viewOf(s.page))!;
  const hero = v.figures.find(f => f.id === me.id)!;
  const monsters = v.figures.filter(f => f.kind === 'monster');
  if (monsters.length) {
    const dist = (m: Hex) => Math.max(Math.abs(m.q - hero.hex.q), Math.abs(m.r - hero.hex.r), Math.abs(m.q + m.r - hero.hex.q - hero.hex.r));
    const target = monsters.sort((x, y) => dist(x.hex) - dist(y.hex))[0];
    const spot = besideOf(v, target.hex, hero.hex);
    if (spot) {
      await clickHex(s.page, spot);
      await expect.poll(async () => key((await viewOf(s.page))!.figures.find(f => f.id === me.id)!.hex)).toBe(key(spot));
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
      await clickHex(s.page, door.hex);
      await expect.poll(async () => (await viewOf(s.page))!.board.rooms.filter(r => r.revealed).length).toBeGreaterThan(v.board.rooms.filter(r => r.revealed).length);
    }
  }
  if ((await viewOf(s.page))!.result) return;
  await s.page.getByRole('button', { name: 'End turn' }).click();
}

/** A monster turn run by one seat: the first standee attacks the nearest character if one stands adjacent. */
async function monsterTurn(s: Seat, attack: boolean) {
  const v = (await viewOf(s.page))!;
  const c = v.current as { classId: string; name: string };
  const standees = v.figures.filter(f => f.kind === 'monster' && f.classId === c.classId);
  const heroes = v.figures.filter(f => f.kind === 'hero');
  const adjacent = (a: Hex, b: Hex) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r)) === 1;
  const pair = attack ? standees.flatMap(m => heroes.filter(h => adjacent(m.hex, h.hex)).map(h => [m, h] as const))[0] : undefined;
  if (pair) {
    const [m, h] = pair;
    await s.page.getByRole('button', { name: `Act with ${m.label}` }).click();
    await clickHex(s.page, h.hex);
    const before = v.revision;
    await s.page.getByRole('button', { name: `Attack ${h.label}` }).click();
    await expect.poll(async () => (await viewOf(s.page))!.revision).toBeGreaterThan(before);
    if ((await viewOf(s.page))!.result) return;
  }
  await s.page.getByRole('button', { name: `End ${c.name} turn` }).click();
}

async function playRound(seats: Seat[], options: { heroAttack?: number; monstersAttack: boolean }) {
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

test('Hidden Tumor sets up for three seats and a reconnecting seat gets the same table', async ({ page, context }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const seats = await openTable(context, page, 'Scenario_JOTL_008_HiddenTumor');
  const v = await settled(seats);
  await expect(page.locator('#title')).toHaveText('JotL 8 Hidden Tumor');
  await expect(page.locator('#monsters')).toContainText('7 monsters on the board, 3 behind closed doors');
  expect(v.level).toBe(2);
  const shown = v.figures.filter(f => f.kind === 'monster');
  const tally = (id: string, elite: boolean) => shown.filter(f => f.classId === id && f.elite === elite).length;
  // Room 1 for three characters: two normal and two elite Zealots, three Chaos Demons.
  expect([tally('ZealotID', false), tally('ZealotID', true), tally('ChaosDemonID', false)]).toEqual([2, 2, 3]);
  expect(shown.map(f => f.label).sort()).toEqual(['Chaos Demon 1', 'Chaos Demon 2', 'Chaos Demon 3', 'Elite Zealot 3', 'Elite Zealot 4', 'Zealot 1', 'Zealot 2'].sort());
  expect(shown.find(f => f.label === 'Elite Zealot 3')!.maxHp).toBe(11);
  expect(v.heroes.map(h => [h.name, h.seat])).toEqual([['Sneed', 0], ['Spike', 1], ['Chucker', 2]]);
  // Hands stay private.
  const guestView = (await viewOf(seats[1].page))!;
  expect(guestView.heroes.map(h => h.hand === null)).toEqual([true, false, true]);
  if (shots) await page.screenshot({ path: `${shots}/tumor-setup-host.png` });
  // Reconnect seat 2 and compare its table with what it saw before.
  const href = new URL((await page.getByRole('link', { name: 'Open seat 2' }).getAttribute('href'))!, page.url()).href;
  await seats[1].page.close();
  const again = await context.newPage();
  await again.goto(href);
  await ready(again);
  const back = (await viewOf(again))!;
  expect(back.revision).toBe(guestView.revision);
  expect(JSON.stringify(back)).toBe(JSON.stringify(guestView));
  // The host restarts from its journal and lands on the same table too.
  await page.reload();
  await ready(page);
  expect(JSON.stringify((await viewOf(page))!.figures)).toBe(JSON.stringify(v.figures));
  expect(errors).toEqual([]);
});

test('Hidden Tumor plays two rounds with a door reveal, a conditioned attack and an undo', async ({ page, context }) => {
  test.setTimeout(240_000);
  const seats = await openTable(context, page, 'Scenario_JOTL_008_HiddenTumor');
  let v = await chooseCards(seats, 'tumor-select-seat3');
  expect(v.order.length).toBeGreaterThanOrEqual(5);
  if (shots) await seats[1].page.screenshot({ path: `${shots}/tumor-round1-guest.png` });
  // Play until a character's turn, attacking with poison as part of it.
  let poisoned = false;
  let undone = false;
  let opened = false;
  while (v.round === 1) {
    const c = v.current!;
    if (c.kind === 'monster') { await monsterTurn(seats[1], false); v = await settled(seats); continue; }
    const s = seats[v.heroes.find(h => h.id === c.id)!.seat!];
    const me = v.heroes.find(h => h.id === c.id)!;
    const [a, b] = (me.plan as { cards: { name: string }[] }).cards;
    await step(s.page, s.page.getByRole('button', { name: `Use top of ${a.name}` }));
    await step(s.page, s.page.getByRole('button', { name: `Use bottom of ${b.name}` }));
    await expect(s.page.locator('#turn')).toContainText('Both halves played');
    if (!poisoned) {
      const hero = v.figures.find(f => f.id === me.id)!;
      const zealot = v.figures.filter(f => f.classId === 'ZealotID').sort((x, y) => x.standee - y.standee)[0];
      const spot = besideOf(v, zealot.hex, hero.hex);
      if (spot) { await clickHex(s.page, spot); await expect.poll(async () => key((await viewOf(s.page))!.figures.find(f => f.id === me.id)!.hex)).toBe(key(spot)); await ready(s.page); }
      await clickHex(s.page, zealot.hex);
      await s.page.getByLabel('Add poison').check();
      await s.page.getByRole('button', { name: `Attack ${zealot.label}` }).click();
      await expect(s.page.locator('#turn .draw')).toContainText(`attacks ${zealot.label}`);
      const after = (await settled(seats)).figures.find(f => f.id === zealot.id);
      const draw = (await viewOf(page))!.lastDraw!;
      if (after && !/\bnull\b/.test(draw.chosen)) expect(after.conditions).toContain('poison');
      poisoned = true;
      if (shots) await s.page.screenshot({ path: `${shots}/tumor-attack.png` });
      // The table decides the attack was a mistake: seat 3 proposes undoing it, the host accepts.
      const guest = seats[2].page;
      await guest.getByRole('button', { name: 'Ask to undo last' }).click();
      await expect(page.locator('.proposal')).toContainText('proposes going back');
      await page.getByRole('button', { name: 'Accept and restore' }).click();
      v = await settled(seats);
      expect(v.lastDraw).toBeNull();
      expect(v.figures.find(f => f.id === zealot.id)!.hp).toBe(zealot.hp);
      expect(v.log.some(e => !e.active)).toBe(true);
      await expect(page.locator('#game-log .undone')).not.toHaveCount(0);
      undone = true;
    } else if (!opened) {
      // Walk onto the door: Room 2 and the Blood Tumor appear.
      const door = v.board.props.find(p => p.kind === 'door')!;
      await clickHex(s.page, door.hex);
      await expect(page.locator('#monsters')).toContainText('10 monsters on the board');
      await expect(page.locator('#monsters')).toContainText('Blood Tumor');
      opened = true;
      v = await settled(seats);
      if (shots) await page.screenshot({ path: `${shots}/tumor-door.png` });
    }
    await s.page.getByRole('button', { name: 'End turn' }).click();
    v = await settled(seats);
  }
  expect(poisoned && undone).toBe(true);
  // Round 2: if the door is still shut, someone opens it now.
  if (!opened) {
    v = await chooseCards(seats);
    const c = v.order.find(e => e.kind === 'hero')!;
    while (v.current!.kind !== 'hero') { await monsterTurn(seats[1], false); v = await settled(seats); }
    const s = seats[v.heroes.find(h => h.id === (v.current as { id: string }).id)!.seat!];
    void c;
    await clickHex(s.page, v.board.props.find(p => p.kind === 'door')!.hex);
    await expect(page.locator('#monsters')).toContainText('10 monsters on the board');
    opened = true;
    v = await settled(seats);
  }
  v = await playRound(seats, { monstersAttack: true });
  expect(v.round).toBeGreaterThanOrEqual(3);
  expect(opened).toBe(true);
  if (shots) await page.screenshot({ path: `${shots}/tumor-round3-host.png` });
});

test('Black Barrow plays to victory through the table', async ({ page, context }) => {
  test.setTimeout(600_000);
  const seats = await openTable(context, page, 'Scenario_Campaign_001');
  let v = await settled(seats);
  expect(v.figures.filter(f => f.kind === 'monster').length).toBeGreaterThan(0);
  // Characters hit harder than their cards (a table ruling typed into the
  // attack form) so the scripted run ends in a few rounds; monsters attack
  // every other round. Everything else follows the normal flow.
  for (let round = 1; round <= 14 && !v.result; round++) {
    v = await playRound(seats, { heroAttack: 9, monstersAttack: round % 2 === 0 });
    if (shots && round === 2) await page.screenshot({ path: `${shots}/barrow-round2.png` });
  }
  expect(v.result).toBe('won');
  await expect(page.locator('#result')).toHaveText('Scenario won');
  await expect(seats[2].page.locator('#result')).toHaveText('Scenario won');
  expect(v.board.rooms.every(r => r.revealed)).toBe(true);
  if (shots) await page.screenshot({ path: `${shots}/barrow-won.png` });
});
