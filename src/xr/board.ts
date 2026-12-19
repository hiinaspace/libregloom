import { cast } from './cast';
import * as T from 'three';
import { ArtRoom, isRoomData } from '../art/skin/art-room';
import type { ArtCell } from '../art/skin/mapping';
import { study } from './study';

export const modes = ['Cut', 'Ghost', 'Focus', 'Full', 'Low'] as const;
export type Mode = (typeof modes)[number];
export async function build(name: string) {
  let data;
  if (name !== 'study') {
    try {
      const response = await fetch('/private/gh2e-art/' + name + '.json');
      if (response.ok) data = await response.json();
    } catch {
      /* Public fixture below. */
    }
  }
  const fallback = !isRoomData(data);
  const room = new ArtRoom(fallback ? study() : data, name === 'camp' ? 'forest' : 'crypt');
  const actors = await cast(name, room.floorTile);
  const proxy = new T.CylinderGeometry(15, 15, 1, 10);
  const group = room.group,
    seen = new Set<number>(),
    expiry = new Map<number, number>();
  const tokens = new T.Group(),
    picks = new T.Group();
  group.add(tokens, picks);
  const ring = new T.Mesh(
    new T.RingGeometry(18, 22, 6),
    new T.MeshBasicMaterial({ color: 0xffc56b, side: T.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  group.add(ring);
  const hex = new T.CylinderGeometry(27, 27, 2, 6),
    clear = new T.MeshBasicMaterial({ visible: false });
  const base = new T.CylinderGeometry(15, 17, 4, 24),
    body = new T.CylinderGeometry(6, 12, 22, 8),
    head = new T.IcosahedronGeometry(9, 1);
  const paints = [0xffbf5a, 0x7adaca, 0xcc5541, 0xdb735d].map(
    (color) => new T.MeshStandardMaterial({ color, roughness: 0.58 }),
  );
  const brass = new T.MeshStandardMaterial({ color: 0xc79a54 });
  let focus: ArtCell | undefined,
    next = 0,
    count = 0,
    last = '';
  function select(c: ArtCell) {
    focus = c;
    ring.position.set(c.x, 2, c.z);
    next = 0;
  }
  function reveal(all: boolean) {
    tokens.clear();
    picks.clear();
    expiry.clear();
    seen.clear();
    next = 0;
    room.cells.forEach((c) => {
      if (all || c.room === 0) seen.add(c.room);
    });
    room.setSeen(seen);
    room.gates.forEach((g) => g.open(all ? 1 : 0));
    const floor = room.cells.filter((c) => seen.has(c.room) && !c.bounds);
    const center = new T.Box3();
    for (const c of floor) {
      const obj = new T.Mesh(hex, clear);
      obj.position.set(c.x, 0, c.z);
      obj.userData.cell = c;
      center.expandByPoint(obj.position);
      picks.add(obj);
    }
    const mid = center.getCenter(new T.Vector3());
    group.position.copy(mid).negate();
    const choices = floor.filter((c) => c.kind === 'floor');
    choices.sort((a, b) => Math.hypot(a.x - mid.x, a.z - mid.z) - Math.hypot(b.x - mid.x, b.z - mid.z));
    select(choices[0] ?? floor[0]);
    paints.forEach((paint, i) => {
      const c = choices[i * 2];
      if (!c) return;
      const actor = actors.figures[i];
      if (actor) {
        actor.stand.position.set(c.x, 0, c.z);
        tokens.add(actor.stand);
        const target = new T.Mesh(proxy, clear);
        target.scale.y = actor.height + 3;
        target.position.set(c.x, target.scale.y / 2, c.z);
        target.userData.cell = c;
        picks.add(target);
        return;
      }
      for (const [geo, y] of [
        [base, 3],
        [body, 16],
        [head, 32],
      ] as const) {
        const m = new T.Mesh(geo, geo === base ? brass : paint);
        m.position.set(c.x, y, c.z);
        m.userData.cell = c;
        picks.add(m);
      }
    });
    return Math.min(
      0.001,
      0.6 / (center.getSize(new T.Vector3()).x + 96),
      0.45 / (center.getSize(new T.Vector3()).z + 96),
    );
  }
  function update(now: number, eyes: T.Vector3[], mode: Mode) {
    group.updateWorldMatrix(true, false);
    const inverse = room.studyFromWorld.value.copy(group.matrixWorld).invert();
    actors.face(eyes, inverse);
    if (mode !== last) {
      expiry.clear();
      next = 0;
      last = mode;
    }
    if (now < next) return count;
    next = now + 33;
    const cuts = room.obstructions(
      eyes.map((p) => p.clone().applyMatrix4(inverse)),
      seen,
      mode === 'Full' ? 'full' : mode === 'Low' ? 'low' : 'cut',
      -1,
      mode === 'Focus' && focus ? [focus] : undefined,
    );
    cuts.forEach((i) => expiry.set(i, now + 200));
    for (const [i, t] of expiry)
      if (t > now) cuts.add(i);
      else expiry.delete(i);
    count = room.applyCuts(cuts, mode === 'Ghost');
    return count;
  }
  return {
    group,
    picks,
    looks: actors.figures.map((f) => f?.look ?? 'Pawn'),
    reveal,
    select,
    update,
    fallback,
    dispose() {
      room.dispose();
      [proxy, hex, clear, base, head, body, brass, ...paints, ring.geometry, ring.material].forEach((x) =>
        x.dispose(),
      );
    },
  };
}
