import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// These checks need a private import of an owned Gloomhaven Digital install
// (npm run import-digital). They skip anywhere that import is absent.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');

test('the imported first scenario renders with its rooms, placements and the saved party', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/campaign.html?scenario=Scenario_Campaign_001');
  const stage = page.locator('#stage');
  await expect(stage).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(page.locator('#scenario-title')).toContainText('Black Barrow');
  await expect(page.locator('#board-caption')).toContainText('3 rooms');
  await expect(page.locator('#party details')).not.toHaveCount(0);
  if (process.env.LIBREGLOOM_CAMPAIGN_SCREENSHOT) await page.screenshot({ path: process.env.LIBREGLOOM_CAMPAIGN_SCREENSHOT });
  await page.getByLabel('Reveal every room').check();
  await expect(stage).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  if (process.env.LIBREGLOOM_CAMPAIGN_REVEALED_SCREENSHOT) await page.screenshot({ path: process.env.LIBREGLOOM_CAMPAIGN_REVEALED_SCREENSHOT });
  const firstMember = page.locator('#party details').first();
  await firstMember.locator('summary').click();
  await expect(firstMember.locator('.hand li').first()).toContainText('Top:');
  expect(errors).toEqual([]);
});

test('per-party-size placement matches a three-player spawn recorded by Digital', async ({ page }) => {
  // Ground truth from a scenario checkpoint saved by Digital with three
  // characters: six Zealots (three elite), three Chaos Demons, one Blood Tumor.
  await page.goto('/campaign.html?scenario=Scenario_JOTL_008_HiddenTumor');
  await page.getByLabel('Party size').selectOption('3');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(page.locator('#board-caption')).toContainText('10 monsters for 3 characters');
  // Tile Flags 2 marks border half hexes, which are wall: 119 listed hexes,
  // 29 of them wall, leave 90 floor hexes (the door hex counts as floor).
  await expect(page.locator('#board-caption')).toContainText('90 floor hexes');
  await page.getByLabel('Reveal every room').check();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  if (process.env.LIBREGLOOM_TUMOR_SCREENSHOT) await page.screenshot({ path: process.env.LIBREGLOOM_TUMOR_SCREENSHOT });
});

test('private standees follow Digital and Secretariat IDs and leave other classes alone', async ({ page }) => {
  const path = join(process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom'), 'standees/pack.json');
  test.skip(!existsSync(path), 'no local standee pack');
  await page.goto('/campaign.html?scenario=Scenario_Campaign_001');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  const models = await page.evaluate(async () => {
    const kit = '/src/art/kit.ts';
    const { buildFigure, heroRecipe, monsterRecipe } = await import(kit);
    const examples = [heroRecipe('HatchetID'), heroRecipe('gh2e:silent-knife'),
      monsterRecipe('BanditGuardEliteID'), monsterRecipe('bandit-guard:elite'),
      heroRecipe('two-mini'), heroRecipe('BruteID')];
    return Promise.all(examples.map(async recipe => (await buildFigure(recipe, 1.25)).object.name));
  });
  expect(models).toEqual(['standee-hero-hatchet', 'standee-hero-silentknife',
    'standee-monster-banditguard', 'standee-monster-banditguard', '', '']);
});
