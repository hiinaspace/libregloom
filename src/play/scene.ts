// The play table's 3D view: the dressed scenario board plus standees that
// follow the seat view. Clicking or dragging reports figures and hexes back to
// the page; it never changes game state itself.
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hexKey, hexToWorld, type Hex } from '../hex';
import { heroRecipe, monsterRecipe } from '../art/kit';
import { Torchlight } from '../art/torchlight';
import { drawBoard, frameBoard, ring, standFigure, tileGeometry, type Pickable } from '../art/scenario-board';
import type { FigureView, PlayView } from './rules';

type Figures = PlayView['figures'];
export type Pick = { figure?: string; hex?: Hex; prop?: string };

const markGeometry = new T.RingGeometry(.66, .8, 40);
const actorMark = new T.MeshBasicMaterial({ color: '#c9a24d', side: T.DoubleSide, transparent: true, opacity: .95 });
const targetMark = new T.MeshBasicMaterial({ color: '#d94f63', side: T.DoubleSide, transparent: true, opacity: .95 });
const hintMaterial = new T.MeshBasicMaterial({ color: '#4ec98f', transparent: true, opacity: .28, depthWrite: false });
const hintGeometry = new T.CircleGeometry(.8, 6);
// The engine's monster plan: its route, where it may end, and whom it may attack.
const routeMaterial = new T.MeshBasicMaterial({ color: '#c9a24d', transparent: true, opacity: .32, depthWrite: false });
const destinationMaterial = new T.MeshBasicMaterial({ color: '#f0cf6e', transparent: true, opacity: .62, depthWrite: false });
export type PlanMarks = { route: Hex[]; destinations: Hex[]; targets: string[]; /** Hexes of an area being placed, and figures picked as targets. */ area?: Hex[] };
const areaMaterial = new T.MeshBasicMaterial({ color: '#d94f63', transparent: true, opacity: .42, depthWrite: false });

function plateKey(f: FigureView, selected: boolean) {
  return `${f.kind}|${f.name}|${f.standee}|${f.elite}|${f.hp}/${f.maxHp}|${f.conditions.join(',')}|${selected}`;
}

function unitPlate(f: FigureView, selected: boolean) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const isHero = f.kind !== 'monster';
  const isElite = f.kind === 'monster' && f.elite;
  const baseName = f.kind === 'monster'
    ? f.name.replace(new RegExp(`\\s*#?${f.standee}$`), '').trim()
    : f.name;
  const nameText = (f.kind === 'monster'
    ? `${baseName} #${f.standee}${isElite ? '★' : ''}`
    : baseName);
  const hpText = `${f.hp}/${f.maxHp}`;

  const nameFont = '600 22px "Cinzel", Georgia, serif';
  const hpFont = '500 20px "Roboto Mono", monospace';
  const condFont = '700 16px "Roboto Mono", monospace';

  ctx.font = nameFont;
  const nameW = Math.ceil(ctx.measureText(nameText).width);
  ctx.font = hpFont;
  const hpW = Math.ceil(ctx.measureText(hpText).width);

  const padX = 16;
  const gap = 18;
  const hasConds = f.conditions.length > 0;
  let condRowW = 0;
  if (hasConds) {
    ctx.font = condFont;
    for (const c of f.conditions.slice(0, 3)) {
      condRowW += Math.ceil(ctx.measureText(c.toUpperCase()).width) + 18;
    }
  }

  const w = Math.max(196, nameW + hpW + gap + padX * 2, condRowW + padX * 2);
  const h = hasConds ? 94 : 62;
  canvas.width = w;
  canvas.height = h;

  // Forged-slate plate background
  ctx.fillStyle = 'rgba(10, 14, 20, 0.92)';
  ctx.beginPath();
  ctx.roundRect(2, 2, w - 4, h - 4, 8);
  ctx.fill();

  // Inner subtle frame
  ctx.strokeStyle = '#161c24';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(4, 4, w - 8, h - 8, 6);
  ctx.stroke();

  // Outer border (hero jade, normal iron-slate, elite gold, selected brass)
  ctx.strokeStyle = selected
    ? '#d8b45c'
    : isElite
      ? 'rgba(245, 211, 102, 0.65)'
      : isHero
        ? 'rgba(78, 201, 143, 0.45)'
        : '#222a36';
  ctx.lineWidth = selected ? 3 : 2;
  ctx.beginPath();
  ctx.roundRect(2, 2, w - 4, h - 4, 8);
  ctx.stroke();

  // Name & HP text
  ctx.font = nameFont;
  ctx.fillStyle = isElite ? '#f5d366' : '#eef1f6';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(nameText, padX, 24);

  ctx.font = hpFont;
  ctx.fillStyle = '#9aa4b4';
  ctx.textAlign = 'right';
  ctx.fillText(hpText, w - padX, 24);

  // HP bar track
  const barX = padX;
  const barY = 42;
  const barW = w - padX * 2;
  const barH = 8;
  ctx.fillStyle = '#161c24';
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, barH, 4);
  ctx.fill();

  // HP bar fill
  const ratio = Math.max(0, Math.min(1, f.hp / Math.max(1, f.maxHp)));
  if (ratio > 0) {
    const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    if (isHero) {
      grad.addColorStop(0, '#2c7a56');
      grad.addColorStop(1, '#4ec98f');
    } else if (isElite) {
      grad.addColorStop(0, '#b58c1f');
      grad.addColorStop(1, '#f5d366');
    } else {
      grad.addColorStop(0, '#8c2838');
      grad.addColorStop(1, '#d94f63');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(8, barW * ratio), barH, 4);
    ctx.fill();
  }

  // Condition tags row
  if (hasConds) {
    ctx.font = condFont;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let cx = padX;
    const cy = 60;
    for (const c of f.conditions.slice(0, 3)) {
      const label = c.toUpperCase();
      const tw = Math.ceil(ctx.measureText(label).width);
      const cw = tw + 12;
      ctx.fillStyle = 'rgba(201, 162, 77, 0.18)';
      ctx.strokeStyle = 'rgba(201, 162, 77, 0.58)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx, cy, cw, 22, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f3e4bc';
      ctx.fillText(label, cx + 6, cy + 12);
      cx += cw + 6;
    }
  }

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  const sprite = new T.Sprite(new T.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(w / 140, h / 140, 1);
  sprite.renderOrder = 10;
  return sprite;
}

