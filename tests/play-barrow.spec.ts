import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openTable, playRound, settled, shots } from './play-helpers';

// Plays imported scenarios at a three-seat table in three tabs. Needs a private import of an owned Gloomhaven Digital install; skips without one.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');

test('Black Barrow plays to victory through the table @slow', async ({ page, context }) => {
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
