// Hand round 5: dragging cards into the primary and secondary zones, the piles, rests that ask first, the turn view with its
// big halves, elements that ask before they are spent, and a tooltip on every card icon. The rules themselves live in
// tests/engine. Set LIBREGLOOM_HAND5=<dir> to save 1440x900 screenshots (they need the @visual tier: `--gpu intel` on the cluster).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bundledFixture, zooDeck } from '../src/content/zoo';
import type { PlayView } from '../src/play/rules';

const out = process.env.LIBREGLOOM_HAND5;
if (out) mkdirSync(out, { recursive: true });
const shot = async (page: Page, name: string) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }); };
const viewOf = (page: Page) => page.evaluate(() => (window as unknown as { playView(): PlayView | null }).playView());
const submit = (page: Page, action: unknown) => page.evaluate(a => (window as unknown as { playSubmit(a: unknown): void }).playSubmit(a), action);
const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
const open = async (page: Page, bench: string) => { await page.goto(`/play.html#bench=${bench}`); await ready(page); };

/** Drags a row with the pointer, the way a person does: a few steps, so the table sees a drag and not a click. */
async function drag(page: Page, from: Locator, to: Locator, o: { at?: 'top' | 'middle' | 'bottom'; hold?: () => Promise<void> } = {}) {
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
  const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(ax + 12, ay + 12, { steps: 3 });
  const y = o.at === 'top' ? b.y + 3 : o.at === 'bottom' ? b.y + b.height - 3 : b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y, { steps: 10 });
  if (o.hold) await o.hold();
  await page.mouse.up();
}
const hand = (page: Page) => page.locator('.card-list.hand .gcard.list');
const names = (loc: Locator) => loc.locator('.gc-title').allTextContents();

test.describe('piles', () => {
  test('discard and lost piles sit under the hand; cards move between zones only when the player rules it (or in GM mode), and the piles reorder by dragging', async ({ page }) => {
    await open(page, 'cards-three-heroes');
    await expect(page.locator('.pile.discard')).toBeVisible();
    await expect(page.locator('.pile.lost')).toBeVisible();
    const all = await names(hand(page));
    // Outside GM mode a drop on a pile does nothing.
    await drag(page, hand(page).first(), page.locator('.pile.discard'));
    expect((await viewOf(page))!.heroes[0].counts.discard).toBe(0);
    // Cards move between piles by hand only in GM mode, where the move is staged until it is committed.
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    await drag(page, hand(page).first(), page.locator('.pile.discard'));
    await expect.poll(async () => (await viewOf(page))!.heroes[0].counts.discard).toBe(1);
    await drag(page, hand(page).first(), page.locator('.pile.discard'));
    await drag(page, hand(page).first(), page.locator('.pile.lost'));
    await expect.poll(async () => (await viewOf(page))!.heroes[0].counts.lost).toBe(1);
    await expect(page.locator('.pile.discard .pile-row')).toHaveCount(2);
    await expect(page.locator('.pile.lost .pile-row .pn')).toHaveText(all[2]);
    await shot(page, '4-piles');
    // A pile reorders by dragging a row; the table does not change.
    const rev = (await viewOf(page))!.revision;
    const rows = page.locator('.pile.discard .pile-row .pn');
    const first = await rows.allTextContents();
    await drag(page, page.locator('.pile.discard .pile-row').last(), page.locator('.pile.discard .pile-row').first(), { at: 'top' });
    expect((await rows.allTextContents())).toEqual([first[1], first[0]]);
    expect((await viewOf(page))!.revision).toBe(rev);
    // Back to the hand: a card dragged from the lost pile onto the hand list.
    await drag(page, page.locator('.pile.lost .pile-row').first(), page.locator('.card-list.hand'));
    await expect.poll(async () => (await viewOf(page))!.heroes[0].counts.lost).toBe(0);
  });

  test('in GM mode the cards drag between zones without the switch, as one staged change', async ({ page }) => {
    await open(page, 'cards-three-heroes');
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.piles-note')).toContainText('GM mode');
    await expect(page.getByLabel('move cards by hand')).toHaveCount(0);
    await drag(page, hand(page).first(), page.locator('.pile.lost'));
    await expect(page.locator('#decision')).toContainText('GM changes');
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await expect.poll(async () => (await viewOf(page))!.heroes[0].counts.lost).toBe(1);
  });
});

