import { expect, test, type Page } from '@playwright/test';

// A new Gloomhaven Second Edition campaign from the camp: an empty party, characters made in camp, scenario 1 open,
// and the first scenario at the table on its authored map. Needs the private GH2E import with authored layouts
// (npm run import-ghs -- --edition gh2e); skips without it. Screenshots go to GH2E_SHOTS when it is set.
const shots = process.env.GH2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
type CampWindow = { campHost: { send(a: unknown): void; session(): { assign: Record<string, number>; phase: string; scenario: string | null }; campaign(): { members: { id: string; gold: number; level: number; hand: number[]; items: string[] }[]; scenarios: Record<string, string> } } };

test.beforeEach(async ({ request }) => {
  const res = await request.get('/private/gh2e/scenarios/1.json');
  test.skip(!res.ok() || (await res.json()).layout !== 'book', 'no private GH2E import with authored maps');
});

async function newCampaign(page: Page, heroes: { name: string; cls: string }[]) {
  await page.goto('/camp.html?edition=gh2e&new');
  await page.getByLabel('Your name').fill('Hiral');
  await expect(page.getByLabel(/New campaign/)).toBeChecked();
  await page.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(page.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => Boolean((window as unknown as CampWindow).campHost));
  for (const h of heroes) {
    await page.getByTestId('new-character').click();
    const dlg = page.locator('dialog.new-char[open]');
    await dlg.getByLabel('Class').selectOption({ label: h.cls });
    await dlg.getByLabel('Name').fill(h.name);
    await dlg.getByRole('button', { name: 'Create' }).click();
    await expect(page.locator(`.camp .char-card`, { hasText: h.name })).toBeVisible();
  }
}

test('a new campaign starts empty with scenario 1 open; characters get level 1, a hand and starting gold', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/camp.html?edition=gh2e');
  await shot(page, 'pitch');
  await newCampaign(page, []);
  await expect(page.locator('.camp .char-card:not(.new)')).toHaveCount(0);
  // The host's "make available" picker lists the locked ones, so look in the scenario list itself.
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('option', { name: /Bandit Camp/ })).toBeVisible();
  await shot(page, 'camp-empty');
  // Only the six starting classes are offered.
  await page.getByTestId('new-character').click();
  const classes = await page.locator('dialog.new-char select option').allTextContents();
  expect(classes.sort()).toEqual(['Bruiser', 'Cragheart', 'Mindthief', 'Silent Knife', 'Spellweaver', 'Tinkerer']);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.new-char[open]')).toHaveCount(0);
  for (const [i, h] of [['Brin', 'Bruiser'], ['Tessa', 'Spellweaver'], ['Pike', 'Silent Knife']].entries()) {
    await page.getByTestId('new-character').click();
    const dlg = page.locator('dialog.new-char[open]');
    await dlg.getByLabel('Class').selectOption({ label: h[1] });
    await dlg.getByLabel('Name').fill(h[0]);
    await dlg.getByRole('button', { name: 'Create' }).click();
    await expect(page.locator('.camp .char-card', { hasText: h[0] })).toBeVisible();
    expect(i).toBeLessThan(3);
  }
  const camp = await page.evaluate(() => (window as unknown as CampWindow).campHost.campaign());
  expect(camp.members).toHaveLength(3);
  for (const m of camp.members) { expect(m.level).toBe(1); expect(m.gold).toBe(25); expect(m.items).toEqual([]); expect(m.hand.length).toBeGreaterThanOrEqual(8); }
  expect(camp.scenarios).toEqual({ 1: 'available' });
  await shot(page, 'camp-three-characters');
  expect(errors).toEqual([]);
});

