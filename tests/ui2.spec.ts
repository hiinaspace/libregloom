// The second round of table interactions and the flight tool: ghost, confirm and walk; GM mode apart from normal play;
// two selections; resolving by hand; dialogs for flows that end; the door reveal; connection clocks; and the flight's
// reset, redline and vote strip. Set LIBREGLOOM_UI2=<dir> to save 1440x900 screenshots and short videos of the motion.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import type { PlayView } from '../src/play/rules';
import type { Hex } from '../src/hex';

const out = process.env.LIBREGLOOM_UI2;
if (out) mkdirSync(out, { recursive: true });
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
type SceneHook = { screenOf(h: Hex): { x: number; y: number }; moving(): boolean; tweenMs: number; revealMs: number; drawnHex(id: string): string | undefined; ghost: { group: { visible: boolean } } | null };
const scene = <T>(page: Page, f: (s: SceneHook) => T) => page.evaluate(`(${f.toString()})(window.playScene)`) as Promise<T>;
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
async function clickHex(page: Page, hex: Hex) {
  const at = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), hex);
  await page.mouse.click(at.x, at.y);
}
const errorsOf = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|fonts/.test(m.text())) errors.push(m.text()); });
  return errors;
};
/** The moves the table offers for the half in progress. */
const moveOptions = async (page: Page) => (await viewOf(page))!.hero!.choice as { kind: string; hexes: { hex: Hex; path: Hex[]; cost: number }[]; target?: string };

test.describe('walking and ghosts', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('a move shows a ghost and its path, waits for a confirm, then the figure walks it', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = errorsOf(page);
    await page.goto('/play.html#bench=half-played-move');
    await ready(page);
    // The lead-in plays the half the state was held back by; then the table offers the move.
    await expect(page.locator('.hero-prompt')).toContainText('drag your figure', { timeout: 15_000 });
    const choice = await moveOptions(page);
    const start = (await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex;
    const far = choice.hexes.filter(o => o.path.length >= 3).sort((a, b) => b.path.length - a.path.length)[0];
    await clickHex(page, far.hex);
    await expect(page.locator('.hero-prompt')).toContainText('the ghost shows where you would end up');
    expect(await scene(page, s => s.ghost?.group.visible)).toBe(true);
    // Nothing has moved yet.
    expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(start);
    await page.waitForTimeout(500);
    await shot(page, '1-move-ghost-before-confirm');
    await scene(page, s => { s.tweenMs = 900; });
    await page.getByRole('button', { name: 'Confirm move', exact: true }).click();
    await expect.poll(() => scene(page, s => s.moving())).toBe(true);
    await page.waitForTimeout(700);
    await shot(page, '2-move-mid-tween');
    await expect.poll(() => scene(page, s => s.moving()), { timeout: 15_000 }).toBe(false);
    expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(far.hex);
    expect(await scene(page, s => s.ghost?.group.visible)).toBe(false);
    expect(errors).toEqual([]);
  });

  test('a push shows an arrow along the forced path and a ghost of the hound, then the hound is pushed in a tween', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = errorsOf(page);
    await page.goto('/play.html#bench=push-choice');
    await ready(page);
    await expect(page.locator('.hero-prompt')).toContainText(/Push/, { timeout: 15_000 });
    const choice = await moveOptions(page);
    expect(choice.kind).toBe('force');
    // Several legal ends, at least one that is not a trap.
    expect(choice.hexes.length).toBeGreaterThanOrEqual(2);
    expect(choice.hexes.length).toBeLessThanOrEqual(4);
    const safe = choice.hexes.filter(h => !h.notes.some(n => /trap/.test(n)));
    expect(safe.length).toBeGreaterThanOrEqual(1);
    const pick = safe.sort((a, b) => b.path.length - a.path.length)[0];
    await clickHex(page, pick.hex);
    await expect(page.locator('.hero-prompt')).toContainText('the ghost shows');
    await page.waitForTimeout(500);
    await shot(page, '3-push-arrow');
    await scene(page, s => { s.tweenMs = 700; });
    await page.getByRole('button', { name: /^Confirm push/ }).click();
    // The forced move is a walk along the path, then the hound stands on the chosen hex, alive.
    await expect.poll(() => scene(page, s => s.moving()), { timeout: 5000 }).toBe(true);
    await expect.poll(() => scene(page, s => s.moving()), { timeout: 15_000 }).toBe(false);
    const hound = (await viewOf(page))!.figures.find(f => f.id === 'hound-2')!;
    expect(hound.hex).toEqual(pick.hex);
    expect(hound.hp).toBeGreaterThan(0);
    await expect(page.locator('#game-log')).toContainText(/pushed/i);
    expect(errors).toEqual([]);
  });

  test('a rollback snaps the figure back without a walk', async ({ page }) => {
    await page.goto('/play.html?fixture=zoo/hero-moves&host=1&monsterDelay=0');
    await ready(page);
    const before = (await viewOf(page))!;
    const rope = before.figures.find(f => f.id === 'rope')!;
    const floor = new Set(before.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(t => `${t.q},${t.r}`)));
    const taken = new Set(before.figures.map(f => `${f.hex.q},${f.hex.r}`));
    const to = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].map(([q, r]) => ({ q: rope.hex.q + q, r: rope.hex.r + r })).find(h => floor.has(`${h.q},${h.r}`) && !taken.has(`${h.q},${h.r}`))!;
    await page.evaluate(h => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'move', figure: 'rope', hex: h }), to);
    await expect.poll(async () => (await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(to);
    await expect.poll(() => scene(page, s => s.moving()), { timeout: 5000 }).toBe(false);
    await page.evaluate(rev => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'rollback', to: rev }), before.revision);
    await expect.poll(async () => (await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(rope.hex);
    expect(await scene(page, s => s.moving())).toBe(false);
  });
});

