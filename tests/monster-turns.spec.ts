// Monster turns in the browser: the engine plays a group's turn on its own, a tie waits for a click
// on the board or a button (any seat), and a rollback holds the engine. The rules themselves are
// checked headlessly in tests/engine/monster-turns.test.ts. Set LIBREGLOOM_SHOTS=<dir> to save
// 1440x900 screenshots of the three moments worth looking at.
import { expect, test, type Page } from '@playwright/test';
import { zooDeck, bundledFixture } from '../src/content/zoo';
import type { Action, PlayView } from '../src/play/rules';
import type { Hex } from '../src/hex';

const shots = process.env.LIBREGLOOM_SHOTS;
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const submit = (page: Page, action: Action) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), action);
async function open(page: Page, name: string, query = '') {
  await page.goto(`/play.html?fixture=${name}&host=1${query}`);
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
}
/** Every hero picks its first two cards, then each hero turn ends, until the monsters' turn. */
async function toMonsters(page: Page, name: string) {
  const fixture = bundledFixture(name)!;
  const cardId = (key: string) => zooDeck.findIndex(c => c.id === key) + 1;
  for (const hero of fixture.figures.filter(f => f.kind === 'hero')) {
    const [a, b] = fixture.hands![hero.id]!.hand!.map(cardId);
    await submit(page, { type: 'plan', plan: { cards: [a, b], lead: a }, hero: hero.id });
  }
  // The plans arrive one by one: read too early, the view has no current turn yet and looks like the monsters' turn.
  await expect.poll(async () => (await viewOf(page))?.phase).toBe('turns');
  for (let guard = 0; guard < 8; guard++) {
    const v = (await viewOf(page))!;
    if (v.current?.kind !== 'hero') return;
    await submit(page, { type: 'end-turn' });
    await page.waitForFunction(n => (window as unknown as { playView(): PlayView }).playView().revision > n, v.revision);
  }
}
// A tie option is shown first (ghost and path), then confirmed in the bar.
const choose = async (page: Page) => { await page.locator('.monster-choice button').first().click(); await page.locator('[data-testid="confirm-tie"]').click(); };
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

test('the engine plays a monster round: elite first, ties chosen by a click, then the next round', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page, 'zoo/monster-round', '&monsterDelay=0');
  await toMonsters(page, 'zoo/monster-round');
  // The engine acts until the rules leave a choice; take the first option each time until the round ends.
  for (let guard = 0; guard < 20; guard++) {
    const v = (await viewOf(page))!;
    if (v.round === 2) break;
    if (v.monsters.turn?.pending) { await choose(page); continue; }
    await page.waitForTimeout(150);
  }
  const v = (await viewOf(page))!;
  expect(v.round).toBe(2);
  const log = v.log.map(l => l.text);
  const plans = log.filter(t => / acts \(/.test(t));
  expect(plans[0]).toMatch(/^Elite Gravel Hound 1 acts/);
  expect(plans.some(t => /^Gravel Hound 2 acts/.test(t))).toBe(true);
  // The hounds start six hexes out: round one they close in.
  expect(log.some(t => /^(Elite )?Gravel Hound \d moves \d hexes/.test(t))).toBe(true);
  await page.locator('[data-drawer="history-panel"]').click();
  await expect(page.locator('#game-log')).toContainText('Elite Gravel Hound 1 acts');
  await page.locator('#game-log').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await shot(page, 'monster-round-log');
  expect(errors).toEqual([]);
});

