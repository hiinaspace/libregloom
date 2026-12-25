import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { Box3, Vector3 } from 'three';
import { chestLook } from '../../src/art/prop-look';
import { thresholdYaw, turnHex } from '../../src/art/scenario-board';
import { token } from '../../src/art/skin/tokens';
import { zipSync } from 'fflate';
import { instance, modelFor, packLook, readPack, portrait, type Pack } from '../../src/art/skin/figures';

test('door spans the approach and ignores distant tiles', () => {
  assert.equal(thresholdYaw(10, 0, [{ x: 58, z: 0 }, { x: 10, z: 120 }], 0, 48), Math.PI / 2);
  assert.equal(thresholdYaw(0, 0, [{ x: 0, z: -48 }, { x: 0, z: 48 }], .7, 48), .7);
});
test('small chest, optional class model and three separate rat miniatures', () => {
  const size = new Box3().setFromObject(chestLook()).getSize(new Vector3());
  assert.ok(size.x < .8 && size.z < .6 && size.y > .3 && size.y < .5);
  assert.equal(modelFor('mindthief', 'hero'), 'Mindthief');
  const swarm = token('mindthief:rat-swarm', 'summon');
  assert.equal(swarm.children.length, 3);
  assert.ok(swarm.children.every(rat => rat.children.length >= 9));
});


test('standee ZIP keeps editions and summons separate and drops invalid images', async () => {
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const pack = await readPack(zipSync({
    'gloomhaven 2e/living bones.png': png, 'frosthaven/living bones.png': png,
    'frosthaven/summons/living bones.png': png, 'gloomhaven 2e/wildfury.png': png,
    'frosthaven/crossover classes/bruiser.png': png, 'gloomhaven 2e/bad.png': new Uint8Array(1),
    '../unrelated.png': png,
  }));
  assert.equal(pack.cards?.size, 5);
  assert.equal(pack.problems.length, 1);
  const gh = portrait(pack, 'living-bones', 'monster');
  assert.ok(gh);
  assert.notEqual(gh, portrait(pack, 'living-bones', 'monster', 'fh'));
  assert.notEqual(gh, portrait(pack, 'hero:living-bones', 'summon'));
  assert.ok(portrait(pack, 'two-mini', 'hero'));
  assert.ok(portrait(pack, 'bruiser', 'hero'));
  assert.equal(portrait(pack, 'unknown', 'hero'), undefined);
  assert.equal(modelFor('mindthief:rat-swarm', 'summon'), 'Rat-Swarm');
  for (const id of ['demolitionist', 'red-guard', 'voidwarden', 'hatchet']) assert.equal(modelFor(id, 'hero')?.toLowerCase(), id);
});

test('a doorway\'s posts turn to stand on either side of the way through; its ground turns with them; its sides and other hexes stay', () => {
  // GH2E scenario 1's last door: the room it is entered from lies west and south-west.
  const door = { x: 408, z: -249.4 }, side = [{ x: 384, z: -207.8 }, { x: 360, z: -249.4 }];
  const tri = (x: number, y: number, z: number) => [x, y, z, 0, 0, x + 1, y, z, 0, 0, x, y + 2, z, 0, 0];
  const side1 = [door.x - 24, 0, door.z - 10, 0, 0, door.x - 24, 0, door.z + 10, 0, 0, door.x - 24, -14, door.z, 0, 0];
  const v = new Float32Array([...tri(door.x - 22, 4, door.z), ...tri(door.x + 22, 4, door.z), ...side1, ...tri(door.x + 48, 4, door.z)]);
  const before = v.slice();
  assert.equal(turnHex(v, 5, door.x, door.z, thresholdYaw(door.x, door.z, side, 0, 48), 48), 2);
  const post = (i: number) => [v[i * 15] - door.x, v[i * 15 + 2] - door.z];
  const way = [side[0].x + side[1].x - 2 * door.x, side[0].z + side[1].z - 2 * door.z];
  for (const i of [0, 1]) {
    const [x, z] = post(i);
    assert.ok(Math.abs(Math.hypot(x, z) - 22) < .01, 'as far from the centre as before');
    assert.ok(Math.abs(x * way[0] + z * way[1]) / Math.hypot(...way) / 22 < .01, 'square to the way through');
  }
  assert.ok(post(0)[0] * post(1)[0] + post(0)[1] * post(1)[1] < 0, 'on opposite sides');
  assert.deepEqual(v.slice(30), before.slice(30));
});

test('a decoy is a ghost of the Tinkerer unless the pack brings its own model', () => {
  const skin = new T.MeshStandardMaterial(), body = new T.Group();
  body.add(new T.Mesh(new T.BoxGeometry(), skin));
  const pack = (...names: string[]) => ({ models: new Map(names.map(n => [n, body])) }) as unknown as Pack;
  assert.deepEqual(packLook(pack('Tinkerer'), 'tinkerer:decoy', 'summon'), { name: 'Tinkerer', spectral: true });
  assert.deepEqual(packLook(pack('Tinkerer', 'Decoy'), 'tinkerer:decoy', 'summon'), { name: 'Decoy', spectral: false });
  assert.deepEqual(packLook(pack('Tinkerer'), 'tinkerer', 'hero'), { name: 'Tinkerer', spectral: false });
  assert.equal(packLook(pack('Tinkerer'), 'mindthief:rat-swarm', 'summon'), null);
  assert.equal(packLook(null, 'tinkerer:decoy', 'summon'), null);
  const ghost = instance(body, true).children[0] as T.Mesh, solid = instance(body).children[0] as T.Mesh;
  assert.ok((ghost.material as T.Material).transparent && ghost.children.length === 1, 'see-through, with a depth pass');
  assert.equal(solid.material, skin, 'the Tinkerer keeps the solid skin');
  assert.equal(solid.children.length, 0);
});

test('a monster with a flat standee stands as its model only when the pack has one', () => {
  const pack = (...names: string[]) => ({ models: new Map(names.map(n => [n, new T.Group()])), problems: [] }) as Pack;
  for (const [id, name] of [['dark-ritual-cultist', 'Ritual-Cultist'], ['night-demon', 'Night-Demon'], ['the-earth-demon', 'Earth-Demon'], ['frost-demon', 'Frost-Demon']]) {
    assert.deepEqual(packLook(pack(name), id, 'monster'), { name, spectral: false }, id);
    assert.equal(packLook(pack('Bandit-Guard'), id, 'monster'), null, `${id} keeps its standee`);
  }
  assert.equal(modelFor('flame-demon', 'monster'), null);
});