test.describe('GM mode', () => {
  test('normal play never places a figure anywhere; GM mode does, and zoo fixtures start with it on', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/play.html#bench=half-played-move');
    await ready(page);
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.hero-prompt')).toContainText('drag your figure', { timeout: 15_000 });
    const v = (await viewOf(page))!;
    const rope = v.figures.find(f => f.id === 'rope')!;
    const legal = new Set((await moveOptions(page)).hexes.map(o => `${o.hex.q},${o.hex.r}`));
    // A floor hex the move does not reach.
    const floor = v.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles).filter(t => !legal.has(`${t.q},${t.r}`) && !v.figures.some(f => f.hex.q === t.q && f.hex.r === t.r));
    expect(floor.length).toBeGreaterThan(0);
    await clickHex(page, floor[0]);
    await page.waitForTimeout(400);
    expect((await viewOf(page))!.figures.find(f => f.id === 'rope')!.hex).toEqual(rope.hex);
    await expect(page.locator('.gm-tools')).toHaveCount(0);
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#hud-timeline').click({ position: { x: 5, y: 5 } }).catch(() => {});
    // With GM mode on the edit tools are there for a selected figure.
    await clickHex(page, rope.hex);
    await expect(page.locator('#inspect .gm-tools')).toBeVisible();
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#inspect .gm-tools')).toHaveCount(0);

    await page.goto('/play.html?fixture=zoo/monster-tie&host=1&monsterDelay=0');
    await ready(page);
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('two selections', () => {
  test('the hero whose hand is open and the hero whose stats show are marked differently, and a tab takes the camera there', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/play.html#bench=cards-three-heroes');
    await ready(page);
    const tabs = page.locator('.hero-tab');
    await expect(tabs).toHaveCount(3);
    const v = (await viewOf(page))!;
    const [first, second, third] = v.heroes;
    await expect(tabs.nth(0)).toHaveClass(/\bon\b/);
    // Inspect another hero by clicking its figure.
    const f = v.figures.find(x => x.id === third.id)!;
    // The cards lie over the left of the board: pan the figure clear of them first, as a player would.
    await page.evaluate(h => {
      const left = document.querySelector('#you')!.getBoundingClientRect().right + 40;
      (window as unknown as { playScene: { keepClear(h: Hex, s: object): void } }).playScene.keepClear(h, { left, top: 140, right: innerWidth - 360, bottom: innerHeight - 200 });
    }, f.hex);
    await page.waitForFunction(() => !(window as unknown as { playScene: { moving(): boolean } }).playScene.moving());
    await page.waitForTimeout(500);
    await clickHex(page, f.hex);
    await expect(page.locator('#inspect h2')).toContainText(third.name);
    await expect(page.locator('.hero-tab.inspected')).toHaveText(new RegExp(third.name));
    await expect(page.locator('.hero-tab.on')).toHaveText(new RegExp(first.name));
    await page.waitForTimeout(300);
    await shot(page, '4-two-selections');
    // A tab click opens that hand and brings the figure to the middle of the view.
    const before = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), v.figures.find(x => x.id === second.id)!.hex);
    await tabs.nth(1).click();
    await expect(page.locator('.hero-tab.on')).toHaveText(new RegExp(second.name));
    await expect.poll(() => scene(page, s => s.moving()), { timeout: 5000 }).toBe(false);
    const after = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), v.figures.find(x => x.id === second.id)!.hex);
    // The middle of what the panels leave free: the camera frames the board there, not behind the cards.
    const centre = await page.evaluate(() => { const left = document.querySelector('#tray')!.getBoundingClientRect().right; return { x: (left + innerWidth) / 2, y: innerHeight / 2 }; });
    expect(Math.hypot(after.x - centre.x, after.y - centre.y)).toBeLessThan(Math.hypot(before.x - centre.x, before.y - centre.y) + 1);
  });
});

