// Round 6, the board: plates over the figures (hit point ticks, names on hover, kept apart and at a steady size), the selected
// figure's panel down the right side, modifier decks as pips and the cards an attack drew, the attack by hand with a chosen card,
// and a reload on the art board. Set LIBREGLOOM_BOARD5_SCREENSHOTS=<dir> to save 1440x900 screenshots (it makes every test draw).
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import type { Hex } from '../src/hex';
import type { PlayView } from '../src/play/rules';

const out = process.env.LIBREGLOOM_BOARD5_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
type Plate = { id: string; name: boolean; hidden: boolean; x: number; y: number; w: number; h: number; opacity: number };
type W = {
  playView(): PlayView; playSubmit(a: unknown): void; playDrawPop(d: unknown, target: string): void;
  playScene: { screenOf(h: Hex): { x: number; y: number }; hexUnder(x: number, y: number): Hex | null; lookAt(h: Hex, d: number): void; moving(): boolean; plates: { describe(): Plate[]; popCount(): number }; artInfo(): { key: string } | null };
};
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as W).playView());
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
const screenOf = (page: Page, hex: Hex) => page.evaluate(h => (window as unknown as W).playScene.screenOf(h), hex);
const clickHex = async (page: Page, hex: Hex) => { const at = await screenOf(page, hex); await page.mouse.click(at.x, at.y); };
const plates = (page: Page) => page.evaluate(() => (window as unknown as W).playScene.plates.describe());
const settle = async (page: Page) => { await page.waitForFunction(() => !(window as unknown as W).playScene.moving()); await page.waitForTimeout(500); };
const errorsOf = (page: Page) => { const e: string[] = []; page.on('pageerror', x => e.push(x.message)); return e; };
const open = async (page: Page, state = 'condition-tooltips') => { await page.goto(`/play.html#bench=${state}`); await ready(page); await settle(page); };
const overlaps = (a: Plate, b: Plate) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;

