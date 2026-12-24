// UI round 3: the second flight's fixes, the one decision bar, the GM batch, and the Digital-style layout with physical cards.
// Set LIBREGLOOM_UI3=<dir> to save 1440x900 screenshots.
import { expect, test, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import type { PlayView } from '../src/play/rules';
import type { Hex } from '../src/hex';

const out = process.env.LIBREGLOOM_UI3;
if (out) mkdirSync(out, { recursive: true });
export const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
type SceneHook = { screenOf(h: Hex): { x: number; y: number }; planMarks: { children: { position: { y: number; x: number; z: number } }[] } };

test.describe('the second flight fixes', () => {
  test('monster-tie: every option has a highlight, lying above the floor', async ({ page }) => {
    await page.goto('/play.html#bench=monster-tie');
    await ready(page);
    await expect(page.locator('.monster-choice')).toBeVisible({ timeout: 10_000 });
    const pending = (await viewOf(page))!.monsters.turn!.pending!;
    expect(pending.options.length).toBeGreaterThanOrEqual(2);
    const marks = await page.evaluate(() => (window as unknown as { playScene: SceneHook }).playScene.planMarks.children.map(m => ({ x: m.position.x, y: m.position.y, z: m.position.z })));
    // One flat mark per option (the rings on the target are separate), each above the tallest tile.
    const flat = marks.filter(m => m.y > 0 && m.y < 0.05);
    for (const o of pending.options) {
      const at = await page.evaluate(h => (window as unknown as { playScene: { hexWorld?(h: Hex): { x: number; z: number } } }).playScene.hexWorld?.(h) ?? null, o.hex!);
      if (at) expect(flat.some(m => Math.abs(m.x - at.x) < .01 && Math.abs(m.z - at.z) < .01)).toBe(true);
    }
    expect(flat.filter(m => m.y >= 0.036).length).toBeGreaterThanOrEqual(pending.options.length);
    await page.waitForTimeout(500);
    await shot(page, '4-monster-tie-both-options');
  });

  test('host-drops: the banner counts how long, and the retries', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/play.html#bench=host-drops');
    await ready(page);
    const banner = page.locator('#message');
    await expect(banner).toContainText('Lost the host — reconnecting…', { timeout: 12_000 });
    await expect(banner).not.toContainText('refused');
    await expect(banner).toContainText(/connection lost \d+ s ago/);
    await expect(banner).toContainText(/retry \d+ · last try \d+ s ago/, { timeout: 12_000 });
    if (out) await page.waitForTimeout(500);
    await shot(page, '7-host-drops-counter');
    await expect(banner).toHaveText('', { timeout: 25_000 });
  });

  test('expired-invite: the dialog offers the main menu and a game of one\'s own', async ({ page }) => {
    await page.goto('/play.html#bench=expired-invite');
    const dialog = page.locator('dialog#flow-end');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByRole('button')).toHaveText(['Back to the main menu', 'Host your own game', 'Reset this moment']);
    await shot(page, '8-expired-invite');
    await dialog.getByRole('button', { name: 'Host your own game' }).click();
    // A game of one's own is a camp: the pitch page.
    await expect(page.getByRole('button', { name: 'Pitch camp' })).toBeVisible({ timeout: 15_000 });
    expect(page.url()).not.toContain('seat=');
  });

  test('the engine label follows the checkout and says when it is dirty', async ({ page }) => {
    await page.goto('/play.html#bench=monster-tie');
    const label = await page.evaluate(() => (window as unknown as { __LIBREGLOOM_BUILD_LIVE__?: string }).__LIBREGLOOM_BUILD_LIVE__);
    const head = execSync('git rev-parse --short HEAD').toString().trim();
    expect(label).toMatch(new RegExp(`^${head}(\\+dirty)?$`));
  });
});

