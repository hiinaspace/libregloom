// Figure visuals on the art board: the brass base and elite rim, the optional local model pack, and which model or
// standee a class gets. The pack is a trusted-but-validated local ZIP; the standee sheets are the project's own art.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { unzipSync } from 'fflate';

// ---- which art a figure gets --------------------------------------------------

/** Standee sheet key for an imported monster class, or null. Matches scenario variants of the same creature. */
export function spriteFor(classId: string): 'Cultist' | 'Night' | 'Earth' | 'Frost' | null {
  if (/ritual-cultist/.test(classId)) return 'Cultist';
  if (/^(the-)?night-demon/.test(classId)) return 'Night';
  if (/^(the-)?earth-demon/.test(classId)) return 'Earth';
  if (/^(the-)?frost-demon/.test(classId)) return 'Frost';
  return null;
}
const STANDEE_MODELS = { Cultist: 'Ritual-Cultist', Night: 'Night-Demon', Earth: 'Earth-Demon', Frost: 'Frost-Demon' } as const;
/** Model name in the pack for a class, or null. */
export function modelFor(classId: string, kind: string): string | null {
  if (kind === 'summon') {
    const id = classId.split(':').pop()!.toLowerCase().replace(/[ _]/g, '-');
    return ['Rat-Swarm', 'Rat-King', 'Rat-Monstrosity', 'Battle-Bot', 'Kill-Bot', 'Decoy']
      .find(name => name.toLowerCase() === id) ?? null;
  }
  if (kind === 'monster') {
    for (const name of ['Bandit-Guard', 'Bandit-Commander', 'Bandit-Scout', 'Bandit-Archer', 'Living-Bones', 'City-Archer', 'City-Guard', 'Living-Corpse', 'Vermling-Scout']) {
      if (classId === name.toLowerCase() || classId.startsWith(name.toLowerCase() + '-')) return name;
    }
    // These have a flat standee of the project's own, which stays in use when the pack has no model.
    const unit = spriteFor(classId);
    return unit && STANDEE_MODELS[unit];
  }
  if (kind !== 'hero') return null;
  return HERO_MODELS[classId] ?? null;
}
/** The pack model a figure stands as, or null. A decoy without a model of its own is a ghost of its maker, the Tinkerer. */
export function packLook(pack: Pack | null | undefined, classId: string, kind: string): { name: string; spectral: boolean } | null {
  const name = modelFor(classId, kind);
  if (!name || !pack) return null;
  if (pack.models.has(name)) return { name, spectral: false };
  return name === 'Decoy' && pack.models.has('Tinkerer') ? { name: 'Tinkerer', spectral: true } : null;
}
/** Model keys shared by the table, movement previews and camp. */
export const HERO_MODELS: Record<string, string> = {
  mindthief: 'Mindthief', bruiser: 'Bruiser', cragheart: 'Cragheart', 'silent-knife': 'Silent-Knife', spellweaver: 'Spellweaver', tinkerer: 'Tinkerer',
  'two-mini': 'Wildfury', hatchet: 'Hatchet', demolitionist: 'Demolitionist', 'red-guard': 'Red-Guard', voidwarden: 'Voidwarden',
};
/** The preview's size for the supplied models inside the study-scale child. */
export const MODEL_SCALE = 17.2;

// ---- the model pack -----------------------------------------------------------

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const aliases: Record<string, string> = { 'two-mini': 'wildfury', 'ritual-cultist': 'cultist', 'dark-ritual-cultist': 'cultist', 'stone-golem': 'stone-construct' };
interface Portrait { bytes: Uint8Array; object?: T.Group; ready?: Promise<void> }
export function portrait(pack: Pack | null | undefined, classId: string, kind: string, edition = 'gh2e') {
  if (!pack?.cards || kind === 'objective') return;
  const key = slug(classId.split(':').pop()!);
  const prefix = kind === 'summon' ? 'summons/' : '';
  for (const box of edition === 'fh' ? ['fh', 'gh2e'] : ['gh2e', 'fh']) {
    const id = aliases[key] ?? key;
    for (const name of [id, id.replace(/^the-/, ''), 'the-' + id, id.replace(/-\d+$/, '')]) {
      const card = pack.cards.get(box + '/' + prefix + name);
      if (card) return card;
    }
  }
}

