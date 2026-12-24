// The host's computer is gone in the middle of a GH2E scenario: the saved file opens on another one and the guests play on. Needs a private GH2E import.
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { newCampaignKind, recruitParty } from '../src/camp/new-campaign';
import { importedJournal, seatMembers } from '../src/camp/table';
import { importRules } from '../tools/lib/campaign-table';
import { playKey, tableCode } from '../src/play/net';
import { joinRoom, ready, roomLink, viewOf } from './play-helpers';
import { newWindow } from './windows';

const IMPORT = join(process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom'), 'gh2e');
test.skip(!existsSync(join(IMPORT, 'manifest.json')), 'no GH2E import');
const shots = process.env.RESCUE_SHOTS;

test('the button that hosts a scenario is in view on common screens, with every class of the edition listed', async ({ page }) => {
  for (const [width, height] of [[1280, 720], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/play.html?edition=gh2e&scenario=1');
    const host = page.getByRole('button', { name: 'Host this scenario' });
    await expect(host).toBeInViewport({ ratio: 1 });
    if (shots) await page.screenshot({ path: `${shots}/lobby-${width}.png` });
    await page.getByLabel('Trapper').check(); // the last class can be reached too
    await expect(page.getByLabel('Trapper')).toBeInViewport();
  }
});

test('a saved scenario opens on another computer and the guests get characters by its new link', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const rules = await importRules(IMPORT);
  const { state } = recruitParty(rules, newCampaignKind('gh2e')!, ['bruiser', 'tinkerer', 'cragheart'].map((classId, n) => ({ name: `P${n + 1}`, classId })));
  const ids = state.members.map(m => m.id);
  const journal = importedJournal({ scenario: '1', members: ids, assign: Object.fromEntries(ids.map((id, n) => [id, n])) }, seatMembers(state, rules, ids), 'gh2e', 5);
  const code = tableCode();
  await page.goto('/zoo.html');
  await page.evaluate(([k, j]) => localStorage.setItem(k as string, JSON.stringify(j)), [playKey(code.split('.')[0]), journal] as const);
  await page.goto(`/play.html?edition=gh2e#host=${code}`); await ready(page);
  await page.evaluate(() => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: 'Here we stopped.' }));
  await expect(page.locator('#game-log')).toContainText('Here we stopped.');
  const before = (await viewOf(page))!;
  await page.locator('[data-drawer="table-panel"]').click();
  const coming = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save scenario' }).click();
  const file = (await (await coming).path())!;

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1440, height: 900 } });
  const host = await context.newPage();
  await host.goto('/play.html?edition=gh2e&scenario=1');
  await host.getByLabel('Sunkeeper').check(); // any character: the file brings the real ones
  await host.getByRole('button', { name: 'Host this scenario' }).click(); await ready(host);
  await host.locator('[data-drawer="table-panel"]').click();
  const choose = host.waitForEvent('filechooser'); await host.getByRole('button', { name: 'Load scenario…' }).click(); await (await choose).setFiles(file);
  await host.getByRole('button', { name: 'Load it' }).click();
  await expect(host.locator('#game-log')).toContainText('Here we stopped.', { timeout: 20_000 }); await ready(host);
  const after = (await viewOf(host))!;
  expect([after.revision, after.figures, after.heroes.map(h => h.name)]).toEqual([before.revision, before.figures, before.heroes.map(h => h.name)]);
  const room = await roomLink(host);
  for (const [n, hero] of [[1, 'h1'], [2, 'h2']] as const) {
    const guest = await newWindow(context); await joinRoom(guest, room, `Guest ${n}`);
    await expect.poll(async () => (await viewOf(guest))!.controls).toEqual([hero]);
  }
  await context.close();
});
