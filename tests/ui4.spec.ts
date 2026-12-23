// UI round 4, the table side: official icons, the locked-in hover and basic strips, condition tooltips, death and loot animations,
// the monster tie confirm, atomic GM commits, GM drag and the piece box. Set LIBREGLOOM_UI4=<dir> to save 1440x900 screenshots.
import { expect, test, type Page } from '@playwright/test';
import { appendFileSync, mkdirSync, rmSync } from 'node:fs';
import type { Hex } from '../src/hex';
import type { PlayView } from '../src/play/rules';

const out = process.env.LIBREGLOOM_UI4;
if (out) mkdirSync(out, { recursive: true });
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });

test.describe('cards locked in', () => {
  test('hovering a half lights the pairing half of the other card and dims what it rules out; each half shows the basic strip', async ({ page }) => {
    await page.goto('/play.html#bench=committed-cards');
    await ready(page);
    const cards = page.locator('.committed-cards .gcard.full');
    await expect(cards).toHaveCount(2);
    await shot(page, '1-hand-official-icons');
    await expect(page.locator('.committed-cards .gc-band .gc-basic.top')).toHaveCount(2);
    await expect(page.locator('.committed-cards .gc-band .gc-basic.bottom')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Basic Attack 2 (top)' })).toHaveCount(0);
    await cards.nth(0).locator('.gc-half.top').hover({ position: { x: 20, y: 12 } });
    await expect(cards.nth(0).locator('.gc-half.top')).toHaveClass(/hl-self/);
    await expect(cards.nth(0).locator('.gc-half.bottom')).toHaveClass(/hl-dim/);
    await expect(cards.nth(1).locator('.gc-half.top')).toHaveClass(/hl-dim/);
    await expect(cards.nth(1).locator('.gc-half.bottom')).toHaveClass(/hl-lit/);
    await page.waitForTimeout(250);
    await shot(page, '2-locked-in-hover');
    await page.mouse.move(700, 20);
    await expect(page.locator('.committed-cards .hl-lit, .committed-cards .hl-dim, .committed-cards .hl-self')).toHaveCount(0);
  });
});

test.describe('condition tooltips', () => {
  test('a status chip, a card icon and an element show the styled tooltip with the name and the mechanic', async ({ page }) => {
    await page.goto('/play.html#bench=condition-tooltips');
    await ready(page);
    const tip = page.locator('#gloss-tip');
    const chip = page.locator('.cond[data-tip="poison"]:visible').first();
    await expect(chip).toBeVisible({ timeout: 10_000 });
    await chip.hover();
    await expect(tip).toBeVisible();
    await expect(tip.locator('.gt-name')).toHaveText('Poison');
    await expect(tip.locator('.gt-text')).toContainText('extra damage');
    await expect(tip.locator('.gt-icon svg')).toBeVisible();
    await shot(page, '3-condition-tooltip');
    await page.locator('.cond[data-tip="wound"]:visible').first().hover();
    await expect(tip.locator('.gt-text')).toContainText('start of each of its turns');
    // The selected figure's panel covers the elements, as it may: put it away first.
    await page.keyboard.press('Escape');
    await page.locator('#elements .element.fire').hover();
    await expect(tip.locator('.gt-name')).toHaveText('Fire');
    await page.mouse.move(700, 120);
    await expect(tip).toBeHidden();
  });

  test('the tooltip stays while the pointer is on it, closes after it leaves, and never blocks what is behind it', async ({ page }) => {
    await page.goto('/play.html#bench=condition-tooltips');
    await ready(page);
    const tip = page.locator('#gloss-tip'), chip = page.locator('.cond[data-tip="poison"]:visible').first();
    await expect(chip).toBeVisible({ timeout: 10_000 });
    const centre = async (l: typeof tip) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const onto = async () => { await chip.hover(); await expect(tip).toBeVisible(); const t = await centre(tip); await page.mouse.move(t.x, t.y, { steps: 6 }); return t; };
    await onto();
    await page.waitForTimeout(600); // well past the closing delay
    await expect(tip).toBeVisible();
    await expect(tip.locator('.gt-name')).toHaveText('Poison');
    await page.mouse.move(700, 120);
    await expect(tip).toBeHidden();
    // The tip covers nothing: what is behind it still gets the pointer.
    const t = await onto();
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('#gloss-tip'), t)).toBe(false);
  });
});

