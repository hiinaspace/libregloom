// Marks: any player can drop one (Mark, optionally click the thing, a note), it is kept in this browser, a guest's reaches the host,
// and the export is a zip of JSON. Set LIBREGLOOM_FB7=<dir> to save 1440x900 screenshots.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { openTable, viewOf } from './play-helpers';
import { newWindow } from './windows';

const out = process.env.LIBREGLOOM_FB7;
if (out) mkdirSync(out, { recursive: true });
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });

test.use({ viewport: { width: 1440, height: 900 } });

test('a mark: aim, note, kept in storage, listed, exported as a zip of JSON', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag');
  await ready(page);
  await page.waitForTimeout(800);
  await shot(page, 'mark-button');
  await page.locator('.fb-fab').click();
  await expect(page.locator('.fb-banner')).toContainText('Click what is wrong');
  await shot(page, 'mark-aim');
  await page.mouse.click(700, 380);
  await expect(page.locator('.fb-dialog')).toBeVisible();
  await page.locator('.fb-chip', { hasText: 'confusing' }).click();
  await page.locator('.fb-note').fill('The trap token did nothing when I clicked it');
  await shot(page, 'mark-dialog');
  await page.locator('.fb-dialog .fb-primary').click();
  await expect(page.locator('.fb-dialog')).toHaveCount(0);
  await expect(page.locator('.fb-count')).toHaveText('1');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? 'null'));
  expect(stored.marks).toHaveLength(1);
  expect(stored.marks[0]).toMatchObject({ note: 'The trap token did nothing when I clicked it', tag: 'confusing', role: expect.stringMatching(/host|solo/) });
  expect(stored.marks[0].pin.x).toBeGreaterThan(0);
  expect(stored.marks[0].trail.some((e: { kind: string }) => e.kind === 'click')).toBe(true);
  // No mouse-move stream and no typed text in the trail.
  expect(JSON.stringify(stored.marks[0].trail)).not.toContain('The trap token');
  expect(stored.marks[0].trail.every((e: { kind: string }) => e.kind !== 'move' && e.kind !== 'mousemove')).toBe(true);
  expect(stored.marks[0].image?.data.length ?? 0).toBeGreaterThan(500);

  await page.locator('.fb-list-btn').click();
  await expect(page.locator('.fb-panel li')).toHaveCount(1);
  await shot(page, 'mark-panel');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export zip' }).click();
  const file = await (await download).path();
  const zip = unzipSync(new Uint8Array(readFileSync(file)));
  const names = Object.keys(zip);
  expect(names).toEqual(expect.arrayContaining(['README.txt', 'manifest.json', 'errors.json', 'trail.json']));
  expect(names.some(n => /^marks\/001-.*\.json$/.test(n))).toBe(true);
  expect(names.some(n => /^marks\/001-.*\.(webp|png|jpg)$/.test(n))).toBe(true);
  expect(JSON.parse(strFromU8(zip['manifest.json'])).marks).toHaveLength(1);
});

test('Escape cancels aiming and Enter marks without pointing; deleting a mark removes it', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag');
  await ready(page);
  await page.locator('.fb-fab').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.fb-aim')).toHaveCount(0);
  await page.locator('.fb-fab').click();
  await page.keyboard.press('Enter');
  await page.locator('.fb-note').fill('no pin');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.fb-count')).toHaveText('1');
  await page.locator('.fb-list-btn').click();
  await page.locator('.fb-panel .fb-x[title="Delete this mark"]').click();
  await expect(page.locator('.fb-count')).toBeHidden();
});

test('a page error is kept even when nobody marks anything', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag');
  await ready(page);
  await page.evaluate(() => setTimeout(() => { throw new Error('boom from a test'); }, 0));
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? '{"errors":[]}').errors.length)).toBeGreaterThan(0);
});

