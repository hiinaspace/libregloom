// The two whole-game specs set the suite's wall time, so they are left out unless asked for (#31). Lists tests; runs no browser.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

function listed(env: Record<string, string>, ...args: string[]): string {
  const run = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--list', ...args], { env: { ...process.env, LIBREGLOOM_SLOW: '', ...env }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return run.stdout;
}
const whole = /play-barrow\.spec|play-tumor-rounds\.spec/g;

test('the whole-game specs run only when asked for', () => {
  const usual = listed({});
  assert.match(usual, /play-tumor-setup\.spec/);
  assert.equal(usual.match(whole), null);
  assert.deepEqual([...new Set(listed({ LIBREGLOOM_SLOW: '1' }).match(whole))].sort(), ['play-barrow.spec', 'play-tumor-rounds.spec']);
});
