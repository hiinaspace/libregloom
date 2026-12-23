// A compiled art room (cells, baked-light meshes, textures) as three.js objects, ported from the approved room studies.
// Everything here is in the art's own units; the caller puts `group` on the table with the mapping's placement. The
// parts of each cell are kept apart so the table can show a room at a time, lower the walls in front of the camera,
// slide a door, and hide a piece (a trap, a chest, a tree) without hiding the floor under it.
import * as T from 'three';
import { chestLook } from '../prop-look';
import { thresholdYaw, turnHex } from '../scenario-board';
import type { ArtCell } from './mapping';

export interface RoomData {
  cells: ArtCell[];
  mesh: Record<string, string>;
  baked: string;
  wad: Record<string, string>;
  sets: Record<string, Record<string, string>>;
}
export type RoomLook = 'forest' | 'crypt';
/** Whether the compiled data has the shape the loader reads. */
export function isRoomData(d: unknown): d is RoomData {
  const r = d as RoomData | null;
  return Boolean(r && Array.isArray(r.cells) && r.cells.length && typeof r.baked === 'string' && r.mesh && typeof r.mesh === 'object' && r.wad && r.sets?.rgb
    && r.cells.every(c => typeof c.kind === 'string' && Number.isInteger(c.room) && Number.isFinite(c.x) && Number.isFinite(c.z)));
}

const bytes = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function texture(s: string, light = false) {
  const data = bytes(s);
  const n = Math.sqrt(data.length / 4);
  const t = new T.DataTexture(data, n, n);
  if (light) t.minFilter = t.magFilter = T.LinearFilter;
  else {
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = T.NearestMipmapLinearFilter;
  }
  t.needsUpdate = true;
  return t;
}

const lamps = ['lamp', 'vein', 'skylight', 'corona', 'crescent', 'stars', 'dusk'];
/** Parts of a cell that are the thing standing on it (removable), not the floor. */
const PIECE_PARTS = new Set(['prop', 'object', 'gravel']);
const PIECE_KINDS = new Set(['trap', 'jaw', 'chest', 'coins', 'altar', 'rubble']);
function part(group: T.Object3D, geometry: T.BufferGeometry, material: T.Material | T.Material[], x: number, y: number, z: number) {
  const item = new T.Mesh(geometry, material);
  item.position.set(x, y, z);
  group.add(item);
  return item;
}

// ---- foliage ------------------------------------------------------------------

