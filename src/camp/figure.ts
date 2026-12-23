// Shared class art for party stills and the camp turntable.
import { token, crestReady } from '../art/skin/tokens';
import * as T from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { noDraw } from '../gl';
import type { Figure } from '../art/kit';
import { library } from '../art/skin/library';
import { modelFor, cardModel, portrait } from '../art/skin/figures';
import type { Pack } from '../art/skin/figures';

const HEIGHT = 1.8;
let gl: { renderer: T.WebGLRenderer; scene: T.Scene; camera: T.PerspectiveCamera } | null | undefined;
function stage() {
  if (gl !== undefined) return gl;
  try {
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = T.SRGBColorSpace;
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xdfe8ff, 0x3a2a1c, 1.5));
    const key = new T.DirectionalLight(0xffe2b0, 3.2); key.position.set(2.5, 3.5, 3); scene.add(key);
    const rim = new T.DirectionalLight(0x7aa0ff, 1.4); rim.position.set(-3, 2, -2.5); scene.add(rim);
    const camera = new T.PerspectiveCamera(28, 1, 0.1, 30);
    gl = { renderer, scene, camera };
  } catch { gl = null; }
  return gl;
}

/** The model pack once it has been tried: its models, or null when this client has none. Asks for it once. */
let packTried: Promise<Pack | null> | undefined;
export function settledPack(): Promise<Pack | null> {
  packTried ??= new Promise(resolve => {
    library.requestPack();
    const done = () => {
      const { state, value } = library.pack;
      if (state === 'idle' || state === 'loading') return false;
      resolve(state === 'ready' && value ? value : null);
      return true;
    };
    if (done()) return;
    const listener = () => { if (done()) library.listeners.delete(listener); };
    library.listeners.add(listener);
  });
  return packTried;
}

/**
 * The pack's tallest hero stands this high. The others keep their order but not the whole difference (the pack's cast
 * sheet has a Tinkerer about half a Hatchet), so the smallest still reads in a 170 px turntable.
 */
const MODEL_HEIGHT = 2.05;
const TALLEST = 2.96;
const SQUASH = 0.6;
/** A pack model as a camp figure: scaled, feet on the floor, centred on its footprint so it turns about itself. */
function standee(model: T.Object3D): Figure {
  const body = clone(model);
  const raw = new T.Box3().setFromObject(body).max.y || TALLEST;
  body.scale.setScalar(MODEL_HEIGHT * (raw / TALLEST) ** SQUASH / raw);
  body.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(body);
  body.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  const object = new T.Group();
  object.add(body);
  return { object };
}

/** Flat art as a card that stands and turns: a sprite always faces the camera, so on a turntable it would never seem to move. */
function standing(art: T.Object3D) {
  const object = new T.Group();
  object.add(art);
  const flat: T.Sprite[] = [];
  art.traverse(o => { if (o instanceof T.Sprite) flat.push(o); });
  for (const s of flat) {
    const card = new T.Mesh(new T.PlaneGeometry(1, 1).translate(.5 - s.center.x, .5 - s.center.y, 0),
      new T.MeshBasicMaterial({ map: s.material.map, alphaTest: s.material.alphaTest, side: T.DoubleSide, toneMapped: false }));
    card.name = s.name; card.position.copy(s.position); card.scale.copy(s.scale);
    s.parent!.add(card); s.removeFromParent();
  }
  return object;
}

/** The classes of the bundled demo (src/camp/bundled.ts). */
const DEMO = /^(lantern|grave|tide|ember|rope)$/;
const built = new Map<string, Promise<Figure>>();
async function makeFigure(classId: string): Promise<Figure> {
  const name = modelFor(classId, 'hero');
  if (name) {
    const model = (await settledPack())?.models.get(name);
    if (model) return standee(model);
  }
  // The demo party has no art in any pack, so its camp does not ask for one.
  const card = DEMO.test(classId) ? undefined : portrait(await settledPack(), classId, 'hero');
  if (card) {
    const body = cardModel(card);
    await card.ready;
    const object = standing(body.clone());
    object.scale.setScalar(HEIGHT / 2.3);
    return { object };
  }
  const object = standing(token(classId, 'hero'));
  object.scale.setScalar(HEIGHT / 40.5);
  await crestReady(classId);
  return { object };
}
const figureOf = (classId: string) => {
  if (!built.has(classId)) built.set(classId, makeFigure(classId));
  return built.get(classId)!;
};
/** Whether a class stands as a model of the private pack on this client (after the pack has been tried). */
export const hasPackModel = async (classId: string) => Boolean(modelFor(classId, 'hero') && (await settledPack())?.models.has(modelFor(classId, 'hero')!));

