// Local trusted pack only. Read self-contained GLBs without unpacking paths.
import { readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';

const heroes = ['Bruiser', 'Cragheart', 'Hatchet', 'Silent-Knife', 'Spellweaver', 'Tinkerer', 'Wildfury'];
const monsters = ['Bandit-Archer', 'Bandit-Commander', 'Bandit-Guard', 'Bandit-Scout', 'City-Archer',
  'City-Guard', 'Living-Bones', 'Living-Corpse', 'Vermling-Scout'];
const names = new Map([...heroes, ...monsters].map(name => [
  'models/' + name + '.glb', (heroes.includes(name) ? 'hero-' : 'monster-') + name.toLowerCase().replaceAll('-', ''),
]));
if (!process.argv[2]) throw Error('Supply a local standee ZIP path');
const files = unzipSync(readFileSync(process.argv[2]), {
  filter: f => names.has(f.name) && f.originalSize <= 1024 * 1024,
});
const pack = {};
for (const [name, data] of Object.entries(files)) {
  const buf = Buffer.from(data);
  if (buf.toString('ascii', 0, 4) !== 'glTF' || buf.readUInt32LE(4) !== 2 ||
      buf.readUInt32LE(8) !== buf.length) throw Error('Invalid GLB in ' + name);
  const doc = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
  if ([...doc.buffers, ...(doc.images ?? [])].some(item => item.uri != null)) throw Error('External reference in ' + name);
  pack[names.get(name)] = buf.toString('base64');
}
if (!Object.keys(pack).length) throw Error('No matching models in models/');
const dest = join(process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom'), 'standees');
mkdirSync(dest, {recursive: true});
writeFileSync(join(dest, 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n');
const tmp = join(dest, 'pack-' + process.pid + '.tmp');
writeFileSync(tmp, JSON.stringify(pack), {mode: 0o600});
renameSync(tmp, join(dest, 'pack.json'));
console.log('Cached', Object.keys(pack).length, 'private standees.');
