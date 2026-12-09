// Reads scenario layouts out of a Tabletop Simulator mod built on the
// "Enhanced" framework (Frosthaven Enhanced): each scenario object registers
// a Lua table with its map tiles, monsters, overlays, doors and start hexes.
// Map tiles are 3D meshes; their hex footprints come from the mesh's top face.
//
// The result is the shared layout format (`ScenarioLayout`) that
// tools/import-ghs.ts merges into a Secretariat import in place of the
// generated placeholder maps. Gloomhaven Second Edition layouts digitized
// from the scenario book use the same format.
import type { Hex } from '../hex';
import type { Placement } from './digital';

// ---- shared layout format ---------------------------------------------------

export interface LayoutMonster { name: string; hex: Hex; byPartySize: [Placement, Placement, Placement, Placement]; levelOffset?: number; aliases?: string[] }
export interface LayoutProp { kind: string; name: string; hexes: Hex[]; section?: string; /** A chest's number in the treasure index ("G" for a goal treasure). */ treasure?: string; byPartySize?: [Placement, Placement, Placement, Placement] }
export interface LayoutObjective { name: string; health: string | number; hexes: Hex[]; escort: boolean }
export interface LayoutRoom {
  /** The scenario book's room number; matches Secretariat's roomNumber. */
  number: string;
  floor: Hex[]; walls: Hex[];
  monsters: LayoutMonster[]; props: LayoutProp[]; objectives: LayoutObjective[]; start: Hex[];
  /** Tiles that make up the room, for reference. */
  tiles: string[];
}
export interface ScenarioLayout {
  index: string; name: string;
  rooms: LayoutRoom[];
  doors: { hex: Hex; rooms: string[]; section?: string; name: string }[];
  goal: { type: string; section?: string } | null;
  source: string;
  /** Page of the scenario in its scenario book, when known. */
  bookPage?: number;
}

// ---- Lua table literals ----------------------------------------------------

export type LuaValue = string | number | boolean | null | LuaValue[] | { [key: string]: LuaValue };

/** Parses a TypeScriptToLua table literal. Expressions such as Location.Copperneck("K8") become { $expr, args }. */
export function parseLua(text: string): LuaValue {
  let i = 0;
  const ws = () => {
    for (;;) {
      const m = /^(\s+|--\[\[[\s\S]*?\]\]|--[^\n]*)/.exec(text.slice(i, i + 4096));
      if (!m || !m[0].length) return;
      i += m[0].length;
    }
  };
  const value = (): LuaValue => {
    ws();
    const c = text[i];
    if (c === '{') return table();
    if (c === '"' || c === '\'') return str();
    const rest = text.slice(i, i + 64);
    const num = /^-?\d+(\.\d+)?([eE][-+]?\d+)?/.exec(rest);
    if (num) { i += num[0].length; return Number(num[0]); }
    for (const [w, v] of [['true', true], ['false', false], ['nil', null]] as const) {
      if (new RegExp(`^${w}\\b`).test(rest)) { i += w.length; return v; }
    }
    const id = /^[A-Za-z_][\w.]*/.exec(rest);
    if (id) {
      i += id[0].length; ws();
      const args: LuaValue[] = [];
      if (text[i] === '(') {
        i++;
        for (;;) { ws(); if (text[i] === ')') { i++; break; } args.push(value()); ws(); if (text[i] === ',') i++; }
      }
      return { $expr: id[0], args };
    }
    throw Error(`Unexpected Lua at ${text.slice(i, i + 40)}`);
  };
  const str = () => {
    const q = text[i++]; let out = '';
    while (text[i] !== q) {
      if (text[i] === '\\') { i++; out += ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[text[i]] ?? text[i]; } else out += text[i];
      i++;
    }
    i++;
    return out;
  };
  const table = (): LuaValue => {
    i++;
    const items: LuaValue[] = []; const keyed: Record<string, LuaValue> = {};
    let hasKeys = false;
    for (;;) {
      ws();
      if (text[i] === '}') { i++; break; }
      let key: string | null = null;
      if (text[i] === '[') {
        i++; key = String(value()); ws(); i++; ws(); i++; // ] =
      } else {
        const m = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(text.slice(i, i + 128));
        if (m) { key = m[1]; i += m[0].length; }
      }
      const v = value();
      if (key === null) items.push(v); else { keyed[key] = v; hasKeys = true; }
      ws();
      if (text[i] === ',' || text[i] === ';') i++;
    }
    if (!hasKeys) return items;
    items.forEach((v, n) => { keyed[String(n + 1)] = v; });
    return keyed;
  };
  return value();
}

