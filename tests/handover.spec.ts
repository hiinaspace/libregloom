// A player drops out in the middle of a scenario (#6): the host hands their character to somebody else and the decision waiting on it goes along. Needs a private GH2E import.
import { expect, test, type Page } from '@playwright/test';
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
const send = (page: Page, action: object) => page.evaluate(a => (window as unknown as { playSubmit(a: object): void }).playSubmit(a), action);
const drawer = async (page: Page) => { if (!await page.locator('#seats').isVisible()) await page.locator('[data-drawer="table-panel"]').click(); };

test('a guest leaves with a damage choice open: another guest gets the character and answers; the first comes back and gets it again', async ({ page: host, context }) => {
  test.setTimeout(90_000);
  const rules = await importRules(IMPORT);
  const { state } = recruitParty(rules, newCampaignKind('gh2e')!, [{ name: 'Brin', classId: 'bruiser' }, { name: 'Tamsin', classId: 'tinkerer' }]);
  const ids = state.members.map(m => m.id);
  const journal = importedJournal({ scenario: '1', members: ids, assign: { [ids[0]]: 0 } }, seatMembers(state, rules, ids).map(m => ({ ...m, maxHp: 10 })), 'gh2e', 5);
  const code = tableCode();
  await host.goto('/zoo.html');
  await host.evaluate(([k, j]) => localStorage.setItem(k as string, JSON.stringify(j)), [playKey(code.split('.')[0]), journal] as const);
  await host.goto(`/play.html?edition=gh2e#host=${code}`); await ready(host);
  const room = await roomLink(host);
  const ann = await newWindow(context); const annLink = await joinRoom(ann, room, 'Ann');
  const bo = await newWindow(context); await joinRoom(bo, room, 'Bo');
  await drawer(host); await host.getByTestId('give-to-h1').selectOption(String((await viewOf(ann))!.seat));
  await expect.poll(async () => (await viewOf(ann))!.controls).toEqual(['h1']);

  const foe = (await viewOf(host))!.figures.find(f => f.kind === 'monster')!;
  await send(host, { type: 'attack', attacker: foe.id, target: 'h1', value: 4, force: ['+0'] });
  await expect(ann.locator('#decision')).toContainText('hits for 4 damage (10 HP → 6)');
  await expect(bo.locator('#decision').getByRole('button', { name: 'Suffer 4 damage' }), 'the others cannot answer for her').toHaveCount(0);

  await ann.close();
  await drawer(host);
  await expect(host.locator('.person.is-away')).toContainText('Ann', { timeout: 20_000 });
  expect((await viewOf(host))!.pendingDefence?.target, 'her character stays hers, and so does the choice').toBe('h1');
  if (process.env.HANDOVER_SHOT) await host.screenshot({ path: join(process.env.HANDOVER_SHOT, 'host-away.png') });
  const boSeat = (await viewOf(bo))!.seat;
  await host.getByTestId('give-to-h1').selectOption(String(boSeat));

  await expect.poll(async () => (await viewOf(bo))!.controls).toEqual(['h1']);
  await expect(bo.locator('#decision')).toContainText('hits for 4 damage (10 HP → 6)');
  if (process.env.HANDOVER_SHOT) await bo.screenshot({ path: join(process.env.HANDOVER_SHOT, 'bo-asked.png') });
  await bo.locator('#decision').getByRole('button', { name: 'Suffer 4 damage' }).click();
  await expect.poll(async () => (await viewOf(host))!.pendingDefence ?? null).toBeNull();
  expect((await viewOf(bo))!.figures.find(f => f.id === 'h1')!.hp).toBe(6);

  const back = await newWindow(context); await back.goto(annLink); await ready(back);
  expect((await viewOf(back))!.controls, 'the character is not taken back by itself').toEqual([]);
  await host.getByTestId('give-to-h1').selectOption(String((await viewOf(back))!.seat));
  await expect.poll(async () => (await viewOf(back))!.controls).toEqual(['h1']);
  await expect.poll(async () => (await viewOf(bo))!.controls).toEqual([]);
});
