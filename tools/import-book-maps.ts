// Builds scenario layouts from maps transcribed off scenario-book pages.
//
//   npm run import-book-maps -- --edition gh2e --results ~/Documents/libregloom/vision-work/maps/results
//
// Each result describes its rooms in doubled-width hex coordinates of the
// image the room is printed on (y = row, x = 2 * column; neighbours in a row
// differ by 2). Rooms are joined by translating each one so a door it shares
// with an already placed room lands on the same hex. Monster placements are
// checked against the expected rooms (maps/expected/<scenario>.json, from the
// Secretariat data) and every difference is reported.
//
// Writes ~/.cache/libregloom/tts/<edition>/layouts.json in the shared layout
// format, which npm run import-ghs merges in place of the generated maps.
// Private cache: never commit or share it.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Hex } from '../src/hex';
import type { Placement } from '../src/import/digital';
import type { LayoutRoom, ScenarioLayout } from '../src/import/tts';

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => { const i = argv.indexOf(`--${name}`); return resolve((i >= 0 ? argv[i + 1] : fallback).replace(/^~(?=\/)/, homedir())); };
const edition = argv.includes('--edition') ? argv[argv.indexOf('--edition') + 1] : 'gh2e';
const results = opt('results', '~/Documents/libregloom/vision-work/maps/results');
const expectedDir = join(dirname(results), 'expected');
const out = join(homedir(), '.cache/libregloom/tts', edition);

type XY = [number, number];
interface BookRoom {
  number: string; image?: string; hexes: XY[]; walls?: XY[]; start?: XY[];
  monsters?: { name: string; hex: XY; p2?: string; p3?: string; p4?: string }[];
  overlays?: { name: string; type: string; hexes: XY[]; effect?: string }[];
  doors?: { label: string; hex: XY; section?: string }[];
}
interface BookMap { scenario: string; rooms: BookRoom[]; joins?: { rooms: string[]; door: string }[]; notes?: string }
interface Expected { scenario: string; name: string; rooms: { room: string; monsters: { name: string; p2: string; p3: string; p4: string }[] }[] }

