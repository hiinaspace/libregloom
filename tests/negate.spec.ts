// A character hit by an attack picks cards to lose instead of the damage, by moving them to the lost pile, and confirms in the decision bar. Needs a private GH2E import.
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PlayView } from '../src/play/rules';

test.skip(!existsSync(join(process.env.GH2E_IMPORT ?? join(homedir(), '.cache/libregloom/gh2e'), 'manifest.json')), 'no GH2E import');
const viewOf = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { playView(): PlayView }).playView());

test('the damage is shown first; one card from the hand or two discards negate it', async ({ page }) => {
  const member = { campaignId: 'brin', classId: 'bruiser', name: 'Brin', level: 1, xp: 0, gold: 0, ownedCards: [], perks: [], handCards: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], items: [], maxHp: 10 };
  const journal = { seed: 5, setup: { scenario: '1', members: [member], edition: 'gh2e', monsters: 'off', heroes: 'auto', negate: true },
    commands: [9, 10].map((card, i) => ({ id: `d${i}`, revision: i, seat: 0, action: { type: 'zone', hero: 'h0', card, to: 'discard', reason: 'test' } })) };
  const foe = async () => (await viewOf(page)).figures.find(f => f.kind === 'monster')!;
  await page.goto('/play.html?fixture=salt-vault');
  await page.evaluate(j => localStorage.setItem('libregloom-play:negate', JSON.stringify(j)), journal);
  await page.goto('about:blank'); await page.goto('/play.html?edition=gh2e#host=negate');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  const send = (action: object) => page.evaluate(a => (window as unknown as { playSubmit(a: object): void }).playSubmit(a), action);
  const attack = async (value: number) => send({ type: 'attack', attacker: (await foe()).id, target: 'h0', value, force: ['+0'] });
  const bar = page.locator('#decision');
  const hp = async () => (await viewOf(page)).figures.find(f => f.id === 'h0')!.hp;

  await attack(4);
  await expect(bar).toContainText('hits for 4 damage (10 HP → 6)');
  await expect(bar.getByRole('button', { name: 'Lose card' })).toBeDisabled();
  const hand = page.locator('#tray .card-list.hand [data-card]'), discards = page.locator('#tray .pile.discard [data-card]'), lost = page.locator('#tray .pile.lost'), pending = lost.locator('.pending');
  const drag = async (from: import('@playwright/test').Locator, to: import('@playwright/test').Locator) => {
    const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 }); await page.mouse.up();
  };
  await expect(hand).toHaveCount(8);
  const before = (await viewOf(page)).revision;
  await drag(hand.nth(0), lost); await expect(pending).toHaveCount(1);
  await drag(hand.nth(3), lost);
  await expect(pending, 'a second card from the hand replaces the first').toHaveCount(1);
  await expect(hand).toHaveCount(7);
  await drag(pending, page.locator('#tray .card-list.hand'));
  await expect(hand, 'a card dragged back is kept').toHaveCount(8);
  await expect(bar.getByRole('button', { name: 'Lose card' })).toBeDisabled();
  await drag(hand.nth(1), lost);
  expect((await viewOf(page)).revision, 'nothing is lost until it is confirmed').toBe(before);
  if (process.env.NEGATE_SHOT) await page.screenshot({ path: process.env.NEGATE_SHOT });
  await bar.getByRole('button', { name: 'Lose card' }).click();
  await expect.poll(async () => (await viewOf(page)).pendingDefence).toBeNull();
  expect(await hp()).toBe(10);
  expect((await viewOf(page)).heroes[0].lost).toHaveLength(1);

  await attack(3);
  await drag(hand.nth(0), lost); await expect(pending).toHaveCount(1);
  await bar.getByRole('button', { name: 'Suffer 3 damage' }).click();
  await expect.poll(hp).toBe(7);
  expect((await viewOf(page)).heroes[0].lost, 'suffering the damage puts the card back').toHaveLength(1);

  await attack(9);
  await expect(bar).toContainText('this exhausts you');
  await drag(discards.nth(0), lost); await expect(pending).toHaveCount(1);
  if (process.env.NEGATE_SHOT) await page.screenshot({ path: process.env.NEGATE_SHOT.replace('.png', '-one.png') });
  await expect(bar.getByRole('button', { name: 'Lose card' }), 'one discard is not enough').toBeDisabled();
  await discards.nth(0).focus(); await page.keyboard.press('Enter'); await bar.getByRole('button', { name: 'Lose 2 cards' }).click();
  await expect.poll(async () => (await viewOf(page)).heroes[0].lost.length).toBe(3);
  expect(await hp()).toBe(7);

  // With GM mode on, the answer still goes to the table at once: it is a player's decision, not an edit waiting for Commit.
  await attack(2);
  await page.locator('#gm-toggle').click();
  await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Suffer 2 damage' }).click();
  const last = () => page.evaluate(() => JSON.parse(localStorage.getItem('libregloom-play:negate')!).commands.at(-1).action.type);
  await expect.poll(last).toBe('defend');
  expect(await hp()).toBe(5);
});
