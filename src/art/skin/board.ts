// The art board: draws one authored scenario's compiled art into the play scene in place of the plain tiles, and
// keeps it in step with each seat view (which rooms are open, which doors, traps, chests, trees and coins are on the
// table, which figures stand where). It owns no game state. Picking stays with invisible proxies of the plain board's
// own geometry, so a decoration never owns an action and a hidden room never answers a click.
import * as T from 'three';
import { hexKey, hexToWorld, worldToHex, type Hex } from '../../hex';
import { tileGeometry, type BoardProp, type BoardSpec, type Pickable } from '../scenario-board';
import { ArtRoom, type Gate, type RoomData, type RoomLook } from './art-room';
import { cutout, cutTurnaround, type Cutout, type Turnaround } from './standee';
import { portrait, heightOf, instance, miniature, packLook, spriteFor, type Pack } from './figures';
import { artKinds, overlayCells, placement, solveMapping, STUDY_SCALE, type Mapping } from './mapping';
import { placedPropLook } from '../prop-look';
import type { ArtKey } from './library';

/** How high the table's own marks (reach, route, area) sit over the art floor, above its grid lines and gravel. */
export const ART_LIFT = .02;

export interface ArtFigure {
  /** Add to the figure's group; in table units, with the base on the floor. */
  object: T.Group;
  /** Table units from the floor to the top of the model, for placing the unit plate. */
  top: number;
  /** Stops turning to face the camera (a figure that is fading out). */
  freeze(): void;
  /** Which art it is, so the scene can tell when it should be rebuilt. */
  look: string;
}
export interface Motion {
  /** Whether a reveal may play (false for a replay, a rollback, reduced motion). */
  animate: boolean;
  ms: number;
  run(step: (now: number) => boolean): void;
}
const invisible = new T.MeshBasicMaterial({ visible: false });
const smooth = (t: number, a: number, b: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
const heightFor: Record<string, number> = { door: 1.9, chest: .9, obstacle: 1.2, trap: .3, loot: .3, difficult: .25 };
const hash = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

export class ArtBoard {
  readonly root = new T.Group();
  /** Invisible picking geometry on the revealed floor and props; also what the camera frames. */
  readonly proxies = new T.Group();
  private readonly loot = new T.Group();
  /** Tokens the art has no piece for (a placed obstacle, a trap set mid-scenario, ...), drawn with the table's own looks. */
  private readonly extras = new T.Group();
  private readonly room: ArtRoom;
  readonly mapping: Mapping;
  /** Table-space bounds of the revealed floor (and doors), for framing. */
  readonly extent = new T.Box3();
  readonly diagnostics: string[] = [];
  private seen = new Set<number>();
  /** Hexes with rubble on the table now: a base seats 0.48 study units above it. */
  private rubble = new Set<string>();
  private readonly gateT = new Map<number, number>();
  /** The hexes with a living figure, by key: an open doorway in front of one is drawn see-through. */
  private occupied: ReadonlySet<string> = new Set();
  private readonly sheets = new Map<string, Turnaround>();
  private readonly figs = new Set<{ visual: T.Group; cut?: Cutout; frozen: boolean }>();
  private pack: Pack | null = null;
  private pile?: { geo: T.CylinderGeometry; coin: T.MeshBasicMaterial; rim: T.MeshBasicMaterial };
  private readonly foot = new T.Vector3();
  private lastCamera = new T.Vector3();

  private constructor(readonly key: ArtKey, data: RoomData, mapping: Mapping, private readonly sceneRoot: T.Object3D) {
    this.mapping = mapping;
    this.room = new ArtRoom(data, key === 'camp' ? 'forest' : 'crypt' satisfies RoomLook);
    const at = placement(mapping);
    this.root.scale.setScalar(at.scale);
    this.root.rotation.y = at.rotationY;
    this.root.position.set(at.x, 0, at.z);
    this.root.add(this.room.group);
    this.root.updateMatrixWorld(true);
    this.room.studyFromWorld.value.copy(this.root.matrixWorld).invert();
  }

  /** Builds the board for a compiled room and the scenario's rooms; null (with the reason) when the art does not fit. */
  static async create(key: ArtKey, data: RoomData, rooms: BoardSpec['rooms'], sceneRoot: T.Object3D): Promise<{ board: ArtBoard } | { reason: string }> {
    const solved = solveMapping(data.cells, rooms.map(r => ({ id: r.id, tiles: r.tiles })));
    if (!solved.ok) return { reason: solved.reason };
    let board: ArtBoard;
    try { board = new ArtBoard(key, data, solved.mapping, sceneRoot); } catch (e) { return { reason: `the art would not build: ${(e as Error).message}` }; }
    // The crypt's four standee sheets are the project's own art, served with the page.
    if (key === 'crypt') {
      await Promise.all(['Cultist', 'Night', 'Earth', 'Frost'].map(async unit => {
        const file = ({ Cultist: 'ritualist', Night: 'night', Earth: 'earth', Frost: 'frost' } as Record<string, string>)[unit];
        try {
          const image = new Image();
          image.src = `/art/standees/${file}.png`;
          await image.decode();
          board.sheets.set(unit, cutTurnaround(image, unit));
        } catch (e) { board.diagnostics.push(`standee ${unit}: ${(e as Error).message}`); }
      }));
    }
    return { board };
  }

  setPack(pack: Pack | null) { this.pack = pack; }

  // ---- the board -------------------------------------------------------------

  /** Draws (or redraws) the board for a seat view's rooms and props into `group`, and lists what can be picked. */
  draw(group: T.Group, spec: BoardSpec, picks: Pickable[], motion: Motion) {
    group.clear();
    group.add(this.root, this.proxies, this.loot, this.extras);
    this.proxies.clear(); this.loot.clear(); this.extras.clear();
    const { mapping, room } = this;
    const revealed = new Set(spec.rooms.filter(r => r.revealed).map(r => r.id));
    const doors = new Map(spec.props.filter(p => p.kind === 'door').map(p => [hexKey(p.hex), p]));
    // Rooms that show now; a door that has just opened lets its room appear a moment into the swing.
    const want = new Set(mapping.roomIds.flatMap((id, a) => (revealed.has(id) ? [a] : [])));
    const opening: { gate: Gate; to: number }[] = [];
    for (const g of room.gates) {
      const hex = mapping.hexes[g.index];
      const open = Boolean(hex && doors.get(hexKey(hex))?.open);
      const was = this.gateT.get(g.index) ?? 0;
      if (open && was < 1 && motion.animate && this.seen.size) { opening.push({ gate: g, to: g.to }); want.delete(g.to); }
      else { g.open(open ? 1 : 0); this.gateT.set(g.index, open ? 1 : 0); }
    }
    this.seen = want;
    room.setSeen(want);
    // Pieces: a trap, chest, tree, bush, altar, rubble or coins shows while the table has it. The floor under it stays.
    const live = new Set<number>();
    for (const p of spec.props) {
      const cells = overlayCells(p, room.cells, mapping);
      if (cells) { for (const i of cells) live.add(i); continue; }
      if (artKinds(p) && p.kind !== 'door') this.diagnostics.push(`${p.prefab} at ${hexKey(p.hex)} has no matching art`);
      // No art piece stands for it: it still gets a look, so a placed obstacle or trap is never invisible. (Coins have their own stacks below.)
      if (p.kind === 'door' || p.kind === 'loot') continue;
      for (const hex of p.hexes ?? [p.hex]) {
        const look = placedPropLook(p.kind, hex, ART_LIFT);
        if (look) this.extras.add(look);
      }
    }
    for (const [i, piece] of room.pieces) piece.visible = live.has(i);
    this.rubble = new Set([...live].filter(i => room.cells[i].kind === 'rubble').map(i => hexKey(mapping.hexes[i]!)));
    // Loot on a hex the art has no coins for (a drop) gets a stack of its own, once per hex.
    this.dropCoins(spec.props.filter(p => p.kind === 'loot'), live);
    // Pick proxies: the plain board's tile geometry on each revealed hex, and one holder per prop.
    this.extent.makeEmpty();
    const starts = new Set(spec.starts.map(hexKey));
    for (const r of spec.rooms) {
      if (!revealed.has(r.id)) continue;
      for (const hex of r.tiles) {
        const { x, z } = hexToWorld(hex);
        const tile = new T.Mesh(tileGeometry, invisible);
        tile.position.set(x, -.08, z);
        tile.name = hexKey(hex);
        this.proxies.add(tile);
        this.extent.expandByPoint(new T.Vector3(x, 0, z));
        picks.push({ object: tile, hex, kind: 'tile', text: `${r.name} · hex ${hex.q},${hex.r}${starts.has(hexKey(hex)) ? ' · starting position' : ''}` });
      }
    }
    for (const p of spec.props) {
      if (p.kind === 'door') { const { x, z } = hexToWorld(p.hex); this.extent.expandByPoint(new T.Vector3(x, 0, z)); }
      const holder = this.holder(p);
      this.proxies.add(holder);
      picks.push({ object: holder, hex: p.hex, kind: 'prop', id: p.id, text: `${p.prefab} (${p.kind}${p.open ? ', open' : ''}) in ${p.room}` });
    }
    this.root.updateMatrixWorld(true);
    this.room.studyFromWorld.value.copy(this.root.matrixWorld).invert();
    // Walls go with the view as it was; the scene settles them again when the camera is at rest.
    if (opening.length) this.swing(opening, motion);
    return picks;
  }

  /** An invisible holder for a prop: a column on each hex it covers, so a click lands on the prop and not on the decoration. */
  private holder(p: BoardProp) {
    const g = new T.Group();
    const { x, z } = hexToWorld(p.hex);
    g.position.set(x, 0, z);
    const h = heightFor[p.kind] ?? .5;
    for (const hex of p.hexes ?? [p.hex]) {
      const w = hexToWorld(hex);
      const m = new T.Mesh(new T.CylinderGeometry(.8, .8, h, 6), invisible);
      m.position.set(w.x - x, h / 2, w.z - z);
      g.add(m);
    }
    return g;
  }

  /** A door swinging open, then the room behind it appearing, as the study's reveal. */
  private swing(opening: { gate: Gate; to: number }[], motion: Motion) {
    const start = performance.now();
    let revealed = false;
    motion.run(now => {
      const t = Math.min(1, (now - start) / motion.ms);
      for (const { gate } of opening) { gate.open(smooth(t, 0, .54)); this.gateT.set(gate.index, smooth(t, 0, .54)); }
      if (t > .25 && !revealed) {
        revealed = true;
        for (const { to } of opening) this.seen.add(to);
        this.room.setSeen(this.seen);
      }
      if (t >= 1) { for (const { gate } of opening) { gate.open(1); this.gateT.set(gate.index, 1); } return true; }
      return false;
    });
  }

  /** The study's stacked doubloons, for coins the art did not place: one stack per hex. */
  private dropCoins(props: BoardProp[], live: Set<number>) {
    const artHexes = new Set([...live].filter(i => this.room.cells[i].kind === 'coins').map(i => hexKey(this.mapping.hexes[i]!)));
    this.pile ??= { geo: new T.CylinderGeometry(4, 4, 1.6, 8), coin: new T.MeshBasicMaterial({ color: 0xffcc4a }), rim: new T.MeshBasicMaterial({ color: 0xb36c1e }) };
    const done = new Set<string>();
    for (const p of props) for (const hex of p.hexes ?? [p.hex]) {
      const k = hexKey(hex);
      if (artHexes.has(k) || done.has(k)) continue;
      done.add(k);
      const stack = new T.Group();
      const { x, z } = hexToWorld(hex);
      stack.position.set(x, 0, z);
      stack.scale.setScalar(STUDY_SCALE);
      // Each stack stands on the floor: the lowest coin's underside is at the floor's lift (the art floor has gravel and grid lines of its own).
      const floor = ART_LIFT / STUDY_SCALE;
      for (const [dx, dz, , n] of [[-9, -3, 5, 4], [-2, -7, 7, 7], [6, -4, 4, 4], [6, 5, 6, 3], [-3, 3, 9, 4]]) {
        for (let j = 0; j < n; j++) {
          const c = new T.Mesh(this.pile.geo, [this.pile.rim, this.pile.coin, this.pile.rim]);
          c.position.set(dx, floor + 0.8 + j * 1.65, dz);
          stack.add(c);
        }
      }
      this.loot.add(stack);
    }
  }

  /** Lowers the walls and crowns in front of the camera. Call when the camera is at rest. */
  settle(camera: T.Camera) {
    this.root.updateMatrixWorld(true);
    const local = this.root.worldToLocal(camera.position.clone());
    this.lastCamera.copy(camera.position);
    const open = new Set([...this.gateT].filter(([, t]) => t >= 1).map(([i]) => i));
    const occupied = this.mapping.hexes.flatMap((h, i) => (h && this.occupied.has(hexKey(h)) ? [i] : []));
    this.room.clearDoors(local, open, occupied);
    return this.room.settle(local, this.seen);
  }
  /** Tells the board which hexes hold a living figure; the walls and doorways settle again on the next frame when that changed. */
  occupy(hexes: string[]) {
    if (hexes.length === this.occupied.size && hexes.every(h => this.occupied.has(h))) return;
    this.occupied = new Set(hexes);
    this.lastCamera.setScalar(Infinity);
  }
  /** Whether the camera has moved since the walls were last settled. */
  stale(camera: T.Camera) { return this.lastCamera.distanceToSquared(camera.position) > 1e-6; }
  /** Whether a revealed room has art room index `a` (for tests). */
  shownRooms() { return [...this.seen].sort(); }
  /** How many table-made looks stand in for tokens the art has no piece for (for tests). */
  extraCount() { return this.extras.children.length; }
  /** How many figures wear the art (for tests). */
  figureCount() { return this.figs.size; }
  /** How many art pieces show now (for tests). */
  piecesShown() { return [...this.room.pieces.values()].filter(p => p.visible && p.parent?.visible).length; }

  // ---- figures -----------------------------------------------------------------

  /** Which art a figure would get, as a string that changes when it should be rebuilt. */
  lookOf(f: { kind: string; classId: string }) {
    const model = packLook(this.pack, f.classId, f.kind);
    if (model) return `${model.spectral ? 'ghost' : 'model'}:${model.name}`;
    if (portrait(this.pack, f.classId, f.kind)) return '';
    const unit = f.kind === 'monster' ? spriteFor(f.classId) : null;
    if (unit && this.sheets.has(unit)) return `sprite:${unit}`;
    return '';
  }

  /** A figure's art (its base, model or standee, unit plate excluded), or null when this class keeps its usual figure. */
  figure(f: { id: string; kind: string; classId: string; elite?: boolean }, ghost = false): ArtFigure | null {
    const look = this.lookOf(f);
    if (!look) return null;
    let model: T.Object3D, height: number, cut: Cutout | undefined;
    if (look.startsWith('sprite:')) {
      const sheet = this.sheets.get(look.slice(7))!;
      cut = cutout(sheet, ghost ? .42 : 1);
      model = cut.root; height = sheet.height;
    } else {
      const source = this.pack!.models.get(look.slice(6))!;
      model = instance(source, look.startsWith('ghost:')); height = heightOf(source);
    }
    const stand = miniature(model, f.kind !== 'monster', this.room.floorTile, Boolean(f.elite) && f.kind === 'monster');
    // A decoration never owns a click: only the compact proxy below answers the ray.
    stand.traverse(o => { if ((o as T.Mesh).isMesh || (o as T.Sprite).isSprite) o.raycast = () => {}; });
    const proxy = new T.Mesh(new T.CylinderGeometry(15, 15, height + 3, 8), invisible);
    proxy.position.y = (height + 3) / 2;
    stand.add(proxy);
    const visual = new T.Group();
    visual.scale.setScalar(STUDY_SCALE);
    visual.rotation.y = ((hash(f.id) % 628) / 100) - 3.14;
    visual.add(stand);
    const entry = { visual, cut, frozen: false };
    this.figs.add(entry);
    const object = new T.Group();
    object.add(visual);
    return { object, top: (height + 4) * STUDY_SCALE, look, freeze: () => { entry.frozen = true; } };
  }

  /** Turns every standee to face the camera. Call after movement and camera updates, before rendering. */
  faceAll(camera: T.Camera) {
    for (const fig of this.figs) {
      let o: T.Object3D | null = fig.visual, attached = false;
      while (o) { if (o === this.sceneRoot) { attached = true; break; } o = o.parent; }
      if (!attached) { this.figs.delete(fig); continue; }
      if (fig.frozen) continue;
      fig.visual.getWorldPosition(this.foot);
      fig.visual.position.y = this.rubble.has(hexKey(worldToHex(this.foot.x, this.foot.z))) ? .48 * STUDY_SCALE : 0;
      if (!fig.cut) continue;
      // Straight overhead the heading is arbitrary: keep the last view.
      if (Math.hypot(camera.position.x - this.foot.x, camera.position.z - this.foot.z) < .3) continue;
      fig.cut.face(this.foot, fig.visual.rotation.y, camera);
    }
  }

  dispose() {
    this.room.dispose();
    for (const s of this.sheets.values()) s.dispose();
    this.sheets.clear(); this.figs.clear();
    this.root.removeFromParent(); this.proxies.removeFromParent(); this.loot.removeFromParent(); this.extras.removeFromParent();
  }
}