test('a tie waits for the table: click a gold hex, mid-turn the route and target show, rollback holds the engine', async ({ page }) => {
  await open(page, 'zoo/monster-tie', '&monsterDelay=3000');
  await toMonsters(page, 'zoo/monster-tie');
  await expect(page.locator('.monster-choice')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.monster-choice')).toContainText('Tie: where does Gravel Hound 1 move?');
  const v = (await viewOf(page))!;
  const pending = v.monsters.turn!.pending!;
  expect(pending.kind).toBe('destination');
  expect(pending.options).toHaveLength(2);
  await shot(page, 'monster-tie-pending');
  // Click the second option's hex on the board.
  const hex = pending.options[0].hex as Hex;
  const at = await page.evaluate(h => (window as unknown as { playScene: { screenOf(h: Hex): { x: number; y: number } } }).playScene.screenOf(h), hex);
  await page.mouse.click(at.x, at.y);
  // The first click only shows it: nothing is chosen until Confirm in the decision bar.
  await expect(page.locator('[data-testid="confirm-tie"]')).toBeVisible();
  // Something else at the table meanwhile (a note, a character changing hands) leaves the pick alone.
  await page.evaluate(() => (window as unknown as { playSubmit(a: object): void }).playSubmit({ type: 'note', text: 'Which way will it go?' }));
  await expect(page.locator('#game-log')).toContainText('Which way will it go?');
  await expect(page.locator('[data-testid="confirm-tie"]')).toBeVisible();
  expect((await viewOf(page))!.monsters.turn!.pending).not.toBeNull();
  await page.locator('[data-testid="confirm-tie"]').click();
  await expect(page.locator('.monster-feed')).toContainText(/chooses where Gravel Hound 1 moves/);
  // The plan is settled and the engine pauses before it moves: the route and target are marked.
  await expect(page.locator('.monster-plan')).toContainText('Gravel Hound 1');
  await shot(page, 'monster-mid-turn');
  await expect(page.locator('.monster-feed')).toContainText(/Gravel Hound 1 moves 1 hex/, { timeout: 10_000 });
  await expect(page.locator('.monster-feed')).toContainText(/Gravel Hound 1 attacks Ropewright/, { timeout: 10_000 });
  // What is drawn follows the state: every figure stands on the hex the rules put it on, and the hound is on the hex the table chose.
  const drawn = await page.evaluate(() => {
    const w = window as unknown as { playView(): PlayView; playScene: { drawnHex(id: string): string | undefined } };
    return w.playView().figures.map(f => ({ label: f.label, shown: w.playScene.drawnHex(f.id), state: f.hex.q + ',' + f.hex.r }));
  });
  for (const f of drawn) expect(f.shown, f.label).toBe(f.state);
  const chosen = pending.options[0].hex as Hex;
  expect(drawn.find(f => /Gravel Hound 1/.test(f.label))!.shown).toBe(chosen.q + ',' + chosen.r);
  await shot(page, 'monster-after-move');
  // Roll back to before the move: the engine holds until the host resumes it.
  const after = (await viewOf(page))!;
  const moveRevision = after.log.find(l => /Gravel Hound 1 moves 1 hex/.test(l.text))!.revision;
  await submit(page, { type: 'rollback', to: moveRevision - 1 });
  await expect(page.locator('#decision')).toContainText('paused after a rollback');
  await page.waitForTimeout(3500);
  expect((await viewOf(page))!.log.some(l => l.active && /Gravel Hound 1 moves 1 hex/.test(l.text))).toBe(false);
  await page.getByRole('button', { name: 'Resume monsters' }).click();
  await expect(page.locator('.monster-feed')).toContainText(/Gravel Hound 1 moves 1 hex/, { timeout: 10_000 });
});

test('step mode runs one figure per click, and monsters by hand leave the old controls', async ({ page }) => {
  await open(page, 'zoo/monster-round', '&monsterDelay=0&monsters=step');
  await toMonsters(page, 'zoo/monster-round');
  await expect(page.getByRole('button', { name: 'Next figure' })).toBeVisible();
  await page.getByRole('button', { name: 'Next figure' }).click();
  for (let guard = 0; guard < 6 && (await viewOf(page))!.monsters.turn?.pending; guard++) await choose(page);
  await expect.poll(async () => (await viewOf(page))!.monsters.turn?.done.length ?? 0).toBe(1);
  await page.locator('[data-drawer="table-panel"]').click();
  await page.getByLabel('Monster turns').selectOption('off');
  await expect(page.locator('.standees')).toBeVisible();
  await expect(page.getByRole('button', { name: /^End Gravel Hound turn$/ })).toBeVisible();
});

// The monster ability fixtures: each plays its group's turn from a card written in the imports' keys.
for (const [id, said] of [['monster-area', / acts \(/], ['monster-push-pull', /push/i], ['monster-ally-help', /strengthened/], ['monster-summon', /summon/i], ['monster-elements', /consumes fire/]] as const) {
  test(`ability fixture ${id} plays its turn at the table`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await open(page, `zoo/${id}`, '&monsterDelay=0');
    // The modifier draws are random: give the heroes enough hit points that a x2 cannot end the scenario before the group's turn ends.
    for (const f of (await viewOf(page))!.figures.filter(x => x.kind === 'hero')) await submit(page, { type: 'gm', edit: { kind: 'hp', figure: f.id, hp: 40, maxHp: 40 }, reason: 'spec' });
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await expect.poll(async () => (await viewOf(page))!.log.some(l => /changes waiting/.test(l.text))).toBe(false);
    await toMonsters(page, `zoo/${id}`);
    let shown = false;
    for (let guard = 0; guard < 30; guard++) {
      const v = (await viewOf(page))!;
      if (v.log.some(l => /turn ends/.test(l.text)) && !v.monsters.turn?.pending) break;
      if (v.monsters.turn?.pending) {
        if (!shown) { await shot(page, `${id}-choice`); shown = true; }
        await choose(page); continue;
      }
      await page.waitForTimeout(150);
    }
    const v = (await viewOf(page))!;
    expect(v.log.some(l => /turn ends/.test(l.text)), v.log.map(l => l.text).slice(-6).join('\n')).toBe(true);
    expect(v.log.map(l => l.text).some(t => said.test(t))).toBe(true);
    await shot(page, `${id}-done`);
    expect(errors).toEqual([]);
  });
}
