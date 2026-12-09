// Extracts story text from scenario and section book PDFs you own.
//
//   npm run import-books -- --edition fh \
//     --section-book ~/.cache/libregloom/tts/fh/raw/pdf/Section_Book.pdf \
//     --regions ~/.cache/libregloom/tts/fh/section-regions.json \
//     --scenario-book ~/.cache/libregloom/tts/fh/raw/pdf/Scenario_Book.pdf
//
// Needs pdftotext (poppler). Sections are cut by the page regions the
// Tabletop Simulator mod records for its Section Book (Memo of the "Section
// Book" object, saved as section-regions.json); scenario pages come from
// each layout's bookPage. Writes ~/.cache/libregloom/tts/<edition>/books.json,
// which npm run import-ghs attaches to scenarios. Private cache: never commit or share it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ScenarioLayout } from '../src/import/tts';

const argv = process.argv.slice(2);
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? resolve(argv[i + 1].replace(/^~(?=\/)/, homedir())) : undefined; };
const edition = argv[argv.indexOf('--edition') + 1] && argv.includes('--edition') ? argv[argv.indexOf('--edition') + 1] : 'fh';
const dir = join(homedir(), '.cache/libregloom/tts', edition);

interface Line { x: number; y: number; x0: number; text: string }
/** Text lines of one PDF page with positions as fractions of the page. */
function pageLines(pdf: string, page: number): Line[] {
  const xml = execFileSync('pdftotext', ['-bbox-layout', '-f', String(page), '-l', String(page), pdf, '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const pageTag = /<page width="([\d.]+)" height="([\d.]+)">/.exec(xml);
  if (!pageTag) return [];
  const W = Number(pageTag[1]); const H = Number(pageTag[2]);
  const out: Line[] = [];
  for (const m of xml.matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([\s\S]*?)<\/line>/g)) {
    const words = [...m[5].matchAll(/<word[^>]*>([^<]*)<\/word>/g)].map(w => w[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\''));
    out.push({ x: (Number(m[1]) + Number(m[3])) / 2 / W, y: (Number(m[2]) + Number(m[4])) / 2 / H, x0: Number(m[1]) / W, text: words.join(' ') });
  }
  return out;
}

/**
 * The mod's regions use the PDF object's frame: x from +1.55 (left edge) to
 * -1.55 (right), z from -1.95 (top) to +1.95 (bottom). Its page N is PDF page N+1.
 */
type Regions = { page: number; sections: Record<string, { region: { x: string; z: string }[] }> }[];
function cutSections(pdf: string, regions: Regions) {
  const frac = (c: { x: string; z: string }) => [(1.55 - Number(c.x)) / 3.1, (Number(c.z) + 1.95) / 3.9] as const;
  const out: Record<string, string> = {};
  for (const p of regions) {
    const lines = pageLines(pdf, p.page + 1);
    for (const [id, sec] of Object.entries(p.sections)) {
      const [a, b] = sec.region.map(frac);
      const x0 = Math.min(a[0], b[0]) - 0.01; const x1 = Math.max(a[0], b[0]) + 0.01;
      const y0 = Math.min(a[1], b[1]) - 0.035; const y1 = Math.max(a[1], b[1]) + 0.01;
      const mine = lines.filter(l => l.x >= x0 && l.x <= x1 && l.y >= y0 && l.y <= y1)
        .sort((l, m) => Math.round(l.x0 * 3) - Math.round(m.x0 * 3) || l.y - m.y);
      out[id] = mine.map(l => l.text).join('\n');
    }
  }
  return out;
}

const books: { sections: Record<string, string>; scenarios: Record<string, string> } = { sections: {}, scenarios: {} };
const sectionBook = opt('section-book'); const regionsFile = opt('regions') ?? join(dir, 'section-regions.json');
if (sectionBook && existsSync(regionsFile)) books.sections = cutSections(sectionBook, JSON.parse(readFileSync(regionsFile, 'utf8')) as Regions);
const scenarioBook = opt('scenario-book');
const layoutsFile = join(dir, 'layouts.json');
if (scenarioBook && existsSync(layoutsFile)) {
  for (const l of Object.values(JSON.parse(readFileSync(layoutsFile, 'utf8')) as Record<string, ScenarioLayout>)) {
    if (!l.bookPage) continue;
    const text = execFileSync('pdftotext', ['-f', String(l.bookPage), '-l', String(l.bookPage), scenarioBook, '-'], { encoding: 'utf8' });
    books.scenarios[l.index] = text.replace(/\f/g, '').trim();
  }
}
writeFileSync(join(dir, 'books.json'), JSON.stringify(books));
console.log(`${Object.keys(books.sections).length} sections, ${Object.keys(books.scenarios).length} scenario pages → ${join(dir, 'books.json')}`);