test.describe('the acting figure stays in view', () => {
  for (const id of ['resolve-by-hand', 'monster-tie', 'monster-mid-turn']) {
    test(`${id}: the acting monster is not behind a panel`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto(`/play.html#bench=${id}`);
      await ready(page);
      // The lead-in plays the held-back step; then the table is waiting on the figure (or on the hand).
      await expect.poll(async () => { const t = (await viewOf(page))!.monsters.turn; return Boolean(t?.figure || t?.manual); }, { timeout: 15_000 }).toBe(true);
      await page.waitForTimeout(800);
      const v = (await viewOf(page))!;
      // One figure when the engine has picked it; otherwise (resolve by hand) every figure of the acting group.
      const ids = v.monsters.turn?.figure ? [v.monsters.turn.figure] : v.figures.filter(f => f.kind === 'monster' && f.alive && f.classId === v.current?.classId).map(f => f.id);
      expect(ids.length, 'a monster is acting').toBeGreaterThan(0);
      const panels = await page.evaluate(() => ['#hud-hero-cluster', '#zoo-panel', '#hud-timeline', '#hud-top-center', '#hud-top-right', '#tray', '#inspect'].flatMap(sel => {
        const e = document.querySelector<HTMLElement>(sel);
        if (!e || e.hidden || !e.getClientRects().length) return [];
        const r = e.getBoundingClientRect();
        return [{ sel, left: r.left, right: r.right, top: r.top, bottom: r.bottom }];
      }));
      for (const figId of ids) {
        const at = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), v.figures.find(f => f.id === figId)!.hex);
        for (const r of panels) expect(at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom, `${figId} at ${at.x},${at.y} sits under ${r.sel}`).toBe(false);
      }
      await shot(page, `6-acting-${id}`);
    });
  }
});

test.describe('resolve by hand', () => {
  test('the card, the line the table cannot run, what to do, and Done, Skip and GM mode', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = errorsOf(page);
    await page.goto('/play.html#bench=resolve-by-hand');
    await ready(page);
    const block = page.locator('.manual-block');
    await expect(block).toBeVisible({ timeout: 15_000 });
    await expect(block).toContainText("The table can't run this line. Apply it yourself, using GM mode if needed, then press Done.");
    await expect(block.locator('.manual-lines li.unresolved').first()).toContainText('Move 3, then attack 2.');
    const bar = page.locator('#decision');
    await expect(bar.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Skip this line' })).toBeVisible();
    await expect(block.getByRole('button')).toHaveCount(0);
    await shot(page, '5-resolve-by-hand');
    await bar.getByRole('button', { name: 'Open GM mode' }).click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.getByRole('button', { name: 'GM mode is on' })).toBeDisabled();
    const turn = (await viewOf(page))!.current;
    await bar.getByRole('button', { name: 'Done', exact: true }).click();
    await expect.poll(async () => JSON.stringify((await viewOf(page))!.current)).not.toBe(JSON.stringify(turn));
    expect(errors).toEqual([]);
  });

  test('skipping a line asks for a reason and logs it', async ({ page }) => {
    await page.goto('/play.html#bench=resolve-by-hand');
    await ready(page);
    const block = page.locator('.manual-block');
    await expect(block).toBeVisible({ timeout: 15_000 });
    await page.locator('#decision').getByLabel('Reason for skipping').fill('no figure can reach');
    await page.locator('#decision').getByRole('button', { name: 'Skip this line' }).click();
    await expect(page.locator('#game-log')).toContainText('Skipped by hand: no figure can reach');
  });
});