test.describe('plates over the figures', () => {
  test('one per figure, a tick on every hit point and a long one every fifth, names only on hover', async ({ page }) => {
    const errors = errorsOf(page);
    await open(page);
    const v = (await viewOf(page))!;
    const alive = v.figures.filter(f => f.alive);
    await expect(page.locator('.plate')).toHaveCount(alive.length);
    for (const f of alive) {
      const plate = page.locator(`.plate[data-figure="${f.id}"]`);
      await expect(plate.locator('.plate-num')).toHaveText(String(f.hp));
      // Minor ticks between the hit points (one fewer than the maximum, less the long ones), long ticks on the fifths.
      const majors = Math.floor((f.maxHp - 1) / 5);
      expect(await plate.locator('.plate-bar path.tk.minor').count()).toBe(f.maxHp > 1 && f.maxHp - 1 > majors ? 1 : 0);
      const d = majors ? (await plate.locator('.plate-bar path.tk.major').getAttribute('d')) ?? '' : '';
      expect((d.match(/M/g) ?? []).length).toBe(majors);
    }
    // No names to start with; the pointer on a figure shows its name, and only its.
    await expect(page.locator('.plate .plate-name:visible')).toHaveCount(0);
    const mon = alive.find(f => f.kind === 'monster')!;
    const at = await screenOf(page, mon.hex);
    await page.mouse.move(at.x, at.y);
    await expect(page.locator('.plate.named')).toHaveCount(1);
    await expect(page.locator(`.plate[data-figure="${mon.id}"] .plate-name`)).toBeVisible();
    await expect(page.locator(`.plate[data-figure="${mon.id}"] .plate-name`)).toContainText(mon.label);
    await page.mouse.move(5, 5);
    await expect(page.locator('.plate.named')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('plates keep a steady size and do not lie over each other, from afar and close up', async ({ page }) => {
    await open(page);
    const v = (await viewOf(page))!;
    const check = async (when: string) => {
      const list = (await plates(page)).filter(p => !p.hidden && p.opacity === 1);
      expect(list.length, when).toBeGreaterThan(0);
      for (const p of list) expect(p.w, `${when}: ${p.id} width`).toBeLessThanOrEqual(86);
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) expect(overlaps(list[i], list[j]), `${when}: ${list[i].id} over ${list[j].id}`).toBe(false);
    };
    await check('default view');
    await shot(page, '2-plates-default');
    // Two figures on neighbouring hexes, seen from far away, are still apart.
    await page.evaluate(h => (window as unknown as W).playScene.lookAt(h, 40), v.figures[0].hex);
    await settle(page);
    await check('far');
    await page.evaluate(h => (window as unknown as W).playScene.lookAt(h, 3), v.figures[0].hex);
    await settle(page);
    await check('close up');
    await shot(page, '2-plates-close-up');
  });
});

test('a plate that would sit under a panel fades out instead of showing in its gaps', async ({ page }) => {
  await open(page);
  type Avoid = { playScene: { plates: { avoid: () => DOMRect[] } } };
  // The real panels are avoided: no plate is more than half hidden under the hero panel on the left.
  const left = await page.evaluate(() => { const r = document.querySelector('#hud-hero-cluster > *')!.getBoundingClientRect(); return { right: r.right, bottom: r.bottom }; });
  for (const p of (await plates(page)).filter(q => !q.hidden && q.opacity === 1)) expect(p.x < left.right - p.w / 2 && p.y < left.bottom - 4 && p.y > 160, `${p.id} sits over the hero panel`).toBe(false);
  // Covered by a panel, a plate goes (the page hands the scene the panels' rectangles).
  await page.evaluate(() => { (window as unknown as Avoid).playScene.plates.avoid = () => [new DOMRect(0, 0, 1440, 900)]; });
  await expect.poll(async () => (await plates(page)).filter(p => !p.hidden && p.opacity > 0).length, { timeout: 5000 }).toBe(0);
});

test.describe('the selected figure', () => {
  test('a panel down the right side with no close button; Escape or the empty board puts it away', async ({ page }) => {
    const errors = errorsOf(page);
    await open(page);
    const v = (await viewOf(page))!;
    const panel = page.locator('#inspect');
    // The bench opens with the Ropewright selected.
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThan(1440 - 340);
    expect(box.x + box.width).toBeGreaterThan(1440 - 20);
    await expect(panel.locator('.insp-close')).toHaveCount(0);
    await expect(panel.locator('h2')).toContainText(v.figures.find(f => f.id === 'rope')!.label);
    await expect(panel.locator('.hp-ticks')).toBeVisible();
    await expect(panel.locator('.fp-mods .deck-pips .pip-col')).not.toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    // A monster: its stats, its modifier deck and, when it has drawn one, its ability card.
    const mon = v.figures.find(f => f.kind === 'monster' && f.alive)!;
    await clickHex(page, mon.hex);
    await expect(panel).toBeVisible();
    await expect(panel.locator('h2')).toContainText(mon.label);
    await expect(panel.locator('.fp-stats')).toContainText('Move');
    await expect(panel.locator('.fp-mods .deck-pips')).toContainText('20 of 20 left');
    await shot(page, '1-monster-panel');
    // A click on the empty board (off the floor) puts it away.
    const void_ = await page.evaluate(() => {
      const w = window as unknown as W, canvas = document.querySelector('#stage canvas')!;
      for (let y = 120; y < 860; y += 30) for (let x = 330; x < 1100; x += 30) {
        if (document.elementFromPoint(x, y) === canvas && !w.playScene.hexUnder(x, y)) return { x, y };
      }
      return null;
    });
    expect(void_, 'a point on the canvas off the floor').not.toBeNull();
    await page.mouse.click(void_!.x, void_!.y);
    await expect(panel).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('a character gets the same panel: hit points, cards chosen, items, conditions', async ({ page }) => {
    await open(page);
    const v = (await viewOf(page))!;
    const scribe = v.figures.find(f => f.kind === 'hero' && f.id !== 'rope')!;
    // The turn's two large cards can lie over a hero on the left: pan it clear of them first, as a player would.
    await page.evaluate(h => {
      const left = document.querySelector('#you')!.getBoundingClientRect().right + 40;
      (window as unknown as { playScene: { keepClear(h: Hex, s: object): void } }).playScene.keepClear(h, { left, top: 140, right: innerWidth - 360, bottom: innerHeight - 200 });
    }, scribe.hex);
    await settle(page);
    await clickHex(page, scribe.hex);
    const panel = page.locator('#inspect');
    await expect(panel.locator('h2')).toContainText(scribe.label);
    await expect(panel.locator('.fp-cards')).toBeVisible();
    await expect(panel.locator('.fp-conds')).toBeVisible();
    await expect(panel.locator('.fp-mods')).toBeVisible();
    // Hit points are changed by hand only in GM mode.
    await expect(panel.getByRole('button', { name: `Damage ${scribe.label} 1` })).toHaveCount(0);
    await page.locator('#gm-toggle').click();
    await expect(panel.getByRole('button', { name: `Damage ${scribe.label} 1` })).toBeVisible();
  });
});

test.describe('modifier decks and the attack by hand', () => {
  test('hovering a deck shows its pips; a GM draws a chosen card and the cards pop over the attacker', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = errorsOf(page);
    await open(page);
    let v = (await viewOf(page))!;
    const hound = v.figures.find(f => f.kind === 'monster' && f.alive)!;
    // Plenty of hit points, so the hound survives a few attacks.
    await page.evaluate(([id]) => (window as unknown as W).playSubmit({ type: 'gm', edit: { kind: 'hp', figure: id, hp: 40, maxHp: 40 }, reason: 'spec' }), [hound.id] as const);
    await expect.poll(async () => (await viewOf(page))!.figures.find(f => f.id === hound.id)!.maxHp).toBe(40);
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    // The hero's deck on hover: every card still to draw as a pip.
    const chip = page.locator('#you .deck-btn[data-deck]');
    await chip.hover();
    const pop = page.locator('.deck-pop');
    await expect(pop).toBeVisible();
    const heroDeck = v.heroes.find(h => h.id === 'rope')!.modifiers;
    await expect(pop.locator('.pip.left')).toHaveCount(heroDeck.draw);
    await expect(pop.locator('.pip.gone')).toHaveCount(0);
    await shot(page, '3-deck-pips-hover');
    await page.mouse.move(700, 450);
    await expect(pop).toBeHidden();
    // Rope is acting: click the hound and the panel offers the attack, with the card to draw.
    await clickHex(page, hound.hex);
    const panel = page.locator('#inspect');
    await expect(panel.locator('.attack-sec')).toBeVisible();
    await expect(panel.getByLabel('Attacker')).toHaveValue('rope');
    await expect(panel.getByLabel('Target')).toHaveValue(hound.id);
    await panel.locator('[data-draw="modifier0"] .draw-card[data-id="+2"]').click();
    await panel.getByLabel('Attack value').fill('3');
    await shot(page, '4-attack-by-hand');
    await panel.getByRole('button', { name: `Attack ${hound.label}` }).click();
    // In GM mode the attack is staged: its draw is shown at once, and played out for everyone on commit.
    await expect.poll(async () => (await viewOf(page))!.lastDraw?.cards[0]).toBe('+2');
    await page.getByRole('button', { name: 'Commit changes' }).click();
    v = (await viewOf(page))!;
    expect(v.lastDraw!.result).toBe(5);
    const popup = page.locator('.draw-pop');
    await expect(popup).toHaveCount(1);
    await expect(popup.locator('.mod-card')).toHaveText(['+2']);
    await expect(popup.locator('.draw-note b')).toHaveText('5');
    await expect(popup).toContainText(`damage to ${hound.label}`);
    await shot(page, '5-draw-pop');
    // The deck now shows that card as drawn.
    await chip.hover();
    await expect(pop.locator('.pip.gone')).toHaveCount(1);
    await expect(pop.locator('.pip-col[data-card="+2"] .pip.gone')).toHaveCount(1);
    await page.mouse.move(700, 450);
    // With advantage: two draws, the kept one lit.
    await panel.getByLabel('Advantage').selectOption('advantage');
    await panel.locator('[data-draw="modifier0"] .draw-card[data-id="-1"]').click();
    await panel.locator('[data-draw="modifier1"] .draw-card[data-id="+1"]').click();
    await panel.getByRole('button', { name: `Attack ${hound.label}` }).click();
    await expect.poll(async () => (await viewOf(page))!.lastDraw?.cards.join('|')).toBe('-1|+1');
    await page.getByRole('button', { name: 'Commit changes' }).click();
    const versus = page.locator('.draw-pop.versus');
    await expect(versus).toHaveCount(1);
    await expect(versus.locator('.draw-chain')).toHaveCount(2);
    await expect(versus.locator('.draw-chain.kept .mod-card')).toHaveText(['+1']);
    await shot(page, '6-advantage-pop');
    expect(errors).toEqual([]);
  });

  test('the choice of card is the host\'s GM tool: it is not there with GM mode off', async ({ page }) => {
    await open(page);
    const v = (await viewOf(page))!;
    const hound = v.figures.find(f => f.kind === 'monster' && f.alive)!;
    await clickHex(page, hound.hex);
    const panel = page.locator('#inspect');
    // With the acting hero facing the hound the attack form is there, but not the card choice.
    await expect(panel.locator('.attack-sec')).toBeVisible();
    await expect(panel.locator('[data-draw]')).toHaveCount(0);
  });

  test('a chain of rolling cards and a pair of draws read on the pop', async ({ page }) => {
    await open(page);
    const v = (await viewOf(page))!;
    const hound = v.figures.find(f => f.kind === 'monster' && f.alive)!;
    await page.evaluate(([target]) => (window as unknown as W).playDrawPop({ attacker: 'rope', target: 'hound-1', cards: ['Rolling +1 then Rolling +1 then +0'], chosen: 'Rolling +1 then Rolling +1 then +0', value: 3, result: 5, damage: 3, text: '' }, target), [hound.label] as const);
    const popup = page.locator('.draw-pop');
    await expect(popup.locator('.mod-card')).toHaveCount(3);
    await expect(popup.locator('.mod-card.roll')).toHaveCount(2);
    await expect(popup.locator('.draw-then')).toHaveCount(2);
    await shot(page, '7-rolling-chain');
  });
});

// ---- a reload on the art board (private: the GH2E import and its art; skipped without) -----------------------------------
test('@visual the art table comes back after a reload mid-scenario: same revision, same figures, the art and the plates', async ({ page, request }) => {
  test.setTimeout(420_000);
  const sc = await request.get('/private/gh2e/scenarios/1.json');
  test.skip(!sc.ok() || (await sc.json()).layout !== 'book', 'no private GH2E import with authored maps');
  test.skip(!(await request.get('/private/gh2e-art/camp.json')).ok(), 'no private GH2E art');
  const errors = errorsOf(page);
  type CampWindow = { campHost: { send(a: unknown): void; campaign(): { members: { id: string }[] } } };
  await page.goto('/camp.html?edition=gh2e&new');
  await page.getByLabel('Your name').fill('Hiral');
  await page.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(page.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => Boolean((window as unknown as CampWindow).campHost));
  for (const h of [['Brin', 'Bruiser'], ['Tessa', 'Spellweaver'], ['Pike', 'Silent Knife']]) {
    await page.getByTestId('new-character').click();
    const dlg = page.locator('dialog.new-char[open]');
    await dlg.getByLabel('Class').selectOption({ label: h[1] });
    await dlg.getByLabel('Name').fill(h[0]);
    await dlg.getByRole('button', { name: 'Create' }).click();
    await expect(page.locator('.camp .char-card', { hasText: h[0] })).toBeVisible();
  }
  const ids = (await page.evaluate(() => (window as unknown as CampWindow).campHost.campaign())).members.map(m => m.id);
  for (const id of ids) await page.evaluate(m => (window as unknown as CampWindow).campHost.send({ type: 'assign', member: m, to: 0 }), id);
  await page.getByRole('option', { name: /Bandit Camp/ }).click();
  await page.getByTestId('ready-0').click();
  await page.getByTestId('start').click();
  await ready(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).playScene.artInfo()?.key ?? null), { timeout: 90_000 }).toBe('camp');
  await settle(page);
  // Mid-scenario: a door open, a hero walked through it, a monster hurt.
  let v = (await viewOf(page))!;
  const hero = v.figures.find(f => f.kind === 'hero')!;
  const door = v.board.props.find(p => p.kind === 'door' && !p.open)!;
  const mon = v.figures.find(f => f.kind === 'monster')!;
  // Edits by hand are the host's in GM mode, sent as Commit sends them.
  await page.evaluate(actions => (window as unknown as W).playSubmit({ type: 'gm-commit', actions, summary: ['reload spec'] }), [
    { type: 'door', prop: door.id }, { type: 'move', figure: hero.id, hex: door.hex }, { type: 'hp', figure: mon.id, delta: -1 }]);
  await expect.poll(async () => (await viewOf(page))!.board.rooms.filter(r => r.revealed).length).toBeGreaterThan(1);
  v = (await viewOf(page))!;
  expect(v.figures.find(f => f.id === hero.id)!.hex).toEqual(door.hex);
  expect(v.figures.find(f => f.id === mon.id)!.hp).toBe(mon.hp - 1);
  await settle(page);
  v = (await viewOf(page))!;
  const plan = (x: PlayView) => JSON.stringify({ r: x.revision, f: x.figures.map(f => [f.id, f.hex, f.hp, f.alive]), rooms: x.board.rooms.map(r => r.revealed) });
  const before = plan(v);
  const platesBefore = (await plates(page)).filter(p => !p.hidden).length;
  expect(platesBefore).toBeGreaterThan(2);
  await shot(page, '8-art-before-reload');
  await page.reload();
  await ready(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).playScene.artInfo()?.key ?? null), { timeout: 90_000 }).toBe('camp');
  await settle(page);
  expect(plan((await viewOf(page))!)).toBe(before);
  // The art shows the open door's room, and every figure has its plate again.
  await expect.poll(async () => (await plates(page)).filter(p => !p.hidden).length).toBe(platesBefore);
  await expect(page.locator('.camp')).toBeHidden();
  await shot(page, '9-art-after-reload');
  // The panel and the names work on the art board too: a click on a monster opens its panel, the pointer on it shows its name.
  const target = (await viewOf(page))!.figures.find(f => f.kind === 'monster' && f.alive)!;
  await page.evaluate(h => (window as unknown as W).playScene.lookAt(h, 16), target.hex);
  await settle(page);
  await clickHex(page, target.hex);
  await expect(page.locator('#inspect h2')).toContainText(target.label);
  await expect(page.locator('#inspect .fp-mods .deck-pips')).toBeVisible();
  const at = await screenOf(page, target.hex);
  await page.mouse.move(at.x + 2, at.y + 2);
  await expect(page.locator('.plate.named')).toHaveCount(1);
  await shot(page, '10-art-monster-panel');
  expect(errors).toEqual([]);
});
