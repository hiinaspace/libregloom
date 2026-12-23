// Plays whole GH2E games with every mix of starting classes and reports what a table would trip over: a game that cannot go on,
// an action the engine offered and the rules then refused, and lines left to apply by hand.
// `npx tsx tools/class-survey.ts [seconds] [workers]`. Reads the private import; prints counts, card names and messages only.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Action, Command, PlayState } from '../src/play/rules';
import { openCampaignTable } from './lib/campaign-table';
import { smartplay } from './lib/smartplay';

const CLASSES = ['bruiser', 'tinkerer', 'spellweaver', 'silent-knife', 'cragheart', 'mindthief'];
const [seconds = '50', workers = '6', only] = process.argv.slice(2);
interface Tally { games: number; ends: Record<string, number>; notes: Record<string, { n: number; where: string }>; seated: Record<string, number> }
if (only === undefined) {
  const total: Tally = { games: 0, ends: {}, notes: {}, seated: {} };
  await Promise.all(Array.from({ length: Number(workers) }, (_, i) => new Promise<void>((done, fail) => {
    let text = '';
    const p = spawn(process.execPath, [...process.execArgv, process.argv[1], seconds, '1', String(i)], { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', d => { text += d; });
    p.on('exit', code => {
      if (code) return fail(Error(`worker ${i} failed`));
      const t = JSON.parse(text) as Tally;
      total.games += t.games;
      for (const [k, n] of Object.entries(t.ends)) total.ends[k] = (total.ends[k] ?? 0) + n;
      for (const [k, n] of Object.entries(t.seated)) total.seated[k] = (total.seated[k] ?? 0) + n;
      for (const [k, x] of Object.entries(t.notes)) total.notes[k] = { n: (total.notes[k]?.n ?? 0) + x.n, where: total.notes[k]?.where ?? x.where };
      done();
    });
  })));
  console.log(JSON.stringify({ games: total.games, ends: total.ends, seated: total.seated }));
  for (const [k, x] of Object.entries(total.notes).sort((a, b) => b[1].n - a[1].n)) console.log(`${String(x.n).padStart(6)}  ${k}  [${x.where}]`);
} else {
  const until = Date.now() + Number(seconds) * 1000; const w = Number(only);
  let r = w * 7919 + 1; const random = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  const tally: Tally = { games: 0, ends: {}, notes: {}, seated: {} };
  for (let game = 0; Date.now() < until; game++) {
    // Each class leads in turn, so all six play in every worker; the party is two to four strong.
    const party = [CLASSES[(game + w) % 6]];
    while (party.length < 2 + (game % 3)) { const c = CLASSES[Math.floor(random() * 6)]; if (!party.includes(c)) party.push(c); }
    const scenario = String(1 + ((game + w) % 2)); const seed = w * 1000 + game + 1; const where = `s${scenario} seed ${seed} ${party.join('+')}`;
    const t = await openCampaignTable(join(homedir(), '.cache/libregloom/gh2e'), 'gh2e', scenario, party.map((classId, i) => ({ name: `P${i + 1}`, classId })) as never, seed);
    const note = (k: string) => { (tally.notes[k] ??= { n: 0, where }).n++; };
    const name = (s: PlayState, a: Action) => {
      const card = a.type === 'use' ? a.card : s.heroTurn && 'card' in s.heroTurn ? (s.heroTurn as { card: unknown }).card : undefined;
      const half = a.type === 'use' ? a.half : s.heroTurn && 'half' in s.heroTurn ? (s.heroTurn as { half: unknown }).half : '';
      return card === undefined ? '' : ` · ${t.content.cards.get(card as number)?.name ?? card} ${half}`;
    };
    const apply = t.rules.apply;
    const rules = { ...t.rules, apply(h: readonly PlayState[], c: Command) {
      const s = h[h.length - 1];
      try {
        const next = apply(h, c);
        if (next.heroTurn && next.result === null) { const m = (t.rules.view([next], 0).hero?.choice as { kind?: string; text?: string } | null | undefined); if (m?.kind === 'manual') note(`BY HAND${name(next, { type: 'end-turn' } as Action)}`); }
        return next;
      } catch (e) { note(`REFUSED ${c.action.type}${c.action.type === 'hero' ? `/${c.action.step.kind}` : ''}${name(s, c.action)}: ${(e as Error).message}`); throw e; }
    } };
    const o = smartplay({ ...t, rules } as never, t.history, { random, tries: 3, width: 3, until });
    if (o.stuck === 'out of time') break;
    tally.games++; for (const c of party) tally.seated[c] = (tally.seated[c] ?? 0) + 1;
    const end = o.stuck ? 'stuck' : String(o.result); tally.ends[end] = (tally.ends[end] ?? 0) + 1;
    if (o.stuck) note(`STUCK ${o.stuck}`);
    for (const m of new Set(o.manual)) note(`MONSTER BY HAND ${m}`);
  }
  process.stdout.write(JSON.stringify(tally));
}
