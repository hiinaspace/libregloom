// Draws an imported scenario's rooms, walls, torchlight, props and standing
// figures with Libregloom's own art. Shared by the campaign viewer and the
// play table.
import { tileLift } from './floor';
import * as T from 'three';
import { hexKey, hexToWorld, type Hex } from '../hex';
import { pick, settingOf, type Setting } from './kit';
import { Torchlight } from './torchlight';
import { gateLook, obstacleLook, trapLook, rubbleLook, chestLook, hazardLook as hazardGround } from './prop-look';

export interface BoardRoom { id: string; name: string; revealed: boolean; tiles: Hex[]; walls: Hex[] }
export interface BoardProp { id?: string; kind: string; prefab: string; hex: Hex; hexes: Hex[]; rotation: number; room: string; open?: boolean }
export interface BoardSpec { title: string; rooms: BoardRoom[]; props: BoardProp[]; starts: Hex[] }
export interface Pickable { object: T.Object3D; text: string; hex?: Hex; kind: 'tile' | 'wall' | 'prop' | 'figure'; id?: string }

export const tileGeometry = new T.CylinderGeometry(.98, .99, .16, 6);
const palettes: Record<Setting, { floor: string[]; wall: string; cap: string }> = {
  crypt: { floor: ['#6d6a64', '#7a766e', '#66645f'], wall: '#3c3934', cap: '#4b4740' },
  cave: { floor: ['#6e5f4c', '#7a6a55', '#665846'], wall: '#3a3128', cap: '#4a3f33' },
  forest: { floor: ['#5f6e45', '#6b7a4c', '#58663f'], wall: '#2f3a26', cap: '#3e4a30' },
  building: { floor: ['#7a6248', '#866c50', '#715a42'], wall: '#463c34', cap: '#574b40' },
};
const materialCache = new Map<string, T.MeshStandardMaterial>();
const stone = (color: string, roughness = .92) => {
  if (!materialCache.has(color)) materialCache.set(color, new T.MeshStandardMaterial({ color, roughness }));
  return materialCache.get(color)!;
};
const hiddenMaterial = new T.MeshStandardMaterial({ color: '#23251f' });
/** Invisible, but a click and a hover still land on it. */
const pickProxy = new T.MeshBasicMaterial({ visible: false });
const startMaterial = new T.MeshStandardMaterial({ color: '#3f8a80', emissive: '#1d5a52', emissiveIntensity: .35 });
const wallGeometry = new T.CylinderGeometry(.97, 1, 1, 6);
const capGeometry = new T.CylinderGeometry(.9, .97, .12, 6);
function mesh(geometry: T.BufferGeometry, material: T.Material, y: number) {
  const m = new T.Mesh(geometry, material);
  m.position.y = y;
  m.castShadow = m.receiveShadow = true;
  return m;
}
const hazardLook: Record<string, () => T.Object3D> = {
  water: () => mesh(new T.CylinderGeometry(.92, .92, .03, 6), new T.MeshStandardMaterial({ color: '#2a5a7a', transparent: true, opacity: .75, roughness: .1, metalness: .3 }), .02),
  coals: () => mesh(new T.CylinderGeometry(.9, .9, .04, 6), new T.MeshStandardMaterial({ color: '#4a1a0a', emissive: '#ff4a10', emissiveIntensity: .9 }), .03),
  pit: () => mesh(new T.CylinderGeometry(.85, .7, .03, 6), new T.MeshBasicMaterial({ color: '#050404' }), .02),
  thorns: () => {
    const g = new T.Group();
    const m = new T.MeshStandardMaterial({ color: '#4a5a2a' });
    for (let i = 0; i < 7; i++) { const c = mesh(new T.ConeGeometry(.07, .4, 5), m, .2); c.position.x = Math.cos(i * 2.2) * .45; c.position.z = Math.sin(i * 2.2) * .45; c.rotation.z = Math.sin(i) * .4; g.add(c); }
    return g;
  },
  plate: () => mesh(new T.CylinderGeometry(.5, .5, .05, 6), new T.MeshStandardMaterial({ color: '#9aa7b5', metalness: .6, roughness: .4 }), .03),
  prop: () => mesh(new T.BoxGeometry(.6, .5, .6), stone('#6f5a43'), .25),
};
const coinGeometry = new T.CylinderGeometry(.13, .13, .035, 18);
const gold = new T.MeshStandardMaterial({ color: '#f0c040', metalness: .85, roughness: .3, emissive: '#5a3a00', emissiveIntensity: .4 });
export const seedOf = (h: Hex) => h.q * 73856093 ^ h.r * 19349663;
const near = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const distance = (a: Hex, b: Hex) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;