test.describe('flows that end', () => {
  test('an expired invitation is a dialog in the middle of the page with the next step as a button', async ({ page }) => {
    await page.goto('/play.html#bench=expired-invite');
    const dialog = page.locator('dialog#flow-end');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toContainText('This invitation is no longer valid');
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(4);
    expect(Math.abs(box.y + box.height / 2 - 450)).toBeLessThan(40);
    await expect(page.locator('#message')).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Back to the main menu' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Host your own game' })).toBeFocused();
    await shot(page, '6-expired-invite-dialog');
    // Escape does not dismiss it: the flow is over.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
  });

  test('a passing notice stays a toast', async ({ page }) => {
    await page.goto('/play.html#bench=host-silent');
    await ready(page);
    await expect(page.locator('#message')).toContainText('Lost the host', { timeout: 15_000 });
    await expect(page.locator('dialog#flow-end')).toHaveCount(0);
  });
});

test.describe('connection clocks', () => {
  test('the lost-host banner says how long the connection has been down, and counts', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/play.html#bench=host-silent');
    await ready(page);
    const banner = page.locator('#message');
    await expect(banner).toContainText(/connection lost \d+ s ago/, { timeout: 15_000 });
    const seconds = async () => Number(((await banner.textContent()) ?? '').match(/connection lost (\d+) s ago/)?.[1]);
    const a = await seconds();
    await page.waitForTimeout(2200);
    expect(await seconds()).toBeGreaterThan(a);
    await shot(page, '7-connection-lost-timer');
    await expect(banner).toHaveText('', { timeout: 20_000 });
  });
});