/** Doubled-width (x, y) to axial: r = y, q = (x - y) / 2. */
const axial = ([x, y]: XY): Hex => ({ q: Math.floor((x - y) / 2), r: y });
const key = (h: Hex) => `${h.q},${h.r}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const place = (p: string | undefined): Placement => (p === 'elite' ? 'elite' : p === 'normal' || p === 'boss' ? 'normal' : null);
const KIND: Record<string, string> = {
  obstacle: 'obstacle', trap: 'trap', hazardous: 'hazard', difficult: 'difficult', icy: 'icy',
  treasure: 'chest', 'pressure-plate': 'plate', other: 'prop',
};

const problems: string[] = [];
const layouts: Record<string, ScenarioLayout> = {};
let checked = 0; let matched = 0;
for (const file of readdirSync(results).filter(f => f.endsWith('.json')).sort()) {
  const map = JSON.parse(readFileSync(join(results, file), 'utf8')) as BookMap;
  const id = `scenario ${map.scenario}`;
  const expFile = join(expectedDir, file);
  const expected = existsSync(expFile) ? JSON.parse(readFileSync(expFile, 'utf8')) as Expected : null;

  // Join rooms: start from the first room, then place every room that shares a door label with a placed one.
  const offset = new Map<string, Hex>();
  const rooms = map.rooms.filter(r => r.hexes?.length);
  if (!rooms.length) { problems.push(`${id}: no rooms`); continue; }
  offset.set(rooms[0].number, { q: 0, r: 0 });
  const doorAt = (room: BookRoom, label: string) => room.doors?.find(d => d.label === label);
  for (let pass = 0; pass < rooms.length; pass++) {
    for (const r of rooms) {
      if (offset.has(r.number)) continue;
      for (const placed of rooms.filter(x => offset.has(x.number))) {
        const shared = (r.doors ?? []).find(d => doorAt(placed, d.label));
        if (!shared) continue;
        const a = axial(doorAt(placed, shared.label)!.hex); const o = offset.get(placed.number)!; const b = axial(shared.hex);
        offset.set(r.number, { q: a.q + o.q - b.q, r: a.r + o.r - b.r });
        break;
      }
    }
  }
  // Rooms without a shared door go beside the rest, so they never overlap.
  let spare = 0;
  for (const r of rooms) {
    if (offset.has(r.number)) continue;
    problems.push(`${id}: room ${r.number} shares no door with another room; placed apart`);
    offset.set(r.number, { q: 40 + spare, r: 0 }); spare += 20;
  }
  const shift = (r: BookRoom) => (xy: XY): Hex => { const h = axial(xy); const o = offset.get(r.number)!; return { q: h.q + o.q, r: h.r + o.r }; };

  const owner = new Map<string, string>();
  const doorHexes = new Set<string>();
  for (const r of rooms) for (const d of r.doors ?? []) doorHexes.add(key(shift(r)(d.hex)));
  const out: LayoutRoom[] = rooms.map(r => {
    const s = shift(r);
    const floor = r.hexes.map(s);
    for (const h of floor) {
      const k = key(h);
      if (owner.has(k) && owner.get(k) !== r.number && !doorHexes.has(k)) problems.push(`${id}: rooms ${owner.get(k)} and ${r.number} overlap at ${k}`);
      owner.set(k, r.number);
    }
    const props: LayoutRoom['props'] = []; const objectives: LayoutRoom['objectives'] = [];
    for (const o of r.overlays ?? []) {
      const hexes = o.hexes.map(s);
      if (o.type === 'corridor') { for (const h of hexes) if (!floor.some(f => key(f) === key(h))) floor.push(h); continue; }
      if (o.type === 'objective') { objectives.push({ name: o.name, health: 1, hexes, escort: false }); continue; }
      props.push({ kind: KIND[o.type] ?? 'prop', name: o.name, hexes });
    }
    return {
      number: r.number, floor, walls: (r.walls ?? []).map(s), start: (r.start ?? []).map(s), tiles: [],
      monsters: (r.monsters ?? []).map(m => ({ name: slug(m.name), hex: s(m.hex), byPartySize: [place(m.p2), place(m.p2), place(m.p3), place(m.p4)] as [Placement, Placement, Placement, Placement] })),
      props, objectives,
    };
  });
  // Doors: one entry per label, joining the rooms that list it.
  const doors: ScenarioLayout['doors'] = [];
  for (const r of rooms) for (const d of r.doors ?? []) {
    if (doors.some(x => x.name === `Door ${d.label}`)) continue;
    const linked = rooms.filter(x => doorAt(x, d.label)).map(x => x.number);
    doors.push({ hex: shift(r)(d.hex), rooms: linked, ...(d.section ? { section: d.section } : {}), name: `Door ${d.label}` });
  }

  // Book names a figure by its type ("City Guard"); the data may use a scenario-specific ID
  // ("training-dummy") or carry a level offset ("living-corpse:+1"). Resolve both per room.
  if (expected) {
    for (const e of expected.rooms) {
      const mine = out.find(r => r.number === e.room);
      if (!mine) continue;
      const base = (n: string) => n.split(':')[0];
      const want = [...new Set(e.monsters.map(m => base(m.name)))];
      const have = [...new Set(mine.monsters.map(m => m.name))];
      const missing = want.filter(n => !have.includes(n));
      const unknown = have.filter(n => !want.includes(n));
      const count = (list: string[], n: string) => list.filter(x => x === n).length;
      for (const u of unknown) {
        const pick = missing.length === 1 ? missing[0]
          : missing.find(m => count(e.monsters.map(x => base(x.name)), m) === count(mine.monsters.map(x => x.name), u));
        if (!pick) continue;
        for (const m of mine.monsters) if (m.name === u) m.name = pick;
        missing.splice(missing.indexOf(pick), 1);
      }
      for (const n of want) {
        const offsets = [...new Set(e.monsters.filter(m => base(m.name) === n).map(m => Number(m.name.split(':')[1] ?? 0)))];
        if (offsets.length === 1 && offsets[0]) for (const m of mine.monsters) if (m.name === n) m.levelOffset = offsets[0];
      }
    }
  }
  // Check monsters against the expected rooms, per party size.
  if (expected) {
    for (const e of expected.rooms) {
      const mine = out.find(r => r.number === e.room);
      if (!mine) { if (e.monsters.length) problems.push(`${id}: expected room ${e.room} is missing`); continue; }
      for (const [n, p] of [[2, 'p2'], [3, 'p3'], [4, 'p4']] as const) {
        const tally = (list: { name: string; level: Placement | string }[]) => {
          const c = new Map<string, number>();
          for (const x of list) if (x.level && x.level !== 'none') { const k = `${x.name.split(':')[0]}:${x.level === 'boss' ? 'normal' : x.level}`; c.set(k, (c.get(k) ?? 0) + 1); }
          return c;
        };
        const want = tally(e.monsters.map(m => ({ name: m.name, level: m[p] })));
        const have = tally(mine.monsters.map(m => ({ name: m.name, level: m.byPartySize[n - 1] })));
        checked++;
        const diff = [...new Set([...want.keys(), ...have.keys()])].filter(k => (want.get(k) ?? 0) !== (have.get(k) ?? 0));
        if (diff.length) problems.push(`${id} room ${e.room}, ${n} characters: ${diff.map(k => `${k} expected ${want.get(k) ?? 0}, map ${have.get(k) ?? 0}`).join('; ')}`);
        else matched++;
      }
    }
  }
  layouts[map.scenario] = { index: map.scenario, name: expected?.name ?? map.scenario, rooms: out, doors, goal: null, source: 'book' };
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'layouts.json'), JSON.stringify(layouts));
writeFileSync(join(out, 'problems.txt'), problems.join('\n'));
console.log(`${Object.keys(layouts).length} layouts → ${join(out, 'layouts.json')}`);
console.log(`monster placements matching the expected rooms: ${matched}/${checked} room × party-size checks`);
for (const p of problems.slice(0, 12)) console.log(`  problem: ${p}`);
if (problems.length > 12) console.log(`  ... ${problems.length - 12} more in problems.txt`);
