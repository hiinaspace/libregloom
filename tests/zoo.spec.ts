// The rules zoo on the play table: every fixture opens in the browser, GM
// edits are logged rulings that survive a reload and roll back, the focus
// preview confirms through the journal, and a table saves as a fixture.
// The rules themselves are checked headlessly in tests/engine (npm test).
import { expect, test, type Page } from '@playwright/test';
import { allZoo, zooFixtures } from '../src/content/zoo';
import type { Hex } from '../src/hex';
import type { PlayView } from '../src/play/rules';

const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
async function open(page: Page, name: string) {
  await page.goto(`/play.html?fixture=${name}&host=1`);
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(page.locator('#stage canvas')).toBeVisible();
}
async function clickHex(page: Page, hex: Hex) {
  const at = await page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
  await page.mouse.click(at.x, at.y);
}

for (const f of allZoo()) {
  test(`fixture ${f.id} opens on the play table`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await open(page, f.id === 'salt-vault' ? 'salt-vault' : `zoo/${f.id}`);
    await expect(page.locator('#zoo-title')).toHaveText(f.title);
    await expect(page.locator('#zoo-look')).toHaveText(f.look);
    const v = (await viewOf(page))!;
    expect(v.figures.length).toBe(f.figures.filter(x => x.hp > 0).length - v.hiddenMonsters);
    await expect(page.locator('#game-log li')).toHaveCount(1);
    if (f.focus?.tool) await expect(page.locator('#zoo-preview')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('a GM edit survives reload, appears in the log and can be rolled back', async ({ page }) => {
  await open(page, 'zoo/conditions-gallery');
  await page.evaluate(() => (window as unknown as { playScene: { onPick(p: { figure: string }): void } }).playScene.onPick({ figure: 'monk' }));
  await expect(page.locator('#inspect h2')).toContainText('Gravel Monk');
  await page.getByLabel('Gravel Monk HP', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Set Gravel Monk HP' }).click();
  await expect(page.locator('#game-log')).toContainText('GM: Gravel Monk HP 11 → 4/12.');
  await page.getByRole('button', { name: 'stun on Gravel Monk' }).click();
  await expect(page.locator('#game-log')).toContainText('Gravel Monk gains stun');
  await page.reload();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready');
  await expect(page.locator('#game-log li')).toHaveCount(3);
  expect((await viewOf(page))!.figures.find(f => f.id === 'monk')!.hp).toBe(4);
  await page.locator('[data-drawer="history-panel"]').click();
  await page.getByRole('button', { name: 'Restore revision 0' }).click();
  await expect(page.locator('#game-log')).toContainText('Host restored revision 0.');
  expect((await viewOf(page))!.figures.find(f => f.id === 'monk')!.hp).toBe(11);
});

test('previews confirm through the journal: push into trap, save as a fixture', async ({ page }) => {
  await open(page, 'zoo/push-into-trap');
  const preview = page.locator('#zoo-preview');
  await expect(preview).toContainText('Push 2 on Gravel Hound 1');
  const option = preview.locator('button', { hasText: 'trap' }).first();
  await option.click();
  await expect(page.locator('#game-log')).toContainText(/pushed 2 hexes.*Trap sprung/);
  const hound = (await viewOf(page))!.figures.find(f => f.id === 'hound-1')!;
  expect(hound.hp).toBe(2);
  await page.getByText('Save as fixture').click();
  await page.locator('#zoo-save-name').fill('after-trap');
  await page.getByRole('button', { name: 'Save in this browser' }).click();
  await expect(page.locator('#zoo-saved')).toContainText('local/after-trap');
  await open(page, 'local/after-trap');
  await expect(page.locator('#game-log li')).toHaveCount(1);
  const again = (await viewOf(page))!.figures.find(f => f.id === 'hound-1')!;
  expect([again.hex, again.hp]).toEqual([hound.hex, 2]);
  expect((await viewOf(page))!.board.props.some(p => p.kind === 'trap')).toBe(false);
});

test('the zoo index links every fixture to the play table, and old table links redirect', async ({ page }) => {
  await page.goto('/zoo.html');
  for (const f of zooFixtures) await expect(page.getByRole('link', { name: f.title, exact: true })).toHaveAttribute('href', `./play.html?fixture=zoo/${f.id}`);
  await page.goto('/?fixture=zoo/loot');
  await expect(page).toHaveURL(/play\.html\?fixture=zoo%2Floot|play\.html\?fixture=zoo\/loot/);
  await expect(page.getByRole('button', { name: 'Host this table' })).toBeVisible();
});
