// Ported from the retired Salt Vault table specs: hex picking math and the
// authored content pack's validation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hexToWorld, room, worldToHex } from '../../src/hex';
import { parsePack, saltVault } from '../../src/content/pack';

test('tile centers and interior offsets round-trip across the room', () => {
  for (const hex of room) {
    const { x, z } = hexToWorld(hex);
    for (const dx of [-.5, 0, .5]) for (const dz of [-.4, 0, .4]) assert.deepEqual(worldToHex(x + dx, z + dz), hex);
  }
});

test('content validation preserves card order and rejects unknown schemas and duplicate IDs', () => {
  assert.deepEqual(parsePack(structuredClone(saltVault)), saltVault);
  assert.throws(() => parsePack({ ...saltVault, schema: 2 }), /Unsupported content pack/);
  assert.throws(() => parsePack({ ...saltVault, cards: [saltVault.cards[0], saltVault.cards[0]] }), /duplicate card/);
  assert.throws(() => parsePack({ ...saltVault, room: { ...saltVault.room, tiles: [saltVault.room.tiles[0]] } }), /five distinct starting positions/);
});
