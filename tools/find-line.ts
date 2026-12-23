// Finds a line of play to the end of a dealt table, a win if it can, for tests/two-players.spec.ts: `npx tsx tools/find-line.ts KEY [workers] [seconds]`.
// Reads <lines>/KEY.journal.json and writes <lines>/KEY.json; the closest loss so far is kept in <lines>/KEY.lost.json. Each worker plays whole games with its own card choices.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { openJournal } from './lib/lines';
import { searchplay, smartplay } from './lib/smartplay';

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
    // KEEP=16 carries that many games forward together: slower, and a much stronger player than one game at a time.
    const opts = { random, tries: Number(process.env.TRIES ?? 14), width: Number(process.env.WIDTH ?? 6), until };
    const o = process.env.KEEP ? searchplay(table, table.history, { ...opts, keep: Number(process.env.KEEP), onRound: (round, b, kept) => console.log(`worker ${salt} search ${game} round ${round}: ${kept} kept, best has ${b.figures.filter(f => f.alive && f.kind === 'monster').reduce((a, f) => a + f.hp, 0)} monster hp left, cards ${b.heroes.map(h => (h.exhausted ? 'out' : h.hand.length + h.discard.length)).join('/')}`) })
      : smartplay(table, table.history, opts);
    const s = o.history.at(-1)!; const left = s.figures.filter(f => f.alive && f.kind === 'monster').length;
    console.log(`worker ${salt} game ${game}: ${o.result ?? o.stuck}, round ${s.round}, ${left} monsters left, ${o.manual.length} by hand`);
    if (o.result === 'lost' && !o.manual.length) {
      const lost = join(lines, `${id}.lost.json`);
      if (!existsSync(lost) || JSON.parse(readFileSync(lost, 'utf8')).left > left) writeFileSync(lost, JSON.stringify({ result: 'lost', left, round: s.round, played: o.played }));
    }
    if (o.result === 'won' && !o.manual.length) { writeFileSync(out, JSON.stringify({ result: 'won', round: s.round, played: o.played })); break; }
  }
}