/** Every scenario table a mod's object scripts register, by id ("fh-5"). */
export function modScenarios(mod: { ObjectStates?: unknown[] }): Map<string, Record<string, LuaValue>> {
  const out = new Map<string, Record<string, LuaValue>>();
  const walk = (objs: unknown[]) => {
    for (const o of objs as Record<string, unknown>[]) {
      const script = String(o.LuaScript ?? '');
      for (const m of script.matchAll(/__bundle_register\("scenario\.([^"]+)", function\(.*?\)\n([\s\S]*?)\nend\)\n/g)) {
        const t = /local scenario = (\{[\s\S]*\})\n____exports\.default = scenario/.exec(m[2]);
        if (!t) continue;
        const v = parseLua(t[1]);
        if (v && typeof v === 'object' && !Array.isArray(v)) out.set(m[1], v as Record<string, LuaValue>);
      }
      walk((o.ContainedObjects as unknown[]) ?? []);
      for (const st of Object.values((o.States as Record<string, unknown>) ?? {})) walk([st]);
    }
  };
  walk(mod.ObjectStates ?? []);
  return out;
}

/** Map tile name -> mesh URL, from the mod's "Map Tiles" bags. */
export function modTiles(mod: { ObjectStates?: unknown[] }): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (objs: unknown[], path: string) => {
    for (const o of objs as Record<string, unknown>[]) {
      const mesh = o.CustomMesh as { MeshURL?: string } | undefined;
      if (path.endsWith('Map Tiles') && o.Name === 'Custom_Model' && mesh?.MeshURL) out.set(String(o.Nickname), mesh.MeshURL);
      walk((o.ContainedObjects as unknown[]) ?? [], `${path}/${String(o.Nickname ?? '')}`);
    }
  };
  walk(mod.ObjectStates ?? [], '');
  return out;
}

// ---- tile meshes ------------------------------------------------------------

type Tri = [[number, number], [number, number], [number, number]];
const S3 = Math.sqrt(3);
/** Hex circumradius in mesh units (the mod scales tiles by 0.4374 onto a 0.875 grid). */
const MESH_R = 2;

/** The triangles of an OBJ mesh's top face (highest y), in its XZ plane. */
export function topFace(obj: string): Tri[] {
  const vs: [number, number, number][] = []; const faces: number[][] = [];
  for (const line of obj.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') vs.push([Number(p[1]), Number(p[2]), Number(p[3])]);
    else if (p[0] === 'f') faces.push(p.slice(1).map(x => Number(x.split('/')[0]) - 1));
  }
  const top = Math.max(...vs.map(v => v[1]));
  const tris: Tri[] = [];
  for (const f of faces) {
    if (!f.every(k => Math.abs(vs[k][1] - top) < 1e-3)) continue;
    for (let k = 1; k < f.length - 1; k++) tris.push([[vs[f[0]][0], vs[f[0]][2]], [vs[f[k]][0], vs[f[k]][2]], [vs[f[k + 1]][0], vs[f[k + 1]][2]]]);
  }
  return tris;
}

function onFace(tris: Tri[], x: number, z: number) {
  for (const [[ax, az], [bx, bz], [cx, cz]] of tris) {
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    if (l1 >= 0 && l2 >= 0 && 1 - l1 - l2 >= 0) return true;
  }
  return false;
}

/**
 * A tile's hexes in its own axial frame (origin = the hex the mod anchors it
 * on). A hex almost wholly on the top face is floor; one partly on it is a
 * cut border hex, which is wall unless a neighbouring tile completes it.
 */
export function tileFootprint(tris: Tri[]) {
  const floor: Hex[] = []; const half: Hex[] = [];
  const samples: [number, number][] = [];
  for (let u = 0; u < 6; u++) for (let v = 0; v < 6; v++) {
    const dx = (u / 6 - 0.5 + 1 / 12) * MESH_R * S3; const dz = (v / 6 - 0.5 + 1 / 12) * MESH_R * 2;
    if (Math.abs(dx) <= MESH_R * S3 / 2 && Math.abs(dz) <= MESH_R - Math.abs(dx) / S3) samples.push([dx, dz]);
  }
  for (let q = -16; q <= 16; q++) for (let r = -16; r <= 16; r++) {
    const x = MESH_R * S3 * (q + r / 2); const z = MESH_R * 1.5 * r;
    const share = samples.filter(([dx, dz]) => onFace(tris, x + dx, z + dz)).length / samples.length;
    if (share >= 0.92) floor.push({ q, r }); else if (share >= 0.3) half.push({ q, r });
  }
  return { floor, half };
}

// ---- placement ----------------------------------------------------------------

/** The mod's scenario positions are odd-r offset coordinates on a pointy-top grid. */
export const offsetToAxial = (col: number, row: number): Hex => ({ q: col - (row - (((row % 2) + 2) % 2)) / 2, r: row });

const AXIAL_DIRS: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];

