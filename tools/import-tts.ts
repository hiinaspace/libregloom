// Builds scenario layouts from a Tabletop Simulator "Enhanced" mod (Frosthaven Enhanced).
//
//   npm run import-tts -- --mod "~/.local/share/Tabletop Simulator/Mods/Workshop/3307604810.json" \
//     --meshes ~/.cache/libregloom/tts/fh/raw/mesh --edition fh
//
// The tile meshes are the mod's map-tile OBJ files, named <ugc id>-<hash>.obj
// after their Steam URL. Writes ~/.cache/libregloom/tts/<edition>/layouts.json,
// which npm run import-ghs merges in place of the generated maps. Private
// cache: never commit or share it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Hex } from '../src/hex';
import { layoutFromMod, modScenarios, modTiles, tileFootprint, topFace, type ScenarioLayout } from '../src/import/tts';

const argv = process.argv.slice(2);
const opt = (name: string, fallback?: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const expand = (p: string) => resolve(p.replace(/^~(?=\/)/, homedir()));
const edition = opt('edition', 'fh')!;
const mod = expand(opt('mod', '~/.local/share/Tabletop Simulator/Mods/Workshop/3307604810.json')!);
const meshes = expand(opt('meshes', `~/.cache/libregloom/tts/${edition}/raw/mesh`)!);
const out = join(homedir(), '.cache/libregloom/tts', edition);

const data = JSON.parse(readFileSync(mod, 'utf8')) as { ObjectStates?: unknown[] };
const scenarios = modScenarios(data);
const tiles = modTiles(data);
const problems: string[] = [];
const footprints = new Map<string, { floor: Hex[]; half: Hex[] }>();
const byMesh = new Map<string, { floor: Hex[]; half: Hex[] }>();
for (const [name, url] of tiles) {
  const id = url.replace(/.*\/ugc\/(\d+)\/([0-9A-F]+)\/?$/, '$1-$2');
  const file = join(meshes, `${id}.obj`);
  if (!existsSync(file)) { problems.push(`tile ${name}: mesh ${id} not downloaded`); continue; }
  if (!byMesh.has(id)) byMesh.set(id, tileFootprint(topFace(readFileSync(file, 'utf8'))));
  footprints.set(name, byMesh.get(id)!);
}

const layouts: Record<string, ScenarioLayout> = {};
let monsters = 0; let onFloor = 0;
for (const [id, s] of scenarios) {
  if (!Array.isArray(s.rooms)) continue;
  const layout = layoutFromMod(id, s, footprints, problems);
  layouts[layout.index] = layout;
  const floor = new Set(layout.rooms.flatMap(r => r.floor.map(h => `${h.q},${h.r}`)));
  for (const r of layout.rooms) for (const m of r.monsters) { monsters++; if (floor.has(`${m.hex.q},${m.hex.r}`)) onFloor++; }
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'layouts.json'), JSON.stringify(layouts));
writeFileSync(join(out, 'problems.txt'), problems.join('\n'));
console.log(`${Object.keys(layouts).length} layouts from ${scenarios.size} scenarios, ${tiles.size} tiles (${byMesh.size} meshes) → ${join(out, 'layouts.json')}`);
console.log(`monsters on floor: ${onFloor}/${monsters}`);
for (const p of problems.slice(0, 10)) console.log(`  problem: ${p}`);
if (problems.length > 10) console.log(`  ... ${problems.length - 10} more`);