type SceneHook = { screenOf(h: Hex): { x: number; y: number }; leaving(): string[]; moving(): boolean; batchGhostIds(): string[]; dragState(): { dragging: string | null; drop: unknown; lift: number }; hexUnder(x: number, y: number): Hex | null };
const sceneOf = <T>(page: Page, fn: (s: SceneHook) => T) => page.evaluate(`(${fn.toString()})(window.playScene)`) as Promise<T>;
const submitIn = (page: Page, action: unknown) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), action);

test.describe('death, exhaustion and loot animations', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('a push into a trap plays the push, then the trap, then the death and a coin; a rollback snaps back', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/play.html#bench=push-into-trap-death');
    await ready(page);
    await expect(page.locator('#decision')).toContainText('Push', { timeout: 15_000 });
    const v = (await viewOf(page))!;
    const choice = v.hero!.choice as { kind: 'force'; hexes: { hex: Hex }[] };
    const trap = v.board.props.find(p => p.kind === 'trap')!;
    const end = choice.hexes.find(o => o.hex.q === trap.hex.q && o.hex.r === trap.hex.r)!.hex;
    const at = await sceneOf(page, s => s.screenOf) as never as unknown;
    void at;
    const pt = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), end);
    await page.mouse.click(pt.x, pt.y);
    await shot(page, '5-push-into-trap-preview');
    await page.getByRole('button', { name: /Confirm/ }).click();
    // The push walks first: the hound is still drawn while it travels, then it is leaving, then gone.
    await expect.poll(() => sceneOf(page, s => s.leaving()), { timeout: 4000, intervals: [25] }).toContain('hound-2');
        let midShot = false;
    for (let i = 0; i < 40 && (await sceneOf(page, s => s.leaving())).length; i++) {
      if (!midShot && i === 3) { await shot(page, '6-death-mid-fade'); midShot = true; }
      await page.waitForTimeout(40);
    }
    await expect.poll(() => sceneOf(page, s => s.leaving()), { timeout: 4000 }).toEqual([]);
    const after = (await viewOf(page))!;
    expect(after.figures.find(f => f.id === 'hound-2')).toBeUndefined();
    expect(after.board.props.some(p => p.kind === 'loot')).toBe(true);
    // Rolling back snaps the hound straight back, nothing plays.
    const back = after.log.find(l => /Shove|Push|shove/.test(l.text) && l.revision < after.revision)?.revision ?? after.revision - 2;
    await submitIn(page, { type: 'rollback', to: back - 1 });
    await expect.poll(async () => (await viewOf(page))!.figures.some(f => f.id === 'hound-2')).toBe(true);
    expect(await sceneOf(page, s => s.leaving())).toEqual([]);
  });

  test('a hero who falls tips over and the figure leaves after a short marker', async ({ page }) => {
    await page.goto('/play.html#bench=exhausted-animation');
    // The exit lasts about a second, so a test that polls from outside can miss it when the page is busy: watch from inside the page.
    await page.evaluate(() => {
      const w = window as unknown as { playScene: SceneHook; sawLeaving: boolean };
      w.sawLeaving = false;
      const watch = () => { if (w.playScene?.leaving().includes('scribe')) w.sawLeaving = true; else requestAnimationFrame(watch); };
      watch();
    });
    await ready(page);
    await expect.poll(async () => (await viewOf(page))!.heroes.find(x => x.id === 'scribe')!.exhausted, { timeout: 15_000 }).toBe(true);
    await expect.poll(() => page.evaluate(() => (window as unknown as { sawLeaving: boolean }).sawLeaving), { timeout: 4000 }).toBe(true);
    await page.waitForTimeout(350);
    await shot(page, '7-exhausted-tipping');
    await expect.poll(() => sceneOf(page, s => s.leaving()), { timeout: 4000 }).toEqual([]);
  });
});

