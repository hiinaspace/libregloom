// Summarize topology only. No names or layouts are exported.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
const base =
  process.argv[2] ?? join(homedir(), ".cache/libregloom/digital/scenarios");
const key = ({ q, r }) => q + "," + r;
const directions = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];
const ring = (h) => directions.map(([q, r]) => key({ q: h.q + q, r: h.r + r }));
const stats = {
  maps: 0,
  doors: 0,
  oneCell: 0,
  adjacent: 0,
  other: 0,
  bySide: {},
  withoutObstacles: {},
  wallCells: 0,
  straightWallCenters: 0,
};
function add(table, sizes) {
  const k = sizes.sort().join("+");
  table[k] = (table[k] ?? 0) + 1;
}
for (const file of readdirSync(base).filter((f) => f.endsWith(".json"))) {
  const map = JSON.parse(readFileSync(join(base, file), "utf8"));
  if (!map.rooms?.length) continue;
  stats.maps++;
  const doors = map.props.filter((p) => p.kind === "door");
  const thresholds = new Set(doors.map((p) => key(p.hex)));
  const blocked = new Set(
    map.props
      .filter((p) => p.kind === "obstacle")
      .flatMap((p) => p.hexes.map(key)),
  );
  const floors = new Map(),
    walls = new Map();
  for (const [i, room] of map.rooms.entries()) {
    for (const h of room.tiles) {
      if (thresholds.has(key(h))) continue;
      if (floors.has(key(h))) throw Error("Ambiguous floor membership");
      floors.set(key(h), i);
    }
    for (const h of room.walls) walls.set(key(h), h);
  }
  for (const h of walls.values()) {
    const neighbors = ring(h).map((n) => walls.has(n));
    stats.wallCells++;
    if (neighbors.some((n, i) => n && neighbors[i + 3]))
      stats.straightWallCenters++;
  }
  for (const p of doors) {
    stats.doors++;
    if (p.hexes.length === 1) stats.oneCell++;
    const ns = ring(p.hex);
    if (ns.some((n) => thresholds.has(n))) {
      stats.adjacent++;
      continue;
    }
    const sides = new Map();
    for (const n of ns) {
      if (!floors.has(n)) continue;
      const room = floors.get(n);
      if (!sides.has(room)) sides.set(room, []);
      sides.get(room).push(n);
    }
    if (sides.size !== 2) {
      stats.other++;
      continue;
    }
    const groups = [...sides.values()];
    add(
      stats.bySide,
      groups.map((g) => g.length),
    );
    add(
      stats.withoutObstacles,
      groups.map((g) => g.filter((n) => !blocked.has(n)).length),
    );
  }
}
console.log(JSON.stringify(stats, null, 2));