/** Decode only the cards actually placed on the table. Copies share the same texture. */
export function cardModel(card: Portrait) {
  if (card.object) return card.object;
  const image = new Image();
  const map = new T.Texture(image);
  map.colorSpace = T.SRGBColorSpace;
  const sprite = new T.Sprite(new T.SpriteMaterial({ map, alphaTest: .2, toneMapped: false }));
  const view = new DataView(card.bytes.buffer, card.bytes.byteOffset, card.bytes.length);
  const aspect = view.getUint32(16) / view.getUint32(20);
  const height = Math.min(2.3, 1.9 / aspect);
  sprite.center.set(.5, 0);
  sprite.scale.set(height * aspect, height, 1);
  const url = URL.createObjectURL(new Blob([new Uint8Array(card.bytes)], { type: 'image/png' }));
  card.ready = new Promise<void>(resolve => {
    image.onload = () => { map.needsUpdate = true; resolve(); };
    image.onerror = () => { sprite.material.map = null; sprite.material.needsUpdate = true; resolve(); };
    image.src = url;
  }).finally(() => URL.revokeObjectURL(url));
  card.object = new T.Group();
  card.object.add(sprite);
  return card.object;
}

export interface Pack { cards?: Map<string, Portrait>; models: Map<string, T.Object3D>; problems: string[] }
/** Reads the GLBs of a local ZIP. Bad entries are skipped and reported; nothing here throws for one bad file. */
export async function readPack(zip: Uint8Array): Promise<Pack> {
  const problems: string[] = [];
  const models = new Map<string, T.Object3D>();
  if (zip.byteLength > 64 * 1024 * 1024) return { models, problems: ['The ZIP is larger than 64 MiB.'] };
  let total = 0, imageBytes = 0, count = 0;
  const cards = new Map<string, Portrait>();
  const png = /^(gloomhaven 2e|frosthaven)\/(summons\/|crossover classes\/)?([^/]+)\.png$/i;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter(entry) {
        if (png.test(entry.name)) {
          imageBytes += entry.originalSize;
          if (++count > 512 || imageBytes > 80_000_000) throw Error('Standee image budget exceeded.');
          return true;
        }
        if (!/^models\/[a-z-]+\.glb$/i.test(entry.name)) return false;
        total += entry.originalSize;
        if (total > 12_000_000) throw Error('The models are larger than 12 MB.');
        return true;
      },
    });
  } catch (e) { return { models, problems: [(e as Error).message] }; }
  for (const [path, bytes] of Object.entries(files)) {
    const match = png.exec(path);
    if (!match) continue;
    delete files[path];
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    if (bytes.length < 33 || header.getUint32(0) !== 0x89504e47 ||
        [16, 20].some(offset => !header.getUint32(offset) || header.getUint32(offset) > 4096)) {
      problems.push(path + ': invalid standee');
      continue;
    }
    const key = (match[1].toLowerCase() === 'frosthaven' ? 'fh/' : 'gh2e/') +
      (match[2]?.toLowerCase() === 'summons/' ? 'summons/' : '') + slug(match[3]);
    if (!cards.has(key) || !match[2]) cards.set(key, { bytes });
  }
  const loader = new GLTFLoader();
  for (const [name, buf] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).slice(0, 32)) {
    try {
      const n = new DataView(buf.buffer, buf.byteOffset).getUint32(12, true);
      const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + n)));
      if ([...(json.images ?? []), ...(json.buffers ?? [])].some((x: { uri?: string }) => x.uri)) throw Error('external files');
      const model = (await loader.parseAsync(buf.slice().buffer, '')).scene;
      // The authored rest pose stays in the file. Lower the arms for the table, leaving hand props upright.
      if (model.children.some(child => child.userData.libregloomRestPose === 'A')) {
        for (const side of ['L', 'R']) {
          const upper = model.getObjectByName('upper_arm' + side);
          const lower = model.getObjectByName('forearm' + side);
          const hand = model.getObjectByName('hand' + side);
          if (!upper || !lower || !hand) continue;
          const orientation = hand.getWorldQuaternion(new T.Quaternion());
          const rotate = (bone: T.Object3D, axis: T.Vector3, angle: number) => {
            axis.applyQuaternion(bone.parent!.getWorldQuaternion(new T.Quaternion()).invert());
            bone.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(axis, angle));
          };
          rotate(upper, new T.Vector3(0, 0, 1), side === 'L' ? -.54 : .54);
          rotate(lower, new T.Vector3(1, 0, 0), -.82);
          hand.quaternion.copy(lower.getWorldQuaternion(new T.Quaternion()).invert().multiply(orientation));
        }
        model.updateMatrixWorld(true);
      }
      models.set(name.replace(/^models\//, '').replace(/\.glb$/i, ''), model);
    } catch (e) { problems.push(`${name}: ${(e as Error).message}`); }
  }
  return { models, cards, problems };
}

// ---- bases --------------------------------------------------------------------

