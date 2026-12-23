// Two people in two separate browsers play Gloomhaven Second Edition scenarios 1 and 2 to the end, from the camp and back:
// they meet over an online room, make characters, shop, choose cards, move, attack, answer defensive items and rest, with
// nothing but the controls on the page. No GM mode, no commands sent from the test. The moves come from a line found
// beforehand (tools/find-line.ts), which is the same table played by the rules without a browser, so after every action
// the test can compare the two. Needs the private GH2E import and a line for each table: TWO_PLAYERS_LINES names their
// folder. Without a line the test writes the table there as <key>.journal.json, for find-line to solve, and fails.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';
import type { Hex } from '../src/hex';
import type { PlayView } from '../src/play/rules';
import { lineKey, openJournal, type SavedLine } from '../tools/lib/lines';
import { pickTwo, viewOf } from './play-helpers';

const LINES = process.env.TWO_PLAYERS_LINES ?? join(homedir(), '.cache/libregloom/lines');
const IMPORT = join(homedir(), '.cache/libregloom/gh2e');
const shots = process.env.TWO_PLAYERS_SHOTS;
/** Every table of the test is dealt from this seed, so a line stays good. */
const SEED = Number(process.env.TWO_PLAYERS_SEED ?? 2);

type W = {
  campHost: { room(): string | null; campaign(): { members: { id: string; name: string; equipped: string[] }[]; scenarios: Record<string, string> } };
  playScene: { pickAt(x: number, y: number): { figure?: string; hex?: Hex } | null; screenOf(h: Hex): { x: number; y: number }; hexUnder(x: number, y: number): Hex | null; moving(): boolean; lookAt(h: Hex, d: number): void };
};
const key = (h: Hex) => `${h.q},${h.r}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Event { id: string; kind: number; created_at: number; tags: string[][] }
interface Filter { kinds?: number[]; since?: number; '#x'?: string[] }
/** The relay that introduces the two browsers to each other; the game itself runs over WebRTC between them. */
function testRelay() {
  const history = new Map<string, Event>(); const sockets = new Map<WebSocketRoute, Map<string, Filter>>();
  const deliver = (socket: WebSocketRoute, id: string, f: Filter, e: Event) => {
    if (f.kinds && !f.kinds.includes(e.kind)) return;
    if (f.since && e.created_at < f.since) return;
    if (f['#x'] && !e.tags.some(([k, v]) => k === 'x' && f['#x']!.includes(v))) return;
    socket.send(JSON.stringify(['EVENT', id, e]));
  };
  return (context: BrowserContext) => context.routeWebSocket('ws://127.0.0.1:4189/', socket => {
    const mine = new Map<string, Filter>(); sockets.set(socket, mine);
    socket.onClose(() => { sockets.delete(socket); });
    socket.onMessage(msg => {
      const [action, arg, filter] = JSON.parse(String(msg));
      if (action === 'REQ') { mine.set(arg, filter); for (const e of history.values()) deliver(socket, arg, filter, e); socket.send(JSON.stringify(['EOSE', arg])); }
      else if (action === 'CLOSE') mine.delete(arg);
      else if (action === 'EVENT') {
        socket.send(JSON.stringify(['OK', arg.id, true, '']));
        if (history.has(arg.id)) return;
        history.set(arg.id, arg);
        for (const [client, filters] of sockets) for (const [id, wanted] of filters) deliver(client, id, wanted, arg);
      }
    });
  });
}

/** What the run could not do the plain way, for the report at the end. */
const notes: string[] = [];
const counts: Record<string, number> = {};
const did = (what: string) => { counts[what] = (counts[what] ?? 0) + 1; };

/** A point on the screen where a click reaches the figure or hex, with nothing over it; null when a panel or another figure is in the way. */
const pointFor = (page: Page, hex: Hex, figure?: string) => page.evaluate(([h, id]) => {
  const s = (window as unknown as W).playScene; const at = s.screenOf(h as Hex);
  const tries = [[0, 0], [0, -14], [0, -28], [0, -42], [0, -56], [-12, -10], [12, -10], [0, 10], [-16, 4], [16, 4], [-22, 0], [22, 0], [0, 18]];
  for (const [dx, dy] of tries) {
    const x = at.x + dx, y = at.y + dy;
    if (document.elementFromPoint(x, y)?.tagName !== 'CANVAS') continue;
    const hit = s.pickAt(x, y);
    if (id ? hit?.figure === id : (() => { const u = s.hexUnder(x, y); return u?.q === (h as Hex).q && u.r === (h as Hex).r && !hit?.figure; })()) return { x, y };
  }
  return null;
}, [hex, figure ?? null] as const);
const still = (page: Page) => page.waitForFunction(() => document.querySelector<HTMLElement>('#stage')?.dataset.ready === 'ready' && !(window as unknown as W).playScene.moving());

async function reach(page: Page, hex: Hex, figure?: string) {
  await still(page);
  let at = await pointFor(page, hex, figure);
  if (!at) {
    // What a person does next: turn the camera or look from above.
    did('looked again: something was in the way');
    await page.getByRole('button', { name: /^(Top view|Table view)/ }).first().click(); await still(page);
    at = await pointFor(page, hex, figure);
  }
  if (!at) { did('moved the camera to reach a hex'); await page.evaluate(h => (window as unknown as W).playScene.lookAt(h, 14), hex); await still(page); at = await pointFor(page, hex, figure); }
  expect(at, `${figure ?? 'hex'} at ${key(hex)} can be clicked`).not.toBeNull();
  return at!;
}
const clickAt = async (page: Page, hex: Hex, figure?: string) => { const p = await reach(page, hex, figure); await page.mouse.click(p.x, p.y); };
const decision = (page: Page) => page.locator('#decision');
const press = (page: Page, name: string | RegExp) => decision(page).getByRole('button', { name, exact: typeof name === 'string' }).click({ timeout: 15_000 });

/** The table both browsers must show after an action. */
const facts = (v: { figures: { id: string; hex: Hex; hp: number; alive?: boolean; conditions: string[] }[] }) =>
  v.figures.filter(f => f.alive !== false).map(f => `${f.id} ${key(f.hex)} ${f.hp} ${[...f.conditions].sort().join('+')}`).sort();

async function playScenario(host: Page, pages: Page[], scenario: string) {
  await expect(host.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
  await expect(pages[1].locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 60_000 });
  const journal = await host.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('libregloom-play:')).map(([, v]) => JSON.parse(v)).at(-1));
  expect(journal.setup.scenario).toBe(scenario);
  const table = await openJournal(IMPORT, journal);
  const id = lineKey(journal); const file = join(LINES, `${id}.json`);
  if (!existsSync(file)) { mkdirSync(LINES, { recursive: true }); writeFileSync(join(LINES, `${id}.journal.json`), JSON.stringify(journal)); }
  expect(existsSync(file), `a line for this table: npx tsx tools/find-line.ts ${id}`).toBe(true);
  const line = JSON.parse(readFileSync(file, 'utf8')) as SavedLine;
  const history = [...table.history]; const start = history.length;
  const seatOf = (hero: string) => { const s = history[start - 1].heroes.find(h => h.id === hero)!.seat; expect(s, `${hero} has a player`).not.toBeNull(); return s!; };
  const accepted = new Set<string>();
  const revision = async (p: Page) => (await viewOf(p))?.revision ?? -1;

  for (const [i, played] of line.played.entries()) {
    const s = history.at(-1)!; const a = played.action;
    history.push(table.rules.apply(history, { id: `s${i}`, revision: history.length - 1, seat: 0, action: a }));
    const after = history.at(-1)!;
    if (played.by === 'engine') continue; // the host's page runs the monsters by itself
    const page = played.by === 'host' ? host : pages[seatOf(played.by)];
    const at = start + i - 1;
    await test.step(`${scenario} round ${s.round} #${i} ${played.by}: ${JSON.stringify(a).slice(0, 140)}`, async () => {
      for (const p of pages) await expect.poll(() => revision(p), { timeout: 30_000, message: 'the table reaches this point by itself' }).toBe(at);
      const v = (await viewOf(page))!;
      expect(facts(v), 'the page shows the same table as the rules').toEqual(facts({ figures: s.figures.filter(f => f.kind !== 'monster' || v.figures.some(x => x.id === f.id)) }));
      const hero = v.heroes.find(h => h.id === played.by);
      if (s.phase === 'select' && hero) {
        const tab = page.locator('.hero-tabs').getByRole('tab', { name: new RegExp(escape(hero.name)) });
        if (await tab.count() && !(await tab.getAttribute('class'))!.includes(' on')) { await tab.click(); did('switched character'); }
        const accept = decision(page).getByRole('button', { name: /^Accept: lose/ });
        if (hero.shortRest && !accepted.has(`${hero.id}${s.round}`)) { await accept.click(); accepted.add(`${hero.id}${s.round}`); }
      }
      if (a.type === 'plan' && a.plan && 'cards' in a.plan) {
        const face = (c: number) => hero!.hand!.find(x => x.id === c)!.name;
        const lead = a.plan.lead, second = a.plan.cards.find(c => c !== lead)!;
        await pickTwo(page, face(lead), face(second)); await press(page, /^Ready/); did('chose two cards');
      } else if (a.type === 'plan') { await press(page, 'Long rest'); await press(page, 'Confirm long rest'); did('declared a long rest'); }
      else if (a.type === 'short-rest') { await press(page, 'Short rest'); await press(page, 'Confirm short rest'); did('took a short rest'); }
      else if (a.type === 'long-rest' && a.lose === undefined) { await press(page, 'Rest'); did('took a long rest with nothing left to lose'); }
      else if (a.type === 'long-rest') { await decision(page).getByLabel('Card to lose').selectOption(String(a.lose)); await press(page, 'Lose it and rest'); did('took a long rest'); }
      else if (a.type === 'use') {
        const card = a.card === 'basic' ? null : (hero!.plan as { cards: { id: number; name: string }[] }).cards.find(c => c.id === a.card)!;
        await page.getByRole('button', { name: new RegExp(`^Use ${a.half} of ${escape(card!.name)}`) }).click(); did('played half a card');
      } else if (a.type === 'end-turn') { await press(page, played.by === 'host' ? /^End .* turn$/ : 'End turn'); did(played.by === 'host' ? 'ended a monster turn by hand' : 'ended a turn'); }
      else if (a.type === 'defend') {
        if (v.pendingDefence!.damage !== undefined) {
          for (const id of a.lose ?? []) { const c = [...(hero!.hand ?? []), ...hero!.discard].find(x => x.id === id)!; await decision(page).getByRole('button', { name: `${c.initiative} ${c.name}`, exact: true }).click(); }
          await press(page, a.lose?.length === 2 ? 'Lose 2 cards' : a.lose?.length ? 'Lose card' : /^Suffer \d+ damage$/);
          did(a.lose?.length ? 'lost cards instead of suffering damage' : 'suffered damage');
        } else if (a.items?.length) { await press(page, new RegExp(`^Use ${escape(v.pendingDefence!.items.find(x => x.index === a.items![0])!.name)}`)); did('used a defensive item'); }
        else { await press(page, 'Skip defensive item'); did('skipped a defensive item'); }
      } else if (a.type === 'monster' && a.step.kind === 'pick') {
        const step = a.step as { value: string }; const o = v.monsters.turn!.pending!.options.find(x => x.value === step.value)!;
        await decision(page).locator(`[data-option="${step.value}"]`).click(); void o; await page.getByTestId('confirm-tie').click(); did('settled a monster tie');
      } else if (a.type === 'hero') await heroStep(page, v, a.step as never);
      else throw Error(`no control for ${a.type}`);
      await expect.poll(() => revision(page), { timeout: 15_000, message: 'the action is taken' }).toBeGreaterThan(at);
      void after;
    });
    if (shots && (i === 40 || i === 120 || i === 220)) for (const [n, p] of pages.entries()) await p.screenshot({ path: `${shots}/s${scenario}-step${i}-seat${n}.png` });
  }
  const end = history.at(-1)!;
  for (const p of pages) await expect.poll(async () => (await viewOf(p))?.result, { timeout: 30_000 }).toBe(end.result);
  if (shots) for (const [n, p] of pages.entries()) await p.screenshot({ path: `${shots}/s${scenario}-end-seat${n}.png` });
  return { ...end, expected: line.result };
}

