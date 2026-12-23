// Reviving Ether's button on the page. Needs a private GH2E import.
import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PlayView } from '../src/play/rules';

test.skip(!existsSync(join(process.env.GH2E_IMPORT ?? join(homedir(), '.cache/libregloom/gh2e'), 'manifest.json')), 'no GH2E import');
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView }).playView());

test('one press returns every lost card to the hand', async ({ page }) => {
  const member = { campaignId: 'tessa', classId: 'spellweaver', name: 'Tessa', level: 1, xp: 0, gold: 0, ownedCards: [], perks: [], handCards: [61, 62, 63, 64, 65, 66, 67, 68], items: [], maxHp: 6 };
  const actions = [...[62, 63, 64].map(card => ({ type: 'zone', hero: 'h0', card, to: 'lost', reason: 'test' })), { type: 'plan', plan: { cards: [61, 68], lead: 61 }, hero: 'h0' }];
  const journal = { seed: 5, setup: { scenario: '1', members: [member], edition: 'gh2e', monsters: 'off', heroes: 'auto' }, commands: actions.map((action, i) => ({ id: `d${i}`, revision: i, seat: 0, action })) };
  await page.goto('/play.html?fixture=salt-vault');
  await page.evaluate(j => localStorage.setItem('libregloom-play:recover', JSON.stringify(j)), journal);
  await page.goto('about:blank'); await page.goto('/play.html?edition=gh2e#host=recover');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  const send = (action: object) => page.evaluate(a => (window as unknown as { playSubmit(a: object): void }).playSubmit(a), action);
  for (let guard = 0; (await viewOf(page)).current?.kind !== 'hero' && guard < 9; guard++) { const r = (await viewOf(page)).revision; await send({ type: 'end-turn' }); await expect.poll(async () => (await viewOf(page)).revision).toBeGreaterThan(r); }
  await page.getByRole('button', { name: /^Use top of Reviving Ether/ }).click();
  const button = page.locator('#decision').getByRole('button', { name: 'Recover 3 lost cards' });
  await expect(button).toBeVisible();
  if (process.env.RECOVER_SHOT) await page.screenshot({ path: process.env.RECOVER_SHOT });
  await button.click();
  await expect.poll(async () => (await viewOf(page)).heroes[0].lost.length).toBe(0);
  expect((await viewOf(page)).heroes[0].hand!.map(c => c.id)).toEqual(expect.arrayContaining([62, 63, 64]));
  await expect(page.locator('#decision').getByRole('button', { name: 'End turn' })).toBeVisible();
});
