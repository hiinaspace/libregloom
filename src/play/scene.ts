// The play table's 3D view: the dressed scenario board plus standees that
// follow the seat view. Clicking or dragging reports figures and hexes back to
// the page; it never changes game state itself.
import * as T from 'three';
import { cutout, hasSheet, loadSheet, type Cutout } from '../art/skin/standee';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeRenderer, noDraw } from '../gl';
import { hexKey, hexToWorld, worldToHex, type Hex } from '../hex';
import { miniature, instance, modelFor, packLook, portrait, cardModel } from '../art/skin/figures';
import { STUDY_SCALE } from '../art/skin/mapping';
import { token } from '../art/skin/tokens';
import { Torchlight } from '../art/torchlight';
import { FLOOR_TOP } from '../art/floor';
import { drawBoard, frameBoard, tileGeometry, type Pickable } from '../art/scenario-board';
import { ArtBoard, ART_LIFT, type ArtFigure } from '../art/skin/board';
import { artFor, library, type ArtKey } from '../art/skin/library';
import { transferStatus } from '../assets/status';
import type { FigureView, PlayView } from './rules';
import type { Ghost, PathLine, PlanMarks } from './plan-marks';
import { Plate, Plates } from './plates';
import { propLook } from '../art/prop-look';

type Figures = PlayView['figures'];
export type Pick = { figure?: string; hex?: Hex; prop?: string };

const markGeometry = new T.RingGeometry(.66, .8, 40);
const actorMark = new T.MeshBasicMaterial({ color: '#c9a24d', side: T.DoubleSide, transparent: true, opacity: .95 });
const targetMark = new T.MeshBasicMaterial({ color: '#d94f63', side: T.DoubleSide, transparent: true, opacity: .95 });
// Two selections, two looks: a thick solid ring for the figure whose hand and turn show, a thin cool outline for the one whose stats show.
const activeGeometry = new T.RingGeometry(.64, .9, 48);
const activeMark = new T.MeshBasicMaterial({ color: '#f0cf6e', side: T.DoubleSide, transparent: true, opacity: 1 });
const inspectGeometry = new T.RingGeometry(.97, 1.03, 64);
const inspectMark = new T.MeshBasicMaterial({ color: '#7fd4ff', side: T.DoubleSide, transparent: true, opacity: .95 });
const lineMaterial = (color: string) => new T.MeshBasicMaterial({ color, transparent: true, opacity: .85, depthWrite: false });
const hintMaterial = new T.MeshBasicMaterial({ color: '#4ec98f', transparent: true, opacity: .28, depthWrite: false });
const hintGeometry = new T.CircleGeometry(.8, 6);
/** The rim of a hex in reach: the fill alone is lost on a brown or mossy floor. */
const rimMaterial = new T.MeshBasicMaterial({ color: '#7df0c4', transparent: true, opacity: .85, depthWrite: false });
const rimGeometry = new T.RingGeometry(.76, .83, 6);
const trapRimMaterial = new T.MeshBasicMaterial({ color: '#ff5a3c', transparent: true, opacity: .95, depthWrite: false });
const emphasisGeometry = new T.RingGeometry(.62, .86, 6);
const emphasisMaterial = new T.MeshBasicMaterial({ color: '#fff2b8', transparent: true, opacity: .95, depthWrite: false, side: T.DoubleSide });
// The engine's monster plan: its route, where it may end, and whom it may attack.
const routeMaterial = new T.MeshBasicMaterial({ color: '#c9a24d', transparent: true, opacity: .32, depthWrite: false });
const destinationMaterial = new T.MeshBasicMaterial({ color: '#f0cf6e', transparent: true, opacity: .62, depthWrite: false });
export type { Ghost, PathLine, PlanMarks } from './plan-marks';
/** What the page wants marked on the board besides the plan. */
export type Marks = {
  /** The figure whose turn it is / who acts (gold ring). */ actor?: string;
  /** The figure whose hand and turn controls are showing (thick solid ring). */ active?: string;
  /** The figure whose stats are inspected (thin outline). */ target?: string;
  reach?: Hex[]; plan?: PlanMarks;
  /** GM batch: translucent copies where figures stood at the checkpoint. */ batch?: { figure: string; hex: Hex }[];
  /** GM batch: a line from where each moved figure stood to where it would stand. */ batchLines?: PathLine[];
  /** A rollback: figures jump to where they were, no tween. */ snap?: boolean;
};
/** Milliseconds a figure takes per hex when it walks. */
export const TWEEN_MS_PER_HEX = 200;
/** A monster's exit takes about half a second; a trap flares for a moment before it. */
export const DEATH_MS = 500;
const TRAP_MS = 260;
/** A small label that rises over a hero who has fallen. */
function exhaustedMarker() {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 72;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(10, 14, 20, .92)'; ctx.beginPath(); ctx.roundRect(2, 2, 252, 68, 10); ctx.fill();
  ctx.strokeStyle = '#d94f63'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#ffe2e6'; ctx.font = '600 34px "Cinzel", Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('Exhausted', 128, 38);
  const sprite = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(canvas), transparent: true, depthTest: false }));
  sprite.scale.set(2.6, .73, 1);
  return sprite;
}
/** Whether the player has asked for less motion; walking, reveals and camera moves then happen at once. */
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => (t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const cubeRound = (q: number, r: number): Hex => {
  let rq = Math.round(q), rr = Math.round(r); const rs = Math.round(-q - r);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return { q: rq || 0, r: rr || 0 };
};
const NEIGHBOURS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const hexDistance = (a: Hex, b: Hex) => (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2;
/** A walk from one hex to another over known floor (breadth first), or a straight line when the floor does not say. */
export function walkPath(from: Hex, to: Hex, floor: Set<string>): Hex[] {
  if (hexKey(from) === hexKey(to)) return [from];
  const prev = new Map<string, Hex | null>([[hexKey(from), null]]);
  let frontier = [from];
  for (let d = 0; d < 24 && frontier.length && !prev.has(hexKey(to)); d++) {
    const next: Hex[] = [];
    for (const h of frontier) for (const [dq, dr] of NEIGHBOURS) {
      const n = { q: h.q + dq, r: h.r + dr }, k = hexKey(n);
      if (prev.has(k) || !(floor.has(k) || k === hexKey(to))) continue;
      prev.set(k, h); next.push(n);
    }
    frontier = next;
  }
  if (prev.has(hexKey(to))) {
    const out: Hex[] = [];
    for (let at: Hex | null | undefined = to; at; at = prev.get(hexKey(at))) out.unshift(at);
    return out;
  }
  const n = hexDistance(from, to);
  return Array.from({ length: n + 1 }, (_, i) => cubeRound(from.q + (to.q - from.q) * i / n, from.r + (to.r - from.r) * i / n));
}
const areaMaterial = new T.MeshBasicMaterial({ color: '#d94f63', transparent: true, opacity: .42, depthWrite: false });
// Targets: a figure that can be picked wears a thin ring that pulses; one that is picked is filled solid, ringed in white and numbered by the order it was picked in.
const pickedFill = new T.MeshBasicMaterial({ color: '#d94f63', transparent: true, opacity: .92, depthWrite: false, side: T.DoubleSide });
const pickedRing = new T.MeshBasicMaterial({ color: '#fff4f4', transparent: true, opacity: 1, depthWrite: false, side: T.DoubleSide });
const pickedRingGeometry = new T.RingGeometry(.8, .9, 6);
const selectableGeometry = new T.RingGeometry(.74, .82, 48);
/** A round numbered badge that floats over a picked target. */
function numberBadge(n: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 96; canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff4f4'; ctx.beginPath(); ctx.arc(48, 48, 43, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 8; ctx.strokeStyle = '#c4263f'; ctx.stroke();
  ctx.fillStyle = '#8f1329'; ctx.font = '800 58px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 48, 52);
  const sprite = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(canvas), transparent: true, depthTest: false, toneMapped: false }));
  sprite.scale.set(.85, .85, 1);
  return sprite;
}