type Step = { kind: string; recover?: true; hex?: Hex; route?: Hex[]; targets?: string[]; anchor?: Hex; orient?: number; hexes?: Hex[] };
async function heroStep(page: Page, v: PlayView, step: Step) {
  const hv = v.hero!, c = hv.choice;
  // An element that could be spent is asked about first.
  const no = decision(page).getByRole('button', { name: 'Do not consume' });
  if (await no.isVisible()) { await no.click(); did('declined to consume an element'); }
  const figure = (id: string) => v.figures.find(f => f.id === id)!;
  if (step.kind === 'skip') { await press(page, 'Skip this action'); did('skipped an action'); return; }
  if (step.kind === 'done' && step.recover) { await press(page, /^Recover \d+ lost cards?$/); did('recovered lost cards'); return; }
  if (step.kind === 'done') { await press(page, /^(Done|Stop here)$/); did('finished an action by hand'); return; }
  if (step.kind === 'move' && step.route && step.route.length > 1) {
    // Drag the figure along the path, hex by hex.
    let from = await reach(page, step.route[0], hv.figure);
    const path = () => page.evaluate(route => route.map(h => {
      const s = (window as unknown as W).playScene, p = s.screenOf(h), u = document.elementFromPoint(p.x, p.y)?.tagName === 'CANVAS' ? s.hexUnder(p.x, p.y) : null;
      return { ...p, open: u?.q === h.q && u.r === h.r };
    }), step.route!);
    let points = await path();
    if (points.slice(1).some(p => !p.open)) { // part of the way is behind a panel: bring it into view first, as a person would
      did('moved the camera to see the whole path'); await page.evaluate(h => (window as unknown as W).playScene.lookAt(h, 16), step.route[Math.floor(step.route.length / 2)]); await still(page);
      from = await reach(page, step.route[0], hv.figure); points = await path();
    }
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    let last = from;
    for (const p of points.slice(1)) { await page.mouse.move((last.x + p.x) / 2, (last.y + p.y) / 2, { steps: 3 }); await page.mouse.move(p.x, p.y, { steps: 3 }); last = p; }
    await page.mouse.up();
    const confirm = decision(page).getByRole('button', { name: 'Confirm move' });
    if (!(await confirm.isVisible()) || !(await confirm.isEnabled())) { did('a drag did not take: clicked the hex instead'); notes.push(`drag ${step.route.map(key).join(' ')} at revision ${v.revision}`); await clickAt(page, step.hex!); }
    await confirm.click(); did('moved by dragging'); return;
  }
  if (step.kind === 'move' || step.kind === 'force') {
    await clickAt(page, step.hex!);
    const confirm = decision(page).getByRole('button', { name: step.kind === 'move' ? 'Confirm move' : /^Confirm (push|pull)$/ });
    if (!(await confirm.waitFor({ timeout: 2_000 }).then(() => true, () => false))) {
      // A person whose click did nothing clicks once more. It is counted and listed; a control that is really dead still fails.
      did('a destination click did not take: clicked again'); notes.push(`${step.kind} to ${key(step.hex!)} at revision ${v.revision}`);
      await clickAt(page, step.hex!);
    }
    await confirm.click({ timeout: 15_000 }); did(step.kind === 'move' ? 'teleported' : 'pushed or pulled'); return;
  }
  if (step.kind === 'attack' && c?.kind === 'attack') {
    if (c.area) {
      const a = c.area.anchors.find(x => key(x.hex) === key(step.anchor!))!;
      if (!c.area.melee) await clickAt(page, a.hex, v.figures.find(f => f.alive && key(f.hex) === key(a.hex))?.id);
      for (let n = 0; n < a.orients.indexOf(step.orient!); n++) await press(page, 'Rotate the area');
      await press(page, /^Attack \d+ enem/); did('attacked an area'); return;
    }
    if (!c.every) for (const id of step.targets!) await clickAt(page, figure(id).hex, id);
    await press(page, /^Attack \d+$/); did('attacked'); return;
  }
  if (step.kind === 'targets' && c?.kind === 'targets') {
    if (c.count !== 'all') for (const id of step.targets!) await clickAt(page, figure(id).hex, id);
    await press(page, 'Confirm'); did('chose targets'); return;
  }
  if (step.kind === 'summon') { await clickAt(page, step.hex!); did('placed a summon'); return; }
  if (step.kind === 'hexes') { for (const h of step.hexes!) await clickAt(page, h); await press(page, /^Confirm (create|destroy|designate)/); did('chose hexes'); return; }
  throw Error(`no control for the step ${step.kind}`);
}