test.describe('rests ask first', () => {
  async function twoInDiscard(page: Page) {
    // Two cards into the discard, by hand: GM mode, then one commit, then back to play.
    await page.locator('#gm-toggle').click();
    await drag(page, hand(page).first(), page.locator('.pile.discard'));
    await drag(page, hand(page).first(), page.locator('.pile.discard'));
    await page.getByRole('button', { name: 'Commit changes' }).click();
    await page.locator('#gm-toggle').click();
    await expect(page.locator('#gm-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await viewOf(page))!.heroes[0].counts.discard).toBe(2);
  }
  test('a short rest shows the card it lost at random and offers one change for 1 damage; Accept comes first', async ({ page }) => {
    await open(page, 'cards-three-heroes');
    await twoInDiscard(page);
    await expect(page.getByRole('button', { name: 'Long rest' })).toBeVisible();
    await page.getByRole('button', { name: 'Short rest' }).click();
    await page.getByRole('button', { name: 'Confirm short rest' }).click();
    await expect(page.locator('#decision')).toContainText('was lost at random');
    await expect(page.getByRole('button', { name: /^Ready/ })).toHaveCount(0);
    await expect(page.locator('#decision-notes .gcard')).toHaveCount(1);
    const v0 = (await viewOf(page))!;
    const hp0 = v0.figures.find(f => f.id === v0.heroes[0].id)!.hp;
    const lost0 = v0.heroes[0].shortRest!.lost.id;
    await shot(page, '5-short-rest');
    await page.getByRole('button', { name: /^Suffer 1 damage/ }).click();
    await expect(page.locator('#decision')).toContainText('you took 1 damage');
    await expect(page.getByRole('button', { name: /^Suffer 1 damage/ })).toHaveCount(0);
    const v1 = (await viewOf(page))!;
    expect(v1.figures.find(f => f.id === v1.heroes[0].id)!.hp).toBe(hp0 - 1);
    expect(v1.heroes[0].shortRest!.redrawn).toBe(true);
    expect(v1.heroes[0].shortRest!.lost.id).not.toBe(lost0);
    await page.getByRole('button', { name: /^Accept: lose/ }).click();
    await expect(page.locator('#decision')).toContainText('Drag two cards');
  });

  test('a long rest asks for a confirm, then the card to lose is picked in the discard pile', async ({ page }) => {
    await open(page, 'cards-three-heroes');
    await twoInDiscard(page);
    await page.getByRole('button', { name: 'Long rest' }).click();
    await expect(page.locator('#decision')).toContainText('declare a long rest');
    await expect(page.locator('#decision')).toContainText('initiative 99');
    await page.getByRole('button', { name: 'Not now' }).click();
    expect((await viewOf(page))!.heroes[0].plan).toBeNull();
    await page.getByRole('button', { name: 'Long rest' }).click();
    await shot(page, '6-long-rest-confirm');
    await page.getByRole('button', { name: 'Confirm long rest' }).click();
    await expect.poll(async () => (await viewOf(page))!.heroes[0].plan).toEqual({ rest: true });
  });

  test('on the long rest turn the card to lose is dragged to the lost pile, and confirmed', async ({ page }) => {
    await open(page, 'long-rest');
    await page.reload();
    await ready(page);
    const v = (await viewOf(page))!;
    const monk = v.heroes.find(x => x.plan && 'rest' in x.plan)!;
    expect(monk.discard.length).toBeGreaterThan(1);
    const pick = monk.discard[monk.discard.length - 1];
    const rest = page.getByRole('button', { name: 'Lose it and rest' });
    await expect(rest, 'nothing is chosen for you').toBeDisabled();
    const lost = page.locator('#tray .pile.lost');
    for (const c of [monk.discard[0], pick]) {
      const a = (await page.locator(`#tray .pile.discard [data-card="${c.id}"]`).boundingBox())!, b = (await lost.boundingBox())!;
      await page.mouse.move(a.x + 40, a.y + a.height / 2); await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 }); await page.mouse.up();
      await expect(lost.locator('.pending'), 'one card, the last one dragged').toHaveText(new RegExp(c.name));
    }
    await expect(page.locator('#decision')).toContainText(`You will lose ${pick.name}`);
    await shot(page, '7-long-rest-turn');
    await page.getByRole('button', { name: 'Lose it and rest' }).click();
    await expect.poll(async () => (await viewOf(page))!.heroes.find(x => x.id === monk.id)!.lost.map(c => c.id)).toContain(pick.id);
  });
});