let leaves: T.CanvasTexture | undefined;
function leafMap() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  let seed = 25;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 260; i++) {
    const a = rand() * Math.PI * 2, r = rand() ** 0.65 * 29;
    const x = 32 + r * Math.cos(a), y = 32 + r * Math.sin(a);
    const shade = 35 + rand() * 50 + (64 - y) * 0.75;
    ctx.fillStyle = `hsl(0,0%,${shade * 0.68}%)`;
    ctx.beginPath();
    ctx.ellipse(x, y, 2 + rand() * 4, 1 + rand() * 2, a, 0, 7);
    ctx.fill();
  }
  const map = new T.CanvasTexture(canvas);
  map.magFilter = T.NearestFilter;
  return map;
}
/** Small clusters of cutout leaves: a tree's root flare, a bush, a crown. Returns whether the cell had any. */
function grove(c: ArtCell, base: T.Object3D, upper: T.Object3D, piece: T.Object3D) {
  let seed = 1 + Math.floor(Math.abs(c.z * 23 + c.x * 71));
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const crownHeight = (c.crown as number | undefined) ?? 0;
  const crown = !!crownHeight;
  const pos: number[] = [], uv: number[] = [], rgb: number[] = [];
  // Each tree has its own green, from olive to blue-green, so a row of them does not read as one mass.
  const own = rand() * .085;
  function spray(x: number, y: number, z: number, r: number, n: number, bush: boolean) {
    for (let i = 0; i < n; i++) {
      const a = i * 2.4, u = Math.cos(a), v = Math.sin(a), d = r * rand() * 0.77;
      const px = x + u * d, py = y + r * (1 - d / r) * (0.2 + rand() * 0.65), pz = z + v * d;
      const w = r * (0.43 + rand() * 0.27), h = w * (0.48 + rand() * 0.5);
      const tone = new T.Color().setHSL((bush ? 0.245 : 0.2) + own + rand() * 0.05, 0.4 + rand() * 0.24, 0.29 + rand() * 0.22 + ((py - y) / r) * 0.12);
      const pitch = rand() * 1.15;
      for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [1, 1], [-1, 1], [-1, -1]]) {
        const s = h * dv * Math.cos(pitch);
        pos.push(px + du * w * v - s * u, py + dv * h * Math.sin(pitch), pz - du * w * u - s * v);
        uv.push((du + 1) / 2, (dv + 1) / 2);
        const f = (dv < 0 ? 0.2 : 0.54) * (crown ? 1 : 0.72);
        rgb.push(tone.r * f, tone.g * f, tone.b * f);
      }
    }
  }
  if (crown) {
    const r = crownHeight > 56 ? 24 : 16;
    for (let i = 0; i < 4; i++) {
      const a = i * 2.1 + (seed % 5);
      spray(c.x + (i ? Math.cos(a) * r * 0.67 : 0), crownHeight + (i ? -6 : 7), c.z + (i ? Math.sin(a) * r * 0.67 : 0), r * (i ? 0.74 : 1), 21, false);
    }
  } else if (c.kind === 'tree') {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      spray(c.x + 14 * Math.cos(a), 3, c.z + 14 * Math.sin(a), 6 + rand() * 4, 8, true);
    }
  } else if (c.kind === 'bush') spray(c.x, 7, c.z, 17, 34, true);
  else if (Array.isArray(c.meadow)) {
    for (const [x, z] of c.meadow as [number, number][]) {
      for (let j = 0; j < 10; j++) spray(x + rand() * 39 - 19, 3, z + rand() * 37 - 18, 5 + rand() * 11, 7, j % 2 === 1);
    }
  } else return false;
  const geo = new T.BufferGeometry();
  for (const [name, data, size] of [['position', pos, 3], ['uv', uv, 2], ['color', rgb, 3]] as const) geo.setAttribute(name, new T.Float32BufferAttribute(data, size));
  leaves ??= leafMap();
  const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ map: leaves, side: T.DoubleSide, alphaTest: 0.39, vertexColors: true }));
  const fade = mesh.material.clone();
  fade.transparent = true; fade.opacity = 0.19; fade.depthWrite = false;
  mesh.userData = { solid: mesh.material, fade };
  (crown ? upper : c.kind === 'tree' || c.kind === 'bush' ? piece : base).add(mesh);
  return true;
}

