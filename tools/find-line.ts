// Finds a winning line for a dealt table, for tests/two-players.spec.ts: `npx tsx tools/find-line.ts KEY [workers] [seconds]`.
// Reads <lines>/KEY.journal.json and writes <lines>/KEY.json. Each worker plays whole games with its own card choices.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { openJournal } from './lib/lines';
import { smartplay } from './lib/smartplay';

const [id, workers = '6', seconds = '600', salt] = process.argv.slice(2);
const lines = process.env.TWO_PLAYERS_LINES ?? join(homedir(), '.cache/libregloom/lines');
const out = join(lines, `${id}.json`);
if (salt === undefined) {
  const all: ChildProcess[] = [];
  for (let i = 0; i < Number(workers); i++) all.push(spawn(process.execPath, [...process.execArgv, process.argv[1], id, '1', seconds, String(i)], { stdio: 'inherit' }));
  await Promise.all(all.map(p => new Promise<void>(done => p.on('exit', () => { if (existsSync(out)) for (const x of all) x.kill(); done(); }))));
  console.log(existsSync(out) ? `line saved: ${out}` : 'no winning line found');
} else {
  const table = await openJournal(process.env.GH2E_IMPORT ?? join(homedir(), '.cache/libregloom/gh2e'), JSON.parse(readFileSync(join(lines, `${id}.journal.json`), 'utf8')));
  const until = Date.now() + Number(seconds) * 1000;
  let r = Number(salt) * 7919 + 1; const random = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  for (let game = 0; Date.now() < until; game++) {
    const o = smartplay(table, table.history, { random, tries: Number(process.env.TRIES ?? 14), width: Number(process.env.WIDTH ?? 6), until });
    const s = o.history.at(-1)!;
    console.log(`worker ${salt} game ${game}: ${o.result ?? o.stuck}, round ${s.round}, ${s.figures.filter(f => f.alive && f.kind === 'monster').length} monsters left, ${o.manual.length} by hand`);
    if (o.result === 'won' && !o.manual.length) { writeFileSync(out, JSON.stringify({ result: 'won', round: s.round, played: o.played })); break; }
  }
}
