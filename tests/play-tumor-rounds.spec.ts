import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { besideOf, key, ready, chooseCards, clickHex, dragFigure, commitGm, gm, monsterTurn, openTable, playRound, settled, shots, step, viewOf } from './play-helpers';

// Plays imported scenarios at a three-seat table in three tabs. Needs a private import of an owned Gloomhaven Digital install; skips without one.
const cache = process.env.LIBREGLOOM_DIGITAL_CACHE ?? join(homedir(), '.cache/libregloom/digital');
test.skip(!existsSync(join(cache, 'manifest.json')), 'no private Digital import on this machine');

test('Hidden Tumor plays two rounds with a door reveal, a conditioned attack and an undo @slow', async ({ page, context }) => {
  test.setTimeout(240_000);
  const seats = await openTable(context, page, 'Scenario_JOTL_008_HiddenTumor');
  let v = await chooseCards(seats, 'tumor-select-seat3');
  expect(v.order.length).toBeGreaterThanOrEqual(5);
  if (shots) await seats[1].page.screenshot({ path: `${shots}/tumor-round1-guest.png` });
  // Play until a character's turn, attacking with poison as part of it.
  let poisoned = false;
  let undone = false;
  let opened = false;
  while (v.round === 1) {
    const c = v.current!;
    if (c.kind === 'monster') { await monsterTurn(seats[1], false); v = await settled(seats); continue; }
    const s = seats[v.heroes.find(h => h.id === c.id)!.seat!];
    const me = v.heroes.find(h => h.id === c.id)!;
    const [a, b] = (me.plan as { cards: { name: string }[] }).cards;
    await step(s.page, s.page.getByRole('button', { name: `Use top of ${a.name}` }));
    await step(s.page, s.page.getByRole('button', { name: `Use bottom of ${b.name}` }));
    await expect(s.page.locator('#decision')).toContainText('Both halves played');
    if (!poisoned) {
      const hero = v.figures.find(f => f.id === me.id)!;
      const zealot = v.figures.filter(f => f.classId === 'ZealotID').sort((x, y) => x.standee - y.standee)[0];
      const spot = besideOf(v, zealot.hex, hero.hex);
      if (spot) { await gm(s.page); await dragFigure(s.page, hero.hex, spot); await expect.poll(async () => key((await viewOf(s.page))!.figures.find(f => f.id === me.id)!.hex)).toBe(key(spot)); await commitGm(s.page); await ready(s.page); }
      await clickHex(s.page, zealot.hex);
      await s.page.getByLabel('Add poison').check();
      await s.page.getByRole('button', { name: `Attack ${zealot.label}` }).click();
      await expect(s.page.locator('#decision .d-detail')).toContainText(`attacks ${zealot.label}`);
      const after = (await settled(seats)).figures.find(f => f.id === zealot.id);
      const draw = (await viewOf(page))!.lastDraw!;
      if (after && !/\bnull\b/.test(draw.chosen)) expect(after.conditions).toContain('poison');
      poisoned = true;
      if (shots) await s.page.screenshot({ path: `${shots}/tumor-attack.png` });
      // The table decides the attack was a mistake: seat 3 proposes undoing it, the host accepts.
      const guest = seats[2].page;
      await guest.getByRole('button', { name: 'Ask to undo last' }).click();
      await expect(page.locator('#decision')).toContainText('proposes going back');
      await page.getByRole('button', { name: 'Accept and restore' }).click();
      v = await settled(seats);
      expect(v.lastDraw).toBeNull();
      expect(v.figures.find(f => f.id === zealot.id)!.hp).toBe(zealot.hp);
      expect(v.log.some(e => !e.active)).toBe(true);
      await expect(page.locator('#game-log .undone')).not.toHaveCount(0);
      undone = true;
    } else if (!opened) {
      // Walk onto the door: Room 2 and the Blood Tumor appear.
      const door = v.board.props.find(p => p.kind === 'door')!;
      await gm(s.page);
      await dragFigure(s.page, v.figures.find(f => f.id === (c as { id: string }).id)!.hex, door.hex);
      await commitGm(s.page);
      await expect(page.locator('#monsters')).toContainText('10 monsters on the board');
      await expect(page.locator('#monsters')).toContainText('Blood Tumor');
      opened = true;
      v = await settled(seats);
      if (shots) await page.screenshot({ path: `${shots}/tumor-door.png` });
    }
    await s.page.getByRole('button', { name: 'End turn' }).click();
    v = await settled(seats);
  }
  expect(poisoned && undone).toBe(true);
  // Round 2: if the door is still shut, someone opens it now.
  if (!opened) {
    v = await chooseCards(seats);
    const c = v.order.find(e => e.kind === 'hero')!;
    while (v.current!.kind !== 'hero') { await monsterTurn(seats[1], false); v = await settled(seats); }
    const s = seats[v.heroes.find(h => h.id === (v.current as { id: string }).id)!.seat!];
    void c;
    await gm(s.page);
    await dragFigure(s.page, v.figures.find(f => f.id === (v.current as { id: string }).id)!.hex, v.board.props.find(p => p.kind === 'door')!.hex);
    await commitGm(s.page);
    await expect(page.locator('#monsters')).toContainText('10 monsters on the board');
    opened = true;
    v = await settled(seats);
  }
  v = await playRound(seats, { monstersAttack: true });
  expect(v.round).toBeGreaterThanOrEqual(3);
  expect(opened).toBe(true);
  if (shots) await page.screenshot({ path: `${shots}/tumor-round3-host.png` });
});
