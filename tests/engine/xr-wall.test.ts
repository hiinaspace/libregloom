import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { ArtRoom } from '../../src/art/skin/art-room';
import { study } from '../../src/xr/study';

test('stereo cuts cover either eye without removing floors or hidden walls', () => {
  const data = study();
  const excluded = data.cells.findIndex((c) => c.kind === 'wall');
  data.cells[excluded].room = 1;
  const room = new ArtRoom(data, 'crypt');
  const seen = new Set([0]);
  room.setSeen(seen);
  const low = room.obstructions([], seen, 'low');
  assert.equal(low.size, 21);
  assert(!low.has(excluded));
  assert([...low].every((i) => data.cells[i].kind === 'wall'));
  let disagreements = 0;
  for (let x = -400; x <= 400; x += 20) {
    const left = new Vector3(x - 38, 340, 520);
    const right = new Vector3(x + 38, 340, 520);
    const a = room.obstructions([left], seen),
      b = room.obstructions([right], seen);
    if ([...a].some((i) => !b.has(i))) disagreements++;
    const both = room.obstructions([left, right], seen);
    assert.deepEqual(both, new Set([...a, ...b]));
    assert.equal(room.settle(left, seen), a.size);
    assert.equal(room.applyCuts(both, true), both.size);
    assert.equal(room.settle(left, seen, 'full'), 0);
  }
  assert(disagreements > 0);
  room.dispose();
});
