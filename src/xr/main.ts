import { ENGINE_VERSION } from '../version';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { build, modes, type Mode } from './board';
import { tray } from './tray';

const el = (id: string) => document.getElementById(id)!;
const map = el('map') as HTMLSelectElement;
let wallMode: Mode = 'Cut';
const radios = modes.map((mode) => {
  const label = document.createElement('label'),
    input = document.createElement('input');
  input.type = 'radio';
  input.name = 'walls';
  input.value = mode;
  input.checked = mode === wallMode;
  input.onchange = () => action(mode);
  label.append(input, mode);
  el('walls').append(label);
  return input;
});
// Frame Chromium can submit black eyes with mismatched multisample attachments. Keep native scale and single sampling.
const renderer = new T.WebGLRenderer({ antialias: false, alpha: true });
document.body.append(renderer.domElement);
renderer.setClearColor(0x101819, 1);
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.xr.enabled = true;
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(40, 1, 0.01, 30);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.minDistance = 0.25;
orbit.maxDistance = 3;
orbit.maxPolarAngle = 1.54;
function resize() {
  if (renderer.xr.isPresenting) return;
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
const sun = new T.DirectionalLight(0xffedc9, 2.3);
sun.position.set(2, 5, 2);
const table = new T.Group(),
  board = new T.Group(),
  ui = tray(action);
scene.add(new T.HemisphereLight(0xf3fcff, 0xb2a193, 2.45), sun, table);
table.add(board, ui.root);
ui.root.position.set(0, 0.055, 0.365);
ui.root.rotation.x = -0.99;
let model: Awaited<ReturnType<typeof build>> | undefined,
  all = false,
  revision = 0;
let session: XRSession | undefined,
  anchor: XRAnchor | undefined,
  placed = false,
  placing = false,
  lost = false;
let generation = 0,
  frames = 0,
  views = 0,
  baseScale = 0.001;
const state = {
  build: ENGINE_VERSION,
  cards: ui.selected,
  looks: [] as string[],
  mode: 'Cut',
  callbacks: 0,
  visibility: '',
  frames: 0,
  views: 0,
  blend: 'desktop',
  features: [] as string[],
  tracking: 'manual',
  cuts: 0,
  ready: false,
};
Object.assign(window, { xrStudy: state, endStudy: () => session?.end() });
function resetBoard() {
  board.position.set(0, 0, 0);
  board.rotation.set(0, 0, 0);
  board.scale.setScalar(baseScale);
}
function reveal() {
  if (!model) return;
  baseScale = model.reveal(all);
  resetBoard();
  el('rooms').textContent = all ? 'One room' : 'Reveal all';
}
function labels() {
  ui.update(wallMode, map.selectedOptions[0].text, all);
  state.mode = wallMode;
  for (const r of radios) r.checked = r.value === wallMode;
}
async function load() {
  const id = ++revision;
  state.ready = false;
  const current = await build(map.value);
  if (id !== revision) {
    current.dispose();
    return;
  }
  model?.dispose();
  model = current;
  state.looks = current.looks;
  board.add(current.group);
  all = false;
  if (current.fallback && map.value !== 'study') {
    map.value = 'study';
    ui.note('Private art unavailable · Study loaded');
  }
  reveal();
  labels();
  state.ready = true;
}
function clearAnchor() {
  generation++;
  anchor?.delete();
  anchor = undefined;
  lost = false;
  state.tracking = 'manual';
}
function reset() {
  clearAnchor();
  placed = false;
  placing = false;
  resetBoard();
  ui.reset();
  table.position.set(0, 0, 0);
  table.quaternion.identity();
  if (!session) {
    camera.position.set(0.01, 0.815, 0.835);
    orbit.target.set(0, 0.025, 0.166);
    orbit.update();
    resize();
  }
  ui.note(session ? 'Trigger selects · Grip moves · Two grips turn and scale' : 'Select two cards');
}
function action(id: string) {
  const choice = modes.find((m) => m === id);
  if (choice) {
    wallMode = choice;
    labels();
    return;
  }
  if (['Crypt', 'Camp', 'Study'].includes(id)) {
    if (map.value !== id.toLowerCase()) {
      map.value = id.toLowerCase();
      void load();
    }
    return;
  }
  switch (id) {
    case 'Rooms':
      all = !all;
      reveal();
      labels();
      break;
    case 'Reset':
      reset();
      break;
    case 'Place':
      if (session) {
        placing = true;
        ui.note('Touch controller to tabletop center · Trigger to set');
      } else ui.note('Place is available in XR');
      break;
    case 'Exit':
      void session?.end();
      break;
  }
}
map.onchange = () => void load();

el('rooms').onclick = () => action('Rooms');
el('reset').onclick = reset;
reset();
void load();

const ray = new T.Raycaster();
function hit() {
  const key = ray.intersectObjects(ui.hand.parent === ui.root ? [ui.root] : [ui.root, ui.hand], true)[0];
  if (key) return key;
  if (model) return ray.intersectObjects([model.picks], true)[0];
}
function choose(wrist?: T.Object3D) {
  const target = hit()?.object;
  if (target?.userData.cell) model?.select(target.userData.cell);
  else if (target) ui.press(target.name, wrist);
}
let down = new T.Vector2();
const canvas = renderer.domElement;
canvas.onpointerdown = (e) => down.set(e.clientX, e.clientY);
canvas.onpointerup = (e) => {
  if (session || down.distanceTo(new T.Vector2(e.clientX, e.clientY)) > 5) return;
  ray.setFromCamera(new T.Vector2((2 * e.clientX) / innerWidth - 1, 1 - (2 * e.clientY) / innerHeight), camera);
  choose();
};

function locate(position: T.Vector3, orientation: T.Quaternion) {
  table.position.copy(position);
  table.quaternion.copy(orientation);
  placed = true;
}
function place(frame: XRFrame, space: XRReferenceSpace, point: T.Vector3) {
  clearAnchor();
  placing = false;
  locate(point, table.quaternion);
  resetBoard();
  ui.note('Manual placement · Place to adjust');
  if (!frame.createAnchor || !state.features.includes('anchors')) return;
  const id = generation;
  const { x, y, z } = point;
  const transform = new XRRigidTransform({ x, y, z }, table.quaternion);
  void frame
    .createAnchor(transform, space)
    .then((a) => {
      if (id !== generation) {
        a.delete();
        return;
      }
      anchor = a;
      state.tracking = 'pending';
    })
    .catch(() => {
      if (id === generation) ui.note('Anchor unavailable · Manual placement');
    });
}

const hands = [0, 1].map((i) => {
  const aim = renderer.xr.getController(i),
    grip = renderer.xr.getControllerGrip(i);
  const beam = new T.Line(
    new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3(0, 0, -1)]),
    new T.LineBasicMaterial({ color: 0x8ce8d6 }),
  );
  const tip = new T.Mesh(new T.SphereGeometry(0.005), new T.MeshBasicMaterial({ color: 0xffda80 }));
  aim.add(beam, tip);
  scene.add(aim, grip);
  const h = { aim, grip, beam, tip, held: false, click: false };
  aim.addEventListener('selectstart', () => (h.click = true));
  aim.addEventListener('squeezestart', () => (h.held = true));
  aim.addEventListener('squeezeend', () => (h.held = false));
  aim.addEventListener('disconnected', () => {
    h.held = h.click = false;
    if (ui.hand.parent === grip) ui.reset();
  });
  return h;
});
let grab: { ids: string; local: T.Vector3; angle: number; span: number; scale: number; yaw: number } | undefined;
function manipulate() {
  const active = hands.filter((h) => h.held && h.grip.visible);
  if (!active.length || placing || lost) {
    grab = undefined;
    return;
  }
  const [a, b] = active.map((h) => table.worldToLocal(h.grip.getWorldPosition(new T.Vector3())));
  const ids = active.map((h) => h.grip.id).join(',');
  const mid = b ? a.clone().lerp(b, 0.5) : a,
    delta = b ? b.clone().sub(a) : new T.Vector3(1, 0, 0);
  const angle = Math.atan2(-delta.z, delta.x),
    span = Math.max(0.05, Math.hypot(delta.x, delta.z));
  if (grab?.ids !== ids) {
    board.updateMatrix();
    grab = {
      ids,
      local: mid.clone().applyMatrix4(board.matrix.clone().invert()),
      angle,
      span,
      scale: board.scale.x,
      yaw: board.rotation.y,
    };
  }
  board.rotation.y = grab.yaw + angle - grab.angle;
  board.scale.setScalar(T.MathUtils.clamp((grab.scale * span) / grab.span, baseScale * 0.35, baseScale * 4));
  board.position.copy(mid).sub(grab.local.clone().multiplyScalar(board.scale.x).applyQuaternion(board.quaternion));
}
function inputs(frame: XRFrame, space: XRReferenceSpace) {
  manipulate();
  for (const [i, h] of hands.entries()) {
    if (!h.aim.visible) {
      h.click = false;
      continue;
    }
    ray.setFromXRController(h.aim);
    const distance = hit()?.distance ?? 0.55;
    h.beam.scale.z = distance;
    h.tip.position.z = -distance;
    if (h.click) {
      h.click = false;
      if (placing && h.grip.visible) place(frame, space, h.grip.getWorldPosition(new T.Vector3()));
      else if (!lost) choose(hands[1 - i].grip.visible ? hands[1 - i].grip : undefined);
      else reset();
    }
  }
}
function xrFrame(frame: XRFrame) {
  state.callbacks++;
  state.visibility = frame.session.visibilityState;
  const space = renderer.xr.getReferenceSpace()!;
  const pose = frame.getViewerPose(space);
  if (!pose) return [];
  if (!placed) {
    const { position, orientation } = pose.transform;
    const forward = new T.Vector3(0, 0, -1).applyQuaternion(new T.Quaternion().copy(orientation));
    const yaw = Math.atan2(-forward.x, -forward.z);
    locate(
      new T.Vector3(position.x, position.y - 0.39, position.z).addScaledVector(forward.setY(0).normalize(), 0.62),
      new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw),
    );
  }
  if (anchor) {
    const p = frame.getPose(anchor.anchorSpace, space);
    if (p) {
      table.position.copy(p.transform.position);
      table.quaternion.copy(p.transform.orientation);
      if (state.tracking !== 'anchored') ui.note('Anchored · Place to adjust');
      state.tracking = 'anchored';
      lost = false;
    } else {
      lost = true;
      state.tracking = 'lost';
      ui.note('Tracking lost · Trigger to reset');
    }
  }
  inputs(frame, space);
  return pose.views.map((view) => new T.Vector3().copy(view.transform.position));
}

