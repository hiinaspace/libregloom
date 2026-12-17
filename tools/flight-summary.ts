// Merges flight result files (the JSON a player downloads at the end of a flight) into a Markdown summary.
//   npm run flight-summary -- results/*.json > summary.md
import { readFileSync } from 'node:fs';
import { summarize } from '../src/bench/flight-summary';
import { benchState } from '../src/bench/states';

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: npm run flight-summary -- <result.json>...'); process.exit(2); }
const parsed = files.map(f => {
  try { return JSON.parse(readFileSync(f, 'utf8')) as unknown; } catch (error) { throw Error(`${f}: ${(error as Error).message}`); }
});
process.stdout.write(summarize(parsed, { titles: id => benchState(id)?.title }));