test.describe('the turn view', () => {
  test('a basic action lights the other card’s bottom and its basic move; a half still lights its pair; each card shows the two basics in the band', async ({ page }) => {
    await open(page, 'committed-cards');
    await page.reload();
    await ready(page);
    const cards = page.locator('.committed-cards .gcard.full');
    await expect(cards).toHaveCount(2);
    await cards.nth(0).locator('.gc-band .gc-basic.top').hover();
    await expect(cards.nth(0).locator('.gc-basic.top')).toHaveClass(/hl-self/);
    await expect(cards.nth(1).locator('.gc-half.bottom')).toHaveClass(/hl-lit/);
    await cards.nth(1).locator('.gc-band .gc-basic.bottom').hover();
    await expect(cards.nth(1).locator('.gc-basic.bottom')).toHaveClass(/hl-self/);
    await expect(cards.nth(0).locator('.gc-half.top')).toHaveClass(/hl-lit/);
    await cards.nth(0).locator('.gc-half.top').hover({ position: { x: 30, y: 12 } });
    await expect(cards.nth(1).locator('.gc-half.bottom')).toHaveClass(/hl-lit/);
    await page.mouse.move(700, 20);
    await shot(page, '8-turn-cards');
  });

  test('the halves are big targets: a click anywhere on one plays it, and nothing on a card is clipped by its frame', async ({ page }) => {
    await open(page, 'committed-cards');
    await page.reload();
    await ready(page);
    const card = page.locator('.committed-cards .gcard.full').first();
    const frame = (await card.boundingBox())!;
    for (const sel of ['.gc-use', '.gc-basic', '.gc-badge', '.gc-marks', '.gc-title']) {
      for (const el of await card.locator(sel).all()) {
        const b = (await el.boundingBox())!;
        expect(b.x, sel).toBeGreaterThanOrEqual(frame.x - 0.5);
        expect(b.x + b.width, sel).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
        expect(b.y, sel).toBeGreaterThanOrEqual(frame.y - 0.5);
        expect(b.y + b.height, sel).toBeLessThanOrEqual(frame.y + frame.height + 0.5);
      }
    }
    const half = card.locator('.gc-half.top');
    const hb = (await half.boundingBox())!;
    expect(hb.height).toBeGreaterThan(70);
    await half.click({ position: { x: hb.width / 2, y: 20 } });
    await expect(card.locator('.gc-half.top .gc-use')).toHaveText('played');
  });
});

