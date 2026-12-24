// Every control on the way of an evening (camp, characters, shop, table, drawers, the end) can be brought into the window and pressed,
// on a small and a usual screen. Needs the private GH2E import with authored maps.
import { expect, test, type Page } from '@playwright/test';
import { newWindow } from './windows';

test.beforeEach(async ({ request }) => {
  const res = await request.get('/private/gh2e/scenarios/1.json');
  test.skip(!res.ok() || (await res.json()).layout !== 'book', 'no private GH2E import with authored maps');
});
const shots = process.env.REACH_SHOTS;
type Camp = { campHost: { send(a: unknown): void; campaign(): { members: { id: string }[] } } };

/** The controls of the page, or of the dialog that is open, that no scrolling brings into the window or that something else covers. */
const stuck = (page: Page) => page.evaluate(async () => {
  const root = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1) ?? [...document.querySelectorAll<HTMLElement>('.camp-veil, .camp')].find(e => e.checkVisibility()) ?? document.body; const out: string[] = [];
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

for (const [width, height] of [[1280, 720], [1440, 900]]) test(`every control of a guest can be reached at ${width}x${height}`, async ({ page: host, context }) => {
  test.setTimeout(120_000);
  type W = Camp & { campHost: { room(): string }; playView(): { phase: string; current: { kind: string; id?: string } | null; heroes: { id: string; seat: number; hand: { id: number }[] | null }[]; figures: { id: string; kind: string }[]; pendingDefence?: unknown }; playSubmit(a: object): void };
  const found: Record<string, string[]> = {};
  const act = (p: Page, a: object) => p.evaluate(x => (window as unknown as W).playSubmit(x), a);
  const view = (p: Page) => p.evaluate(() => (window as unknown as W).playView());
  await host.goto('/camp.html?edition=gh2e&new'); await host.getByLabel('Your name').fill('Hiral');
  await host.getByRole('button', { name: 'Pitch camp' }).click(); await expect(host.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
  for (const [name, cls] of [['Brin', 'Bruiser'], ['Tessa', 'Spellweaver']]) {
    await host.getByTestId('new-character').click(); const dlg = host.locator('dialog.new-char[open]');
    await dlg.getByLabel('Class').selectOption({ label: cls }); await dlg.getByLabel('Name').fill(name); await dlg.getByRole('button', { name: 'Create' }).click();
    await expect(host.locator('.camp .char-card', { hasText: name })).toBeVisible();
  }
  const page = await newWindow(context); await page.setViewportSize({ width, height });
  const look = async (where: string) => { await page.waitForTimeout(250); const s = await stuck(page); if (s.length) found[where] = s; if (shots) await page.screenshot({ path: `${shots}/guest-${width}-${where.replace(/\W+/g, '-')}.png` }); };
  await page.goto(await host.evaluate(() => (window as unknown as W).campHost.room())); await page.getByLabel('Your name').fill('Vessa'); await look('name');
  await page.getByRole('button', { name: 'Join' }).click(); await expect(page.locator('.camp .player-area.mine')).toContainText('Vessa'); await look('camp');
  const [brin, tessa] = await host.evaluate(() => (window as unknown as W).campHost.campaign().members.map(m => m.id));
  for (const [member, to] of [[brin, 1], [tessa, 0]] as const) await host.evaluate(([m, t]) => (window as unknown as W).campHost.send({ type: 'assign', member: m, to: t }), [member, to] as const);
  await page.locator(`.camp [data-member="${brin}"]`).click(); await expect(page.locator('dialog.char-modal')).toBeVisible(); await look('character'); await page.getByTestId('modal-close').click();
  await page.getByTestId('open-shop').first().click(); await look('shop'); await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0);
  await host.getByRole('option', { name: /Bandit Camp/ }).click(); await page.getByTestId('ready-1').click(); await host.getByTestId('ready-0').click(); await look('ready');
  await host.getByTestId('start').click(); await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 }); await look('choosing cards');
  for (const d of await page.locator('[data-drawer]').all()) { if (!await d.isVisible()) continue; const name = await d.getAttribute('data-drawer'); if (await d.getAttribute('aria-expanded') !== 'true') await d.click(); await look(`drawer ${name}`); await d.click(); }
  // Something said while the chat is folded: its tab carries a count.
  await host.locator('.chat.docked .chat-head').click(); await host.locator('.chat input').fill('ready?'); await host.locator('.chat input').press('Enter'); await expect(page.locator('.chat .unread')).toBeVisible(); await look('unread chat');
  await page.locator('.chat.docked .chat-head').click(); await look('open chat'); delete found['open chat']; /* opened, it may lie over the elements */ await page.locator('.chat.docked .chat-head').click();
  for (const p of [page, host]) { const v = await view(p); for (const h of v.heroes.filter(x => x.hand)) await act(p, { type: 'plan', hero: h.id, plan: { cards: [h.hand![0].id, h.hand![1].id], lead: h.hand![0].id } }); }
  await expect.poll(async () => (await view(host)).phase).toBe('turns');
  const mine = (await view(host)).heroes.find(h => h.seat === 1)!.id;
  await expect.poll(async () => { const v = await view(host); if (v.current?.kind === 'hero' && v.current.id === mine) return true; if (v.pendingDefence) await act(host, { type: 'defend' }); else if (await host.locator('.monster-choice [data-option]').count()) { await host.locator('.monster-choice [data-option]').first().click({ timeout: 2000 }); await host.getByTestId('confirm-tie').click({ timeout: 2000 }); } else if (v.current?.kind === 'hero') await act(host, { type: 'end-turn' }); return false; }, { timeout: 30_000 }).toBe(true);
  await expect(page.locator('#decision')).toContainText('play one top half'); await look('own turn');
  const foe = (await view(host)).figures.find(f => f.kind === 'monster')!;
  await act(host, { type: 'attack', attacker: foe.id, target: mine, value: 3, force: ['+0'] }); await expect(page.locator('#decision')).toContainText(/hits for \d damage/); await look('damage');
  await page.locator('#decision').getByRole('button', { name: /^Suffer \d damage/ }).click(); await expect.poll(async () => (await view(host)).pendingDefence ?? null).toBeNull();
  await act(host, { type: 'result', result: 'won', reason: 'Declared by the table.' }); await expect(page.getByTestId('return-to-camp')).toBeVisible(); await look('won');
  await page.getByTestId('return-to-camp').click(); await expect(page.locator('.camp')).toBeVisible({ timeout: 30_000 }); await look('back in camp');
  expect(found).toEqual({});
});
