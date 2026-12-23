// The party page against the group's private import (Buck Breakers). Skips
// where no importer-4 import exists.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { newWindow } from './windows';

const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'perks.json')) || !existsSync(join(cache, 'campaign.json')), 'no importer-4 private Digital import on this machine');
const shot = (name: string) => process.env.LIBREGLOOM_PARTY_SCREENSHOTS ? { path: join(process.env.LIBREGLOOM_PARTY_SCREENSHOTS, `${name}.png`), fullPage: true } : null;

test('Buck Breakers: record XP, level Sneed up, pick a hand, and keep it across a reload', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => void dialog.accept());
  await page.goto('/party.html');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();

  // The imported party, as Digital shows it.
  const members = page.locator('#members');
  await expect(members.getByRole('button', { name: /Sneed\s*Tinkerer 3/ })).toBeVisible();
  await expect(members.getByRole('button', { name: /Spike\s*Brute 3/ })).toBeVisible();
  await expect(members.getByRole('button', { name: /Chucker\s*Hatchet 3/ })).toBeVisible();
  await expect(page.locator('#sheet-name')).toHaveText('Sneed');
  const stats = page.locator('.stats');
  await expect(stats).toContainText('131 / 150');
  await expect(stats).toContainText('HP11');
  await expect(stats).toContainText('Gold21');
  await expect(page.locator('#hand-count')).toHaveText('12 / 12 in hand');
  await expect(page.locator('#sheet .cards .card')).toHaveCount(17);
  await expect(page.locator('#sheet .perk-list li[data-perk="Tinkerer01"] .box.on')).toHaveCount(2);
  await expect(page.locator('#sheet .perk-list .box.on')).toHaveCount(5);
  await expect(page.locator('#sheet .deck')).toContainText(/3×\s*Rolling Muddle/);
  await expect(page.locator('.item-table')).toContainText('Throwing Hammer');
  await expect(page.locator('#scenario-list')).toContainText('JotL 8 Hidden Tumor');
  await expect(page.locator('#scenario-list a[href="./play.html?scenario=Scenario_JOTL_008_HiddenTumor"]')).toHaveText('Play');
  await expect(page.getByRole('button', { name: 'Level 4 at 150 XP' })).toBeDisabled();
  const first = shot('1-sheet'); if (first) await page.screenshot(first);

  // Record Hidden Tumor: Sneed earns the 19 XP he needs for level 4.
  await page.getByRole('button', { name: 'Record an outcome…' }).click();
  await page.locator('#record-scenario').selectOption('Scenario_JOTL_008_HiddenTumor');
  await page.getByLabel('Sneed xp').fill('19');
  await page.getByLabel('Sneed gold').fill('8');
  await page.getByLabel('Spike checks').fill('1');
  await page.locator('#record-confirm').click();
  await expect(stats).toContainText('150 / 150');
  await expect(stats).toContainText('Gold29');
  await expect(members.getByRole('button', { name: /Sneed/ })).toContainText('Level up');
  await expect(page.locator('#scenario-list')).not.toContainText('Hidden Tumor');

  // Level up: HP 11 → 12, one card of level ≤ 4, one perk with its deck shown.
  await page.getByRole('button', { name: 'Level up to 4…' }).click();
  const dialog = page.locator('#level-dialog');
  await expect(dialog).toContainText('Max HP 11 → 12');
  await expect(dialog.locator('.cards .card')).not.toHaveCount(0);
  for (const label of await dialog.locator('.card .meta').allTextContents()) expect(Number(label.match(/L(\d)/)?.[1])).toBeLessThanOrEqual(4);
  const newCard = dialog.locator('.card').first();
  const newName = (await newCard.locator('strong').textContent())!;
  await newCard.click();
  await expect(dialog.locator('#level-confirm')).toBeDisabled();
  await dialog.getByLabel('Add one +3 card').check();
  await expect(dialog.locator('.deck-preview')).toContainText(/1×\s*\+3/);
  const second = shot('2-level-up'); if (second) await page.screenshot({ ...second, fullPage: false });
  await dialog.locator('#level-confirm').click();
  await expect(stats).toContainText('HP12');
  await expect(page.locator('#sheet-name')).toHaveText('Sneed');
  await expect(page.locator('.stats dd').first()).toHaveText('4');
  await expect(page.locator('#sheet .perk-list li[data-perk="Tinkerer04"] .box.on')).toHaveCount(1);
  await expect(page.locator('#sheet .deck')).toContainText(/1×\s*\+3/);

  // Hand: swap the first chosen card for the new one, then save.
  const chosen = page.locator('#sheet .cards .card[aria-pressed="true"]');
  const dropped = (await chosen.first().locator('strong').textContent())!;
  await chosen.first().click();
  await expect(page.locator('#hand-count')).toHaveText('11 / 12 in hand');
  await expect(page.locator('#save-hand')).toBeDisabled();
  await page.locator('#sheet .cards .card', { hasText: newName }).click();
  await expect(page.locator('#hand-count')).toHaveText('12 / 12 in hand');
  await page.locator('#save-hand').click();
  await expect(page.locator('#save-hand')).toBeDisabled();

  // Everything survives a reload, and the log has each step.
  await page.reload();
  await expect(page.locator('#sheet-name')).toHaveText('Sneed');
  await expect(page.locator('.stats dd').first()).toHaveText('4');
  await expect(page.locator('#sheet .cards .card[aria-pressed="true"]', { hasText: newName })).toHaveCount(1);
  await expect(page.locator('#sheet .cards .card[aria-pressed="true"]', { hasText: dropped })).toHaveCount(0);
  await page.locator('#log-panel summary').click();
  const log = page.locator('#campaign-log');
  await expect(log).toContainText('Won JotL 8 Hidden Tumor: Sneed +19 XP, +8 gold');
  await expect(log).toContainText(`Sneed reached level 4 (12 HP): added ${newName}, perk “Add one +3 card”.`);
  await expect(log).toContainText('Sneed chose a hand of 12 cards.');
  const third = shot('3-after-reload'); if (third) await page.screenshot(third);

  // The table's API sees the same party.
  const loadout = await page.evaluate(async () => {
    const { loadParty } = await import('/src/campaign/api.ts');
    const party = await loadParty();
    return party!.members.map(m => ({ name: m.name, level: m.level, hp: m.maxHp, hand: m.hand.length, deck: m.modifierDeck.length, labels: m.modifierLabels }));
  });
  expect(loadout.map(m => [m.name, m.level, m.hp, m.hand])).toEqual([['Sneed', 4, 12, 12], ['Spike', 3, 14, 10], ['Chucker', 3, 11, 10]]);
  expect(loadout[0].labels).toContain('+3');

  // Restoring revision 1 undoes the level-up as a new, logged revision.
  await log.getByRole('button', { name: 'Restore revision 1' }).click();
  await expect(page.locator('.stats dd').first()).toHaveText('3');
  await expect(log).toContainText('Restored revision 1.');
  expect(errors).toEqual([]);
});

test('a second seat sees and edits the shared campaign', async ({ page, context }) => {
  test.setTimeout(60_000);
  page.on('dialog', dialog => void dialog.accept());
  await page.goto('/party.html');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await page.locator('#file-panel summary').click();
  await page.getByRole('button', { name: 'Share with seats on this computer' }).click();
  const seatLink = page.getByRole('link', { name: 'Open seat 2' });
  await expect(seatLink).toBeVisible();
  const guest = await newWindow(context);
  await guest.goto((await seatLink.getAttribute('href'))!);
  await expect(guest.locator('#party-status')).toContainText('Seat 2', { timeout: 20_000 });
  await guest.locator('#members').getByRole('button', { name: /Spike/ }).click();
  await guest.locator('#gold-delta').fill('5');
  await guest.getByRole('button', { name: 'Apply' }).click();
  await page.locator('#members').getByRole('button', { name: /Spike/ }).click();
  await expect(page.locator('.stats')).toContainText('Gold11');
  await expect(guest.locator('.stats')).toContainText('Gold11');
});