function roundAxial(q: number, r: number): Hex {
  const s = -q - r;
  let rq = Math.round(q); let rr = Math.round(r); const rs = Math.round(s);
  const dq = Math.abs(rq - q); const dr = Math.abs(rr - r); const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return { q: rq || 0, r: rr || 0 };
}

/**
 * A tile-local hex in scenario axial coordinates. The mod rotates a tile by
 * its yaw about the anchor; in Unity's left-handed frame a local vector
 * (x, z) turned by yaw t lands at (x cos t + z sin t, -x sin t + z cos t).
 */
export function placeHex(local: Hex, anchor: Hex, yawDegrees: number): Hex {
  const x = S3 * (local.q + local.r / 2); const z = 1.5 * local.r;
  const t = (yawDegrees * Math.PI) / 180;
  const wx = x * Math.cos(t) + z * Math.sin(t); const wz = -x * Math.sin(t) + z * Math.cos(t);
  const r = wz / 1.5; const q = wx / S3 - r / 2;
  const h = roundAxial(q, r);
  return { q: h.q + anchor.q, r: h.r + anchor.r };
}

/**
 * Hexes a multi-hex overlay covers: "Large" adds one neighbour, "Huge" two,
 * in the direction its rotation names (base direction fitted against every
 * Frosthaven Enhanced scenario: direction 3 at rotation 0, turning with the yaw).
 */
export function overlayHexes(name: string, anchor: Hex, rotation: number): Hex[] {
  const size = /^Large\b/.test(name) ? 2 : /^Huge\b/.test(name) ? 3 : 1;
  const k = Math.round(rotation / 60);
  const out = [anchor];
  for (let n = 1; n < size; n++) {
    const d = AXIAL_DIRS[(((3 + k + n - 1) % 6) + 6) % 6];
    out.push({ q: anchor.q + d.q, r: anchor.r + d.r });
  }
  return out;
}