/** Places a per-hex piece of a multi-hex prop inside its rotated holder. */
function local(piece: T.Object3D, hex: Hex, prop: { rotation: number }, x: number, z: number) {
  const w = hexToWorld(hex);
  piece.position.add(new T.Vector3(w.x - x, 0, w.z - z).applyAxisAngle(new T.Vector3(0, 1, 0), prop.rotation * Math.PI / 180));
  return piece;
}

/** The static part of a scenario: floor, walls, torches and props. */
export async function drawBoard(group: T.Group, torches: Torchlight, spec: BoardSpec, pickables: Pickable[], stale: () => boolean = () => false) {
  group.clear();
  torches.clear();
  const setting = settingOf(spec.title);
  const palette = palettes[setting];
  const revealedRooms = new Set(spec.rooms.filter(r => r.revealed).map(r => r.id));
  const starts = new Set(spec.starts.map(hexKey));
  const roomOf = new Map<string, string>();
  for (const room of spec.rooms) {
    for (const hex of room.tiles) {
      const key = hexKey(hex);
      if (roomOf.has(key) && revealedRooms.has(roomOf.get(key)!)) continue;
      roomOf.set(key, room.id);
      const shown = revealedRooms.has(room.id);
      const tile = new T.Mesh(tileGeometry, !shown ? hiddenMaterial : starts.has(key) ? startMaterial : stone(pick(palette.floor, seedOf(hex))));
      const { x, z } = hexToWorld(hex);
      tile.position.set(x, -.08 + (shown ? tileLift(seedOf(hex)) : 0), z);
      tile.receiveShadow = true;
      tile.name = key;
      group.add(tile);
      pickables.push({ object: tile, hex, kind: 'tile', text: `${room.name} · hex ${hex.q},${hex.r}${starts.has(key) ? ' · starting position' : ''}${shown ? '' : ' · not yet revealed'}` });
    }
  }
  // Walls: stacked stone with a little height variation, and sconces on the
  // walls that face a revealed floor.
  const walled = new Map<string, { hex: Hex; shown: boolean; height: number }>();
  for (const room of spec.rooms) {
    const shown = revealedRooms.has(room.id);
    for (const hex of room.walls ?? []) {
      const key = hexKey(hex);
      if (roomOf.has(key) || (walled.get(key)?.shown ?? false)) continue;
      const height = shown ? .75 + (Math.abs(seedOf(hex)) % 5) * .07 : .18;
      walled.set(key, { hex, shown, height });
    }
  }
  for (const { hex, shown, height } of walled.values()) {
    const { x, z } = hexToWorld(hex);
    const wall = new T.Mesh(wallGeometry, shown ? stone(palette.wall) : hiddenMaterial);
    wall.scale.y = height;
    wall.position.set(x, height / 2 - .16, z);
    wall.castShadow = wall.receiveShadow = shown;
    group.add(wall);
    if (shown) {
      const cap = new T.Mesh(capGeometry, stone(palette.cap));
      cap.position.set(x, height - .1, z);
      cap.rotation.y = (seedOf(hex) % 3) * .08;
      cap.castShadow = cap.receiveShadow = true;
      group.add(cap);
    }
    pickables.push({ object: wall, hex, kind: 'wall', text: 'Wall' });
  }
  const shownFloor = new Set([...roomOf].filter(([, r]) => revealedRooms.has(r)).map(([k]) => k));
  const sconces: { hex: Hex; toward: Hex; height: number }[] = [];
  const taken: Hex[] = [];
  for (const { hex, shown, height } of [...walled.values()].sort((a, b) => seedOf(a.hex) - seedOf(b.hex))) {
    if (!shown) continue;
    const facing = near.map(([dq, dr]) => ({ q: hex.q + dq, r: hex.r + dr })).filter(h => shownFloor.has(hexKey(h)));
    if (!facing.length || taken.some(t => distance(t, hex) < 4)) continue;
    taken.push(hex);
    sconces.push({ hex, toward: facing[0], height });
  }
  // Shadows from the sconces nearest the middle of the revealed area.
  const middle = [...shownFloor].map(k => k.split(',').map(Number)).reduce((a, [q, r]) => [a[0] + q / shownFloor.size, a[1] + r / shownFloor.size], [0, 0]);
  const byCenter = [...sconces].sort((a, b) => distance(a.hex, { q: middle[0], r: middle[1] }) - distance(b.hex, { q: middle[0], r: middle[1] }));
  for (const [i, s] of byCenter.slice(0, 16).entries()) {
    const from = hexToWorld(s.hex); const to = hexToWorld(s.toward);
    const at = new T.Vector3(from.x, s.height + .35, from.z).lerp(new T.Vector3(to.x, s.height + .35, to.z), .42);
    torches.add(at, new T.Vector3(to.x, 0, to.z), i < 5, setting === 'forest' ? .8 : 1);
  }

  await Promise.all(spec.props.map(async prop => {
    const { x, z } = hexToWorld(prop.hex);
    const holder = new T.Group();
    holder.position.set(x, 0, z);
    holder.rotation.y = -prop.rotation * Math.PI / 180;
    group.add(holder);
    pickables.push({ object: holder, hex: prop.hex, kind: 'prop', id: prop.id, text: `${prop.prefab} (${prop.kind}${prop.open ? ', open' : ''}) in ${prop.room}` });
    // A token answers the pointer on every hex it covers, loaded model or not (a flat trap or a heap of coins is a thin thing to hit).
    if (prop.kind !== 'door') {
      const height = ({ trap: .3, loot: .3, difficult: .3, chest: .75, obstacle: 1 } as Record<string, number>)[prop.kind] ?? .4;
      for (const hex of prop.hexes ?? [prop.hex]) {
        const proxy = new T.Mesh(new T.CylinderGeometry(.8, .8, height, 6), pickProxy);
        proxy.position.y = height / 2;
        holder.add(local(proxy, hex, prop, x, z));
      }
    }
    const p = prop.prefab;
    if (prop.kind === 'door') {
      const approach = spec.rooms.find(r => r.id === prop.room)?.tiles.map(hexToWorld) ?? [];
      holder.rotation.y = thresholdYaw(x, z, approach, holder.rotation.y);
      const gate = gateLook();
      // An open door lies flat in its hex.
      if (prop.open) { gate.rotation.x = -Math.PI / 2; gate.scale.multiplyScalar(.55); gate.position.y = .05; }
      holder.add(gate);
    } else if (prop.kind === 'chest') {
      holder.add(chestLook());
      if (/goal/i.test(p)) { const glow = new T.PointLight('#ffd060', 2.5, 2.5); glow.position.y = .8; holder.add(glow); }
    } else if (prop.kind === 'loot') {
      // A small heap of flat coins.
      for (let i = 0; i < 9; i++) {
        const coin = mesh(coinGeometry, gold, .03 + Math.floor(i / 4) * .045 + (i % 4) * .012);
        const a = i * 2.4; const r = i < 4 ? .2 : i < 8 ? .09 : 0;
        coin.position.x = Math.cos(a) * r; coin.position.z = Math.sin(a) * r;
        coin.rotation.set(Math.sin(i) * .25, 0, Math.cos(i * 1.7) * .25);
        holder.add(coin);
      }
    } else if (prop.kind === 'trap') holder.add(trapLook());
    else if (/pit/i.test(p)) for (const hex of prop.hexes ?? [prop.hex]) holder.add(local(hazardLook.pit(), hex, prop, x, z));
    else if (prop.kind === 'obstacle') {
      // One dressing piece per hex the obstacle covers, placed relative to the holder.
      for (const hex of prop.hexes ?? [prop.hex]) {
        const piece = obstacleLook(seedOf(hex));
        piece.rotation.y = (seedOf(hex) % 6) * Math.PI / 3;
        holder.add(local(piece, hex, prop, x, z));
      }
    } else if (prop.kind === 'difficult') holder.add(rubbleLook(seedOf(prop.hex)));
    else if (/water/i.test(p)) holder.add(hazardLook.water());
    else if (/coals/i.test(p)) holder.add(hazardLook.coals());
    else if (/thorn/i.test(p)) holder.add(hazardLook.thorns());
    else if (prop.kind === 'plate') holder.add(hazardLook.plate());
    else if (prop.kind === 'hazard') holder.add(hazardGround());
    else if (/visualeffect/i.test(p)) return;
    else holder.add(hazardLook.prop());
    if (stale()) holder.removeFromParent();
  }));
}

