import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openTable, ready, settled, shots, viewOf } from './play-helpers';
import { newWindow } from './windows';

// Plays imported scenarios at a three-seat table in three tabs. Needs a private import of an owned Gloomhaven Digital install; skips without one.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');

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
  const href = seats[1].page.url(); // the player's own link, once the host has welcomed them
  await seats[1].page.close();
  const again = await newWindow(context);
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