test.describe('equipped items', () => {
  test('the items a character brought stand in a column to the left of the cards; a ready one is used with a click', async ({ page }) => {
    // The table fixtures carry no items, so the column is built by the same code and set where the table puts it.
    await open(page, 'committed-cards');
    await page.reload();
    await ready(page);
    await page.evaluate(async () => {
      const { itemColumn } = await import('/src/play/hand.ts');
      const item = (index: number, name: string, slot: string, state: string) => ({ index, id: `i${index}`, name, slot, usage: 'Spent', state, used: 0, uses: 0, rows: ['Heal 2.'] });
      const col = itemColumn({ items: [item(0, 'Leather Helm', 'Head', 'ready'), item(1, 'Iron Mail', 'Body', 'spent'), item(2, 'Boots of Speed', 'Legs', 'ready'), item(3, 'Long Sword', 'One Hand', 'consumed'), item(4, 'Minor Healing Potion', 'Small Item', 'ready')] } as never, true, i => { (window as unknown as { used: number[] }).used = [...((window as unknown as { used?: number[] }).used ?? []), i]; });
      document.querySelector('.turn-cards')!.prepend(col!);
    });
    const col = page.locator('.item-slots');
    await expect(col.locator('.item-slot')).toHaveCount(5);
    const c = (await col.boundingBox())!, first = (await page.locator('.committed-cards .gcard').first().boundingBox())!;
    expect(c.x + c.width).toBeLessThanOrEqual(first.x);
    await expect(col.locator('.item-slot.spent')).toBeDisabled();
    await col.locator('.item-slot').nth(2).click();
    expect(await page.evaluate(() => (window as unknown as { used: number[] }).used)).toEqual([2]);
    await shot(page, '12-turn-items');
  });
});

test.describe('tooltips on every card icon', () => {
  /** A card with every mark a half can carry, built by the same code that draws the table's cards. */
  async function mark(page: Page) {
    await page.evaluate(async () => {
      const { cardEl } = await import('/src/play/card-view.ts');
      const half = (rows: string[], extra: object) => ({ rows, ...extra });
      const card = { id: 99, name: 'Marks', initiative: 77, top: half(['Attack 2, range 3, poison. Consume fire: +1 attack.', 'Infuse ice.'], { xp: 2, lost: true }), bottom: half(['Move 3, jump. Shield 1.', 'Persistent'], { xp: 1, active: 'Persistent' }) };
      const box = document.createElement('div');
      box.id = 'probe';
      box.style.cssText = 'position:fixed;left:520px;top:120px;z-index:50;display:flex;gap:12px;';
      const full = cardEl(card as never, { size: 'full', basic: () => ({ state: 'ready' as const }), half: () => ({ state: 'ready' as const }) });
      full.style.setProperty('--cw', '236px');
      const list = cardEl(card as never, { size: 'list' });
      list.style.width = '250px';
      box.append(full, list);
      document.body.append(box);
    });
  }
  test('the lost mark and the experience pips show a tooltip on the hand row and on the enlarged card, and every icon has one', async ({ page }) => {
    await open(page, 'cards-three-heroes');
    const tip = page.locator('#gloss-tip');
    // On a real row: the lost mark at the right of the row.
    const row = hand(page).filter({ hasText: 'Rope Bridge' });
    await row.locator('.gc-tail .gc-mark.burn').hover();
    await expect(tip.locator('.gt-name')).toHaveText('Loss');
    // The enlarged card follows the pointer onto it, and its marks answer.
    await row.hover();
    const peek = page.locator('#card-peek');
    await expect(peek.locator('.gcard.full')).toBeVisible();
    await peek.locator('.gc-mark.burn').hover();
    await expect(tip.locator('.gt-name')).toHaveText('Loss');
    await expect(peek).toBeVisible();
    await peek.locator('.gc-badge').hover();
    await expect(tip.locator('.gt-name')).toHaveText('Initiative');
    await shot(page, '9-peek-tooltip');
    await page.mouse.move(900, 400);
    // A card with every mark: the pips, the loss, the persistent mark, the consume, the infusion, the conditions.
    await mark(page);
    const probe = page.locator('#probe');
    for (const [where, name] of [['.gcard.full .gc-half.top .gc-pips', 'Experience'], ['.gcard.full .gc-half.top .gc-mark.burn', 'Loss'], ['.gcard.full .gc-half.bottom .gc-mark.persist', 'Persistent'], ['.gcard.full .gc-half.bottom .gc-pips', 'Experience'],
      ['.gcard.list .gc-strip .gc-pips', 'Experience'], ['.gcard.list .gc-strip .gc-mark.burn', 'Loss'], ['.gcard.full .gc-part.consume', 'Consume'], ['.gcard.full .gc-part.infuse', 'Infuse'], ['.gcard.full .gc-part[data-tip="poison"]', 'Poison'], ['.gcard.full .gc-part[data-tip="jump"]', 'Jump']]) {
      await probe.locator(where).first().hover();
      await expect(tip.locator('.gt-name'), where).toHaveText(name);
    }
    await shot(page, '9b-marks-tooltip');
    const bare = await page.evaluate(() => Array.from(document.querySelectorAll('#probe .icon[data-icon], #tray .gcard .icon[data-icon]')).filter(i => !i.closest('[data-tip]')).map(i => i.getAttribute('data-icon')));
    expect(bare).toEqual([]);
  });

  test('on the turn, the basic strips, the badge and the marks have tooltips too', async ({ page }) => {
    await open(page, 'committed-cards');
    await page.reload();
    await ready(page);
    const tip = page.locator('#gloss-tip');
    await page.locator('.committed-cards .gc-basic.top').first().hover();
    await expect(tip.locator('.gt-name')).toHaveText('Basic action');
    await page.locator('.committed-cards .gc-badge').first().hover();
    await expect(tip.locator('.gt-name')).toHaveText('Initiative');
    const bare = await page.evaluate(() => Array.from(document.querySelectorAll('#tray .gcard .icon[data-icon]')).filter(i => !i.closest('[data-tip]')).map(i => i.getAttribute('data-icon')));
    expect(bare).toEqual([]);
  });
});

