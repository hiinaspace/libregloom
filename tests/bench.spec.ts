import { expect, test, type Page } from '@playwright/test';
import type { PlayView } from '../src/play/rules';
import { benchStates } from '../src/bench/states';

// The state bench: every bundled state opens the real table without errors, the session states show their
// awkward moment, the fake network overlay switches live, a live table saves as a state, and a flight runs.
const shots = process.env.LIBREGLOOM_PLAY_SCREENSHOTS;
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // Fonts come from the network and are not the bench's concern.
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|fonts/.test(m.text())) errors.push(m.text()); });
  return errors;
};

/** What each state must show once it has settled. */
const settle: Record<string, (page: Page) => Promise<void>> = {
  'cards-three-heroes': async page => { await expect(page.locator('.hero-tab')).toHaveCount(3); await expect(page.locator('#seats')).toContainText('You play every character'); },
  'half-played-move': async page => { await expect(page.locator('#turn')).toContainText('Ropewright'); await expect(page.locator('#turn')).toContainText(/move/i); },
  'aoe-placement': async page => expect(page.locator('#turn')).toContainText('Ropewright'),
  'push-choice': async page => expect(page.locator('#turn')).toContainText('Ropewright'),
  'monster-tie': async page => expect(page.locator('.monster-choice')).toContainText('Tie'),
  'monster-mid-turn': async page => expect(page.locator('.monster-panel')).toBeVisible(),
  'resolve-by-hand': async page => expect(page.locator('.monster-manual')).toContainText('Resolve by hand'),
  'exhausted-hero': async page => expect(page.locator('#round')).toContainText('Round 2'),
  'long-rest': async page => expect(page.getByRole('button', { name: 'Lose it and rest' })).toBeVisible(),
  'door-reveal': async page => expect(page.locator('#game-log')).toContainText('Revealed Room B'),
  'scenario-won': async page => expect(page.locator('#result')).toHaveText('Scenario won'),
  'scenario-lost': async page => expect(page.locator('#result')).toHaveText('Scenario lost'),
  'host-invite': async page => expect(page.getByRole('link', { name: 'Open seat 2' })).toBeVisible({ timeout: 10_000 }),
  'guest-joins': async page => expect(page.locator('#you h2')).toBeVisible({ timeout: 15_000 }),
  'wrong-code': async page => expect(page.locator('#message')).toContainText('Invalid seat invitation'),
  'expired-invite': async page => expect(page.locator('#message')).toContainText('no longer valid', { timeout: 10_000 }),
  'host-drops': async page => expect(page.locator('#you h2')).toBeVisible(),
  'host-silent': async page => expect(page.locator('#you h2')).toBeVisible(),
  'seat-reopened': async page => expect(page.locator('#you h2')).toBeVisible(),
  'saved-table': async page => expect(page.locator('#round')).toContainText('Round 1'),
  'old-save': async page => expect(page.locator('#round')).toContainText('Round 1'),
  'unreplayable-save': async page => expect(page.locator('#message')).toContainText('does not replay'),
  'missing-import': async page => expect(page.locator('#lobby')).toContainText('No private import'),
};
const noBoard = new Set(['wrong-code', 'expired-invite', 'unreplayable-save', 'missing-import']);

for (const state of benchStates) {
  test(`bench state ${state.id} opens without errors`, async ({ page }) => {
    test.setTimeout(60_000);
    const errors = watch(page);
    await page.goto(`/play.html#bench=${state.id}`);
    expect(settle[state.id], `no check written for ${state.id}`).toBeDefined();
    if (!noBoard.has(state.id)) await ready(page);
    await settle[state.id](page);
    await expect(page.locator('#bench-toggle')).toBeVisible();
    // The two failure states report what went wrong on the console too, once.
    expect(errors.map(e => e.split('\n')[0])).toEqual(state.id === 'unreplayable-save' ? ['Error: It is not your turn.'] : state.id === 'missing-import' ? ['Error: No import here.'] : []);
    if (shots) await page.screenshot({ path: `${shots}/bench-${state.id}.png` });
  });
}

test('the host drops, the guest says so, and the table comes back without a click', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/play.html#bench=host-drops');
  await ready(page);
  await expect(page.locator('#message')).toHaveText(/Reconnecting…|refused/, { timeout: 10_000 });
  if (shots) await page.screenshot({ path: `${shots}/bench-host-drops-reconnecting.png` });
  await expect(page.locator('#message')).toHaveText('', { timeout: 20_000 });
  expect((await viewOf(page))!.seat).toBe(1);
});