test('a guest\'s mark reaches the host with its screenshot and is acknowledged', async ({ context, page }) => {
  const seats = await openTable(context, page, 'Scenario_Campaign_001');
  const guest = seats[1].page;
  await guest.locator('.fb-fab').click();
  await guest.keyboard.press('Enter');
  await guest.locator('.fb-note').fill('guest says: the door is odd');
  await guest.keyboard.press('Control+Enter');
  await expect(page.locator('.fb-toast')).toContainText('marked something');
  await expect(page.locator('.fb-toast')).toContainText('the door is odd');
  // Host and guest are two pages of one browser here, so they share this storage: wait for the host's copy (it says who sent it).
  const mark = () => page.evaluate(() => (JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? 'null').marks as { from?: { seat: number }; note: string; image?: unknown; revision: number }[]).find(m => m.note.includes('door is odd')));
  await expect.poll(async () => (await mark())?.from?.seat).toBe(1);
  const got = (await mark())!;
  expect(got.revision).toBe((await viewOf(guest))!.revision);
  await expect.poll(() => guest.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1') ?? 'null').marks.some((m: { sent?: boolean }) => m.sent))).toBe(true);
  await shot(page, 'host-got-mark');
});

test('a screenshot local storage had to let go is still in the export', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag'); await ready(page);
  await page.locator('.fb-fab').click(); await page.mouse.click(700, 380); await page.locator('.fb-note').fill('Look here'); await page.locator('.fb-dialog .fb-primary').click();
  await expect(page.locator('.fb-count')).toHaveText('1');
  await page.evaluate(() => { const k = 'libregloom-feedback:v1'; const s = JSON.parse(localStorage.getItem(k)!); delete s.marks[0].image; localStorage.setItem(k, JSON.stringify(s)); });
  await page.reload(); await ready(page);
  await page.locator('.fb-list-btn').click();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export zip' }).click();
  const names = Object.keys(unzipSync(new Uint8Array(readFileSync((await (await download).path())!))));
  expect(names.some(n => /^marks\/001-.*\.(webp|png|jpg)$/.test(n))).toBe(true);
});

test('an evening of two scenarios: the export holds both journals, and each mark names its own', async ({ page: host, context }) => {
  test.setTimeout(120_000);
  const mark = async (page: Page, text: string) => { await page.locator('.fb-fab').click(); await page.keyboard.press('Enter'); await page.locator('.fb-note').fill(text); await page.locator('.fb-dialog .fb-primary').click(); };
  const note = (page: Page, text: string) => page.evaluate(t => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: t }), text);
  await host.goto('/camp.html?bundled'); await host.getByLabel('Your name').fill('Hiral'); await host.getByRole('button', { name: 'Pitch camp' }).click(); await expect(host.getByTestId('camp')).toBeVisible();
  const ann = await newWindow(context);
  await expect.poll(() => host.evaluate(() => (window as unknown as { campHost?: { room(): string } }).campHost?.room())).toBeTruthy();
  await ann.goto(await host.evaluate(() => (window as unknown as { campHost: { room(): string } }).campHost.room())); await ann.getByLabel('Your name').fill('Ann'); await ann.getByRole('button', { name: 'Join' }).click();
  await expect(ann.getByTestId('camp')).toBeVisible();
  await host.getByRole('button', { name: /^Play Mirelle/ }).click(); await ann.getByRole('button', { name: /^Play Vessa/ }).click();
  for (const round of ['first', 'second']) {
    await host.getByRole('option', { name: /The Salt Vault/ }).click(); await host.getByTestId('start').click();
    for (const page of [host, ann]) { await ready(page); await expect(page.locator('.camp')).toBeHidden(); }
    await note(host, `The ${round} game.`); await expect(ann.locator('#game-log')).toContainText(`The ${round} game.`);
    await mark(host, `host, ${round}`); await mark(ann, `Ann, ${round}`); await expect(host.locator('.fb-toast')).toContainText(`Ann, ${round}`);
    await host.locator('[data-drawer="table-panel"]').click(); await host.getByRole('button', { name: 'Scenario won' }).click();
    // The way back is a fresh page, for both.
    for (const page of [host, ann]) await page.evaluate(() => { (window as unknown as { old: boolean }).old = true; });
    await host.getByTestId('return-to-camp').click();
    for (const page of [host, ann]) { await expect.poll(() => page.evaluate(() => 'old' in window).catch(() => true), { timeout: 30_000 }).toBe(false); await expect(page.getByTestId('camp')).toBeVisible({ timeout: 30_000 }); }
  }
  await host.reload(); await expect(host.getByTestId('camp')).toBeVisible({ timeout: 30_000 }); // the page that never saw either table
  await host.locator('.fb-list-btn').click();
  const download = host.waitForEvent('download'); await host.getByRole('button', { name: 'Export zip' }).click();
  const zip = unzipSync(new Uint8Array(readFileSync((await (await download).path())!)));
  const json = (name: string) => JSON.parse(strFromU8(zip[name]));
  const lines = json('manifest.json').marks as { note: string; revision: number; journal?: string }[];
  expect(lines.map(l => l.note).sort()).toEqual(['Ann, first', 'Ann, second', 'host, first', 'host, second']);
  expect(lines.filter(l => !l.journal), `every mark has a journal; the zip holds ${Object.keys(zip).join(', ')}`).toEqual([]);
  for (const l of lines) {
    const journal = json(l.journal!) as { commands: { action: { type: string; text?: string } }[] };
    const text = `The ${l.note.split(', ')[1]} game.`;
    expect(journal.commands.slice(0, l.revision).some(c => c.action.text === text), `${l.note}: ${l.journal} at ${l.revision}`).toBe(true);
  }
  expect(new Set(lines.map(l => l.journal)).size).toBe(2);
});