test.describe('monster tie confirm', () => {
  test('a tie option clicked on the board shows its ghost and path first, and only Confirm in the bar plays it', async ({ page }) => {
    await page.goto('/play.html#bench=monster-tie');
    await ready(page);
    await expect(page.locator('.monster-choice')).toBeVisible({ timeout: 10_000 });
    const before = (await viewOf(page))!;
    const opt = before.monsters.turn!.pending!.options[0].hex as Hex;
    const pt = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), opt);
    await page.mouse.click(pt.x, pt.y);
    await expect(page.getByRole('button', { name: /^Confirm:/ })).toBeVisible();
    await page.waitForTimeout(400);
    expect((await viewOf(page))!.revision).toBe(before.revision);
    expect((await viewOf(page))!.monsters.turn!.pending).not.toBeNull();
    await shot(page, '8-monster-tie-confirm');
    await page.getByRole('button', { name: /^Confirm:/ }).click();
    await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(before.revision);
  });
});

test.describe('GM mode is atomic', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('edits wait off the journal; Commit makes one entry with old and new values; guests and the log never see the parts', async ({ page }) => {
    await page.goto('/play.html#bench=gm-drag');
    await ready(page);
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    const start = (await viewOf(page))!;
    const hound = start.figures.find(f => f.kind === 'monster')!;
    const free = { q: hound.hex.q + 2, r: hound.hex.r };
    await submitIn(page, { type: 'gm', edit: { kind: 'hp', figure: hound.id, hp: 2 } });
    await submitIn(page, { type: 'condition', figure: hound.id, condition: 'poison', on: true });
    await submitIn(page, { type: 'move', figure: hound.id, hex: free });
    const journalLen = () => page.evaluate(() => (window as unknown as { playHost: { journal(): { commands: unknown[] } } }).playHost.journal().commands.length);
    const committedBefore = await journalLen();
    await expect(page.locator('#decision')).toContainText('GM changes: 1');
    await expect(page.locator('.batch-summary li').first()).toContainText(`HP ${hound.hp} → 2`);
    await expect.poll(() => sceneOf(page, s => s.batchGhostIds())).toEqual([hound.id]);
    expect(await journalLen()).toBe(committedBefore);
    // The log shows one pending line, not three edits.
    await page.locator('[data-drawer="history-panel"]').click();
    await expect(page.locator('#game-log li').last()).toContainText('waiting to be committed (3 edits)');
    await shot(page, '12-gm-summary-old-new');
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await expect.poll(journalLen).toBe(committedBefore + 1);
    await expect(page.locator('#game-log li.batch').last()).toContainText('GM commit, 1 change');
    // Ghosts are gone after the commit, GM mode stays on, and a second commit is a second entry.
    await expect.poll(() => sceneOf(page, s => s.batchGhostIds())).toEqual([]);
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    await submitIn(page, { type: 'gm', edit: { kind: 'hp', figure: hound.id, hp: 1 } });
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await expect.poll(journalLen).toBe(committedBefore + 2);
    // One Undo takes back only the last commit; the first stays.
    await page.getByRole('button', { name: 'Undo last' }).click();
    const v = (await viewOf(page))!;
    expect(v.figures.find(f => f.id === hound.id)!.hp).toBe(2);
    // Discarding leaves nothing behind.
    await submitIn(page, { type: 'gm', edit: { kind: 'hp', figure: hound.id, hp: 4 } });
    await page.getByRole('button', { name: 'Discard' }).click();
    expect((await viewOf(page))!.figures.find(f => f.id === hound.id)!.hp).toBe(2);
    await expect.poll(() => sceneOf(page, s => s.batchGhostIds())).toEqual([]);
  });

  test('dragging lifts the piece and lights the hex; off the board removes; the piece box spawns', async ({ page }) => {
    await page.goto('/play.html#bench=gm-drag');
    await ready(page);
    await page.waitForTimeout(1500);
    const v = (await viewOf(page))!;
    const hound = v.figures.find(f => f.kind === 'monster')!;
    const from = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), hound.hex);
    const target = { q: hound.hex.q, r: hound.hex.r + 1 };
    const to = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), target);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    const st = await sceneOf(page, s => s.dragState());
    expect(st.dragging).toBe(hound.id);
    expect(st.lift).toBeGreaterThan(.3);
    expect(st.drop).not.toBeNull();
    await expect(page.locator('#drag-note')).toBeVisible();
    await shot(page, '9-gm-drag-hex-highlight');
    // Off the board: the edge and the note say a drop removes it.
    await page.mouse.move(720, 150, { steps: 4 });
    await page.mouse.move(1000, 12, { steps: 4 });
    await expect(page.locator('#drag-note')).toContainText('Off the board');
    await shot(page, '10-gm-drag-off-board');
    await page.mouse.up();
    await expect(page.locator('#decision')).toContainText('GM changes');
    await expect.poll(async () => (await viewOf(page))!.figures.some(f => f.id === hound.id)).toBe(false);
    // The piece box: pull an elite out onto a free hex.
    await expect(page.locator('#piece-box')).toBeVisible();
    await shot(page, '11-piece-box');
    const chip = page.locator('#piece-box .piece.elite').first();
    const box = (await chip.boundingBox())!;
    const dest = (await viewOf(page))!;
    const free = { q: hound.hex.q, r: hound.hex.r };
    void dest;
    const fp = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), free);
    const count = (await viewOf(page))!.figures.filter(f => f.kind === 'monster').length;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(fp.x, fp.y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await viewOf(page))!.figures.filter(f => f.kind === 'monster').length).toBe(count + 1);
    expect((await viewOf(page))!.figures.some(f => f.kind === 'monster' && f.elite && f.hex.q === free.q && f.hex.r === free.r)).toBe(true);
  });
});