/** Points the camera at the board and fits the moon's shadow to it. */
export function frameBoard(group: T.Object3D, camera: T.PerspectiveCamera, target: T.Vector3, moon: T.DirectionalLight, focus?: T.Box3) {
  const box = new T.Box3().setFromObject(group);
  // `focus` (the floor already revealed) decides where the camera looks and how far back; the shadow covers the whole board.
  const look = focus && !focus.isEmpty() ? focus : box;
  const center = look.getCenter(new T.Vector3());
  const radius = Math.max(7, look.getSize(new T.Vector3()).length() / 2.1);
  target.copy(center);
  const half = box.getSize(new T.Vector3()).length() / 2 + 2;
  Object.assign(moon.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 80 });
  moon.shadow.camera.updateProjectionMatrix();
  moon.target.position.copy(center);
  moon.position.copy(center).add(new T.Vector3(-8, 16, 10));
  camera.position.copy(center).add(new T.Vector3(0, 1.9, 1.15).multiplyScalar(radius));
}

/** Turns a doorway hex about its centre in a mesh that holds its whole room: triangles (x, y, z first in every `stride` numbers) wholly
 *  inside the hex. The ground turns with what stands on it, because it is cut out under the posts; so the turn is rounded to a sixth of a
 *  circle, which lays a hex exactly on itself. The sides of the slab, below ground level, stay on the edges they close. */