export class PlayScene {
  readonly renderer = makeRenderer({ antialias: true, preserveDrawingBuffer: true });
  readonly camera = new T.PerspectiveCamera(36, 1, .1, 400);
  private readonly scene = new T.Scene();
  private readonly orbit: OrbitControls;
  private readonly moon = new T.DirectionalLight('#a8bce6', .9);
  private readonly board = new T.Group();
  private readonly pieces = new T.Group();
  private readonly planMarks = new T.Group();
  /** Hexes the page wants stressed right now (an option the pointer is on, in the decision bar). */
  private readonly emphasis = new T.Group();
  private readonly torches = new Torchlight();
  /** The plates over the figures (page elements, kept at a steady size), and the cards an attack drew. */
  readonly plates: Plates;
  private readonly mixers = new Map<string, T.AnimationMixer>();
  private readonly figures = new Map<string, { group: T.Group; label: Plate; key: string; hex: string; art?: ArtFigure }>();
  /** The authored art for this scenario (GH2E 1 and 2, from this client's private files), when it is loaded and fits. */
  private art: ArtBoard | null = null;
  private artPending = '';
  private lastShow: { view: PlayView; marks: Marks } | null = null;
  private orbiting = false;
  private readonly hemi = new T.HemisphereLight('#9aa8c4', '#3a2c20', 1.25);
  /** Figures that have left the table and are still playing out their exit (a walk, a trap, a fade). */
  private readonly leavers = new Map<string, { group: T.Group; label: Plate; art?: ArtFigure }>();
  /** Loot coins already on the table, so a new one pops in. */
  private readonly seenLoot = new Set<string>();
  /** How long the exits of this revision take before a dropped coin pops. */
  private popAfter = 0;
  private pickables: Pickable[] = [];
  private boardKey = '';
  private drawing = 0;
  private framed = false;
  /** False until the first view has been laid out: what is there at the start is not animated in. */
  private shownOnce = false;
  private top = false;
  /** The hexes of the rooms already open. */
  private open: Hex[] = [];
  /** Where the player was looking from when they went to the top view. */
  private below: { eye: T.Vector3; target: T.Vector3 } | null = null;
  private readonly actor = new T.Mesh(markGeometry, actorMark);
  private readonly target = new T.Mesh(inspectGeometry, inspectMark);
  private readonly active = new T.Mesh(activeGeometry, activeMark);
  private readonly turns = new Map<T.Group, Cutout>();
  private readonly ghosts = new T.Group();
  private ghost: { look: string; group: T.Group } | null = null;
  private readonly batchGhosts = new Map<string, { look: string; group: T.Group }>();
  /** Figures walking: world points to pass through, when it began and how long each hex takes. */
  private readonly walks = new Map<string, { points: T.Vector3[]; start: number; perHex: number }>();
  /** Anything else in motion (a reveal, a figure appearing, the camera): called with the time, returns true when finished. */
  private readonly anims = new Set<(now: number) => boolean>();
  private readonly hints = new T.Group();
  /** Paths the page knows a figure will take, so its walk follows the real route. */
  private readonly pathHints = new Map<string, Hex[]>();
  /** Ring marks and the figure each one sits under, so a ring walks with its figure. */
  private readonly following = new Map<T.Mesh, string>();
  private floor = new Set<string>();
  private revealed = new Set<string>();
  private lastRevision = -1;
  private snapNext = false;
  /** Milliseconds per hex of a walk (tests and screenshots slow it down). */
  tweenMs = TWEEN_MS_PER_HEX;
  /** How long a door reveal takes. */
  revealMs = 750;
  onPick: (pick: Pick) => void = () => {};
  onDrag: (figure: string, hex: Hex) => void = () => {};
  /** Drawing a move: a figure the page lets the player draw a path with. The pointer going down on it and moving starts a path (instead of orbiting the camera or lifting the figure). */
  canDraw: (figure: string) => boolean = () => false;
  /** A path begins on this figure; the pointer is over a hex (null off the board) at screen x, y; the path ends where the pointer was released. */
  onPathStart: (figure: string) => void = () => {};
  onPath: (hex: Hex | null, x: number, y: number) => void = () => {};
  onPathEnd: (hex: Hex | null) => void = () => {};
  private pathing: { figure: string } | null = null;
  /** Target rings that breathe, to tell a figure that can be picked from one that is. */
  private readonly pulsers: T.Mesh[] = [];
  /** Whether this figure may be picked up and dragged (GM mode), and whether a hex is a place it may be dropped. */
  canDrag: (figure: string) => boolean = () => false;
  canDrop: (figure: string, hex: Hex) => boolean = () => true;
  /** A figure dropped off the board (GM mode removes it). */
  onDragOff: (figure: string) => void = () => {};
  /** The drag in progress, for the page's note beside the pointer: where it would land (null off the board). A token (trap, coins, obstacle) names `prop` and leaves `figure` empty. */
  onDragState: (state: { figure: string; prop?: string; hex: Hex | null; ok: boolean; x: number; y: number } | null) => void = () => {};
  /** Whether a token on the board (a trap, coins, an obstacle, ...) may be picked up and dragged (GM mode), and whether a hex is a place it may be dropped. */
  canDragProp: (prop: string) => boolean = () => false;
  canDropProp: (prop: string, hex: Hex) => boolean = () => true;
  /** A token dropped on a hex, and one dropped off the board (GM mode removes it). */
  onDragProp: (prop: string, hex: Hex) => void = () => {};
  onDragPropOff: (prop: string) => void = () => {};
  private readonly dropMark = new T.Mesh(hintGeometry, new T.MeshBasicMaterial({ color: '#6fd6a4', transparent: true, opacity: .55, depthWrite: false }));
  private dragging: { id: string; group: T.Group } | null = null;
  /** A token being dragged: a copy of its look follows the pointer, the one on the board stays until it is dropped. */
  private draggingProp: { id: string; look: T.Object3D } | null = null;
  /** The pointer moved over the board: what is under it (null off the board or over something that is not pickable). */
  onHover: (pick: Pick | null) => void = () => {};
  /** Called after each drawn frame (the page keeps popups beside the figures they are about). */
  onFrame: () => void = () => {};