test('two players in two browsers finish scenario 1, return to camp and finish scenario 2', async ({ browser }) => {
  test.setTimeout(Number(process.env.TWO_PLAYERS_TIMEOUT ?? 20 * 60_000));
  test.skip(!existsSync(join(IMPORT, 'scenarios/1.json')), 'no private GH2E import');
  const relay = testRelay(); const contexts = await Promise.all([0, 1].map(() => browser.newContext()));
  const errors: string[] = [];
  try {
    await Promise.all(contexts.map(relay));
    await contexts[0].addInitScript(seed => {
      const real = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = ((a: Uint32Array) => { if (a instanceof Uint32Array && a.length === 1) { a[0] = seed; return a; } return real(a); }) as typeof crypto.getRandomValues;
    }, SEED);
    const [host, guest] = await Promise.all(contexts.map(c => c.newPage())); const pages = [host, guest];
    for (const [n, p] of pages.entries()) p.on('pageerror', e => errors.push(`${n ? 'guest' : 'host'}: ${e.message}`));

    // The host pitches an online camp, and the guest comes in by the room link.
    await host.goto('/camp.html?edition=gh2e&new&monsterDelay=0');
    await host.getByLabel('Your name').fill('Hiral'); await host.getByLabel('Online').check();
    await host.getByRole('button', { name: 'Pitch camp' }).click();
    await expect(host.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
    const room = () => host.evaluate(() => { try { return (window as unknown as W).campHost.room(); } catch { return null; } });
    await expect.poll(room, { timeout: 30_000 }).not.toBeNull();
    await guest.goto((await room())!);
    await guest.getByLabel('Your name').fill('Vessa'); await guest.getByRole('button', { name: 'Join' }).click();
    await expect(guest.locator('.camp .player-area.mine')).toContainText('Vessa', { timeout: 45_000 });

    // Each makes their characters, takes them, buys armor and puts it on.
    const people = [{ page: host, name: 'Brin', cls: 'Bruiser', buy: 'gh2e-3' }, { page: host, name: 'Tessa', cls: 'Spellweaver', buy: 'gh2e-3' }, { page: guest, name: 'Pike', cls: 'Silent Knife', buy: 'gh2e-4' }];
    for (const h of people) {
      const { page } = h;
      await page.getByTestId('new-character').click();
      const dlg = page.locator('dialog.new-char[open]');
      await dlg.getByLabel('Class').selectOption({ label: h.cls }); await dlg.getByLabel('Name').fill(h.name); await dlg.getByRole('button', { name: 'Create' }).click();
      const card = page.locator('.camp .char-card', { hasText: h.name }); await expect(card).toBeVisible();
      if (!(await page.locator('.camp .player-area.mine .char-card', { hasText: h.name }).count())) { await card.getByRole('button', { name: /Options for/ }).click(); await page.getByRole('menuitem', { name: 'Play this character' }).click(); }
      await expect(page.locator('.camp .player-area.mine .char-card', { hasText: h.name })).toBeVisible();
      await page.getByTestId('open-shop').click();
      const shop = page.locator('dialog[open]').filter({ has: page.getByTestId('shop-stock') });
      await shop.getByRole('tab', { name: new RegExp(`^${h.name}`) }).click();
      await shop.getByTestId(`buy-${h.buy}`).click(); await expect(shop.getByTestId('shop-status')).toContainText(`${h.name} bought`);
      await page.getByTestId('shop-open-character').click();
      const modal = page.locator('dialog.char-modal[open]');
      await modal.locator(`.inv-tile[data-item="${h.buy}"]`).click(); await expect(modal.locator(`.inv-tile[data-item="${h.buy}"]`)).toHaveClass(/worn/);
      await modal.getByTestId('modal-close').click();
      did('bought and put on an item');
    }
    if (shots) for (const [n, p] of pages.entries()) await p.screenshot({ path: `${shots}/camp-seat${n}.png` });

    const results: string[] = [];
    for (const [id, title] of [['1', /Bandit Camp/], ['2', /Ruinous Crypt/]] as const) {
      await host.getByRole('listbox').getByRole('option', { name: title }).click();
      await guest.getByTestId('ready-1').click(); await host.getByTestId('ready-0').click();
      await expect(host.getByTestId('start-note')).toHaveText('Everyone is ready.'); await host.getByTestId('start').click();
      const end = await playScenario(host, pages, id);
      results.push(`scenario ${id}: ${end.result} in round ${end.round}`); console.log(results.at(-1), JSON.stringify(counts));
      expect(end.result, 'the page ends the way the game found offline did').toBe(end.expected);
      for (const p of pages) await p.evaluate(() => { (window as unknown as { oldPage?: boolean }).oldPage = true; });
      await host.getByTestId('return-to-camp').click();
      for (const p of pages) await expect(p.getByTestId('camp')).toBeVisible({ timeout: 30_000 });
      // Half a second after the return each page loads itself again. A Start pressed before that is lost with the old page (both stay in
      // camp, everyone still ready), which only a script is quick enough to do.
      for (const p of pages) await p.waitForFunction(() => !(window as unknown as { oldPage?: boolean }).oldPage && document.querySelector('[data-testid=camp]'), null, { timeout: 30_000 });
      await expect(host.getByTestId('camp-result')).toContainText(end.result === 'won' ? 'won' : 'lost');
      if (shots) for (const [n, p] of pages.entries()) await p.screenshot({ path: `${shots}/camp-after-${id}-seat${n}.png` });
    }
    expect(errors).toEqual([]);
    expect(notes, 'every drag drew the path it was dragged along').toEqual([]);
    expect(counts['ended a monster turn by hand'] ?? 0).toBe(0);
  } finally {
    console.log('two players did:', JSON.stringify(counts, null, 1), notes.join('\n'));
    await Promise.all(contexts.map(c => c.close()));
  }
});