test('scenario 1 plays on its authored map for three characters: start, then after the first door', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await newCampaign(page, [{ name: 'Brin', cls: 'Bruiser' }, { name: 'Tessa', cls: 'Spellweaver' }, { name: 'Pike', cls: 'Silent Knife' }]);
  const ids = (await page.evaluate(() => (window as unknown as CampWindow).campHost.campaign())).members.map(m => m.id);
  for (const id of ids) await page.evaluate(m => (window as unknown as CampWindow).campHost.send({ type: 'assign', member: m, to: 0 }), id);
  await page.getByRole('option', { name: /Bandit Camp/ }).click();
  await page.getByTestId('ready-0').click();
  await shot(page, 'camp-ready');
  await page.getByTestId('start').click();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
  await expect(page.locator('.camp')).toBeHidden();
  type V = { level: number; title: string; heroes: unknown[]; monsters?: unknown[] };
  const view = () => page.evaluate(() => (window as unknown as { playView(): V }).playView());
  expect((await view()).heroes).toHaveLength(3);
  await page.waitForTimeout(1500);
  await shot(page, 'scenario1-start-3p');
  // Open door 1 (a ruling from the host): the next room and its monsters appear.
  const door = await page.evaluate(() => {
    const v = (window as unknown as { playView(): { board: { props: { kind: string; open?: boolean; hex: { q: number; r: number } }[] } } }).playView();
    return v.board.props.find(p => p.kind === 'door' && !p.open)?.hex ?? null;
  });
  expect(door).not.toBeNull();
  await page.evaluate(hex => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'gm', edit: { kind: 'door', hex, open: true }, reason: 'screenshot' }), door);
  await page.waitForTimeout(1500);
  await shot(page, 'scenario1-after-door-3p');
  expect(errors).toEqual([]);
});

test('scenario 2 opens on its authored map', async ({ page }) => {
  test.setTimeout(180_000);
  await newCampaign(page, [{ name: 'Brin', cls: 'Bruiser' }, { name: 'Tessa', cls: 'Spellweaver' }, { name: 'Pike', cls: 'Silent Knife' }]);
  const ids = (await page.evaluate(() => (window as unknown as CampWindow).campHost.campaign())).members.map(m => m.id);
  for (const id of ids) await page.evaluate(m => (window as unknown as CampWindow).campHost.send({ type: 'assign', member: m, to: 0 }), id);
  // Scenario 2 is locked in a new campaign until scenario 1 is won; play 1, win it, and return.
  await page.getByRole('option', { name: /Bandit Camp/ }).click();
  await page.getByTestId('ready-0').click();
  await page.getByTestId('start').click();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
  await page.locator('[data-drawer="table-panel"]').click();
  await page.getByRole('button', { name: 'Scenario won' }).click();
  await page.getByTestId('return-to-camp').click();
  await expect(page.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('camp-result')).toContainText('won');
  const after = await page.evaluate(() => (window as unknown as CampWindow).campHost.campaign());
  expect(after.scenarios['1']).toBe('completed');
  expect(after.scenarios['2']).toBe('available');
  await page.getByRole('option', { name: /Ruinous Crypt/ }).click();
  await page.getByTestId('ready-0').click();
  await page.getByTestId('start').click();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot(page, 'scenario2-start-3p');
});

// ---- the bench states over the private import ---------------------------------------------------------------------
const privateTables = ['gh2e-1-two', 'gh2e-1-three', 'gh2e-1-four', 'gh2e-2-three'];
for (const id of privateTables) {
  test(`bench state ${id} opens the table over the import`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`/play.html#bench=${id}`);
    await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
    await expect(page.locator('#bench-toggle')).toBeVisible();
    const v = await page.evaluate(() => (window as unknown as { playView(): { heroes: unknown[]; title: string } }).playView());
    expect(v.heroes).toHaveLength(Number(/-(two|three|four)$/.exec(id)![1] === 'two' ? 2 : /three$/.test(id) ? 3 : 4));
    await page.waitForTimeout(1200);
    await shot(page, `bench-${id}`);
    expect(errors).toEqual([]);
  });
}

test('the new-campaign bench state opens an empty camp over the import', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/play.html#bench=gh2e-new-campaign');
  await expect(page.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.camp .char-card:not(.new)')).toHaveCount(0);
  await expect(page.getByRole('option', { name: /Bandit Camp/ })).toBeVisible();
  await shot(page, 'bench-gh2e-new-campaign');
});

test('without the import a private bench state says so and does not crash', async ({ page }) => {
  await page.route('**/private/gh2e/manifest.json', route => route.fulfill({ status: 404, body: '' }));
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/play.html#bench=gh2e-1-three');
  await expect(page.locator('#flow-end')).toContainText('No private import', { timeout: 20_000 });
  await page.goto('/play.html#bench=gh2e-new-campaign');
  await expect(page.locator('#flow-end')).toContainText('No private import', { timeout: 20_000 });
  expect(errors).toEqual([]);
});