export function turnHex(vertices: Float32Array, stride: number, x: number, z: number, yaw: number, spacing = Math.sqrt(3)) {
  const sixth = Math.PI / 3, turn = Math.round(yaw / sixth) * sixth;
  const cos = Math.cos(turn), sin = Math.sin(turn), edge = spacing / 2 * 1.005;
  const inside = (i: number) => {
    const dx = Math.abs(vertices[i] - x), dz = Math.abs(vertices[i + 2] - z);
    return vertices[i + 1] > -.01 && dx <= edge && dx / 2 + dz * Math.sqrt(3) / 2 <= edge;
  };
  let turned = 0;
  for (let t = 0; t + 3 * stride <= vertices.length; t += 3 * stride) {
    const at = [t, t + stride, t + 2 * stride];
    if (!at.every(inside)) continue;
    for (const i of at) {
      const dx = vertices[i] - x, dz = vertices[i + 2] - z;
      vertices[i] = x + dx * cos + dz * sin;
      vertices[i + 2] = z - dx * sin + dz * cos;
    }
    turned++;
  }
  return turned;
}
/** The threshold runs perpendicular to the approach, including two-hex approaches. */
export function thresholdYaw(x: number, z: number, tiles: {x: number; z: number}[], fallback = 0, spacing = Math.sqrt(3)) {
  let dx = 0, dz = 0;
  for (const t of tiles) {
    if (Math.abs(Math.hypot(t.x - x, t.z - z) - spacing) > .05) continue;
    dx += t.x - x;
    dz += t.z - z;
  }
  return Math.hypot(dx, dz) > .1 ? Math.atan2(dx, dz) : fallback;
}