test.describe('elements', () => {
  /** Both heroes choose (the rope leads with Quench), then turns pass until it is the rope's. */
  const quench = async (page: Page) => {
    await page.goto('/play.html?fixture=zoo/hero-elements&host=1&monsterDelay=0');
    await ready(page);
    const fixture = bundledFixture('zoo/hero-elements')!;
    const cardOf = (key: string) => [...zooDeck, ...(fixture.cards ?? [])].filter((c, i, all) => all.findIndex(x => x.id === c.id) === i).findIndex(c => c.id === key) + 1;
    for (const hero of fixture.figures.filter(f => f.kind === 'hero')) {
      const keys = hero.id === 'rope' ? ['hero-quench', 'hero-kindle'] : fixture.hands![hero.id]!.hand!.slice(0, 2);
      const cards = keys.map(cardOf) as [number, number];
      await submit(page, { type: 'plan', plan: { cards, lead: cards[0] }, hero: hero.id });
    }
    for (let guard = 0; guard < 8; guard++) {
      const v = (await viewOf(page))!;
      if (v.current?.kind === 'hero' && v.current.id === 'rope') return;
      await submit(page, { type: 'end-turn' });
      await page.waitForFunction(n => (window as unknown as { playView(): PlayView }).playView().revision > n, v.revision);
    }
  };
  test('there is no consume checkbox; after the half is chosen the box asks whether to consume, and declining keeps the element', async ({ page }) => {
    await quench(page);
    await expect(page.getByText('consume elements')).toHaveCount(0);
    await page.getByRole('button', { name: 'Use top of Quench' }).click();
    await expect(page.locator('#decision')).toContainText('Consume fire');
    await expect(page.locator('#decision')).toContainText('Optional');
    await shot(page, '10-consume-ask');
    await page.getByRole('button', { name: 'Do not consume' }).click();
    await expect(page.locator('#decision')).toContainText('Attack');
    expect((await viewOf(page))!.elements.fire).toBe(2);
    await expect(page.getByRole('button', { name: 'Do not consume' })).toHaveCount(0);
    // It can still be taken (the option stays in the bar) and then the element is spent.
    await page.getByRole('button', { name: 'Consume fire', exact: false }).first().click();
    await expect.poll(async () => (await viewOf(page))!.elements.fire).toBe(0);
  });
  test('answering yes spends the element and improves the attack', async ({ page }) => {
    await quench(page);
    await page.getByRole('button', { name: 'Use top of Quench' }).click();
    await page.getByRole('button', { name: 'Consume fire' }).first().click();
    await expect.poll(async () => (await viewOf(page))!.elements.fire).toBe(0);
    await expect(page.locator('#decision')).toContainText('Attack 4');
  });
  test('the element rail draws the official icons', async ({ page }) => {
    await open(page, 'committed-cards');
    await page.reload();
    await ready(page);
    await expect(page.locator('#elements .element.fire .icon.official')).toBeVisible();
    await expect(page.locator('#elements .element .icon.official')).toHaveCount(6);
    await shot(page, '11-elements');
  });
});