const key = (h: Hex) => `${h.q},${h.r}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function placement(pc: LuaValue | undefined): [Placement, Placement, Placement, Placement] {
  const t = (v: LuaValue | undefined): Placement => (v === 'elite' ? 'elite' : v === 'normal' || v === 'boss' ? 'normal' : null);
  const m = (pc && typeof pc === 'object' && !Array.isArray(pc) ? pc : {}) as Record<string, LuaValue>;
  return [t(m['1'] ?? m['2']), t(m['2']), t(m['3']), t(m['4'])];
}

const PROP_KIND: Record<string, string> = {
  obstacle: 'obstacle', trap: 'trap', 'difficult-terrain': 'difficult', 'hazardous-terrain': 'hazard', 'icy-terrain': 'icy',
  treasure: 'chest', 'pressure-plate': 'plate', door: 'door',
};

/**
 * Turns one mod scenario into the shared layout. `footprints` gives each tile
 * name's local floor and half hexes. Half hexes that two tiles share become
 * floor; corridors become floor; the rest of the half hexes are wall.
 */
export function layoutFromMod(id: string, s: Record<string, LuaValue>, footprints: Map<string, { floor: Hex[]; half: Hex[] }>, problems: string[]): ScenarioLayout {
  const arr = (v: LuaValue | undefined) => (Array.isArray(v) ? v : []) as Record<string, LuaValue>[];
  const pos = (v: LuaValue | undefined) => { const p = v as number[]; return offsetToAxial(p[0], p[1]); };
  const overlayTypes = (s.overlays ?? {}) as Record<string, Record<string, LuaValue>>;
  const monsterDefs = (s.monsters && !Array.isArray(s.monsters) ? s.monsters : {}) as Record<string, LuaValue>;
  const rooms = arr(s.rooms);
  // First pass: every tile's floor and half hexes.
  const halfCount = new Map<string, number>();
  const tileFloor = rooms.map(room => {
    const floor = new Map<string, Hex>(); const half = new Map<string, Hex>(); const names: string[] = [];
    for (const m of arr(room.map)) {
      const fp = footprints.get(String(m.name));
      if (!fp) { problems.push(`${id}: no mesh for tile ${String(m.name)}`); continue; }
      names.push(String(m.name));
      const anchor = pos(m.position); const yaw = Number(m.rotation ?? 0);
      for (const h of fp.floor) { const w = placeHex(h, anchor, yaw); floor.set(key(w), w); }
      for (const h of fp.half) { const w = placeHex(h, anchor, yaw); half.set(key(w), w); halfCount.set(key(w), (halfCount.get(key(w)) ?? 0) + 1); }
    }
    return { floor, half, names };
  });
  const allFloor = new Set(tileFloor.flatMap(t => [...t.floor.keys()]));
  const out: LayoutRoom[] = rooms.map((room, n) => {
    const t = tileFloor[n];
    const floor = new Map(t.floor);
    for (const [k, h] of t.half) if ((halfCount.get(k) ?? 0) >= 2 && !allFloor.has(k)) floor.set(k, h);
    const monsters: LayoutMonster[] = [];
    for (const m of arr(room.monsters)) {
      if (!m.position) continue;
      // A scenario can rename a monster ("Bearling" is a Vermling Scout); keep the names to try.
      const def = (monsterDefs[String(m.name)] ?? {}) as Record<string, LuaValue>;
      const aliases = [def.name, def.monster].filter(Boolean).map(x => slug(String(x)));
      monsters.push({ name: slug(String(m.name)), hex: pos(m.position), byPartySize: placement(m.playerCount), ...(aliases.length ? { aliases } : {}) });
    }
    const props: LayoutProp[] = []; const objectives: LayoutObjective[] = [];
    for (const o of arr(room.overlays)) {
      if (!o.position) continue;
      const name = String(o.name);
      const def = overlayTypes[name] ?? {};
      const type = String(def.type ?? '');
      const hexes = overlayHexes(name, pos(o.position), Number(o.rotation ?? 0));
      if (type === 'corridor') { for (const h of hexes) floor.set(key(h), h); continue; }
      if (type === 'objective') {
        const stats = (def.stats ?? {}) as Record<string, LuaValue>;
        objectives.push({ name, health: (stats.health as string | number) ?? 1, hexes, escort: false });
        continue;
      }
      const kind = PROP_KIND[type] ?? 'prop';
      props.push({ kind, name, hexes });
      if (kind === 'plate' || kind === 'chest' || kind === 'difficult' || kind === 'hazard' || kind === 'icy') for (const h of hexes) floor.set(key(h), h);
    }
    for (const l of arr(room.loot)) if (l.position) { const h = pos(l.position); props.push({ kind: 'loot', name: String(l.name ?? 'Loot'), hexes: [h] }); floor.set(key(h), h); }
    const start = arr(room.startArea as LuaValue).map(p => offsetToAxial((p as unknown as number[])[0], (p as unknown as number[])[1]));
    for (const h of start) floor.set(key(h), h);
    // Monsters stand on floor; one off every tile and corridor points at a layout problem.
    for (const mo of monsters) {
      if (!floor.has(key(mo.hex)) && !allFloor.has(key(mo.hex))) problems.push(`${id} room ${String(room.index ?? n + 1)}: ${mo.name} at ${mo.hex.q},${mo.hex.r} is off the tiles`);
      floor.set(key(mo.hex), mo.hex);
    }
    const walls = [...t.half.entries()].filter(([k]) => !floor.has(k) && !allFloor.has(k)).map(([, h]) => h);
    return { number: String(room.index ?? n + 1), floor: [...floor.values()], walls, monsters, props, objectives, start, tiles: t.names };
  });
  const doors = arr(s.doors).filter(d => d.position).map(d => {
    const hex = pos(d.position);
    const linked = arr(d.rooms as LuaValue).map(String);
    // A door joins two rooms: its hex is floor in both.
    for (const r of out.filter(x => linked.includes(x.number))) if (!r.floor.some(h => key(h) === key(hex))) r.floor.push(hex);
    return { hex, rooms: linked, ...(d.section ? { section: String(d.section) } : {}), name: String(d.name ?? 'Door') };
  });
  const goal = s.goal && typeof s.goal === 'object' && !Array.isArray(s.goal)
    ? { type: String((s.goal as Record<string, LuaValue>).type ?? ''), ...((s.goal as Record<string, LuaValue>).section ? { section: String((s.goal as Record<string, LuaValue>).section) } : {}) } : null;
  // Unity's z axis points up the table while the table view draws +r downward:
  // mirror top to bottom so maps read as the scenario book prints them.
  const m = (h: Hex): Hex => ({ q: h.q + h.r, r: -h.r });
  const rooms2 = out.map(r => ({
    ...r, floor: r.floor.map(m), walls: r.walls.map(m), start: r.start.map(m),
    monsters: r.monsters.map(x => ({ ...x, hex: m(x.hex) })),
    props: r.props.map(x => ({ ...x, hexes: x.hexes.map(m) })),
    objectives: r.objectives.map(x => ({ ...x, hexes: x.hexes.map(m) })),
  }));
  const book = s.scenarioBook && typeof s.scenarioBook === 'object' && !Array.isArray(s.scenarioBook) ? Number((s.scenarioBook as Record<string, LuaValue>).page) : NaN;
  return { index: String(s.index ?? id.replace(/^\w+-/, '')), name: String(s.name ?? id), rooms: rooms2, doors: doors.map(d => ({ ...d, hex: m(d.hex) })), goal, source: 'tts',
    ...(Number.isFinite(book) ? { bookPage: book } : {}) };
}
