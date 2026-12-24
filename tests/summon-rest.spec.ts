// A summon acts after its summoner, on a long rest too. The bar must then ask about the summon: "End turn" alone is refused for good.
import { expect, test } from '@playwright/test';
import { ready, viewOf } from './play-helpers';

const half = (text: string) => ({ text, action: { move: 1 } });
const cards = ['a', 'b', 'c', 'd'].map((id, i) => ({ id: `sr-${id}`, name: `Card ${id.toUpperCase()}`, initiative: 20 + i * 10, top: half('Move 1'), bottom: half('Move 1') }));
const fixture = (conditions: string[]) => ({
  schema: 1, id: 'summon-rest', title: 'A summon after a long rest', category: 'Character turns', look: 'knight', heroes: 'auto', cards,
  map: Array.from({ length: 5 }, () => Array(12).fill('.').join(' ')),
  figures: [
    { id: 'rope', name: 'Ropewright', kind: 'hero', seat: 1, at: [2, 2], hp: 9, maxHp: 12, initiative: 30, look: 'knight' },
    { id: 'imp', name: 'Rope Imp', kind: 'summon', owner: 'rope', at: [3, 2], hp: 4, look: 'knight', move: 3, attack: 2, range: 0, conditions },
    { id: 'hound-1', name: 'Gravel Hound 1', kind: 'monster', group: 'Gravel Hound', standee: 1, at: [11, 2], hp: 40, initiative: 44, look: 'orc' },
  ],
  hands: { rope: { hand: ['sr-a', 'sr-b'], discard: ['sr-c', 'sr-d'] } },
});

for (const conditions of [[], ['immobilize']]) {
  test(`a long rest with a summon in play can be finished${conditions.length ? ' when the summon cannot move' : ''}`, async ({ page }) => {
    await page.goto('/zoo.html');
    await page.evaluate(f => localStorage.setItem('libregloom-fixture:summon-rest', JSON.stringify(f)), fixture(conditions));
    await page.goto('/play.html?fixture=local/summon-rest');
    await page.getByRole('button', { name: 'Host this table' }).click();
    await ready(page);
    await page.getByRole('button', { name: 'GM mode', exact: true }).click();
    await page.evaluate(() => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'plan', hero: 'rope', plan: { rest: true } }));
    const bar = page.locator('#decision');
    const press = (name: string) => bar.getByRole('button', { name, exact: true }).click();
    for (let i = 0; i < 4 && (await viewOf(page))!.phase === 'select'; i++) { const go = bar.getByRole('button', { name: /ready|start/i }).first(); if (await go.isVisible()) await go.click(); await page.waitForTimeout(150); }
    await expect.poll(async () => (await viewOf(page))!.current?.kind, { timeout: 15_000 }).toBe('hero');
    // The character is another player's, who is away: the host picks the card from a list.
    await expect(bar.getByRole('button', { name: 'Lose it and rest' })).toBeDisabled();
    await bar.getByLabel('Card to lose').selectOption({ index: 1 });
    await press('Lose it and rest');
    await press('End turn');
    // The summon's own turn: what it may do, and a way past it.
    await expect.poll(async () => (await viewOf(page))!.hero?.figure).toBe('imp');
    await expect(bar).toContainText('Move 3');
    while ((await viewOf(page))!.hero) await press('Skip this action');
    await press('End turn');
    await expect.poll(async () => (await viewOf(page))!.round).toBe(2);
  });
}