  constructor(private readonly stage: HTMLElement) {
    const { renderer, scene, camera } = this;
    scene.background = new T.Color('#080b10');
    scene.fog = new T.FogExp2('#080b10', .014);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.35;
    // Test-only (set by playwright.config.ts for software-GL runs): no shadows, and a drawn frame at most every 100 ms.
    const lowfx = import.meta.env.VITE_TEST_LOWFX === '1' && !noDraw;
    renderer.shadowMap.enabled = !lowfx;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    stage.append(renderer.domElement);
    this.plates = new Plates(stage, scene, camera);
    this.orbit = new OrbitControls(camera, renderer.domElement);
    this.orbit.maxPolarAngle = Math.PI * .48;
    this.orbit.addEventListener('start', () => { this.orbiting = true; });
    this.orbit.addEventListener('end', () => { this.orbiting = false; });
    scene.add(this.hemi);
    this.moon.position.set(-8, 16, 10);
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(2048, 2048);
    this.moon.shadow.bias = -.0015;
    scene.add(this.moon, this.moon.target, this.board, this.pieces, this.hints, this.planMarks, this.emphasis, this.ghosts, this.torches.group);
    this.dropMark.rotation.x = -Math.PI / 2; this.dropMark.rotation.z = Math.PI / 6; this.dropMark.visible = false;
    scene.add(this.dropMark);
    for (const m of [this.actor, this.target, this.active]) { m.rotation.x = -Math.PI / 2; m.position.y = .13; m.visible = false; scene.add(m); }
    const clock = new T.Clock();
    let lastDraw = 0;
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), .1);
      for (const m of this.mixers.values()) m.update(dt);
      this.torches.update(clock.elapsedTime);
      this.step(performance.now());
      if (this.art) {
        if (!this.orbiting && !this.anims.size && this.art.stale(camera)) this.art.settle(camera);
        this.art.faceAll(camera);
      }
      for (const [group, sprite] of this.turns) {
        if (!group.parent) this.turns.delete(group);
        else sprite.face(group.position, group.rotation.y, camera);
      }
      if (lowfx && performance.now() - lastDraw < 100) camera.updateMatrixWorld();
      else { lastDraw = performance.now(); renderer.render(scene, camera); }
      this.plates.update();
      this.onFrame();
    });
    new ResizeObserver(() => {
      if (!stage.clientHeight) return;
      camera.aspect = stage.clientWidth / stage.clientHeight;
      this.clearOfPanels();
      renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    }).observe(stage);
    this.listen();
    // Art that arrives after the first draw (a late load) redraws the table; a table held back for it goes on.
    library.listeners.add(() => { this.artChanged(); if (this.lastShow) void this.show(this.lastShow.view, this.lastShow.marks); });
  }

  /** Brings the 3D table in line with a seat view. Resolves when models have loaded. */
  async show(view: PlayView, marks: Marks) {
    this.lastShow = { view, marks };
    // A client that is going to get the scenario's art waits for it: the plain board is not shown for a second and then replaced.
    await this.waitForArt(view);
    const art = this.useArt(view);
    // A scenario with authored art never shows the stand-in board: without the art there is a plain statement of what is missing.
    const wanted = artFor(view.art);
    if (wanted && !art && !this.artPendingFor(wanted)) { this.missingArt(wanted); return; }
    this.missingArt(null);
    const key = JSON.stringify([view.board.rooms.map(r => r.revealed), view.board.props.map(p => [p.id, p.open]), view.board.starts, art ? `${art.key}:${library.revision}` : '']);
    const loads: Promise<unknown>[] = [];
    // Floor a figure can walk over, and which tiles are new since the last draw.
    const floor = new Set(view.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles.map(hexKey)));
    for (const p of view.board.props) if (p.kind === 'door' && p.open) floor.add(hexKey(p.hex));
    const fresh = this.boardKey === '' ? new Set<string>() : new Set([...floor].filter(k => !this.revealed.has(k)));
    this.floor = floor;
    const snap = marks.snap || (this.lastRevision >= 0 && view.revision < this.lastRevision);
    this.lastRevision = view.revision;
    this.snapNext = snap;
    this.exits(view);
    const reveal = fresh.size > 0 && !snap && !calm() && this.shownOnce;
    this.lighting(Boolean(art));
    if (key !== this.boardKey) {
      this.boardKey = key;
      const request = ++this.drawing;
      const picks: Pickable[] = [];
      // The authored art, when this client has it for the scenario; otherwise the plain board.
      const drawn = art
        ? (this.torches.clear(), Promise.resolve(art.draw(this.board, { title: view.title, ...view.board }, picks, { animate: reveal, ms: this.revealMs, run: step => { this.anims.add(step); } })))
        : drawBoard(this.board, this.torches, { title: view.title, ...view.board }, picks, () => request !== this.drawing);
      // The tiles are laid down synchronously; the new room's rise from below the table.
      if (reveal && !art) this.riseIn(picks, fresh, view);
      if (reveal && art) this.easeCameraTo([...fresh].map(k => { const [q, r] = k.split(',').map(Number); return { q, r }; }), this.revealMs * .25, this.revealMs);
      this.revealed = new Set(floor);
      loads.push(drawn.then(() => {
        if (request !== this.drawing) return;
        this.pickables = [...picks, ...this.pickables.filter(p => p.kind === 'figure')];
        this.popCoins(picks, view, snap);
        if (this.top) this.setTopView(true);
        art?.settle(this.camera);
      }));
      this.pickables = [...picks, ...this.pickables.filter(p => p.kind === 'figure')];
      this.open = view.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles);
      if (!this.framed) {
        // Look at the rooms already open, not at the whole board with its rooms still in the dark.
        const focus = new T.Box3();
        const open = view.board.rooms.filter(r => r.revealed).flatMap(r => r.tiles);
        // Coming back to a table with several rooms open: look at the ones with figures in them.
        const held = new Set(view.figures.map(f => hexKey(f.hex)));
        const busy = view.board.rooms.filter(r => r.revealed && r.tiles.some(t => held.has(hexKey(t)))).flatMap(r => r.tiles);
        const focused = busy.length ? busy : open;
        for (const h of focused) { const { x, z } = hexToWorld(h); focus.expandByPoint(new T.Vector3(x, 0, z)); }
        // Doors too: they sit on the edge of the next room, and the table clicks them. Only those on an open room: a door
        // deeper in the board would pull the frame toward rooms nobody can see yet and leave the open one low on the screen.
        const floor = new Set(focused.map(hexKey));
        const near = (h: Hex) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].some(([q, r]) => floor.has(hexKey({ q: h.q + q, r: h.r + r })));
        for (const p of view.board.props) if (p.kind === 'door' && near(p.hex)) { const { x, z } = hexToWorld(p.hex); focus.expandByPoint(new T.Vector3(x, 0, z)); }
        focus.expandByScalar(3);
        frameBoard(art ? art.proxies : this.board, this.camera, this.orbit.target, this.moon, focus);
        // The decision bar covers the bottom of the screen: put the room a little higher with the art (move the view toward the camera).
        if (art) { const dz = Math.max(.7, focus.getSize(new T.Vector3()).z * .08); this.orbit.target.z += dz; this.camera.position.z += dz; }
        this.orbit.update(); this.fitTo(focused); this.framed = true; }
    }
    loads.push(...this.placeFigures(view.figures, marks.target ?? marks.actor, reveal ? this.revealMs * .7 : 0));
    this.art?.occupy(view.figures.filter(f => f.alive).map(f => hexKey(f.hex)));
    this.mark(this.actor, view.figures.find(f => f.id === marks.actor && f.id !== marks.active));
    this.mark(this.target, view.figures.find(f => f.id === marks.target));
    this.mark(this.active, view.figures.find(f => f.id === marks.active));
    this.updateGhost(view, marks.plan?.ghost);
    this.updateBatchGhosts(view, marks.batch ?? []);
    this.shownOnce = true;
    this.hints.clear();
    const traps = new Set(view.board.props.filter(p => p.kind === 'trap').flatMap(p => (p.hexes ?? [p.hex]).map(hexKey)));
    for (const hex of marks.reach ?? []) {
      const m = new T.Mesh(hintGeometry, hintMaterial);
      const { x, z } = hexToWorld(hex);
      m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI / 6;
      m.position.set(x, FLOOR_TOP + .004 + this.lift, z);
      // A trap in reach keeps its own look: a red rim and no green over it.
      const trap = traps.has(hexKey(hex));
      const rim = new T.Mesh(rimGeometry, trap ? trapRimMaterial : rimMaterial);
      rim.rotation.copy(m.rotation); rim.position.copy(m.position); rim.position.y += .002;
      if (!trap) this.hints.add(m);
      this.hints.add(rim);
    }
    this.drawPlan(view, marks.plan);
    await Promise.all(loads);
  }

  /** The plan's route, destinations, area, targets and path line. */
  private drawPlan(view: PlayView, plan?: PlanMarks) {
    this.planMarks.clear();
    this.pulsers.length = 0;
    const flat = (geometry: T.BufferGeometry, material: T.Material, hex: Hex, y: number) => {
      const m = new T.Mesh(geometry, material);
      const { x, z } = hexToWorld(hex);
      m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI / 6;
      m.position.set(x, y, z);
      this.planMarks.add(m);
      return m;
    };
    for (const hex of plan?.route ?? []) flat(hintGeometry, routeMaterial, hex, FLOOR_TOP + .008 + this.lift);
    for (const hex of plan?.destinations ?? []) flat(hintGeometry, destinationMaterial, hex, FLOOR_TOP + .014 + this.lift);
    for (const hex of plan?.area ?? []) flat(hintGeometry, areaMaterial, hex, FLOOR_TOP + .02 + this.lift);
    // Can be picked: a thin ring that breathes. Picked: filled solid, ringed white, numbered in the order picked.
    for (const id of plan?.targets ?? []) {
      const f = view.figures.find(x => x.id === id);
      if (f) this.pulsers.push(flat(selectableGeometry, targetMark.clone(), f.hex, FLOOR_TOP + .026 + this.lift));
    }
    (plan?.picked ?? []).forEach((id, i, all) => {
      const f = view.figures.find(x => x.id === id);
      if (!f) return;
      flat(hintGeometry, pickedFill, f.hex, FLOOR_TOP + .02 + this.lift);
      flat(pickedRingGeometry, pickedRing, f.hex, FLOOR_TOP + .03 + this.lift);
      const badge = numberBadge(i + 1);
      const { x, z } = hexToWorld(f.hex);
      badge.position.set(x, 2.35, z);
      badge.userData.picked = all.length;
      this.planMarks.add(badge);
    });
    const line = plan?.line;
    if (line && line.path.length > 1) this.planMarks.add(this.ribbon(line.path, line.color ?? '#f0cf6e', line.arrow ? .2 : line.bold ? .2 : .13, Boolean(line.arrow)));
    // The GM batch's lines, from where each moved figure stood to where it would stand (kept when only the plan is redrawn).
    for (const l of this.lastShow?.marks.batchLines ?? []) if (l.path.length > 1) this.planMarks.add(this.ribbon(l.path, l.color ?? '#9fd0ff', .1, Boolean(l.arrow)));
  }
  /** Redraws only the plan marks and the ghost (a path being drawn changes with every hex the pointer crosses). */
  setPlan(plan?: PlanMarks) {
    const last = this.lastShow;
    if (!last) return;
    last.marks = { ...last.marks, plan };
    this.updateGhost(last.view, plan?.ghost);
    this.drawPlan(last.view, plan);
  }
  /** Test hook: marks on the targets, by kind. */
  targetMarks() { return { selectable: this.pulsers.length, picked: this.planMarks.children.filter(c => c instanceof T.Sprite).length }; }

  /** Rings the given hexes brightly (replacing any earlier emphasis); an empty list clears it. */
  emphasize(hexes: Hex[]) {
    this.emphasis.clear();
    for (const hex of hexes) {
      const m = new T.Mesh(emphasisGeometry, emphasisMaterial);
      const { x, z } = hexToWorld(hex);
      m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI / 6;
      m.position.set(x, FLOOR_TOP + .03 + this.lift, z);
      this.emphasis.add(m);
    }
  }
  /** How many hexes are emphasised (for tests). */
  emphasized() { return this.emphasis.children.length; }

  /** Tells the scene a figure is about to walk this path (its first hex is where it stands now), so the walk follows it. */
  hintPath(id: string, path: Hex[]) { if (path.length > 1) this.pathHints.set(id, path); }
  /** Where a hex is on the table, in world units (for tests). */
  hexWorld(hex: Hex) { return hexToWorld(hex); }
  /** Whether any figure is walking or anything is rising in (for tests). */
  moving() { return this.walks.size > 0 || this.anims.size > 0; }

  /**
   * Plays out the figures that left the table in this revision. A forced move walks to where the figure fell (the push tween), a
   * trap flashes, then it sinks and fades over half a second, a hero tips over with a short marker, and a coin it dropped pops in.
   * A rollback or reduced motion skips all of it: they are simply gone.
   */
  private exits(view: PlayView) {
    const quick = this.snapNext || calm() || !this.shownOnce;
    if (this.snapNext) { for (const l of this.leavers.values()) l.group.removeFromParent(); this.leavers.clear(); }
    this.popAfter = 0;
    for (const g of view.fallen) {
      const entry = this.figures.get(g.id);
      if (!entry || quick) continue;
      this.figures.delete(g.id);
      this.mixers.delete(g.id);
      this.pickables = this.pickables.filter(p => !(p.kind === 'figure' && p.id === g.id));
      this.leavers.set(g.id, { group: entry.group, label: entry.label, art: entry.art });
      const from = entry.hex ? entry.hex.split(',').map(Number) : null;
      const start = from ? { q: from[0], r: from[1] } : null;
      const hops = start && hexKey(start) !== hexKey(g.hex) ? Math.max(1, hexDistance(start, g.hex)) : 0;
      this.popAfter = Math.max(this.popAfter, hops * this.tweenMs + (g.trap ? TRAP_MS : 0) + (g.kind === 'hero' ? 0 : 120));
      this.leave(g.id, entry, start, g);
    }
  }

  private leave(id: string, entry: { group: T.Group; label: Plate; art?: ArtFigure }, from: Hex | null, g: PlayView['fallen'][number]) {
    entry.label.visible = false;
    entry.art?.freeze();
    const group = entry.group;
    const fadeMats: { mat: T.Material; base: number }[] = [];
    group.traverse(o => {
      const m = o as T.Mesh;
      if (!m.isMesh) return;
      const own = (mat: T.Material) => { const c = mat.clone(); c.transparent = true; fadeMats.push({ mat: c, base: c.opacity }); return c; };
      m.material = Array.isArray(m.material) ? m.material.map(own) : own(m.material);
    });
    const opacity = (k: number) => { for (const f of fadeMats) f.mat.opacity = f.base * k; };
    const walking = from !== null && hexKey(from) !== hexKey(g.hex);
    if (walking) this.walk(id, group, from, g.hex);
    const hero = g.kind === 'hero';
    let phase = walking ? 0 : 1, t0 = performance.now(), ring: T.Mesh | null = null, marker: T.Sprite | null = null;
    const base = group.position.clone();
    let baseY = base.y;
    this.anims.add(now => {
      if (!this.leavers.has(id)) { ring?.removeFromParent(); marker?.removeFromParent(); return true; }
      if (phase === 0) {
        if (this.walks.has(id)) return false;
        phase = 1; t0 = now;
      }
      if (phase === 1) {
        // The trap it fell into: a red ring flares on the hex.
        if (g.trap && !ring) {
          ring = new T.Mesh(markGeometry, targetMark);
          const { x, z } = hexToWorld(g.hex);
          ring.rotation.x = -Math.PI / 2; ring.position.set(x, FLOOR_TOP + .03 + this.lift, z);
          this.planMarks.add(ring);
        }
        const k = Math.min(1, (now - t0) / TRAP_MS);
        if (ring) ring.scale.setScalar(.6 + 1.1 * k);
        if (k < 1 && g.trap) return false;
        ring?.removeFromParent(); ring = null;
        phase = 2; t0 = now; baseY = group.position.y;
        if (hero) { marker = exhaustedMarker(); const { x, z } = hexToWorld(g.hex); marker.position.set(x, 2.3, z); this.scene.add(marker); }
      }
      const total = hero ? 900 : DEATH_MS;
      const k = Math.min(1, (now - t0) / total);
      if (hero) {
        // Tips over sideways, then the body fades.
        const tip = Math.min(1, k / .55);
        group.rotation.z = (Math.PI / 2) * (1 - Math.pow(1 - tip, 3));
        group.position.y = baseY + .22 * Math.sin(Math.PI * tip);
        opacity(k < .55 ? 1 : 1 - (k - .55) / .45);
        if (marker) { marker.position.y = 2.3 + .5 * k; (marker.material as T.SpriteMaterial).opacity = k < .7 ? 1 : 1 - (k - .7) / .3; }
      } else {
        const e = k * k;
        group.position.y = baseY - .7 * e;
        group.scale.setScalar(1 - .35 * e);
        opacity(1 - k);
      }
      if (k < 1) return false;
      group.removeFromParent();
      marker?.removeFromParent();
      this.leavers.delete(id);
      return true;
    });
  }

  /** A coin that turned up on the table pops in with a small bounce, once the figure that dropped it has gone. */
  private popCoins(picks: Pickable[], view: PlayView, snap: boolean) {
    const fresh = view.board.props.filter(p => p.kind === 'loot' && !this.seenLoot.has(p.id));
    for (const p of view.board.props) if (p.kind === 'loot') this.seenLoot.add(p.id);
    if (!fresh.length || snap || calm() || !this.shownOnce) return;
    const start = performance.now() + this.popAfter;
    for (const p of fresh) {
      const pick = picks.find(x => x.kind === 'prop' && x.id === p.id);
      if (!pick) continue;
      const o = pick.object, y0 = o.position.y, s0 = o.scale.x;
      o.visible = false;
      this.anims.add(now => {
        if (now < start) return false;
        o.visible = true;
        const k = Math.min(1, (now - start) / 420);
        o.scale.setScalar(s0 * (k < .6 ? 1.3 * (k / .6) : 1.3 - .3 * ((k - .6) / .4)));
        o.position.y = y0 + .5 * Math.sin(Math.PI * Math.min(1, k * 1.2));
        if (k >= 1) { o.scale.setScalar(s0); o.position.y = y0; return true; }
        return false;
      });
    }
  }

  private step(now: number) {
    for (const [id, w] of this.walks) {
      const entry = this.figures.get(id) ?? this.leavers.get(id);
      const hops = w.points.length - 1;
      const t = Math.min(1, (now - w.start) / (w.perHex * hops));
      if (!entry) { this.walks.delete(id); continue; }
      const at = t * hops, i = Math.min(hops - 1, Math.floor(at)), f = at - i;
      const a = w.points[i], b = w.points[i + 1];
      entry.group.position.set(a.x + (b.x - a.x) * f, Math.sin(Math.PI * f) * .12, a.z + (b.z - a.z) * f);
      if (t >= 1) { const end = w.points[hops]; entry.group.position.set(end.x, 0, end.z); this.walks.delete(id); }
    }
    for (const [mesh, id] of this.following) {
      const entry = this.figures.get(id);
      if (entry) { mesh.position.x = entry.group.position.x; mesh.position.z = entry.group.position.z; }
    }
    for (const m of this.pulsers) {
      const k = .5 + .5 * Math.sin(now / 260);
      m.scale.setScalar(1 + .1 * k);
      (m.material as T.MeshBasicMaterial).opacity = .55 + .45 * k;
    }
    for (const a of [...this.anims]) if (a(now)) this.anims.delete(a);
  }

  private walk(id: string, group: T.Group, from: Hex, to: Hex) {
    const hint = this.pathHints.get(id);
    this.pathHints.delete(id);
    let path = hint && hexKey(hint[0]) === hexKey(from) && hexKey(hint.at(-1)!) === hexKey(to) ? hint : walkPath(from, to, this.floor);
    if (path.length > 14) path = [from, to];
    const points = path.map(h => { const { x, z } = hexToWorld(h); return new T.Vector3(x, 0, z); });
    // Keep the figure where it is drawn now (mid-walk, a new order starts from there).
    this.walks.set(id, { points: [group.position.clone().setY(0), ...points.slice(1)], start: performance.now(), perHex: this.tweenMs });
  }

  /** A figure that was not on the table before: it rises out of the floor (after `delay` ms) and pops to size. */
  private appear(group: T.Group, delay: number) {
    const start = performance.now() + delay;
    group.visible = false;
    this.anims.add(now => {
      if (now < start) return false;
      group.visible = true;
      const t = Math.min(1, (now - start) / 420);
      const e = 1 - Math.pow(1 - t, 3);
      group.scale.setScalar(.2 + .8 * e);
      group.position.y = (1 - e) * -.9;
      if (t >= 1) { group.scale.setScalar(1); group.position.y = 0; return true; }
      return false;
    });
  }

  /** The tiles (and walls and doors) of a room that just opened come up from below the table, nearest the door first, then the camera makes room. */
  private riseIn(picks: Pickable[], fresh: Set<string>, view: PlayView) {
    const newHex = picks.filter(p => p.hex && fresh.has(hexKey(p.hex)) && (p.kind === 'tile' || p.kind === 'wall'));
    const door = view.board.props.find(p => p.kind === 'door' && p.open && !this.revealed.has(hexKey(p.hex)));
    const centre = door?.hex ?? [...fresh].map(k => { const [q, r] = k.split(',').map(Number); return { q, r }; })[0];
    const start = performance.now();
    const ms = this.revealMs;
    const items = newHex.map(p => {
      const base = p.object.position.y;
      const d = Math.min(hexDistance(p.hex!, centre), 8);
      p.object.position.y = base - 1.6; p.object.scale.setScalar(.6);
      return { object: p.object, base, delay: d * (ms * .3 / 8) };
    });
    this.anims.add(now => {
      let live = false;
      for (const it of items) {
        const t = Math.min(1, Math.max(0, (now - start - it.delay) / (ms * .6)));
        const e = 1 - Math.pow(1 - t, 3);
        it.object.position.y = it.base - 1.6 * (1 - e);
        it.object.scale.setScalar(.6 + .4 * e);
        if (t < 1) live = true;
      }
      return !live;
    });
    this.easeCameraTo([...fresh].map(k => { const [q, r] = k.split(',').map(Number); return { q, r }; }), ms * .25, ms);
  }

  /** The part of the stage no panel covers, in pixels: the hand on the left, the elements on the right, the tabs above, the decision bar below. */
  private clearArea() {
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    const wide = w >= 1100;
    return { w, h, left: wide ? 504 : 0, right: w - (wide ? 76 : 0), top: w < 1400 ? 142 : w <= 1700 ? 92 : 120, bottom: h - Math.min(150, h * .2) };
  }
  /** Moves the picture so that what the camera looks at is in the middle of the clear part, not of the whole window. */
  private clearOfPanels() {
    const c = this.clearArea();
    const dx = Math.round((c.left + c.right - c.w) / 2);
    if (dx) this.camera.setViewOffset(c.w, c.h, -dx, 0, c.w, c.h); else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }
  /** Whether a projected point is in the clear part. */
  private isClear(v: T.Vector3) {
    const c = this.clearArea();
    const x = (v.x + 1) / 2 * c.w, y = (1 - v.y) / 2 * c.h;
    return x > c.left && x < c.right && y > c.top && y < c.bottom;
  }
  /** Comes as close as keeps every hex in the clear part. */
  private fitTo(hexes: Hex[]) {
    if (!this.stage.clientHeight || !hexes.length) return;
    this.camera.aspect = this.stage.clientWidth / this.stage.clientHeight; this.clearOfPanels();
    const world = hexes.flatMap(h => { const { x, z } = hexToWorld(h); return [-1, 1].flatMap(s => [new T.Vector3(x + s, 0, z), new T.Vector3(x, 0, z + s)]); });
    const offset = this.camera.position.clone().sub(this.orbit.target);
    for (let scale = .7; scale < 2; scale *= 1.05) {
      this.camera.position.copy(this.orbit.target).addScaledVector(offset, scale);
      this.camera.updateMatrixWorld(true);
      if (world.every(p => this.isClear(p.clone().project(this.camera)))) break;
    }
    this.orbit.update();
  }

  /** Eases the camera (pan, then back off if needed) until every hex in the list is comfortably on screen. Does nothing when they already are. */
  easeCameraTo(hexes: Hex[], delay = 0, duration = 800) {
    if (!hexes.length || !this.stage.clientHeight || calm()) return;
    const world = hexes.map(h => { const { x, z } = hexToWorld(h); return new T.Vector3(x, 0, z); });
    const probe = this.camera.clone();
    probe.aspect = this.stage.clientWidth / this.stage.clientHeight; probe.updateProjectionMatrix(); probe.updateMatrixWorld(true);
    const inside = (cam: T.PerspectiveCamera) => world.every(p => { const v = p.clone().project(cam); return this.isClear(v); });
    if (inside(probe)) return;
    const target0 = this.orbit.target.clone(), pos0 = this.camera.position.clone();
    const box = new T.Box3().setFromPoints(world);
    const centre = box.getCenter(new T.Vector3());
    const offset = pos0.clone().sub(target0);
    const target1 = target0.clone().lerp(centre, .6);
    let scale = 1, pos1 = target1.clone().add(offset);
    for (let i = 0; i < 14; i++) {
      probe.position.copy(pos1); probe.lookAt(target1); probe.updateMatrixWorld(true);
      if (inside(probe)) break;
      scale *= 1.1; pos1 = target1.clone().add(offset.clone().multiplyScalar(scale));
    }
    const start = performance.now() + delay;
    this.orbit.enabled = false;
    this.anims.add(now => {
      if (now < start) return false;
      const t = Math.min(1, (now - start) / duration), e = ease(t);
      this.orbit.target.lerpVectors(target0, target1, e);
      this.camera.position.lerpVectors(pos0, pos1, e);
      this.orbit.update();
      if (t >= 1) { this.orbit.enabled = true; return true; }
      return false;
    });
  }

  /** Slides the view so a hex is at the centre of the table (a hero tab was clicked). */
  focusOn(hex: Hex) {
    const { x, z } = hexToWorld(hex);
    const target0 = this.orbit.target.clone(), pos0 = this.camera.position.clone();
    const pan = new T.Vector3(x - target0.x, 0, z - target0.z);
    if (pan.length() < .05) return;
    if (calm()) { this.orbit.target.add(pan); this.camera.position.add(pan); this.orbit.update(); return; }
    const start = performance.now();
    this.anims.add(now => {
      const t = Math.min(1, (now - start) / 420), e = ease(t);
      this.orbit.target.copy(target0).addScaledVector(pan, e);
      this.camera.position.copy(pos0).addScaledVector(pan, e);
      this.orbit.update();
      return t >= 1;
    });
  }

  private packModel(f: FigureView) {
    const pack = library.pack.value;
    const look = packLook(pack, f.classId, f.kind);
    if (look) return { model: pack!.models.get(look.name)!, spectral: look.spectral };
    const card = portrait(pack, f.classId, f.kind, this.lastShow?.view.art?.edition);
    return card && { model: cardModel(card), spectral: false };
  }
  private stand(f: FigureView, hex: Hex) {
    const unit = f.classId.split(':').pop()!;
    const model = modelFor(f.classId, f.kind);
    const directional = f.kind === 'monster' && hasSheet(unit) &&
      !(model && library.pack.value?.models.has(model));
    const source = this.packModel(f);
    const body = source ? instance(source.model, source.spectral) : token(f.classId, f.kind);
    const hero = f.kind !== 'monster' && (f.kind !== 'objective' || f.ally);
    const figure = new T.Group();
    const stand = miniature(body, Boolean(hero), undefined, f.elite);
    stand.scale.setScalar(STUDY_SCALE);
    figure.add(stand);
    const { x, z } = hexToWorld(hex);
    figure.position.set(x, 0, z);
    const loaded: Promise<{ mixer?: T.AnimationMixer; light?: T.PointLight }> = directional
      ? loadSheet(unit).then(sheet => {
          const sprite = cutout(sheet);
          stand.remove(body);
          sprite.root.position.y = 3.2;
          stand.add(sprite.root);
          this.turns.set(figure, sprite);
          return {};
        }).catch(() => ({}))
      : Promise.resolve({});
    return { figure, loaded };
  }
  /** A figure in the authored art's style: the same group (id, plate, movement) with the art as its visual. */
  private standArt(hex: Hex, art: ArtFigure) {
    const { x, z } = hexToWorld(hex);
    const figure = new T.Group();
    figure.position.set(x, 0, z);
    figure.add(art.object);
    return { figure, loaded: Promise.resolve({} as { mixer?: T.AnimationMixer; light?: T.PointLight }) };
  }

  /** The art board when this client has the scenario's art loaded and it fits; starts the load (once) when it does not. */
  private useArt(view: PlayView): ArtBoard | null {
    const key = artFor(view.art);
    if (!key) { library.requestPack(); this.dropArt(); return null; }
    library.request(key);
    library.requestPack();
    if (this.art && this.art.key === key) { this.art.setPack(library.pack.value ?? null); return this.art; }
    this.dropArt();
    const slot = library.rooms.get(key);
    if (slot?.state === 'ready' && slot.value && this.artPending !== key && this.artFailed !== key) {
      this.artPending = key;
      void ArtBoard.create(key, slot.value, view.board.rooms, this.scene).then(made => {
        if ('board' in made) { this.art = made.board; made.board.setPack(library.pack.value ?? null); }
        else console.warn(`GH2E art not used: ${made.reason}`);
        this.artPending = '';
        // Redraw with the art (or settle on the plain board for good: a failed key is not retried).
        if ('board' in made && this.lastShow) void this.show(this.lastShow.view, this.lastShow.marks);
        else this.artFailed = key;
        this.artChanged();
      });
    }
    return null;
  }
  private artFailed = '';
  /** Keys whose art did not arrive in time (or at all): the plain board is used for them. */
  private readonly artGaveUp = new Set<string>();
  private readonly artWaiters = new Set<() => void>();
  /** How long a table waits for art that is still loading before it shows the plain board. */
  artWaitMs = 9000;
  /** Whether the art this view wants is still on its way (not here, not refused, not absent on this client). */
  private artPendingFor(key: ArtKey) {
    if (this.art?.key === key) return false;
    if (this.artFailed === key || this.artGaveUp.has(key)) return false;
    const slot = library.rooms.get(key);
    if (!slot || slot.state === 'loading' || slot.state === 'idle') return true;
    if (slot.state !== 'ready') return false;
    return true; // the room data is here and the board is being built from it
  }
  /** Holds the first draw while the art loads, with a short loading state over the stage; returns once it is here or known to be absent. */
  private async waitForArt(view: PlayView) {
    const key = artFor(view.art);
    if (!key) return;
    library.request(key);
    library.requestPack();
    this.useArt(view);
    if (!this.artPendingFor(key) && library.pack.state !== 'loading') { this.holding(false); return; }
    this.holding(true);
    await new Promise<void>(resolve => {
      // While the host's files are still arriving over the session link the wait goes on; only a stall (or no host answer) ends it.
      const arm = (): ReturnType<typeof setTimeout> => setTimeout(() => { if (transferStatus.pending()) { timer = arm(); return; } this.artGaveUp.add(key); done(); }, this.artWaitMs);
      let timer = arm();
      const check = () => {
        this.useArt(view);
        if (this.artPendingFor(key) || (library.pack.state === 'loading' && !this.artGaveUp.has(key))) return;
        done();
      };
      const done = () => { clearTimeout(timer); this.artWaiters.delete(check); resolve(); };
      this.artWaiters.add(check);
    });
    this.holding(false);
  }
  private artChanged() { for (const check of [...this.artWaiters]) check(); }
  private missingEl: HTMLElement | null = null;
  /** The statement that stands in for a board whose art is not on this client (null clears it). */
  private missingArt(key: ArtKey | null) {
    if (!key) { this.missingEl?.remove(); this.missingEl = null; if (this.stage.dataset.art === 'missing') this.stage.dataset.art = 'ready'; return; }
    this.dropArt();
    this.board.clear(); this.pickables = []; this.boardKey = '';
    const guest = transferStatus.get().state !== 'none';
    const why = library.why(key);
    this.missingEl ??= Object.assign(document.createElement('div'), { className: 'art-missing', role: 'status' });
    this.missingEl.replaceChildren(
      Object.assign(document.createElement('strong'), { textContent: guest ? "The host's game files haven't arrived" : 'This browser has no game files for this scenario' }),
      Object.assign(document.createElement('span'), { textContent: guest
        ? (transferStatus.get().note || 'They are sent over the session link when you join. Ask the host to check their Game files, then rejoin.')
        : 'Import the board art under Game files on the camp page. Friends who join receive it from you.' }),
      ...(why ? [Object.assign(document.createElement('small'), { textContent: why })] : []));
    this.stage.dataset.art = 'missing';
    this.stage.append(this.missingEl);
  }
  private holdingArt = false;
  private holding(on: boolean) {
    if (on === this.holdingArt) return;
    this.holdingArt = on;
    this.stage.dataset.art = on ? 'loading' : 'ready';
    if (!this.loadingEl) {
      this.loadingEl = Object.assign(document.createElement('div'), { className: 'art-loading' });
      this.loadingEl.append(Object.assign(document.createElement('span'), { textContent: 'Setting the table…' }), Object.assign(document.createElement('small'), { className: 'art-loading-sub' }));
    }
    this.loadingEl.setAttribute('role', 'status');
    this.unwatchTransfer?.(); this.unwatchTransfer = undefined;
    if (on) {
      // Art coming from the host over the session link: say how far it has got.
      const sub = this.loadingEl.querySelector('small')!;
      const paint = () => { const t = transferStatus.get(); sub.textContent = t.state === 'receiving' && t.bytesTotal ? `Receiving the host's art, ${Math.round(100 * t.bytesDone / t.bytesTotal)}%` : ''; };
      paint(); this.unwatchTransfer = transferStatus.subscribe(paint);
      this.stage.append(this.loadingEl);
    } else this.loadingEl.remove();
  }
  private unwatchTransfer?: () => void;
  private loadingEl: HTMLElement | null = null;
  /** Test hook: whether the stage is holding for art. */
  waitingForArt() { return this.holdingArt; }
  private dropArt() {
    if (!this.art) return;
    this.art.dispose(); this.art = null;
    this.boardKey = '';
  }
  /** The art is lit by its own baked light: no tone mapping, no fog, and the studies' key and fill for the figures. */
  private lit = false;
  private lighting(art: boolean) {
    if (art === this.lit) return;
    this.lit = art;
    this.renderer.toneMapping = art ? T.NoToneMapping : T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = art ? 1 : 1.35;
    this.scene.fog = art ? null : new T.FogExp2('#080b10', .014);
    this.hemi.color.set(art ? '#f9faff' : '#9aa8c4'); this.hemi.groundColor.set(art ? '#bab1a5' : '#3a2c20'); this.hemi.intensity = art ? 2.15 : 1.25;
    this.moon.color.set(art ? '#ffebce' : '#a8bce6'); this.moon.intensity = art ? 2.6 : .9; this.moon.castShadow = !art;
  }
  /** How far the table's own marks sit above the floor (the art floor has grid lines and gravel of its own). */
  private get lift() { return this.art ? ART_LIFT : 0; }

  /** A see-through copy of a figure standing on `hex`. */
  private ghostOf(f: FigureView, hex: Hex, name: string) {
    const art = this.art?.figure(f, true) ?? null;
    const { figure, loaded } = art ? this.standArt(hex, art) : this.stand(f, hex);
    figure.name = name;
    const fade = (root: T.Object3D) => root.traverse(o => {
      const m = o as T.Mesh | T.Sprite;
      if (!(m instanceof T.Mesh || m instanceof T.Sprite) || m.userData.ghosted) return;
      m.userData.ghosted = true;
      m.castShadow = false;
      const fadeOne = (mat: T.Material) => { const c = mat.clone(); c.transparent = true; c.opacity = Math.min(c.opacity, .42); c.depthWrite = false; return c; };
      m.material = Array.isArray(m.material) ? m.material.map(fadeOne) : fadeOne(m.material);
    });
    fade(figure);
    void loaded.then(() => fade(figure));
    this.ghosts.add(figure);
    return figure;
  }

  /** The proposed figure, see-through, where it would stand. */
  private updateGhost(view: PlayView, g?: Ghost) {
    const f = g ? view.figures.find(x => x.id === g.figure) : undefined;
    if (!g || !f) { if (this.ghost) this.ghost.group.visible = false; return; }
    const look = `${f.kind}:${f.classId}:${f.elite}:${this.art?.lookOf(f) || this.packModel(f)?.model.uuid || 'standee'}`;
    if (!this.ghost || this.ghost.look !== look) {
      this.ghost?.group.removeFromParent();
      this.ghost = { look, group: this.ghostOf(f, g.hex, `ghost:${f.id}`) };
    }
    const { x, z } = hexToWorld(g.hex);
    this.ghost.group.position.set(x, 0, z);
    this.ghost.group.visible = true;
  }

  /** GM batch: one see-through copy per figure that was moved, where it stood at the checkpoint. */
  private updateBatchGhosts(view: PlayView, list: { figure: string; hex: Hex }[]) {
    const want = new Set(list.map(g => g.figure));
    for (const [id, g] of this.batchGhosts) if (!want.has(id)) { g.group.removeFromParent(); this.batchGhosts.delete(id); }
    for (const g of list) {
      const f = view.figures.find(x => x.id === g.figure);
      if (!f) continue;
      const look = `${f.kind}:${f.classId}:${f.elite}:${this.art?.lookOf(f) || this.packModel(f)?.model.uuid || 'standee'}`;
      let have = this.batchGhosts.get(g.figure);
      if (have && have.look !== look) { have.group.removeFromParent(); have = undefined; }
      if (!have) { have = { look, group: this.ghostOf(f, g.hex, `batch-ghost:${f.id}`) }; this.batchGhosts.set(g.figure, have); }
      const { x, z } = hexToWorld(g.hex);
      have.group.position.set(x, 0, z);
    }
  }

  /** Test hook: what the authored art is doing (null when the plain board is showing). */
  artInfo() {
    return this.art ? { key: this.art.key, rooms: this.art.shownRooms(), pieces: this.art.piecesShown(), figures: this.art.figureCount(), extras: this.art.extraCount(), diagnostics: [...this.art.diagnostics] } : null;
  }
  /** Test hook: turns the camera about its target to a compass angle (degrees), keeping its distance and height. */
  turnTo(degrees: number) {
    const t = this.orbit.target, off = this.camera.position.clone().sub(t);
    const r = Math.hypot(off.x, off.z), a = degrees * Math.PI / 180;
    this.camera.position.set(t.x + Math.sin(a) * r, t.y + off.y, t.z + Math.cos(a) * r);
    this.orbit.update();
  }

  /** Test hook: what a click at this screen point would pick. */
  pickAt(clientX: number, clientY: number) { return this.hit({ clientX, clientY } as PointerEvent); }
  /** Test hook: how many plan marks (route, destinations, area, targets, line) are on the board. */
  markCount() { return this.planMarks.children.length; }
  /** Test hook: where a figure is drawn, in table units. */
  figureAt(id: string) { const g = this.figures.get(id)?.group; return g ? { x: g.position.x, z: g.position.z } : null; }

  /** Test hook: looks at a hex from the current direction at a distance (table units). */
  lookAt(hex: Hex, distance: number) {
    const { x, z } = hexToWorld(hex);
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    this.orbit.target.set(x, 0, z);
    this.camera.position.copy(this.orbit.target).addScaledVector(dir, distance);
    this.orbit.update();
  }

  /** Test hook: the figures with a checkpoint ghost showing. */
  batchGhostIds() { return [...this.batchGhosts.keys()]; }

  /** A flat ribbon over the hex centres, with an arrowhead if asked. */
  private ribbon(path: Hex[], color: string, width: number, arrow: boolean) {
    const group = new T.Group();
    const mat = lineMaterial(color);
    const pts = path.map(h => { const { x, z } = hexToWorld(h); return new T.Vector3(x, .06, z); });
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const head = arrow && i === pts.length - 2 ? .5 : 0;
      const len = a.distanceTo(b) - head;
      if (len <= 0) continue;
      const seg = new T.Mesh(new T.BoxGeometry(len + width * .5, .03, width), mat);
      const dir = b.clone().sub(a).normalize();
      seg.position.copy(a).addScaledVector(dir, len / 2);
      seg.rotation.y = -Math.atan2(dir.z, dir.x);
      group.add(seg);
    }
    for (const p of pts.slice(0, -1)) { const dot = new T.Mesh(new T.CylinderGeometry(width * .75, width * .75, .03, 14), mat); dot.position.copy(p); group.add(dot); }
    if (arrow && pts.length > 1) {
      const a = pts.at(-2)!, b = pts.at(-1)!;
      const dir = b.clone().sub(a).normalize();
      const cone = new T.Mesh(new T.ConeGeometry(.3, .6, 16), mat);
      cone.rotation.set(0, 0, -Math.PI / 2);
      const holder = new T.Group();
      holder.add(cone);
      holder.position.copy(b).addScaledVector(dir, -.3);
      holder.rotation.y = -Math.atan2(dir.z, dir.x);
      group.add(holder);
    }
    return group;
  }

  private mark(mesh: T.Mesh, f?: Figures[number]) {
    mesh.visible = Boolean(f);
    this.following.delete(mesh);
    if (!f) return;
    const { x, z } = hexToWorld(f.hex);
    mesh.position.x = x; mesh.position.z = z;
    this.following.set(mesh, f.id);
  }

  private placeFigures(list: Figures, selectedId?: string, appearAfter = 0) {
    const loads: Promise<unknown>[] = [];
    const seen = new Set<string>();
    for (const f of list) {
      seen.add(f.id);
      const selected = f.id === selectedId;
      const look = `${f.kind}:${f.classId}:${f.elite}:${this.art?.lookOf(f) || this.packModel(f)?.model.uuid || 'standee'}`;
      let entry = this.figures.get(f.id);
      if (entry && entry.key !== look) { this.pickables = this.pickables.filter(p => p.object !== entry!.group); entry.group.removeFromParent(); this.figures.delete(f.id); entry = undefined; }
      if (!entry) {
        // Objective tokens stand on the monsters' side unless they are escorts.
        const art = this.art?.figure(f) ?? null;
        const { figure, loaded } = art ? this.standArt(f.hex, art) : this.stand(f, f.hex);
        figure.name = f.id;
        const label = new Plate(f.id, figure);
        // Above the tallest horn or crest of the art figure, or the usual height.
        label.height = art ? Math.max(2.1, art.top + .4) : 2.1;
        this.plates.add(label);
        this.pieces.add(figure);
        entry = { group: figure, label, key: look, hex: '', art: art ?? undefined };
        // A figure that turns up on a table already drawn (a reveal, a spawn) rises into place, after the tiles.
        if (this.shownOnce && !this.snapNext && !calm()) this.appear(figure, appearAfter);
        this.figures.set(f.id, entry);
        this.pickables.push({ object: figure, kind: 'figure', id: f.id, hex: f.hex, text: f.label });
        loads.push(loaded.then(built => { if (built.mixer) this.mixers.set(f.id, built.mixer); if (built.light) built.light.intensity *= .5; }));
      }
      entry.label.set(f, selected);
      if (entry.hex !== hexKey(f.hex)) {
        const { x, z } = hexToWorld(f.hex);
        const from = entry.hex ? entry.hex.split(',').map(Number) : null;
        if (from && !this.snapNext && !calm() && this.tweenMs > 0) this.walk(f.id, entry.group, { q: from[0], r: from[1] }, f.hex);
        else { this.walks.delete(f.id); entry.group.position.set(x, 0, z); }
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

  /** The floor hex under a screen point, or null off the board. Only tiles count: a figure or prop in the way does not. */
  hexUnder(clientX: number, clientY: number): Hex | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    this.raycaster.setFromCamera(new T.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera);
    const tiles = this.pickables.filter(p => p.kind === 'tile' && p.object instanceof T.Mesh && p.object.geometry === tileGeometry);
    const hit = this.raycaster.intersectObjects(tiles.map(p => p.object), true)[0];
    if (!hit) {
      // A closed door's hex belongs to the room behind it on some maps, so it has no tile yet; a path may still be drawn onto it.
      const at = this.groundAt(clientX, clientY); const hex = at && worldToHex(at.x, at.z);
      return hex && this.lastShow?.view.board.props.some(p => p.kind === 'door' && p.hex.q === hex.q && p.hex.r === hex.r) ? hex : null;
    }
    return tiles.find(p => { let o: T.Object3D | null = hit.object; while (o) { if (o === p.object) return true; o = o.parent; } return false; })?.hex ?? null;
  }
  /** The point on the table plane under a screen point. */
  private groundAt(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new T.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera);
    return this.raycaster.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -.05), new T.Vector3());
  }
  /** Lights a hex as a drop target (green when the piece may land there, red when it may not); null clears it. */
  showDrop(hex: Hex | null, ok: boolean) {
    this.dropMark.visible = Boolean(hex);
    if (!hex) return;
    (this.dropMark.material as T.MeshBasicMaterial).color.set(ok ? '#6fd6a4' : '#e0605a');
    const { x, z } = hexToWorld(hex);
    this.dropMark.position.set(x, FLOOR_TOP + .03 + this.lift, z);
  }
  /** Test hook: the figures still playing out an exit. */
  leaving() { return [...this.leavers.keys()]; }
  /** Test hook: whether a drag is under way, and the hex lit for it. */
  dragState() { return { dragging: this.dragging?.id ?? null, drop: this.dropMark.visible ? { x: this.dropMark.position.x, z: this.dropMark.position.z } : null, lift: this.dragging?.group.position.y ?? 0 }; }

  private listen() {
    const canvas = this.renderer.domElement;
    let down: { x: number; y: number; figure?: string; prop?: string } | null = null;
    canvas.addEventListener('pointerdown', event => {
      const pick = this.hit(event);
      const prop = !pick?.figure && pick?.prop && this.canDragProp(pick.prop) ? pick.prop : undefined;
      down = { x: event.clientX, y: event.clientY, figure: pick?.figure, prop };
      // Dragging a figure (or, in GM mode, a token) moves it instead of orbiting the camera.
      if (pick?.figure || prop) this.orbit.enabled = false;
    });
    // A figure that may be dragged lifts off the table and follows the pointer; the hex it would land on lights, and the page says what a drop does.
    window.addEventListener('pointermove', event => {
      if (down?.prop) { this.dragProp(down, event); return; }
      if (down?.figure && !this.dragging && this.canDraw(down.figure)) {
        if (!this.pathing) {
          if (Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6) return;
          this.pathing = { figure: down.figure };
          this.walks.delete(down.figure);
          this.onPathStart(down.figure);
        }
        this.onPath(this.hexUnder(event.clientX, event.clientY), event.clientX, event.clientY);
        return;
      }
      if (!down?.figure || !this.canDrag(down.figure)) return;
      if (!this.dragging) {
        if (Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6) return;
        const entry = this.figures.get(down.figure);
        if (!entry) return;
        this.walks.delete(down.figure);
        this.dragging = { id: down.figure, group: entry.group };
        entry.group.scale.setScalar(1.12);
      }
      const ground = this.groundAt(event.clientX, event.clientY);
      if (ground) this.dragging.group.position.set(ground.x, .6, ground.z);
      const hex = this.hexUnder(event.clientX, event.clientY);
      const ok = hex ? this.canDrop(this.dragging.id, hex) : true;
      this.showDrop(hex, ok);
      this.onDragState({ figure: this.dragging.id, hex, ok, x: event.clientX, y: event.clientY });
    });
    let hovering = false;
    canvas.addEventListener('pointermove', event => {
      if (down || hovering) return;
      hovering = true;
      requestAnimationFrame(() => { hovering = false; const pick = this.hit(event); this.plates.hover = pick?.figure; this.onHover(pick); });
    });
    canvas.addEventListener('pointerleave', () => { this.plates.hover = undefined; this.onHover(null); });
    window.addEventListener('pointerup', event => {
      const start = down;
      down = null;
      this.orbit.enabled = true;
      // A path being drawn ends wherever the pointer is let go (over a panel too: the path stays staged).
      if (this.pathing) { this.pathing = null; this.onPathEnd(this.hexUnder(event.clientX, event.clientY)); return; }
      // A token released over a panel (not the table) is put back where it was.
      if (this.draggingProp && event.target !== canvas) { this.draggingProp.look.removeFromParent(); this.draggingProp = null; this.showDrop(null, true); this.onDragState(null); return; }
      if (!start || event.target !== canvas) return;
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6;
      if (this.draggingProp) {
        const { id, look } = this.draggingProp;
        this.draggingProp = null;
        look.removeFromParent();
        this.showDrop(null, true);
        this.onDragState(null);
        const hex = this.hexUnder(event.clientX, event.clientY);
        if (!hex) this.onDragPropOff(id);
        else if (this.canDropProp(id, hex)) this.onDragProp(id, hex);
        return;
      }
      if (this.dragging) {
        const { id, group } = this.dragging;
        this.dragging = null;
        const hex = this.hexUnder(event.clientX, event.clientY);
        this.showDrop(null, true);
        this.onDragState(null);
        // Back on its own hex (or the glide to the new one starts from here).
        const entry = this.figures.get(id);
        group.scale.setScalar(1);
        const [q, r] = entry?.hex ? entry.hex.split(',').map(Number) : [NaN, NaN];
        if (entry && Number.isFinite(q)) { const w = hexToWorld({ q, r }); group.position.set(w.x, 0, w.z); } else group.position.y = 0;
        if (!hex) this.onDragOff(id);
        else if (this.canDrop(id, hex)) this.onDrag(id, hex);
        return;
      }
      const pick = this.hit(event);
      if (moved && start.figure && pick?.hex) this.onDrag(start.figure, pick.hex);
      // A click on the empty board (no floor, no figure) is still a pick: the page puts the figure panel away.
      else if (!moved) this.onPick(pick ?? {});
    });
  }

  /** A token follows the pointer: its look floats over the table, and the hex it would land on lights. */
  private dragProp(down: { x: number; y: number; prop?: string }, event: PointerEvent) {
    const id = down.prop!;
    if (!this.draggingProp) {
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6) return;
      const prop = this.lastShow?.view.board.props.find(p => p.id === id);
      const kind = prop?.kind ?? 'obstacle', hex = prop?.hex ?? { q: 0, r: 0 };
      const look = propLook(kind, hex) ?? propLook('obstacle', hex)!;
      this.scene.add(look);
      this.draggingProp = { id, look };
    }
    const ground = this.groundAt(event.clientX, event.clientY);
    if (ground) this.draggingProp.look.position.set(ground.x, .55 + this.lift, ground.z);
    const hex = this.hexUnder(event.clientX, event.clientY);
    const ok = hex ? this.canDropProp(id, hex) : true;
    this.showDrop(hex, ok);
    this.onDragState({ figure: '', prop: id, hex, ok, x: event.clientX, y: event.clientY });
  }
  /** Test hook: whether a token is being dragged. */
  draggingToken() { return this.draggingProp?.id ?? null; }

  /** Looks straight down at the board (true) or from the usual angle (false). */
  setTopView(top: boolean) {
    if (top && !this.top && this.framed) this.below = { eye: this.camera.position.clone(), target: this.orbit.target.clone() };
    const back = !top && this.top ? this.below : null;
    this.top = top;
    if (back) { this.below = null; this.orbit.target.copy(back.target); this.camera.position.copy(back.eye); this.orbit.update(); return; }
    const target = this.orbit.target;
    let distance = this.camera.position.distanceTo(target);
    if (top) {
      // The rooms already open (never the outline of closed ones) fill the part of the screen no panel covers.
      const c = this.clearArea(), box = new T.Box3();
      for (const h of this.open) { const { x, z } = hexToWorld(h); box.expandByPoint(new T.Vector3(x, 0, z)); }
      if (!box.isEmpty() && c.h) {
        const size = box.expandByScalar(1.6).getSize(new T.Vector3());
        const perPixel = Math.max(size.x / (c.right - c.left), size.z / (c.bottom - c.top));
        box.getCenter(target).setY(0);
        target.z += (c.h / 2 - (c.top + c.bottom) / 2) * perPixel;
        distance = perPixel * c.h / 2 / Math.tan(T.MathUtils.degToRad(this.camera.fov) / 2);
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