test.describe('elements, resolved by hand', () => {
  test('a table that plays halves by hand asks before the half is played, and the answer decides whether the fire is spent', async ({ page }) => {
    for (const consume of [true, false]) {
      await page.goto('/play.html?fixture=zoo/hero-elements-hand&host=1&monsterDelay=0');
      await ready(page);
      const fixture = bundledFixture('zoo/hero-elements-hand')!;
      const cardOf = (key: string) => [...zooDeck, ...(fixture.cards ?? [])].filter((c, i, all) => all.findIndex(x => x.id === c.id) === i).findIndex(c => c.id === key) + 1;
      for (const hero of fixture.figures.filter(f => f.kind === 'hero')) {
        const keys = hero.id === 'rope' ? ['hero-quench', 'hero-kindle'] : fixture.hands![hero.id]!.hand!.slice(0, 2);
        const cards = keys.map(cardOf) as [number, number];
        await submit(page, { type: 'plan', plan: { cards, lead: cards[0] }, hero: hero.id });
      }
      for (let guard = 0; guard < 8; guard++) {
        const v = (await viewOf(page))!;
        if (v.current?.kind === 'hero' && v.current.id === 'rope') break;
        await submit(page, { type: 'end-turn' });
        await page.waitForFunction(n => (window as unknown as { playView(): PlayView }).playView().revision > n, v.revision);
      }
      expect((await viewOf(page))!.heroMode).toBeNull();
      await page.getByRole('button', { name: 'Use top of Quench' }).click();
      await expect(page.locator('#decision')).toContainText('Consume fire for the top of Quench?');
      expect((await viewOf(page))!.heroes.find(x => x.id === 'rope')!.used).toHaveLength(0);
      await expect(page.getByText('consume elements')).toHaveCount(0);
      await page.getByRole('button', { name: consume ? 'Consume fire' : 'Play without consuming' }).click();
      await expect.poll(async () => (await viewOf(page))!.heroes.find(x => x.id === 'rope')!.used.length).toBe(1);
      expect((await viewOf(page))!.elements.fire).toBe(consume ? 0 : 2);
    }
  });
});

// The same surfaces with the board drawn (software WebGL), for a person to look at: LIBREGLOOM_HAND5=<dir> and `--gpu intel` on the cluster.
test.describe('surfaces with the board @visual', () => {
  test.skip(!out, 'set LIBREGLOOM_HAND5 to save the screenshots');
  test('selection, piles, the turn and the long rest', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, 'cards-three-heroes');
    await page.waitForTimeout(1500);
    await drag(page, hand(page).nth(2), page.locator('.pick-zone.primary'));
    await drag(page, hand(page).nth(0), page.locator('.pick-zone.secondary'));
    await page.locator('#gm-toggle').click();
    await drag(page, hand(page).nth(0), page.locator('.pile.discard'));
    await drag(page, hand(page).nth(0), page.locator('.pile.lost'));
    await page.mouse.move(900, 300);
    await shot(page, '20-select-picked-piles');
    await open(page, 'committed-cards');
    await page.reload();
    await ready(page);
    await page.waitForTimeout(1500);
    await shot(page, '21-turn-board');
    await page.getByRole('button', { name: 'Use top of Vault' }).click();
    await page.mouse.move(900, 300);
    await shot(page, '22-turn-played');
    await open(page, 'long-rest');
    await page.reload();
    await ready(page);
    await page.waitForTimeout(1200);
    await shot(page, '23-long-rest-board');
  });
});
