// The batch CLI runs a fixture plus a command script and prints JSON.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

test('npm run sim: fixture plus command script, JSON summary and log', () => {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'tools/sim.ts', 'push-into-trap', 'tests/engine/scripts/push-into-trap.json', '--json', '--seed', '5'], { encoding: 'utf8' });
  const s = JSON.parse(out);
  assert.equal(s.error, null);
  assert.equal(s.log.length, 4);
  assert.match(s.log[1], /pushed 2 hexes.*Trap sprung/);
  assert.match(s.log[2], /^2: GM: Ember Scribe HP 7 → 2\/8/);
  assert.equal(s.figures.find((f: { id: string }) => f.id === 'scribe').hp, 2);
  assert.equal(s.journal.commands.length, 3);
});