test.describe('reset', () => {
  test('Reset this moment in a flight brings back the expired invitation after Host your own game', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/bench.html');
    await page.evaluate(() => localStorage.clear());
    await page.goto('/bench.html#flight=fourth-flight');
    await page.getByRole('button', { name: 'Begin' }).click();
    const frame = page.frameLocator('iframe.flight-frame');
    for (let i = 1; i < 8; i++) {
      await expect(page.locator('.flight-step')).toHaveText(`${i} / 8`);
      await page.getByRole('button', { name: /^Done/ }).click();
      await page.getByRole('button', { name: 'Meh' }).click();
      await page.getByRole('button', { name: 'Next state' }).click();
    }
    await expect(page.locator('.flight-step')).toHaveText('8 / 8');
    const dialog = frame.locator('dialog#flow-end');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await dialog.getByRole('button', { name: 'Host your own game' }).click();
    await expect(frame.getByRole('button', { name: 'Pitch camp' })).toBeVisible({ timeout: 20_000 });
    await shot(page, '13-expired-invite-after-host-own');
    await page.getByRole('button', { name: 'Reset this moment' }).click();
    await expect(frame.locator('dialog#flow-end')).toBeVisible({ timeout: 20_000 });
    await expect(frame.locator('dialog#flow-end')).toContainText('no longer valid');
  });
});

test.describe('recordings', { tag: '@visual' }, () => {
  test.skip(!out, 'set LIBREGLOOM_UI4 to record');
  test('push into a trap, then a GM commit (frames, assembled into WebM afterwards)', async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    const page = await ctx.newPage();
    rmSync(`${out}/frames`, { recursive: true, force: true });
    mkdirSync(`${out}/frames`, { recursive: true });
    let n = 0, on = true;
    const grab = (async () => { while (on) { await page.screenshot({ path: `${out}/frames/f${String(n).padStart(4, '0')}.png` }).then(() => appendFileSync(`${out}/frames/times.txt`, `${n++} ${Date.now()}\n`)).catch(() => {}); } })();
    await page.goto('/play.html#bench=push-into-trap-death');
    await ready(page);
    await expect(page.locator('#decision')).toContainText('Push', { timeout: 15_000 });
    await page.waitForTimeout(600);
    const v = (await viewOf(page))!;
    const choice = v.hero!.choice as { hexes: { hex: Hex }[] };
    const trap = v.board.props.find(p => p.kind === 'trap')!;
    const end = choice.hexes.find(o => o.hex.q === trap.hex.q && o.hex.r === trap.hex.r)!.hex;
    const pt = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), end);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: /Confirm/ }).click();
    await page.waitForTimeout(2600);
    await page.goto('/play.html#bench=gm-drag');
    await page.reload();
    await ready(page);
    await page.waitForTimeout(1000);
    const g = (await viewOf(page))!;
    const hound = g.figures.find(f => f.kind === 'monster')!;
    await submitIn(page, { type: 'move', figure: hound.id, hex: { q: hound.hex.q + 2, r: hound.hex.r } });
    await submitIn(page, { type: 'gm', edit: { kind: 'hp', figure: hound.id, hp: 2 } });
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await page.waitForTimeout(1800);
    on = false;
    await grab;
    await ctx.close();
  });
});
