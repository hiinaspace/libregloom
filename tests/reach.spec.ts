// Every control on the way of an evening (camp, characters, shop, table, drawers, the end) can be brought into the window and pressed,
// on a small and a usual screen. Needs the private GH2E import with authored maps.
import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ request }) => {
  const res = await request.get('/private/gh2e/scenarios/1.json');
  test.skip(!res.ok() || (await res.json()).layout !== 'book', 'no private GH2E import with authored maps');
});
const shots = process.env.REACH_SHOTS;
type Camp = { campHost: { send(a: unknown): void; campaign(): { members: { id: string }[] } } };

/** The controls of the page, or of the dialog that is open, that no scrolling brings into the window or that something else covers. */
const stuck = (page: Page) => page.evaluate(async () => {
  const root = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1) ?? [...document.querySelectorAll<HTMLElement>('.camp')].find(e => e.checkVisibility()) ?? document.body; const out: string[] = [];
  for (const e of root.querySelectorAll<HTMLElement>('button, select, input, a[href], summary, [role="option"]')) {
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.matches(':disabled, [type="file"]') || !e.getClientRects().length) continue;
    const name = `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || e.getAttribute('title') || e.id).trim().slice(0, 40)}"`;
    let why = '';
    for (const block of ['nearest', 'center'] as const) {
      e.scrollIntoView({ block, inline: 'nearest' });
      const r = e.getBoundingClientRect(); why = ''; if (r.width < 2 || r.height < 2) break;
      const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y);
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) why = `outside at ${Math.round(x)},${Math.round(y)}`;
      else if (!top || !(e.contains(top) || top.contains(e) || top.closest('label')?.contains(e))) why = `under ${top?.tagName.toLowerCase()}.${String(top?.className).slice(0, 30)}`;
      if (!why) break;
    }
    if (why) out.push(`${name} ${why}`);
  }
  return out;
});

for (const [width, height] of [[1280, 720], [1440, 900]]) test(`every control can be reached at ${width}x${height}`, async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width, height });
  const found: Record<string, string[]> = {};
  const look = async (where: string) => { await page.waitForTimeout(250); const s = await stuck(page); if (s.length) found[where] = s; if (shots) await page.screenshot({ path: `${shots}/${width}-${where.replace(/\W+/g, '-')}.png` }); };
  const close = async () => { await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0); };
  await page.goto('/camp.html?edition=gh2e&new'); await page.getByLabel('Your name').fill('Hiral'); await look('pitch');
  await page.getByRole('button', { name: 'Pitch camp' }).click(); await expect(page.getByTestId('camp')).toBeVisible({ timeout: 30_000 }); await look('empty camp');
  for (const [name, cls] of [['Brin', 'Bruiser'], ['Tessa', 'Spellweaver'], ['Pike', 'Silent Knife'], ['Moss', 'Cragheart']]) {
    await page.getByTestId('new-character').click(); const dlg = page.locator('dialog.new-char[open]');
    await dlg.getByLabel('Class').selectOption({ label: cls }); await dlg.getByLabel('Name').fill(name); if (name === 'Brin') await look('new character');
    await dlg.getByRole('button', { name: 'Create' }).click(); await expect(page.locator('.camp .char-card', { hasText: name })).toBeVisible();
  }
  await look('camp with four');
  for (const id of ['open-shop', 'open-save', 'open-load']) { const b = page.getByTestId(id).first(); if (!await b.isVisible() || !await b.isEnabled()) { console.log(id, 'not offered'); continue; } await b.click(); await look(id); await close(); }
  for (const id of await page.evaluate(() => (window as unknown as Camp).campHost.campaign().members.map(m => m.id))) await page.evaluate(m => (window as unknown as Camp).campHost.send({ type: 'assign', member: m, to: 0 }), id);
  await page.getByRole('option', { name: /Bandit Camp/ }).click(); await page.getByTestId('ready-0').click(); await look('ready to start');
  await page.getByTestId('start').click(); await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 }); await look('choosing cards');
  // The folded chat leaves the turn order, and the close button of every drawer, in full view.
  const clear = async (what: string) => {
    const chat = (await page.locator('.chat.docked.closed').boundingBox())!; const under: string[] = [];
    for (const e of await page.locator(what).all()) { const b = await e.boundingBox(); if (b && b.x < chat.x + chat.width && chat.x < b.x + b.width && b.y < chat.y + chat.height && chat.y < b.y + b.height) under.push(`${what} at ${Math.round(b.x)},${Math.round(b.y)}`); }
    return under;
  };
  for (const d of await page.locator('[data-drawer]').all()) {
    const name = (await d.getAttribute('data-drawer'))!; await d.click(); await look(`drawer ${name}`);
    const under = await clear('.hud-drawer:not([hidden]) button[aria-label^="Close"], .hud-drawer:not([hidden]) h2'); if (under.length) found[`chat over ${name}`] = under; await d.click();
  }
  await page.evaluate(() => { type H = { id: string; hand: { id: number }[] }; const w = window as unknown as { playView(): { heroes: H[] }; playSubmit(a: object): void }; for (const h of w.playView().heroes) w.playSubmit({ type: 'plan', hero: h.id, plan: { cards: [h.hand[0].id, h.hand[1].id], lead: h.hand[0].id } }); });
  await expect.poll(() => page.evaluate(() => (window as unknown as { playView(): { phase: string } }).playView().phase)).toBe('turns'); await look('turns');
  const order = await clear('#order li'); if (order.length) found['chat over the turn order'] = order;
  await page.evaluate(() => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'result', result: 'won', reason: 'Declared by the table.' })); await expect(page.getByTestId('return-to-camp')).toBeVisible(); await look('won');
  await page.getByTestId('return-to-camp').click(); await expect(page.getByTestId('camp-result')).toBeVisible({ timeout: 30_000 }); await look('back in camp');
  expect(found).toEqual({});
});