function mist(c: ArtCell, gate: T.Object3D, disposables: { dispose(): void }[]) {
  const group = new T.Group();
  gate.add(group);
  const mat = new T.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    transparent: true, depthWrite: false, side: T.DoubleSide,
    vertexShader: 'varying vec2 p; void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform float time; varying vec2 p; void main(){
      float f=length(p)+.09*sin(7.*p.x+4.*p.y+time)+.06*cos(11.*p.y-6.*p.x-time*.6);
      gl_FragColor=vec4(.6,.71,.8,.2*(1.-smoothstep(.09,.95,f)));}`,
  });
  const plane = new T.PlaneGeometry(44, 34);
  disposables.push(mat, plane);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  for (let i = 0; i < 8; i++) {
    const m = new T.Mesh(plane, mat);
    m.position.set(c.x + 11 * Math.sin(i * 2), 13 + i * 2, c.z + 7 * Math.cos(i * 3));
    m.onBeforeRender = () => {
      mat.uniforms.time.value = motion.matches ? 0 : performance.now() * .0015;
    };
    m.rotation.y = i * 2.4; m.rotation.x = -0.55;
    group.add(m);
  }
  return (t: number) => { group.visible = t < 1; group.scale.y = 1 - t; };
}

/** The forest's bakes lean orange; these bring the grass back to green and the dirt to brown. */
const FOREST_TINT: Record<string, [number, number, number]> = { grass: [.74, .96, 1.05], moss: [.8, 1, 1.15], floor: [.95, .98, 1.06], lamp: [1.12, .72, .3] };
let ember: T.CanvasTexture | undefined;
function emberMap() {
  if (ember) return ember;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!, g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#ffffff'); g.addColorStop(.25, '#ffffff80'); g.addColorStop(1, '#ffffff00');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return ember = new T.CanvasTexture(canvas);
}

// ---- the room -----------------------------------------------------------------

export interface Gate { index: number; group: T.Group; from: number; to: number; open: (t: number) => void }
interface CellParts { base: T.Group; upper: T.Group; piece: T.Group; left?: T.Group; right?: T.Group }

export class ArtRoom {
  readonly group = new T.Group();
  readonly cells: ArtCell[];
  readonly gates: Gate[] = [];
  /** The pieces a cell has (a trap, a chest, a tree), by cell index: hide one to take it off the table. */
  readonly pieces = new Map<number, T.Group>();
  readonly floorTile: T.Texture | undefined;
  /** world-to-study matrix for the sliding leaves; keep it in step with the group's matrixWorld. */
  readonly studyFromWorld = { value: new T.Matrix4() };
  /** The fixed frame around each doorway, by cell index. */
  private readonly frames = new Map<number, { box: T.Box3; meshes: T.Mesh[] }>();
  private readonly parts: CellParts[] = [];
  private readonly heights: number[];
  private readonly grids: { edge: T.LineLoop; reveal: number }[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private readonly faded = new Map<T.Material, T.Material>();

  constructor(data: RoomData, private readonly look: RoomLook) {
    const cells = this.cells = data.cells;
    this.heights = cells.map(c => ((c.crown as number | undefined) ? (c.crown as number) + 30 : 0));
    const baked = texture(data.baked, true);
    this.disposables.push(baked);
    const maps: Record<string, Record<string, T.DataTexture>> = {};
    for (const [set, images] of Object.entries({ ...data.sets, wad: data.wad })) {
      maps[set] = {};
      for (const [key, d] of Object.entries(images)) { maps[set][key] = texture(d); this.disposables.push(maps[set][key]); }
    }
    this.floorTile = (maps.rgb.floor ?? maps.wad.floor);
    const forest = look === 'forest', crypt = look === 'crypt';
    const glow = new T.MeshBasicMaterial({ color: 0xffcf72 });
    const iron = new T.MeshBasicMaterial({ color: 0x292631 });
    this.disposables.push(glow, iron);
    // ---- the cells' own parts: grid edge, door gates, leaves, halo
    for (const [i, c] of cells.entries()) {
      const base = new T.Group(), upper = new T.Group(), piece = new T.Group();
      base.add(upper, piece);
      this.group.add(base);
      this.parts.push({ base, upper, piece });
      if (PIECE_KINDS.has(c.kind) || c.kind === 'tree' || c.kind === 'bush') this.pieces.set(i, piece);
      grove(c, base, upper, piece);
      if (c.kind === 'chest') {
        const chest = chestLook();
        chest.scale.setScalar(29);
        chest.position.set(c.x, .4, c.z);
        piece.add(chest);
        chest.traverse(child => { if (child instanceof T.Mesh) this.disposables.push(child.geometry); });
      }
      if (forest && Array.isArray(c.landmark) && (c.style === 'wagon' || (!c.style && c.room === 0))) {
        const canvas = document.createElement('canvas');
        canvas.width = 512; canvas.height = 128;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#512f1c'; ctx.fillRect(0,0,512,128);
        ctx.strokeStyle = '#bf9052'; ctx.lineWidth = 6; ctx.strokeRect(6,6,500,116);
        ctx.fillStyle = '#ffe3a3'; ctx.font = 'bold 49px Georgia'; ctx.textAlign = 'center';
        ctx.fillText("FORMERLY CHUCK'S",256,81,474);
        const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace;
        const sign = new T.Mesh(new T.BoxGeometry(54,13.5,1.5), new T.MeshBasicMaterial({ map }));
        sign.name = 'wagon-sign';
        sign.position.set(c.landmark[0], 30, c.landmark[1] + 16);
        sign.rotation.set(-.62,0,-.09);
        base.add(sign); this.disposables.push(map, sign.material, sign.geometry);
      }
      if (c.kind === 'altar') {
        // An additive halo behind the opaque shard; depth testing keeps its silhouette dark.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        const ctx = canvas.getContext('2d')!;
        const g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
        g.addColorStop(0, '#f69aff'); g.addColorStop(0.25, '#a725efb0'); g.addColorStop(1, '#640abb00');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 96, 96);
        const halo = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(canvas), opacity: 0.64, depthWrite: false, blending: T.AdditiveBlending }));
        halo.position.set(c.x, 33, c.z);
        halo.scale.set(49, 69, 1);
        piece.add(halo);
      }
      if (c.bounds) continue;
      const ring: T.Vector3[] = [];
      for (let j = 0; j < 6; j++) {
        const a = (j * Math.PI) / 3;
        ring.push(new T.Vector3(c.x + (Math.sin(a) * 48) / Math.sqrt(3), 1.15, c.z + (Math.cos(a) * 48) / Math.sqrt(3)));
      }
      const edge = new T.LineLoop(new T.BufferGeometry().setFromPoints(ring), new T.LineBasicMaterial({
        color: c.kind === 'rough' || c.kind === 'rubble' ? 0xffc45b : ['jaw', 'trap'].includes(c.kind) ? 0xff5939 : c.north != null ? 0xffe3a0 : 0x171416,
        transparent: c.north != null, opacity: c.north != null && c.kind !== 'jaw' ? 0.3 : 1,
      }));
      this.grids.push({ edge, reveal: c.to ?? c.room + Number(c.kind === 'door') });
      base.add(edge);
      if (c.kind === 'rough' || c.kind === 'rubble') {
        for (let j = 0; j < 6; j++) {
          const a = ((j + 0.5) * Math.PI) / 3;
          const reach = c.kind === 'rubble' ? 23 : 22;
          const bar = part(piece, new T.BoxGeometry(c.kind === 'rubble' ? 6 : 9, 0.8, 1.65), glow, c.x + reach * Math.sin(a), 1.5, c.z + reach * Math.cos(a));
          bar.rotation.y = a;
        }
      }
      if (c.kind === 'door') {
        const gate = new T.Group();
        const left = new T.Group(), right = new T.Group();
        Object.assign(this.parts[i], { left, right });
        gate.add(left, right);
        const [a, b] = (c.axis as [number, number] | undefined) ?? (c.across ? [1, 0] : [0, 1]);
        let open = (t: number) => {
          for (const [leaf, sign] of [[left, -1], [right, 1]] as const) {
            leaf.visible = t < 1;
            leaf.position.set(a * 16 * t * sign, 0, -b * 16 * t * sign);
          }
        };
        if (c.mist) open = mist(c, gate, this.disposables);
        base.add(gate);
        this.gates.push({ index: i, group: gate, from: c.room, to: c.to ?? c.room + 1, open });
      }
    }
    // ---- the baked meshes
    const uniforms: Record<string, Record<string, { value: unknown }>> = {};
    const materials: Record<string, T.ShaderMaterial> = {};
    for (const [id, d] of Object.entries(data.mesh)) {
      const [key, index, section] = id.split(':');
      const cell = cells[Number(index)];
      if (!cell || (cell.kind === 'chest' && PIECE_PARTS.has(section))) continue;
      const geo = new T.BufferGeometry();
      const vertices = new Float32Array(bytes(d).buffer);
      // Woodland posts are baked on the X axis, in one mesh with the rest of their room (its id names the room's first hex, not the
      // door's). Turn each doorway's hex about its centre, so the pair stands on either side of the way through.
      if (section === 'land') for (const door of cells) {
        if (!door.mist || door.kind !== 'door' || door.room !== cell.room) continue;
        turnHex(vertices, 7, door.x, door.z, thresholdYaw(door.x, door.z, cells.filter(c => c.room === door.room && c.north != null && c.kind !== 'door'), 0, 48), 48);
      }
      const buffer = new T.InterleavedBuffer(vertices, 7);
      for (const [name, n, o] of [['position', 3, 0], ['uv', 2, 3], ['bakeUV', 2, 5]] as const) geo.setAttribute(name, new T.InterleavedBufferAttribute(buffer, n, o));
      geo.computeBoundingBox();
      this.disposables.push(geo);
      uniforms[key] ??= {
        tile: { value: maps.wad[key] }, atlas: { value: baked }, lit: { value: true }, lamp: { value: lamps.includes(key) }, tint: { value: forest && FOREST_TINT[key] ? new T.Vector3(...FOREST_TINT[key]) : new T.Vector3(1, 1, 1) },
        shine: { value: crypt && key === 'coin' ? 0.13 : forest && key === 'heart' ? 0.39 : key === 'coin' ? 0.32 : key === 'brass' ? 0.19 : 0 },
        textile: { value: key === 'pennant' },
      };
      const mat = (materials[key] ??= new T.ShaderMaterial({
        uniforms: uniforms[key] as never,
        defines: forest ? { FOREST: 1 } : { CRYPT: 1 },
        side: T.FrontSide,
        vertexShader: VERTEX, fragmentShader: FRAGMENT,
      }));
      const mesh = new T.Mesh(geo, mat);
      if (forest && key === 'lamp') this.kindle(mesh);
      this.mount(mesh, Number(index), section);
    }
    this.disposables.push(...Object.values(materials));
  }

  /** A warm glow around each flame of a baked lamp mesh (torch heads, a campfire). */
  private kindle(mesh: T.Mesh) {
    const at = mesh.geometry.getAttribute('position');
    const flames: { sum: T.Vector3; n: number }[] = [];
    const p = new T.Vector3();
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i);
      const near = flames.find(f => Math.hypot(f.sum.x / f.n - p.x, f.sum.z / f.n - p.z) < 14);
      if (near) { near.sum.add(p); near.n++; } else flames.push({ sum: p.clone(), n: 1 });
    }
    for (const f of flames) {
      const material = new T.SpriteMaterial({ map: emberMap(), color: '#ff9a3c', opacity: .62, depthWrite: false, blending: T.AdditiveBlending });
      const halo = new T.Sprite(material);
      halo.position.copy(f.sum).divideScalar(f.n); halo.position.y += 3;
      halo.scale.setScalar(38);
      halo.raycast = () => {};
      mesh.add(halo); this.disposables.push(material);
    }
  }

  /** Puts a baked mesh where its cell part belongs: a sliding leaf, the lowerable upper wall, a removable piece, or the floor. */
  private mount(mesh: T.Mesh, index: number, section: string) {
    const cell = this.cells[index];
    const p = this.parts[index];
    if (section === 'left' || section === 'right') {
      // Clip each sliding leaf at the inside edge of its pocket, in the study's own frame.
      const sign = section === 'left' ? -1 : 1;
      const panel = (mesh.material as T.ShaderMaterial).clone();
      panel.defines = { ...(mesh.material as T.ShaderMaterial).defines, SLIDING: 1 };
      const [a, b] = (cell.axis as [number, number] | undefined) ?? (cell.across ? [1, 0] : [0, 1]);
      const normal = new T.Vector3(a * sign, 0, -b * sign);
      panel.uniforms = { ...(mesh.material as T.ShaderMaterial).uniforms, slideAxis: { value: normal }, pocket: { value: 16.5 + normal.x * cell.x + normal.z * cell.z }, studyFromWorld: this.studyFromWorld };
      mesh.material = panel;
      this.disposables.push(panel);
      p[section]!.add(mesh);
      return;
    }
    const top = section === 'wall' || section === '1';
    const loose = PIECE_PARTS.has(section) && PIECE_KINDS.has(cell.kind);
    (top ? p.upper : loose ? p.piece : p.base).add(mesh);
    if (section === 'frame' && cell.kind === 'door' && !cell.mist) {
      const f = this.frames.get(index) ?? { box: new T.Box3(), meshes: [] };
      f.box.union(mesh.geometry.boundingBox!); f.meshes.push(mesh); mesh.userData.solid = mesh.material;
      this.frames.set(index, f);
    }
    if (top) {
      mesh.userData.solid = mesh.material;
      this.heights[index] = Math.max(this.heights[index], mesh.geometry.boundingBox!.max.y);
    }
  }

  /** Whether a baked mesh or leaf cluster of the cell exists to show or hide as a piece. */
  hasPiece(index: number) { return this.pieces.has(index); }

  /** Shows the rooms in `seen` (art room indexes) and the grid edges of hexes that lead into them. */
  setSeen(seen: ReadonlySet<number>, grid = true) {
    for (const [i, c] of this.cells.entries()) this.parts[i].base.visible = seen.has(c.room);
    for (const { edge, reveal } of this.grids) edge.visible = grid && seen.has(reveal);
  }

  private ghost(mat: T.Material) {
    let m = this.faded.get(mat);
    if (!m) {
      const s = mat as T.ShaderMaterial;
      const clone = s.clone();
      clone.uniforms = s.uniforms;
      clone.defines = { ...s.defines, WALL_ALPHA: '0.26' };
      clone.transparent = true; clone.depthWrite = false; clone.side = T.FrontSide;
      this.faded.set(mat, clone); this.disposables.push(clone);
      m = clone;
    }
    return m;
  }

  /**
   * Lowers the walls and tree crowns that stand between the camera and the figures and floor on the table: the segment from a
   * floor hex to the camera is tested against each padded wall. Call it when the view settles, not on every frame. Returns
   * how many walls are lowered.
   */
  settle(cam: T.Vector3, seen: ReadonlySet<number>, mode: 'cut' | 'fade' | 'low' | 'full' = 'cut', focusWall = -1) {
    const visible = this.cells.filter(c => seen.has(c.room) && !c.bounds);
    let count = 0;
    for (const [i, c] of this.cells.entries()) {
      const { base, upper } = this.parts[i];
      if (!base.visible || c.kind !== 'wall') continue;
      const cut = mode === 'low' || (i !== focusWall && mode !== 'full' && visible.some(p => !((c.crown as number | undefined) && p.kind === 'tree') && this.masks(cam, p, c, this.heights[i])));
      upper.visible = !cut || mode === 'fade';
      for (const mesh of upper.children as T.Mesh[]) {
        const solid = mesh.userData.solid as T.Material | undefined;
        if (!solid) continue;
        mesh.material = cut && mode === 'fade' ? ((mesh.userData.fade as T.Material | undefined) ?? this.ghost(solid)) : solid;
      }
      if (cut) count++;
    }
    return count;
  }

  /** Fades the frame of each open doorway that stands between the camera and a figure (cells by index). Returns how many. */
  clearDoors(cam: T.Vector3, open: ReadonlySet<number>, occupied: Iterable<number>) {
    const at = [...occupied].map(i => this.cells[i]).filter(Boolean);
    const ray = new T.Ray(), hit = new T.Vector3();
    let count = 0;
    for (const [i, { box, meshes }] of this.frames) {
      const hides = open.has(i) && at.some(c => [8, 24, 40].some(y => {
        ray.origin.set(c.x, y, c.z); ray.direction.copy(cam).sub(ray.origin).normalize();
        return ray.intersectBox(box, hit);
      }));
      for (const m of meshes) m.material = hides ? this.ghost(m.userData.solid as T.Material) : m.userData.solid as T.Material;
      if (hides) count++;
    }
    return count;
  }

  /** Whether the segment from the floor point to the camera passes through the wall's padded footprint below `height`. */
  private masks(camera: T.Vector3, p: ArtCell, wall: ArtCell, height: number) {
    const bounds = wall.bounds as [number, number, number, number] | undefined;
    if (!bounds) return false;
    let [x, z, u, v] = bounds;
    let cam = { x: camera.x, y: camera.y, z: camera.z };
    let pt = { x: p.x, y: 0, z: p.z, kind: p.kind };
    if (wall.axis) {
      const [a, b] = wall.axis as [number, number];
      const local = (q: { x: number; y: number; z: number }) => ({ ...q, x: a * (q.x - wall.x) - b * (q.z - wall.z), z: b * (q.x - wall.x) + a * (q.z - wall.z) });
      cam = local(cam); pt = { ...local(pt), kind: p.kind };
      [u, v] = wall.half as [number, number];
      x = -u; z = -v;
    }
    const pad = (pt.kind === 'door' ? 3 : 16) + (wall.crown ? 6 : 0);
    let start = 0, end = cam.y > 0 ? Math.min(1, height / cam.y) : 1;
    for (const [lo, hi, o, d] of [[x - pad, u + pad, pt.x, cam.x - pt.x], [z - pad, v + pad, pt.z, cam.z - pt.z]]) {
      if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) return false; continue; }
      const t1 = (lo - o) / d, t2 = (hi - o) / d;
      start = Math.max(start, Math.min(t1, t2));
      end = Math.min(end, Math.max(t1, t2));
      if (start > end) return false;
    }
    return true;
  }

  dispose() { for (const d of this.disposables) d.dispose(); this.disposables.length = 0; this.group.removeFromParent(); }
}

const VERTEX = `
#ifdef SLIDING
uniform vec3 slideAxis;
uniform float pocket;
uniform mat4 studyFromWorld;
varying float travel;
#endif
varying vec3 world;
attribute vec2 bakeUV;
varying vec2 st, lm;
void main(){
  #ifdef SLIDING
  travel=dot(slideAxis,(studyFromWorld*modelMatrix*vec4(position,1.)).xyz)-pocket;
  #endif
  world=position;st=uv; lm=bakeUV;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const FRAGMENT = `
varying vec2 st,lm;
varying vec3 world;
#ifdef FOREST
float noise2d(vec2 p){
  vec2 i=floor(p),f=smoothstep(0.,1.,fract(p));
  vec4 n=dot(i,vec2(1.,113.))+vec4(0,1,113,114);
  vec4 h=fract(sin(n)*43758.5453);
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
#endif
#ifdef SLIDING
varying float travel;
#endif
uniform sampler2D tile,atlas;
uniform bool lit,lamp,textile;
uniform vec3 tint;
uniform float shine;
void main(){
  #ifdef SLIDING
  if(travel>0.) discard;
  #endif
  vec3 rgb=texture2D(tile,st).rgb;
  vec3 l=pow(max(vec3(.044),texture2D(atlas,lm).rgb*2.25),vec3(.69));
  #ifndef WALL_ALPHA
    #define WALL_ALPHA 1.
  #endif
  vec3 tintMask = textile && rgb.r>.44 ? vec3(1.) : tint;
  vec3 surface=rgb*tintMask*(lamp?vec3(1.25):lit?l:vec3(.85));
  #ifdef FOREST
  vec2 p=world.xz+world.y*vec2(.4,.2);
  float pool=noise2d(p*.019)*.55+noise2d(p*.093)*.3+noise2d(p*.28)*.15;
  if(lit && !lamp)surface*=mix(vec3(.8,.84,.9),vec3(1.2,1.15,1.05),smoothstep(.38,.64,pool));
  if(lit && !lamp) surface=pow(surface,vec3(.86));
  #endif
  #ifdef CRYPT
  if (lit&&!lamp) surface=pow(surface,vec3(.79))*1.08;
  #endif
  gl_FragColor=vec4(surface+shine*rgb*vec3(1.,.86,.48),WALL_ALPHA);
}`;
