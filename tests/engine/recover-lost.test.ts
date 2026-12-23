// Reviving Ether: "Recover all cards in your lost pile." The table returns them at the press of a button. Needs a private GH2E import.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Action, PlayState, PlayView } from '../../src/play/rules';
import { openJournal } from '../../tools/lib/lines';

const dir = process.env.GH2E_IMPORT ?? join(homedir(), '.cache/libregloom/gh2e');
const skip = existsSync(join(dir, 'manifest.json')) ? false : 'no GH2E import';
const member = { campaignId: 'tessa', classId: 'spellweaver', name: 'Tessa', level: 1, xp: 0, gold: 0, ownedCards: [], perks: [], handCards: [61, 62, 63, 64, 65, 66, 67, 68], items: [], maxHp: 6 };

/** Tessa's turn with Reviving Ether's top just played and these cards already lost. */
async function played(lost: number[], half: 'top' | 'bottom' = 'top', seat = 0) {
  const t = await openJournal(dir, { seed: 5, setup: { scenario: '1', members: [member], edition: 'gh2e', monsters: 'off', heroes: 'auto' }, commands: [] } as never);
  let h: PlayState[] = t.history;
  const act = (action: Action, seat = 0) => { h = [...h, t.rules.apply(h, { id: `t${h.length}`, revision: h.length - 1, seat, action })]; return h.at(-1)!; };
  act({ type: 'claim', hero: 'h0', seat, keep: true });
  for (const card of lost) act({ type: 'zone', hero: 'h0', card, to: 'lost', reason: 'test' });
  act({ type: 'plan', plan: { cards: [61, 68], lead: 61 }, hero: 'h0' });
  for (let guard = 0; h.at(-1)!.order[h.at(-1)!.turn]?.kind !== 'hero' && guard < 9; guard++) act({ type: 'end-turn' });
  act({ type: 'use', card: 61, half });
  return { act, hero: () => h.at(-1)!.heroes[0], choice: () => (t.rules.view(h, 0) as PlayView).hero?.choice };
}

test('every lost card returns to the hand, and Reviving Ether itself is lost when the turn ends', { skip }, async () => {
  const { act, hero, choice } = await played([62, 63, 64]);
  const c = choice(); assert.ok(c?.kind === 'manual'); assert.equal(c.recover, 3);
  const s = act({ type: 'hero', step: { kind: 'done', recover: true } });
  assert.match(s.event, /recovers 3 lost cards/);
  assert.deepEqual(hero().lost, []); assert.ok([62, 63, 64].every(x => hero().hand.includes(x)));
  act({ type: 'end-turn' });
  assert.deepEqual(hero().lost, [61]); assert.equal(new Set([...hero().hand, ...hero().discard, ...hero().lost]).size, 8, 'no card is doubled or gone');
});

test('with nothing lost there is nothing to press, and a plain Done still changes no pile, as saved games expect', { skip }, async () => {
  const none = await played([]);
  const c = none.choice(); assert.ok(c?.kind === 'manual'); assert.equal(c.recover, undefined);
  assert.throws(() => none.act({ type: 'hero', step: { kind: 'done', recover: true } }), /does not recover/);
  const old = await played([62, 63]);
  old.act({ type: 'hero', step: { kind: 'done' } });
  assert.deepEqual(old.hero().lost, [62, 63]);
});

test('another action cannot be used to recover cards', { skip }, async () => {
  const t = await played([62], 'bottom');
  assert.throws(() => t.act({ type: 'hero', step: { kind: 'done', recover: true } }));
  assert.deepEqual(t.hero().lost, [62]);
});

test('the character\'s own player presses it, wherever they sit; another player cannot', { skip }, async () => {
  const { act, hero } = await played([62, 63], 'top', 1);
  assert.throws(() => act({ type: 'hero', step: { kind: 'done', recover: true } }, 2), /not your turn/);
  act({ type: 'hero', step: { kind: 'done', recover: true } }, 1);
  assert.deepEqual(hero().lost, []);
});
