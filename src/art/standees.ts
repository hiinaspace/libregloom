// A local cache overlay for imported figures. Never part of the network state.
import { Box3, Group, Mesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export function standeeKey(id: string, hero: boolean) {
  const key = id.replace(/^(gh2e|fh|gh|jotl):/, '').replace(/ID$/, '')
    .replace(/:elite$|Elite$/, '').replace(/[- ]/g, '').toLowerCase();
  return (hero ? 'hero-' : 'monster-') + key;
}

let pack: Promise<Record<string, string>> | undefined;
const models = new Map<string, Promise<Group | undefined>>();

async function read(key: string) {
  pack ??= fetch('/private/standees/pack.json')
    .then(r => r.ok ? r.json() : {}).catch(() => ({}));
  const encoded = (await pack)[key];
  if (!encoded) return;
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  scene.traverse(o => { if (o instanceof Mesh) o.castShadow = o.receiveShadow = true; });
  scene.position.y -= new Box3().setFromObject(scene).min.y;
  return scene;
}

export async function standee(key: string) {
  if (!models.has(key)) models.set(key, read(key).catch(() => undefined));
  const source = await models.get(key);
  if (!source) return;
  const group = new Group();
  group.name = 'standee-' + key;
  group.add(source.clone());
  // Keep authored relative heights. One 48-unit hex spans sqrt(3) table units.
  group.scale.setScalar(17.2 * Math.sqrt(3) / 48);
  return group;
}
