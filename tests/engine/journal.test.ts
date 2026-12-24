import assert from 'node:assert/strict';
import { test } from 'node:test';
import { journalDetails } from '../../src/play/journal';
import { table } from './helpers';

test('journal details index action, condition, and element language with existing icons', () => {
  const details = journalDetails('Ropewright attacks, moves, gains poison, and infuses fire.', null);
  assert.deepEqual(details.icons, ['attack', 'move', 'poison', 'fire']);
  assert.deepEqual(details.flips, []);
});

test('a journal attack preserves every modifier flip and marks the chosen card', () => {
  const t = table('conditions-gallery');
  t.act({ type: 'attack', attacker: 'rope', target: 'hound-1', value: 2, mode: 'advantage' });
  const state = t.state();
  const entry = t.rules.view(t.history, 0).log.at(-1)!;
  assert.ok(state.lastDraw);
  assert.ok(entry.icons.includes('attack'));
  assert.ok(entry.icons.includes('discard'));
  assert.deepEqual(entry.flips.map(flip => flip.card), state.lastDraw.cards);
  assert.deepEqual(entry.flips.map(flip => flip.chosen), state.lastDraw.cards.map(card => card === state.lastDraw!.chosen));

  t.act({ type: 'note', text: 'The table takes note.' });
  assert.deepEqual(t.rules.view(t.history, 0).log.at(-1)!.flips, [], 'later entries do not repeat the old modifier draw');
});

test('a word inside a name is not an effect', () => {
  assert.deepEqual(journalDetails('Earth Demon turn ends. Next: P1 (99).', null).icons, []);
  assert.deepEqual(journalDetails('P1 long rests and loses Stun Shot. P1 heals 1, 8/8 HP.', null).icons, ['heal', 'discard']);
  assert.deepEqual(journalDetails('Decoy is immobilized. Earth Demon 2 is done.', null).icons, ['immobilize']);
  assert.deepEqual(journalDetails('Earth Demon consumes earth.', null).icons, ['earth']);
});
