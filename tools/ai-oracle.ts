// Runs every converted Monster Mover scenario under each rule set and prints the pass count.
//   npm run ai-oracle [-- --rules gh,fh,jotl] [--fails] [--only aa-054]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AiRuleSetId, Fixture } from '../src/engine/fixture';
import { runCase } from '../src/engine/monster-ai';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const rules = (flag('--rules') ?? 'gh,jotl,fh').split(',') as AiRuleSetId[];
const only = flag('--only');
const dir = join(import.meta.dirname, '..', 'tests', 'engine', 'monster-ai');
const names = readdirSync(dir).filter(f => /^aa-.*\.json$/.test(f)).sort();
const t0 = Date.now();
const tally: Record<string, { pass: number; fail: number; skipped: number }> = {};
for (const rule of rules) {
  tally[rule] = { pass: 0, fail: 0, skipped: 0 };
  for (const name of names) {
    if (only && !name.startsWith(only)) continue;
    const fixture = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Fixture;
    if (fixture.ai?.skipped?.length || !fixture.ai?.expect?.[rule]) { tally[rule].skipped++; continue; }
    let res;
    try { res = runCase(fixture, rule); } catch (e) { console.log(`ERROR ${rule} ${name}: ${(e as Error).message}`); tally[rule].fail++; continue; }
    if (!res) { tally[rule].skipped++; continue; }
    if (res.pass) tally[rule].pass++;
    else { tally[rule].fail++; if (args.includes('--fails') || only) console.log(`FAIL ${rule} ${name}\n   got  ${res.got.join(' | ')}\n   want ${res.want.join(' | ')}`); }
  }
}
for (const [r, t] of Object.entries(tally)) console.log(`${r.padEnd(5)} pass ${t.pass}  fail ${t.fail}  skipped ${t.skipped}`);
console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
