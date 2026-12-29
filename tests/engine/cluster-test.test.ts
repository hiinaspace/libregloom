// What tools/cluster-test asks the cluster for, with a stand-in for cc-job that records it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

function submitted(...args: string[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'lg-ccjob-'));
  try {
    const fake = join(dir, 'cc-job'), log = join(dir, 'args');
    writeFileSync(fake, `#!/bin/sh\n[ "$1" = run ] || exit 0\nprintf '%s\\n' "$@" > '${log}'\necho job\n`);
    chmodSync(fake, 0o755);
    const run = spawnSync('tools/cluster-test', ['--private', dir, ...args], { env: { ...process.env, CC_JOB: fake }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    return readFileSync(log, 'utf8').split('\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test('a shard asks for 5 CPUs unless told otherwise: a node has only about 6 to give, and a shard asking for 8 waits for ever (#32)', () => {
  assert.equal(after(submitted(), '--cpu'), '5');
  assert.equal(after(submitted('--cpu', '6'), '--cpu'), '6');
});