// A 1x1 transparent PNG: what a still is in the no-draw test build, where nothing is rasterized.
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function draw(fig: Figure, w: number, h: number, yaw: number, into?: CanvasRenderingContext2D) {
  if (noDraw) { fig.object.rotation.y = yaw; return true; }
  const s = stage();
  if (!s) return false;
  const { renderer, scene, camera } = s;
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const top = heightOf(fig);
  // Back off (a little) so the widest reach, a weapon or a shield, mostly turns inside the frame.
  const across = Math.min(top * 2.9, reachOf(fig) / (Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * camera.aspect));
  camera.position.set(0, top * 0.58, Math.max(top * 2.45, across));
  camera.lookAt(0, top * 0.5, 0);
  camera.updateProjectionMatrix();
  fig.object.rotation.y = yaw;
  scene.add(fig.object);
  renderer.render(scene, camera);
  scene.remove(fig.object);
  if (into) { into.clearRect(0, 0, w, h); into.drawImage(renderer.domElement, 0, 0, w, h); }
  return true;
}
const heights = new WeakMap<Figure, number>();
/** How tall the figure stands (a creature or a scaled recipe may go past the nominal height), measured once. */
function heightOf(fig: Figure) {
  if (!heights.has(fig)) heights.set(fig, Math.max(HEIGHT, new T.Box3().setFromObject(fig.object).max.y));
  return heights.get(fig)!;
}

const reaches = new WeakMap<Figure, number>();
/** How far the figure reaches from the turntable's axis (its box's farthest corner, upright), measured once. */
function reachOf(fig: Figure) {
  if (!reaches.has(fig)) {
    const turned = fig.object.rotation.y;
    fig.object.rotation.y = 0; fig.object.updateMatrixWorld(true);
    const b = new T.Box3().setFromObject(fig.object);
    fig.object.rotation.y = turned; fig.object.updateMatrixWorld(true);
    reaches.set(fig, Math.max(Math.hypot(b.min.x, b.min.z), Math.hypot(b.max.x, b.min.z), Math.hypot(b.min.x, b.max.z), Math.hypot(b.max.x, b.max.z)));
  }
  return reaches.get(fig)!;
}

const stills = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve();
/** A still of the class's figure as a data URL (cached), or null where WebGL is not there. */
export function figureStill(classId: string, w = 120, h = 150): Promise<string | null> {
  const key = `${classId}:${w}x${h}`;
  if (!stills.has(key)) {
    const job = queue.then(async () => {
      try {
        const fig = await figureOf(classId);
        fig.mixer?.update(0.3);
        if (!draw(fig, w * 2, h * 2, -0.45)) return null;
        return noDraw ? BLANK : stage()!.renderer.domElement.toDataURL('image/png');
      } catch { return null; }
    });
    queue = job.catch(() => {});
    stills.set(key, job);
  }
  return stills.get(key)!;
}

export interface Turntable { el: HTMLElement; dispose(): void }
/** A turntable: it turns slowly, and dragging it turns it by hand. `dispose` stops its loop. */
export function turntable(classId: string, w = 240, h = 300): Turntable {
  const canvas = document.createElement('canvas');
  canvas.width = w * 2; canvas.height = h * 2;
  canvas.className = 'turntable-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The character’s figure. Drag to turn it.');
  canvas.tabIndex = 0;
  const ctx = canvas.getContext('2d')!;
  let yaw = -0.45; let drag: { x: number; yaw: number } | null = null; let alive = true; let fig: Figure | null = null; let last = performance.now(); let still = false;
  const host = document.createElement('div');
  host.className = 'turntable'; host.dataset.testid = 'turntable';
  host.append(canvas);
  const hint = document.createElement('span'); hint.className = 'turntable-hint'; hint.textContent = 'Drag to turn'; host.append(hint);
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, yaw }; canvas.setPointerCapture(e.pointerId); host.classList.add('turning'); hint.hidden = true; });
  canvas.addEventListener('pointermove', e => { if (drag) { yaw = drag.yaw + (e.clientX - drag.x) * 0.012; } });
  const end = () => { drag = null; host.classList.remove('turning'); };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') yaw -= 0.25; else if (e.key === 'ArrowRight') yaw += 0.25; });
  const frame = (now: number) => {
    if (!alive) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (fig && host.isConnected) {
      if (!drag && !matchMedia('(prefers-reduced-motion: reduce)').matches) yaw += dt * 0.5;
      fig.mixer?.update(dt);
      if (!draw(fig, w * 2, h * 2, yaw, ctx)) { still = true; }
    }
    if (!still) requestAnimationFrame(frame);
  };
  void figureOf(classId).then(f => { fig = f; if (f && alive) { draw(f, w * 2, h * 2, yaw, ctx); } }).catch(() => { still = true; });
  requestAnimationFrame(frame);
  return { el: host, dispose() { alive = false; } };
}
