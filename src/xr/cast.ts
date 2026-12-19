import * as T from 'three';
import { heightOf, instance, miniature, readPack } from '../art/skin/figures';
import { cutout, cutTurnaround, type Turnaround } from '../art/skin/standee';

const sheets = ['Cultist', 'Night', 'Earth', 'Frost'];
async function loadArt() {
  const models = fetch('/private/gh2e-art/standees.zip')
    .then(async (res) => {
      if (!res.ok || res.headers.get('content-type')?.includes('html')) return;
      return (await readPack(new Uint8Array(await res.arrayBuffer()))).models;
    })
    .catch(() => undefined);
  const turns = new Map<string, Turnaround>();
  await Promise.all(
    sheets.map(async (name) => {
      const image = new Image();
      image.src = '/art/standees/' + (name === 'Cultist' ? 'ritualist' : name.toLowerCase()) + '.png';
      try {
        await image.decode();
        turns.set(name, cutTurnaround(image, name));
      } catch {
        console.warn('No standee sheet for ' + name);
      }
    }),
  );
  return { turns, models: await models };
}

// Keep shared model resources and textures alive across scene switches.
let art: ReturnType<typeof loadArt> | undefined;
export async function cast(name: string, tile: T.Texture | undefined) {
  const { models, turns } = await (art ??= loadArt());
  const roster =
    name === 'camp'
      ? ['Cragheart', 'Silent-Knife', 'Earth', 'Frost']
      : ['Bruiser', 'Spellweaver', 'Cultist', 'Night'];
  const viewer = new T.PerspectiveCamera();
  const figures = roster.map((unit, i) => {
    const glb = models?.get(unit);
    const sprite = turns.get(unit) ?? turns.get(sheets[name === 'camp' ? i : (i + 2) % 4]);
    const cut = !glb && sprite ? cutout(sprite) : undefined;
    const model = glb ? instance(glb) : cut?.root;
    if (!model) return;
    const height = glb ? heightOf(glb) : sprite!.height;
    const stand = miniature(model, !!glb, tile);
    stand.rotation.y = i % 2 ? -0.32 : 0.32;
    return { stand, cut, height, look: glb ? '3D ' + unit : 'Standee ' + sprite!.unit };
  });
  return {
    figures,
    face(eyes: T.Vector3[], inverse: T.Matrix4) {
      // One heading per standee for both eyes, in the art's coordinates even after a grip rotation.
      viewer.position.set(0, 0, 0);
      for (const eye of eyes) viewer.position.add(eye);
      viewer.position.divideScalar(eyes.length).applyMatrix4(inverse);
      for (const f of figures)
        if (f?.cut && f.stand.parent) f.cut.face(f.stand.position, f.stand.rotation.y, viewer);
    },
  };
}