let lastStats = 0;
renderer.setAnimationLoop((t, frame) => {
  const eyes = frame ? xrFrame(frame) : [camera.position];
  if (!eyes.length) return;
  if (model) state.cuts = model.update(t, eyes, wallMode);
  renderer.render(scene, camera);
  if (frame && frames === 100 && location.search.includes('captureEyes')) {
    const gl = renderer.getContext();
    const captures = renderer.xr.getCamera().cameras.map((view, i) => {
      const { x, y, z: w, w: h } = view.viewport!;
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const surface = document.createElement('canvas');
      surface.width = w;
      surface.height = h;
      surface.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), w, h), 0, 0);
      const thumb = document.createElement('canvas');
      thumb.width = 480;
      thumb.height = Math.round((480 * h) / w);
      const ctx = thumb.getContext('2d')!;
      ctx.translate(0, thumb.height);
      ctx.scale(1, -1);
      ctx.drawImage(surface, 0, 0, thumb.width, thumb.height);
      return {
        build: ENGINE_VERSION,
        image: thumb.toDataURL(),
        eye: frame.getViewerPose(renderer.xr.getReferenceSpace()!)?.views[i]?.eye,
        pose: view.matrixWorld.toArray(),
        frame: frames + 1,
        gl: gl.getError(),
      };
    });
    Object.assign(window, { captures });
  }
  if (frame) {
    state.frames = ++frames;
    state.views = views = eyes.length;
  }
  if (t - lastStats > 250) {
    lastStats = t;
    el('stats').textContent = [
      state.blend,
      views ? views + ' views' : 'preview',
      state.cuts + ' walls affected',
      Math.round(board.scale.x * 48000) + ' mm / hex',
    ].join(' · ');
  }
});
async function enter(mode: XRSessionMode) {
  if (session) return;
  try {
    const s = await navigator.xr!.requestSession(mode, {
      optionalFeatures: ['local-floor', 'anchors', 'hit-test'],
    });
    session = s;
    Object.assign(window, { captures: [] });
    state.callbacks = 0;
    frames = views = state.frames = state.views = 0;
    state.features = s.enabledFeatures ?? [];
    state.blend = s.environmentBlendMode;
    s.addEventListener(
      'end',
      () => {
        session = undefined;
        views = 0;
        grab = undefined;
        orbit.enabled = true;
        state.blend = 'desktop';
        el('status').textContent = 'Desktop preview';
        hands.forEach((h) => (h.click = h.held = false));
        renderer.setClearColor(0x101819, 1);
        requestAnimationFrame(reset);
      },
      { once: true },
    );
    let type: XRReferenceSpaceType = 'local-floor';
    try {
      await s.requestReferenceSpace(type);
    } catch {
      type = 'local';
    }
    renderer.xr.setReferenceSpaceType(type);
    renderer.setClearColor(0, s.environmentBlendMode === 'alpha-blend' ? 0 : 1);
    orbit.enabled = false;
    reset();
    await renderer.xr.setSession(s);
    renderer.xr.getReferenceSpace()?.addEventListener('reset', () => {
      if (!anchor) reset();
    });
    el('status').textContent = [mode, state.blend, ...state.features].join(' · ');
  } catch (e) {
    el('status').textContent = String(e);
    if (session) void (session as XRSession).end();
  }
}
for (const [id, mode] of [
  ['vr', 'immersive-vr'],
  ['ar', 'immersive-ar'],
] as const) {
  const button = el(id) as HTMLButtonElement;
  button.onclick = () => void enter(mode);
  const check = async () => {
    button.disabled = !(await navigator.xr?.isSessionSupported(mode).catch(() => false));
  };
  navigator.xr?.addEventListener('devicechange', check);
  void check();
}
el('status').textContent = navigator.xr ? 'Desktop preview' : 'Preview · WebXR unavailable';