function part(group: T.Object3D, geometry: T.BufferGeometry, material: T.Material, x: number, y: number, z: number) {
  const item = new T.Mesh(geometry, material);
  item.position.set(x, y, z);
  group.add(item);
  return item;
}
const metal = new T.MeshStandardMaterial({ color: 0xb48646, roughness: 0.54, metalness: 0.28 });
const iron = new T.MeshStandardMaterial({ color: 0x292631 });
const gold = new T.MeshBasicMaterial({ color: 0xffc043 });
const contactShadow = new T.ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: 'varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'varying vec2 v; void main(){gl_FragColor=vec4(.035,.017,.01,.81*pow(max(0.,1.-length(v-.5)*2.),1.6));}',
});
const ringGeo = new T.TorusGeometry(16, 1.25, 5, 32);
const plateGeo = new T.CylinderGeometry(15, 16, 2.8, 24);
const shadowGeo = new T.PlaneGeometry(42, 34);
const diskGeos = [[16, 16.5, 1.1, 0.6], [15.4, 16, 1.25, 1.7], [15, 15.6, 0.55, 2.55], [14.3, 14.3, 0.32, 2.95], [12.8, 13.6, 0.4, 2.98]].map(([r, s, h]) => new T.CylinderGeometry(r, s, h, 24));
const studGeo = new T.BoxGeometry(1.4, 1.3, 1.1);

/**
 * A figure on its brass base, in study units (the caller scales the whole thing to the table). `hero` picks the trim
 * colour; `tile` is the floor texture of the inset; `elite` adds the gold rim.
 */
export function miniature(model: T.Object3D, hero: boolean, tile?: T.Texture, elite = false) {
  const stand = new T.Group(), trim = new T.Group();
  const plain = part(stand, plateGeo, new T.MeshStandardMaterial({ color: hero ? 0x246763 : 0x4d4140 }), 0, 1.45, 0);
  plain.visible = false;
  const ring = new T.MeshStandardMaterial({ color: hero ? 0x329e9f : 0xba532b });
  const stone = new T.MeshStandardMaterial({ color: 0x908a80, roughness: 0.92, map: tile ?? null });
  const mats = [iron, ring, metal, ring, stone];
  [0.6, 1.7, 2.55, 2.95, 2.98].forEach((y, i) => part(trim, diskGeos[i], mats[i], 0, y, 0));
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    part(trim, studGeo, metal, 15.7 * Math.sin(a), 1.72, 15.7 * Math.cos(a)).rotation.y = a;
  }
  const contact = part(stand, shadowGeo, contactShadow, 0, 3.38, 0);
  contact.rotation.x = -Math.PI / 2;
  model.position.y = 3.2;
  stand.add(trim, model);
  if (elite) {
    const rim = new T.Mesh(ringGeo, gold);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 2.2;
    stand.add(rim);
  }
  return stand;
}

// A ghost's materials, one pair per source material and shared by its copies, like the solid ones.
const spectres = new WeakMap<T.Material, T.Material>();
const veil = new T.MeshBasicMaterial({ colorWrite: false, transparent: true, side: T.DoubleSide });
function spectre(solid: T.Material) {
  let ghost = spectres.get(solid);
  if (!ghost) {
    const map = (solid as T.MeshStandardMaterial).map ?? null;
    ghost = new T.MeshBasicMaterial({ map, transparent: true, opacity: .74, depthWrite: false, side: solid.side });
    // The skins are dark browns, which a tint would lose against the floor: their light and shade is repainted in pale blue.
    ghost.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        float glow = pow(clamp(dot(diffuseColor.rgb, vec3(.3, .59, .11)) * 2.2, 0., 1.), .55);
        diffuseColor.rgb = mix(vec3(.03, .13, .24), vec3(.62, .93, 1.), glow);`);
    };
    ghost.name = 'spectre';
    spectres.set(solid, ghost);
  }
  return ghost;
}
/** Makes a model see-through and pale. The models are overlapping shells, so depth goes down first: only the nearest surface shows. */
function haunt(root: T.Object3D) {
  const meshes: T.Mesh[] = [];
  root.traverse(o => { if ((o as T.Mesh).isMesh) meshes.push(o as T.Mesh); });
  for (const m of meshes) {
    const depth = new T.Mesh(m.geometry, veil);
    depth.renderOrder = 1; depth.raycast = () => {};
    m.add(depth);
    m.material = Array.isArray(m.material) ? m.material.map(spectre) : spectre(m.material);
    m.renderOrder = 2; m.castShadow = false;
  }
}
/** A per-instance copy of a pack model, scaled to the studies' size; `spectral` makes it a ghost. */
export function instance(model: T.Object3D, spectral = false) {
  const copy = clone(model);
  if (spectral) haunt(copy);
  copy.scale.setScalar(MODEL_SCALE);
  return copy;
}
/** The height of a model in study units, measured once. */
export function heightOf(model: T.Object3D) {
  const box = new T.Box3().setFromObject(model);
  return box.isEmpty() ? 40 : box.max.y * MODEL_SCALE;
}
