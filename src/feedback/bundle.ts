// The export: the marks, their screenshots, the errors, the trail and (on the host) the table's journal, as one zip
// of JSON the player can send over chat. Nothing here touches the page or the network.
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { Mark, Saved } from './store';
import type { TrailEvent } from './trail';

export interface BundleExtras {
  /** The page's build, for the manifest. */
  build: string; engine: string;
  /** The table's journal, on the host (the zip then also holds it as a bench moment). */
  journal?: { name: string; value: unknown };
  /** The id of the game `journal` is (a mark's `game`), and the other games to send along, oldest first. */
  current?: string;
  games?: { id: string; title: string; revision: number; at: number; journal: unknown }[];
  /** A bench moment made from the journal (the page builds it), so the exported table opens on the bench page as it was. */
  moment?: unknown;
  /** The trail as it stands at export. */
  trail?: TrailEvent[];
  now?: Date;
}

const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
const pad = (n: number, w = 3) => String(n).padStart(w, '0');

/** A mark's picture as bytes. */
export function imageBytes(data: string): Uint8Array {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const README = (count: number, hasJournal: boolean, games: number) => `Libregloom marks
================

${count} mark${count === 1 ? '' : 's'} dropped while playing ("something is wrong here", with a note), exported by the player.

  manifest.json          what is in this file, one line per mark
  marks/NNN-<id>.json    one mark: the note, what was pointed at, the table as the player saw it, the trail of
                         actions, clicks and errors leading up to it
  marks/NNN-<id>.<ext>   the screenshot taken when the mark was dropped (when there was room to keep it)
  errors.json            errors the page saw, whether or not a mark was dropped
  trail.json             the last stretch of the trail at the moment of export
${hasJournal ? `  journal-*.json         the host's table journal (seed, setup and every command): replays the table to any revision
  moment.json            the same table as a bench state: load it on bench.html ("Load a state or flight file")
` : ''}${games ? `  games/*.json           the journals of the other scenarios this browser hosted, in the order played; the manifest says which one each
                         mark is about
` : ''}
Nothing here was sent anywhere. It holds no mouse movement and no typed text; clicks are named by the button or panel
they landed on. A mark's "revision" is the table's revision when it was dropped, so the journal replays to exactly there.
`;

/** Builds the zip. Marks keep their order; a mark's screenshot becomes a file beside it and leaves the JSON. */
export function bundleMarks(saved: Saved, extras: BundleExtras): Uint8Array {
  const files: Zippable = {};
  const lines: Record<string, unknown>[] = [];
  const journals = new Map<string, string>();
  if (extras.journal && extras.current) journals.set(extras.current, `journal-${extras.journal.name}.json`);
  extras.games?.forEach((g, i) => {
    const file = `games/${pad(i + 1, 2)}-${g.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'game'}.json`;
    files[file] = strToU8(JSON.stringify(g.journal)); journals.set(g.id, file);
  });
  saved.marks.forEach((m: Mark, i) => {
    const base = `marks/${pad(i + 1)}-${m.id.slice(0, 8)}`;
    const { image, ...rest } = m;
    const imagePath = image ? `${base}.${EXT[image.type] ?? 'png'}` : undefined;
    files[`${base}.json`] = strToU8(JSON.stringify({ ...rest, ...(image && imagePath ? { image: { file: imagePath.slice('marks/'.length), type: image.type, w: image.w, h: image.h, ...(image.layers ? { layers: image.layers } : {}) } } : {}) }, null, 2));
    if (image && imagePath) files[imagePath] = [imageBytes(image.data), { level: 0 }];
    lines.push({ file: `${base}.json`, id: m.id, at: m.at, role: m.role, seat: m.seat, ...(m.from ? { from: m.from } : {}), note: m.note, revision: m.revision, ...(m.game && journals.has(m.game) ? { journal: journals.get(m.game) } : {}), ...(imagePath ? { image: imagePath } : {}) });
  });
  files['errors.json'] = strToU8(JSON.stringify(saved.errors, null, 2));
  files['trail.json'] = strToU8(JSON.stringify(extras.trail ?? [], null, 1));
  if (extras.journal) files[`journal-${extras.journal.name}.json`] = strToU8(JSON.stringify(extras.journal.value));
  if (extras.moment) files['moment.json'] = strToU8(JSON.stringify(extras.moment, null, 2));
  files['manifest.json'] = strToU8(JSON.stringify({
    schema: 1, kind: 'libregloom-marks', exportedAt: (extras.now ?? new Date()).toISOString(), session: saved.session, build: extras.build, engine: extras.engine,
    marks: lines, errors: saved.errors.length, journal: extras.journal ? `journal-${extras.journal.name}.json` : null,
    games: (extras.games ?? []).map(g => ({ file: journals.get(g.id), title: g.title, revision: g.revision, at: new Date(g.at).toISOString() })),
  }, null, 2));
  files['README.txt'] = strToU8(README(saved.marks.length, Boolean(extras.journal), extras.games?.length ?? 0));
  return zipSync(files, { level: 6 });
}

/** The file name for an export: the date, and the table it was made on when there is one. */
export function bundleName(now: Date, room?: string) {
  const d = `${now.getFullYear()}${pad(now.getMonth() + 1, 2)}${pad(now.getDate(), 2)}-${pad(now.getHours(), 2)}${pad(now.getMinutes(), 2)}`;
  return `libregloom-marks-${d}${room ? `-${room.replace(/[^\w-]/g, '').slice(0, 8)}` : ''}.zip`;
}
