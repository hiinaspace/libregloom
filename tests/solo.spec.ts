import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { PlayView } from '../src/play/rules';

// One person plays a whole scenario in one tab: a seat that controls every character. Needs a private
// import of an owned Gloomhaven Digital install; skips without one.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');
const shots = process.env.LIBREGLOOM_PLAY_SCREENSHOTS;

const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });

test('one tab plays a round for three characters without thinking about seats', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/play.html?scenario=Scenario_JOTL_008_HiddenTumor&monsters=off&heroes=off');
  await page.getByRole('button', { name: 'Host this scenario' }).click();
  await ready(page);

  // Solo is the default: no claiming, one seat plays everyone.
  let v = (await viewOf(page))!;
  expect(v.controls).toEqual(v.heroes.map(h => h.id));
  await expect(page.locator('#seats')).toContainText('You play every character');
  await expect(page.locator('.hero-tab')).toHaveCount(3);
  for (const h of v.heroes) expect(h.hand).not.toBeNull();

  // Each controlled character gets its hand in the same tray; choosing for one brings up the next.
  for (const [i, hero] of v.heroes.entries()) {
    await expect(page.locator('#you h2')).toContainText(hero.name);
    await expect(page.locator('.hero-tab.on')).toContainText(hero.name);
    const hand = (await viewOf(page))!.heroes.find(x => x.id === hero.id)!.hand!;
    await page.getByRole('button', { name: `Select ${hand[0].name}` }).click();
    await page.getByRole('button', { name: `Select ${hand[1].name}` }).click();
    if (shots && i === 1) await page.screenshot({ path: `${shots}/solo-three-hands.png` });
    const before = (await viewOf(page))!.revision;
    await page.getByRole('button', { name: /^Ready/ }).click();
    await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(before);
  }
  v = (await viewOf(page))!;
  expect(v.phase).toBe('turns');

  // Every turn: the action panel follows whichever character is active.
  const round = v.round;
  while (v.round === round && !v.result) {
    const c = v.current!;
    if (c.kind === 'hero') {
      const me = v.heroes.find(h => h.id === c.id)!;
      await expect(page.locator('#you h2')).toContainText(me.name);
      await expect(page.locator('#turn h2')).toContainText(me.name);
      const [a, b] = (me.plan as { cards: { name: string }[] }).cards;
      for (const control of [page.getByRole('button', { name: `Use top of ${a.name}` }), page.getByRole('button', { name: `Use bottom of ${b.name}` })]) {
        const rev = (await viewOf(page))!.revision;
        await control.click();
        await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(rev);
      }
      if (shots && me.id === v.heroes[1].id) await page.screenshot({ path: `${shots}/solo-active-hero.png` });
      await page.getByRole('button', { name: 'End turn' }).click();
    } else {
      await page.getByRole('button', { name: `End ${c.name} turn` }).click();
    }
    await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(v.revision);
    v = (await viewOf(page))!;
  }
  expect(v.round).toBe(round + 1);
  expect(v.log.some(l => /absent player/.test(l.text))).toBe(false);
  expect(errors).toEqual([]);
});