test('more marks than local storage keeps: the export still has every one, and a deleted one stays deleted', async ({ page }) => {
  await page.goto('/play.html#bench=gm-drag'); await ready(page);
  const mark = async (text: string) => { await page.locator('.fb-fab').click(); await page.keyboard.press('Enter'); await page.locator('.fb-note').fill(text); await page.locator('.fb-dialog .fb-primary').click(); await expect(page.locator('.fb-dialog')).toHaveCount(0); };
  for (const n of [1, 2, 3]) await mark(`Mark ${n}`);
  // What the limit does after some forty marks: the oldest is gone from local storage.
  await page.evaluate(() => { const k = 'libregloom-feedback:v1'; const s = JSON.parse(localStorage.getItem(k)!); s.marks = s.marks.slice(1); localStorage.setItem(k, JSON.stringify(s)); });
  await page.reload(); await ready(page); await expect(page.locator('.fb-count')).toHaveText('2');
  await page.locator('.fb-list-btn').click(); await page.locator('.fb-list li', { hasText: 'Mark 2' }).getByRole('button', { name: 'Delete this mark' }).click();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export zip' }).click();
  const zip = unzipSync(new Uint8Array(readFileSync((await (await download).path())!)));
  const marks = JSON.parse(strFromU8(zip['manifest.json'])).marks as { note: string; image?: string }[];
  expect(marks.map(m => m.note)).toEqual(['Mark 1', 'Mark 3']);
  expect(marks.every(m => m.image && zip[m.image].length > 500)).toBe(true);
});

test('a mark on the game log names its entry, and its picture shows the icons on the cards', async ({ page }) => {
  await page.goto('/play.html#bench=cards-three-heroes'); await ready(page);
  await page.evaluate(() => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: 'Look at this entry.' }));
  await page.locator('[data-drawer="history-panel"]').click();
  const row = page.locator('#game-log li', { hasText: 'Look at this entry.' }); await expect(row).toBeVisible();
  const box = (await row.locator('.log-text').boundingBox())!, icon = (await page.locator('#tray [data-card] svg').first().boundingBox())!;
  const full = (await viewOf(page))!.figures.find(f => f.kind === 'monster' && f.hp === f.maxHp)!;
  const bar = (await page.locator(`.plate[data-figure="${full.id}"] .plate-bar`).boundingBox())!;
  await page.locator('.fb-fab').click(); await page.mouse.click(box.x + 10, box.y + box.height / 2);
  await page.locator('.fb-note').fill('This line'); await page.locator('.fb-dialog .fb-primary').click();
  const mark = await page.evaluate(() => JSON.parse(localStorage.getItem('libregloom-feedback:v1')!).marks[0]);
  expect(mark.pin.log).toEqual({ revision: (await viewOf(page))!.revision, text: expect.stringContaining('Look at this entry.') });
  // The icon's own colours are in the picture where the icon is on the page (the card behind it is dark blue).
  const bright = (at: { x: number; y: number; width: number; height: number }) => page.evaluate(async ({ image, at }) => {
    const img = new Image(); img.src = `data:${image.type};base64,${image.data}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d')!; x.drawImage(img, 0, 0);
    const k = img.width / innerWidth, d = x.getImageData(at.x * k, at.y * k, at.width * k, at.height * k).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 110) n++; return n / (d.length / 4);
  }, { image: mark.image, at });
  expect(await bright(icon)).toBeGreaterThan(.1);
  expect(await bright(bar), 'a full bar looks full').toBeGreaterThan(.6);
});
