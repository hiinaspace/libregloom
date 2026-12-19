import * as T from 'three';
import type { RoomData } from '../art/skin/art-room';

// A tiny public fixture in the baked room format. No cache or importer required.
export function study(): RoomData {
  const cells: RoomData['cells'] = [],
    mesh: RoomData['mesh'] = {};
  const color = (r: number, g: number, b: number) => btoa(String.fromCharCode(r, g, b, 255));
  function bake(key: string, part: string, geo: T.BufferGeometry) {
    const raw = geo.index ? geo.toNonIndexed() : geo;
    const pos = raw.getAttribute('position'),
      uv = raw.getAttribute('uv');
    const floats = new Float32Array(pos.count * 7);
    for (let i = 0; i < pos.count; i++)
      floats.set([pos.getX(i), pos.getY(i), pos.getZ(i), uv.getX(i), uv.getY(i), 0, 0], 7 * i);
    mesh[[key, cells.length - 1, part].join(':')] = btoa(String.fromCharCode(...new Uint8Array(floats.buffer)));
    raw.dispose();
    geo.dispose();
  }
  for (let r = -3; r <= 3; r++)
    for (let q = -4; q <= 4; q++) {
      const x = (q + r / 2) * 48,
        z = r * 24 * Math.sqrt(3);
      if (Math.abs(x) > 195) continue;
      if (Math.abs(x) > 160 || Math.abs(r) === 3) {
        cells.push({ kind: 'wall', room: 0, x, z, bounds: [x - 22, z - 20, x + 22, z + 20] });
        bake('stone', 'base', new T.BoxGeometry(44, 9, 40).translate(x, 1, z));
        bake('cap', 'wall', new T.BoxGeometry(43, 60, 39).translate(x, 35, z));
      } else {
        cells.push({ kind: 'floor', room: 0, x, z });
        bake((r + q) % 2 ? 'stone' : 'slate', 'base', new T.CylinderGeometry(27, 27, 6, 6).translate(x, -3, z));
      }
    }
  return {
    cells,
    mesh,
    baked: color(127, 127, 127),
    sets: { rgb: {} },
    wad: {
      stone: color(104, 114, 106),
      slate: color(86, 101, 99),
      cap: color(125, 104, 84),
    },
  };
}