export class PlayScene {
  readonly renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  readonly camera = new T.PerspectiveCamera(36, 1, .1, 400);
  private readonly scene = new T.Scene();
  private readonly orbit: OrbitControls;
  private readonly moon = new T.DirectionalLight('#a8bce6', .9);
  private readonly board = new T.Group();
  private readonly pieces = new T.Group();
  private readonly hints = new T.Group();
  private readonly planMarks = new T.Group();
  private readonly torches = new Torchlight();
  private readonly mixers = new Map<string, T.AnimationMixer>();
  private readonly figures = new Map<string, { group: T.Group; label: T.Sprite; key: string; hex: string }>();
  private pickables: Pickable[] = [];
  private boardKey = '';
  private drawing = 0;
  private framed = false;
  private top = false;
  private readonly actor = new T.Mesh(markGeometry, actorMark);
  private readonly target = new T.Mesh(markGeometry, targetMark);
  onPick: (pick: Pick) => void = () => {};
  onDrag: (figure: string, hex: Hex) => void = () => {};

  constructor(private readonly stage: HTMLElement) {
    const { renderer, scene, camera } = this;
    scene.background = new T.Color('#080b10');
    scene.fog = new T.FogExp2('#080b10', .014);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.35;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    stage.append(renderer.domElement);
    this.orbit = new OrbitControls(camera, renderer.domElement);
    this.orbit.maxPolarAngle = Math.PI * .48;
    scene.add(new T.HemisphereLight('#9aa8c4', '#3a2c20', 1.25));
    this.moon.position.set(-8, 16, 10);
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(2048, 2048);
    this.moon.shadow.bias = -.0015;
    scene.add(this.moon, this.moon.target, this.board, this.pieces, this.hints, this.planMarks, this.torches.group);
    for (const m of [this.actor, this.target]) { m.rotation.x = -Math.PI / 2; m.position.y = .13; m.visible = false; scene.add(m); }
    const clock = new T.Clock();
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), .1);
      for (const m of this.mixers.values()) m.update(dt);
      this.torches.update(clock.elapsedTime);
      renderer.render(scene, camera);
    });
    new ResizeObserver(() => {
      if (!stage.clientHeight) return;
      camera.aspect = stage.clientWidth / stage.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    }).observe(stage);
    this.listen();
  }

  /** Brings the 3D table in line with a seat view. Resolves when models have loaded. */
  async show(view: PlayView, marks: { actor?: string; target?: string; reach?: Hex[]; plan?: PlanMarks }) {
    const key = JSON.stringify([view.board.rooms.map(r => r.revealed), view.board.props.map(p => [p.id, p.open]), view.board.starts]);
    const loads: Promise<unknown>[] = [];
    if (key !== this.boardKey) {
      this.boardKey = key;
      const request = ++this.drawing;
      const picks: Pickable[] = [];
      loads.push(drawBoard(this.board, this.torches, { title: view.title, ...view.board }, picks, () => request !== this.drawing).then(() => {
        if (request !== this.drawing) return;
        this.pickables = [...picks, ...this.pickables.filter(p => p.kind === 'figure')];
        if (this.top) this.setTopView(true);
      }));
      this.pickables = [...picks, ...this.pickables.filter(p => p.kind === 'figure')];
      if (!this.framed) { frameBoard(this.board, this.camera, this.orbit.target, this.moon); this.orbit.update(); this.framed = true; }
    }
    loads.push(...this.placeFigures(view.figures, view.heroes, marks.target ?? marks.actor));
    this.mark(this.actor, view.figures.find(f => f.id === marks.actor));
    this.mark(this.target, view.figures.find(f => f.id === marks.target));
    this.hints.clear();
    for (const hex of marks.reach ?? []) {
      const m = new T.Mesh(hintGeometry, hintMaterial);
      const { x, z } = hexToWorld(hex);
      m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI / 6;
      m.position.set(x, .012, z);
      this.hints.add(m);
    }
    this.planMarks.clear();
    const flat = (geometry: T.BufferGeometry, material: T.Material, hex: Hex, y: number) => {
      const m = new T.Mesh(geometry, material);
      const { x, z } = hexToWorld(hex);
      m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI / 6;
      m.position.set(x, y, z);
      this.planMarks.add(m);
    };
    for (const hex of marks.plan?.route ?? []) flat(hintGeometry, routeMaterial, hex, .014);
    for (const hex of marks.plan?.destinations ?? []) flat(hintGeometry, destinationMaterial, hex, .02);
    for (const hex of marks.plan?.area ?? []) flat(hintGeometry, areaMaterial, hex, .024);
    for (const id of marks.plan?.targets ?? []) {
      const f = view.figures.find(x => x.id === id);
      if (f) flat(markGeometry, targetMark, f.hex, .03);
    }
    await Promise.all(loads);
  }

  private mark(mesh: T.Mesh, f?: Figures[number]) {
    mesh.visible = Boolean(f);
    if (f) { const { x, z } = hexToWorld(f.hex); mesh.position.x = x; mesh.position.z = z; }
  }

  private placeFigures(list: Figures, heroes: PlayView['heroes'], selectedId?: string) {
    const loads: Promise<unknown>[] = [];
    const seen = new Set<string>();
    for (const f of list) {
      seen.add(f.id);
      const selected = f.id === selectedId;
      const pKey = plateKey(f, selected);
      const look = `${f.kind}:${f.classId}:${f.elite}`;
      let entry = this.figures.get(f.id);
      if (entry && entry.key !== look) { entry.group.removeFromParent(); this.figures.delete(f.id); entry = undefined; }
      if (!entry) {
        // Objective tokens stand on the monsters' side unless they are escorts.
        const foe = f.kind === 'monster' || (f.kind === 'objective' && !f.ally);
        const plate = foe ? ring[f.elite ? 'elite' : 'normal'] : ring.hero;
        // The two-mini ID belongs to different heroes across editions.
        const hero = heroes.find(h => h.id === f.id);
        const recipe = foe ? monsterRecipe(f.classId) : heroRecipe(hero?.className === 'Wildfury' ? 'Wildfury' : f.classId, f.controller ?? 0);
        if (!hero && f.kind !== 'monster') delete recipe.standee;
        const { figure, loaded } = standFigure(f.hex, plate, recipe, f.kind === 'monster' ? 1.25 : 1.35);
        figure.name = f.id;
        const label = unitPlate(f, selected);
        label.userData.plateKey = pKey;
        label.position.y = 2.1;
        figure.add(label);
        this.pieces.add(figure);
        entry = { group: figure, label, key: look, hex: '' };
        this.figures.set(f.id, entry);
        this.pickables.push({ object: figure, kind: 'figure', id: f.id, hex: f.hex, text: f.label });
        loads.push(loaded.then(built => { if (built.mixer) this.mixers.set(f.id, built.mixer); if (built.light) built.light.intensity *= .5; }));
      }
      if (entry.label.userData.plateKey !== pKey) {
        const fresh = unitPlate(f, selected);
        fresh.position.copy(entry.label.position);
        entry.group.remove(entry.label);
        entry.group.add(fresh);
        entry.label = fresh;
        fresh.userData.plateKey = pKey;
      }
      if (entry.hex !== hexKey(f.hex)) {
        const { x, z } = hexToWorld(f.hex);
        entry.group.position.set(x, 0, z);
        entry.hex = hexKey(f.hex);
        const pick = this.pickables.find(p => p.kind === 'figure' && p.id === f.id);
        if (pick) pick.hex = f.hex;
      }
    }
    for (const [id, entry] of this.figures) {
      if (seen.has(id)) continue;
      entry.group.removeFromParent();
      this.figures.delete(id);
      this.mixers.delete(id);
      this.pickables = this.pickables.filter(p => !(p.kind === 'figure' && p.id === id));
    }
    return loads;
  }

  private readonly raycaster = new T.Raycaster();
  private hit(event: PointerEvent): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new T.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables.map(p => p.object), true);
    const owners = hits.map(h => this.pickables.find(p => { let o: T.Object3D | null = h.object; while (o) { if (o === p.object) return true; o = o.parent; } return false; }));
    const figure = owners.find(o => o?.kind === 'figure');
    if (figure) return { figure: figure.id, hex: figure.hex };
    const prop = owners.find(o => o?.kind === 'prop');
    const tile = owners.find(o => o?.kind === 'tile' && o.object instanceof T.Mesh && o.object.geometry === tileGeometry);
    if (prop) return { prop: prop.id, hex: prop.hex };
    return tile ? { hex: tile.hex } : null;
  }

  private listen() {
    const canvas = this.renderer.domElement;
    let down: { x: number; y: number; figure?: string } | null = null;
    canvas.addEventListener('pointerdown', event => {
      const pick = this.hit(event);
      down = { x: event.clientX, y: event.clientY, figure: pick?.figure };
      // Dragging a figure moves it instead of orbiting the camera.
      if (pick?.figure) this.orbit.enabled = false;
    });
    window.addEventListener('pointerup', event => {
      const start = down;
      down = null;
      this.orbit.enabled = true;
      if (!start || event.target !== canvas) return;
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6;
      const pick = this.hit(event);
      if (moved && start.figure && pick?.hex) this.onDrag(start.figure, pick.hex);
      else if (!moved && pick) this.onPick(pick);
    });
  }

  /** Looks straight down at the board (true) or from the usual angle (false). */
  setTopView(top: boolean) {
    this.top = top;
    const target = this.orbit.target;
    let distance = this.camera.position.distanceTo(target);
    if (top) {
      // Fit the revealed board inside the clear center of the full-bleed HUD.
      const box = new T.Box3().setFromObject(this.board);
      if (!box.isEmpty()) {
        const size = box.getSize(new T.Vector3());
        box.getCenter(target).setY(0);
        // Nudge camera target slightly south so the board sits above the bottom card hand.
        target.z += Math.max(1.5, size.z * 0.16);
        const half = Math.tan(T.MathUtils.degToRad(this.camera.fov) / 2);
        distance = Math.max((size.z / 2 + 2.5) * 2.1, ((size.x / 2 + 2.5) * 1.85) / this.camera.aspect) / half + 3;
      }
    }
    const offset = top ? new T.Vector3(0, distance, .001) : new T.Vector3(0, 1.9, 1.15).normalize().multiplyScalar(distance);
    this.camera.position.copy(target).add(offset);
    this.orbit.update();
  }

  /**
   * Pans the view (never zooms or turns it) so a hex sits inside `safe`, a rectangle of viewport pixels the HUD
   * panels leave clear. Does nothing when the hex is already inside.
   */
  keepClear(hex: Hex, safe: { left: number; top: number; right: number; bottom: number }) {
    // The first frame may not have been drawn yet: bring the camera's matrices up to date before projecting.
    if (!this.stage.clientHeight) return;
    this.camera.aspect = this.stage.clientWidth / this.stage.clientHeight;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    const at = this.screenOf(hex);
    if (![at.x, at.y].every(Number.isFinite)) return;
    const x = Math.min(Math.max(at.x, safe.left), Math.max(safe.left, safe.right));
    const y = Math.min(Math.max(at.y, safe.top), Math.max(safe.top, safe.bottom));
    if (Math.abs(x - at.x) < 1 && Math.abs(y - at.y) < 1) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ground = new T.Plane(new T.Vector3(0, 1, 0), -.1);
    const under = (sx: number, sy: number) => {
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2((sx - rect.left) / rect.width * 2 - 1, -(sy - rect.top) / rect.height * 2 + 1), this.camera);
      return ray.ray.intersectPlane(ground, new T.Vector3());
    };
    const [from, to] = [under(at.x, at.y), under(x, y)];
    if (!from || !to) return;
    const pan = from.sub(to).setY(0);
    this.camera.position.add(pan);
    this.orbit.target.add(pan);
    this.orbit.update();
  }

  /** Screen position of a hex, for tests and overlays. */
  /** The hex a figure is drawn on right now (for tests). */
  drawnHex(id: string): string | undefined { return this.figures.get(id)?.hex; }
  screenOf(hex: Hex) {
    const { x, z } = hexToWorld(hex);
    const v = new T.Vector3(x, .1, z).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (v.x + 1) / 2 * rect.width, y: rect.top + (1 - v.y) / 2 * rect.height };
  }
}