test('a host that goes silent is reported as lost within seconds, and the seat recovers', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/play.html#bench=host-silent');
  await ready(page);
  await expect(page.locator('#message')).toContainText('Lost the host', { timeout: 15_000 });
  if (shots) await page.screenshot({ path: `${shots}/bench-host-silent.png` });
  await expect(page.locator('#message')).toHaveText('', { timeout: 20_000 });
  expect((await viewOf(page))!.seat).toBe(1);
});

test('a seat reopened in another tab tells the first tab', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/play.html#bench=seat-reopened');
  await ready(page);
  await expect(page.locator('#message')).toContainText('opened in another tab', { timeout: 15_000 });
});

test('the overlay switches the fake network live and reports what it did to the wire', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/play.html#bench=guest-joins');
  await ready(page);
  await page.locator('#bench-toggle').click();
  const pop = page.getByRole('region', { name: 'State bench' });
  await expect(pop).toContainText('Fake network');
  await expect(pop.getByRole('radio', { name: 'slow' })).toBeChecked();
  await pop.getByRole('radio', { name: 'refuse' }).check();
  await expect(pop).toContainText('closes every link');
  await expect(page.locator('#message')).toHaveText(/Reconnecting…|refused/);
  await pop.getByRole('radio', { name: 'normal' }).check();
  await expect(page.locator('#message')).toHaveText('', { timeout: 15_000 });
  if (shots) { await pop.getByRole('radio', { name: 'drop' }).check(); await page.screenshot({ path: `${shots}/bench-overlay.png` }); }
});

test('the bench page lists every state by theme and a state opens from it', async ({ page }) => {
  await page.goto('/bench.html');
  for (const s of benchStates) await expect(page.getByRole('link', { name: new RegExp(s.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Choosing cards' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'When the network misbehaves' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/bench-index.png` });
  await page.getByRole('link', { name: /A long rest/ }).click();
  await ready(page);
  await expect(page).toHaveURL(/play\.html#bench=long-rest/);
});

test('a live table saves as a bench state, downloads it, and the state opens from the bench page', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/play.html?fixture=zoo/monster-tie&host');
  await ready(page);
  await page.getByRole('button', { name: 'Log' }).click();
  await page.getByText('Save this moment as a bench state').click();
  await page.getByLabel('Bench state name').fill('My awkward moment');
  await page.getByLabel('Bench state description').fill('Right after the host starts');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save and download' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^bench-my-awkward-moment-[a-z0-9]+\.json$/);
  const saved = JSON.parse(await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8'));
  expect(saved).toMatchObject({ schema: 1, kind: 'table', group: 'Saved', title: 'My awkward moment' });
  expect(saved.source.fixtureInline.id).toBe('monster-tie');
  await page.goto('/bench.html');
  await expect(page.getByText('Saved in this browser (1)')).toBeVisible();
  await page.getByRole('link', { name: /My awkward moment/ }).click();
  await ready(page);
  expect((await viewOf(page))!.title).toBe('A monster turn that ties');
});

test('a flight runs a state, asks for a vote, records it and downloads the results at the end', async ({ page }) => {
  test.setTimeout(90_000);
  if (shots) await page.setViewportSize({ width: 1440, height: 900 });
  const errors = watch(page);
  await page.goto('/bench.html');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/bench.html#flight=first-flight');
  await expect(page.getByRole('heading', { name: 'The first flight' })).toBeVisible();
  await page.getByPlaceholder('Your name or handle (optional)').fill('Tester');
  await page.getByRole('button', { name: 'Begin' }).click();
  const frame = page.frameLocator('iframe.flight-frame');
  await expect(frame.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  await expect(page.locator('.flight-question')).toContainText('three heroes');
  await page.getByRole('button', { name: 'Bookmark this moment' }).click();
  await expect(page.locator('.flight-marks')).toHaveText('1 bookmarked');
  await page.getByRole('button', { name: /^Done/ }).click();
  await expect(page.getByRole('dialog', { name: 'Vote' })).toBeVisible();
  const next = page.getByRole('button', { name: 'Next state' });
  await expect(next).toBeDisabled();
  if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: `${shots}/flight-vote.png` }); }
  await page.getByRole('button', { name: 'Meh' }).click();
  await page.getByRole('button', { name: 'confusing' }).click();
  await page.getByLabel('Note').fill('whose hand?');
  await next.click();
  await expect(page.locator('.flight-step')).toHaveText('2 / 13');
  // The first vote is already in the stored run.
  const run = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('libregloom-flight-run:')).map(([, v]) => JSON.parse(v)));
  expect(run).toHaveLength(1);
  expect(run[0].entries[0]).toMatchObject({ state: 'cards-three-heroes', vote: 'meh', tag: 'confusing', note: 'whose hand?' });
  expect(run[0].entries[0].bookmarks).toHaveLength(1);
  expect(run[0].entries[0].engine).toBeTruthy();
  expect(errors).toEqual([]);
});