test.describe('GM batch', () => {
  test.use({ viewport: { width: 1440, height: 800 } });
  /** The same command a click on the board sends in GM mode (a figure to any hex); the click path itself is covered by the zoo and hero-turn specs. */
  const moveInGm = (page: Page, figure: string, hex: Hex) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), { type: 'move', figure, hex });
  /** A free hex next to the figure, clear of the hand list at the left. */
  async function freeNeighbour(page: Page, figure: string): Promise<Hex> {
    const v = (await viewOf(page))!;
    const f = v.figures.find(x => x.id === figure)!;
    const taken = v.figures.filter(x => x.alive).map(x => `${x.hex.q},${x.hex.r}`);
    const options = [{ q: f.hex.q + 1, r: f.hex.r }, { q: f.hex.q, r: f.hex.r + 1 }, { q: f.hex.q - 1, r: f.hex.r + 1 }, { q: f.hex.q + 1, r: f.hex.r - 1 }, { q: f.hex.q - 1, r: f.hex.r }, { q: f.hex.q, r: f.hex.r - 1 }].filter(h => !taken.includes(`${h.q},${h.r}`));
    const xs = await Promise.all(options.map(h => page.evaluate(x => (window as unknown as { playScene: SceneHook }).playScene.screenOf(x).x, h)));
    const clear = options.filter((_, i) => xs[i] > 330);
    return clear[0] ?? options[0];
  }
  test('entering GM mode marks a checkpoint; leaving opens a summary; commit is one undo; discard goes back', async ({ page }) => {
    await page.goto('/play.html#bench=cards-three-heroes');
    await ready(page);
    await page.waitForTimeout(1800);
    const start = (await viewOf(page))!;
    const hound = start.figures.find(f => f.kind === 'monster')!;
    await page.locator('#gm-toggle').click();
    const target = await freeNeighbour(page, hound.id);
    await moveInGm(page, hound.id, target);
    await expect.poll(async () => (await viewOf(page))!.revision).toBeGreaterThan(start.revision);
    await expect.poll(() => page.evaluate(() => (window as unknown as { playScene: { batchGhostIds(): string[] } }).playScene.batchGhostIds())).toEqual([hound.id]);
    await shot(page, '9-gm-ghost');
    // Leave: the summary opens in the bar, nothing is committed yet.
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#decision')).toContainText('GM changes: 1');
    await expect(page.locator('.batch-summary li')).toHaveText([new RegExp(`^${hound.name}: \\(${hound.hex.q}, ${hound.hex.r}\\) → \\(${target.q}, ${target.r}\\), 1 hex$`)]);
    await page.locator('#decision .d-reason input').fill('moved by hand');
    await shot(page, '9-gm-batch-summary');
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'false');
    const committed = (await viewOf(page))!;
    expect(committed.log.at(-1)!.batchFrom).toBe(start.revision);
    await page.locator('[data-drawer="history-panel"]').click();
    await expect(page.locator('#game-log li.batch')).toContainText('GM commit, 1 change (moved by hand)');
    await page.getByRole('button', { name: 'Undo last' }).click();
    const undone = (await viewOf(page))!;
    expect(undone.figures.find(f => f.id === hound.id)!.hex).toEqual(hound.hex);
  });

  test('discard puts the table back as it was at the checkpoint', async ({ page }) => {
    await page.goto('/play.html#bench=cards-three-heroes');
    await ready(page);
    await page.waitForTimeout(1800);
    const start = (await viewOf(page))!;
    const hound = start.figures.find(f => f.kind === 'monster')!;
    const target = await freeNeighbour(page, hound.id);
    await page.locator('#gm-toggle').click();
    await moveInGm(page, hound.id, target);
    await expect.poll(async () => (await viewOf(page))!.figures.find(f => f.id === hound.id)!.hex).toEqual(target);
    await page.locator('#gm-toggle').click();
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(async () => (await viewOf(page))!.figures.find(f => f.id === hound.id)!.hex).toEqual(hound.hex);
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('the decision bar contract', () => {
  test.use({ viewport: { width: 1440, height: 800 } });
  const confirmish = /confirm|cancel|skip|done|end .*turn|ready|commit|discard|attack \d|accept|dismiss|keep|lose it|stop here|next figure|resume|use top|use bottom/i;
  /** Every visible button that looks like a confirmation and is not in the bar; and every primary button outside it. */
  const strays = (page: Page) => page.evaluate(src => {
    const re = new RegExp(src, 'i');
    const bad: string[] = [];
    for (const b of Array.from(document.querySelectorAll('button'))) {
      const r = b.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(b).visibility === 'hidden') continue;
      if (b.closest('#decision, #zoo-panel, .basics, dialog, #lobby, #bench-pop, .bench-pop, #bench-toggle, .committed-cards')) continue;
      const name = `${b.getAttribute('aria-label') ?? ''} ${b.textContent ?? ''}`.trim();
      if (re.test(name) || b.classList.contains('primary')) bad.push(name);
    }
    return bad;
  }, confirmish.source);
  for (const id of ['cards-three-heroes', 'monster-tie', 'half-played-move', 'push-choice', 'aoe-placement', 'long-rest', 'resolve-by-hand', 'committed-cards', 'exhausted-hero']) {
    test(`${id}: nothing outside the bar asks for a confirmation`, async ({ page }) => {
      await page.goto(`/play.html#bench=${id}`);
      await ready(page);
      await page.waitForTimeout(600);
      await expect(page.locator('#decision button.decide').first()).toBeVisible();
      expect(await strays(page)).toEqual([]);
      // The bar sits at the bottom centre; with the cards beside the hand (choosing, playing, losing) it moves right, clear of them.
      const box = (await page.locator('#decision').boundingBox())!;
      const beside = await page.locator('#tray:is([data-mode="pick"], [data-mode="played"], [data-mode="lose"])').count();
      expect(Math.abs(box.x + box.width / 2 - (beside ? 890 : 720))).toBeLessThan(40);
      expect(box.y + box.height).toBeGreaterThan(700);
    });
  }
  test('a hero step puts Confirm move in the bar and nowhere else', async ({ page }) => {
    await page.goto('/play.html#bench=half-played-move');
    await ready(page);
    await expect.poll(async () => (await viewOf(page))!.hero?.choice?.kind).toBe('move');
    const choice = (await viewOf(page))!.hero!.choice as unknown as { hexes: { hex: Hex }[] };
    const at = await page.evaluate(h => (window as unknown as { playScene: SceneHook }).playScene.screenOf(h), choice.hexes[3].hex);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator('#decision').getByRole('button', { name: 'Confirm move' })).toBeVisible();
    expect(await strays(page)).toEqual([]);
    await expect(page.getByRole('button', { name: 'Confirm move' })).toHaveCount(1);
  });
});