test.describe('the door reveal', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('the room comes up after the door opens, and its monsters arrive after the floor', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = errorsOf(page);
    await page.goto('/play.html#bench=door-reveal');
    await ready(page);
    // Before the lead-in the new room is not there.
    expect((await viewOf(page))!.board.rooms.filter(r => r.revealed)).toHaveLength(1);
    // Watch for the reveal's motion from inside the page, so a slow runner cannot miss it between polls.
    await page.evaluate(() => {
      const w = window as unknown as { playScene: { moving(): boolean }; sawMoving?: boolean };
      setInterval(() => { if (w.playScene.moving()) w.sawMoving = true; }, 16);
    });
    await expect.poll(async () => (await viewOf(page))!.board.rooms.filter(r => r.revealed).length, { timeout: 10_000 }).toBe(2);
    await page.waitForTimeout(350);
    await shot(page, '8-door-reveal-mid');
    await expect.poll(() => scene(page, s => s.moving()), { timeout: 8000 }).toBe(false);
    await shot(page, '9-door-reveal-done');
    expect(await page.evaluate(() => (window as unknown as { sawMoving?: boolean }).sawMoving)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('the flight tool', () => {
  async function begin(page: Page, flight = 'second-flight') {
    await page.goto('/bench.html');
    await page.evaluate(() => localStorage.clear());
    await page.goto(`/bench.html#flight=${flight}`);
    await page.getByPlaceholder('Your name or handle (optional)').fill('Tester');
    await page.getByRole('button', { name: 'Begin' }).click();
    await expect(page.frameLocator('iframe.flight-frame').locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  }
  const run = (page: Page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('libregloom-flight-run:')).map(([, v]) => JSON.parse(v))[0]);

  test('Reset reloads the moment from scratch and is recorded in the results', async ({ page }) => {
    test.setTimeout(90_000);
    await begin(page);
    await page.getByRole('button', { name: 'Reset this moment' }).click();
    await expect(page.locator('.flight-marks')).toContainText('1 reset');
    await expect(page.frameLocator('iframe.flight-frame').locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
    expect((await run(page)).entries[0].resets).toHaveLength(1);
    expect((await run(page)).schema).toBe(2);
  });

  test('the plain bench has a one-click reset too', async ({ page }) => {
    await page.goto('/play.html#bench=monster-tie');
    await ready(page);
    await expect(page.locator('.monster-choice')).toBeVisible({ timeout: 10_000 });
    await page.locator('#bench-reset').click();
    await ready(page);
    await expect(page.locator('.monster-choice')).toBeVisible({ timeout: 10_000 });
  });

  test('a redline: pen, arrow and text over the page are saved as strokes and a small picture', async ({ page }) => {
    test.setTimeout(90_000);
    await begin(page);
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Annotate' }).click();
    const layer = page.locator('.redline-canvas');
    await expect(layer).toBeVisible();
    await page.getByRole('button', { name: 'Pen' }).click();
    await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(420, 340, { steps: 6 }); await page.mouse.move(520, 300, { steps: 6 }); await page.mouse.up();
    await page.getByRole('button', { name: 'Arrow' }).click();
    await page.mouse.move(900, 200); await page.mouse.down(); await page.mouse.move(760, 330, { steps: 6 }); await page.mouse.up();
    await page.getByRole('button', { name: 'Text' }).click();
    await page.mouse.click(930, 160);
    await page.getByLabel('Label text').fill('wrong hex?');
    await page.keyboard.press('Enter');
    await page.getByLabel('Annotation note').fill('the ghost sits on the hound');
    await shot(page, '10-annotate-overlay');
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Text' }).click();
    await page.mouse.click(930, 160);
    await page.getByLabel('Label text').fill('wrong hex?');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Save annotation' }).click();
    await expect(page.locator('.redline-status')).toContainText('Saved', { timeout: 15_000 });
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(layer).toHaveCount(0);
    const a = (await run(page)).entries[0].annotations[0];
    expect(a.viewport).toEqual({ w: 1440, h: 900 });
    expect(a.strokes.map((s: { kind: string }) => s.kind)).toEqual(['pen', 'arrow', 'text']);
    expect(a.strokes[0].points[0].x).toBeCloseTo(300 / 1440, 2);
    expect(a.note).toBe('the ghost sits on the hound');
    expect(a.image.w).toBeLessThanOrEqual(1280);
    expect(a.image.data.length * 0.75).toBeLessThan(150_000);
    expect(['page', 'canvas']).toContain(a.image.layers);
    if (out) writeFileSync(`${out}/11-annotation-snapshot.${a.image.type === 'image/webp' ? 'webp' : 'img'}`, Buffer.from(a.image.data, 'base64'));
    await expect(page.locator('.flight-marks')).toContainText('1 annotated');
    // Several per entry.
    await page.getByRole('button', { name: 'Annotate' }).click();
    await page.getByRole('button', { name: 'Save annotation' }).click();
    await expect(page.locator('.redline-status')).toContainText('Draw something first');
    await page.getByRole('button', { name: 'Close' }).click();
  });

  test('the vote strip keeps the question on screen and the way back to the table', async ({ page }) => {
    test.setTimeout(90_000);
    await begin(page);
    const question = page.locator('.flight-question');
    await expect(question).toContainText('Three heroes');
    await page.getByRole('button', { name: /^Done/ }).click();
    const vote = page.getByRole('dialog', { name: 'Vote' });
    await expect(vote).toBeVisible();
    await expect(question).toBeVisible();
    await expect(question).toContainText('Three heroes');
    await page.waitForTimeout(1500);
    await shot(page, '12-vote-strip-with-question');
    await page.getByRole('button', { name: 'Back to the table' }).click();
    await expect(vote).toBeHidden();
    await expect(page.getByRole('button', { name: /^Done/ })).toBeVisible();
    await page.getByRole('button', { name: /^Done/ }).click();
    await page.getByRole('button', { name: 'Meh' }).click();
    await page.getByRole('button', { name: 'Next state' }).click();
    await expect(page.locator('.flight-step')).toHaveText('2 / 10');
    expect((await run(page)).entries[0]).toMatchObject({ vote: 'meh' });
  });
});

test.describe('recordings', { tag: '@visual' }, () => {
  test.skip(!out, 'set LIBREGLOOM_UI2 to record videos');
  test.use({ reducedMotion: 'no-preference' });
  for (const [name, hash, act] of [
    ['move-tween', 'half-played-move', async (page: Page) => {
      await expect(page.locator('.hero-prompt')).toContainText('drag your figure', { timeout: 15_000 });
      const choice = await moveOptions(page);
      const far = choice.hexes.filter(o => o.path.length >= 3).sort((a, b) => b.path.length - a.path.length)[0];
      await page.waitForTimeout(800);
      await clickHex(page, far.hex);
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: 'Confirm move', exact: true }).click();
      await page.waitForTimeout(2500);
    }],
    ['door-reveal', 'door-reveal', async (page: Page) => { await page.waitForTimeout(6500); }],
  ] as const) {
    test(`video of ${name}`, async ({ browser }) => {
      test.setTimeout(90_000);
      const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference', recordVideo: { dir: `${out}/video-tmp`, size: { width: 1280, height: 800 } } });
      const page = await context.newPage();
      await page.goto(`/play.html#bench=${hash}`);
      await ready(page);
      await act(page);
      const video = page.video()!;
      await context.close();
      renameSync(await video.path(), `${out}/${name}.webm`);
    });
  }
});
