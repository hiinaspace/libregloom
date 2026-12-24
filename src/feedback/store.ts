// Marks: what a player drops when something is wrong ("something's wrong here", with a note), and where they are kept.
// The store lives in this browser's storage, bounded; a mark leaves the browser only to the host of the table (over the
// session link) or in an export the player makes. No DOM: the store is given a Storage, so tests run it in Node.
import type { TrailEvent } from './trail';

export const MARK_SCHEMA = 1;
export const KEY = 'libregloom-feedback:v1';

/** A screenshot kept with a mark (base64, no data: prefix). */
export interface MarkImage { type: 'image/webp' | 'image/jpeg' | 'image/png'; w: number; h: number; data: string; layers?: 'page' | 'canvas' }
/** What the player pointed at, if they did. `x` and `y` are fractions of the viewport. */
export interface Pin { x: number; y: number; el: string; hex?: { q: number; r: number }; figure?: string; prop?: string; /** The entry of the game log it is on. */ log?: { revision: number; text: string } }
export interface Mark {
  schema: typeof MARK_SCHEMA;
  id: string;
  /** ISO time the mark was dropped, and milliseconds since the page loaded. */
  at: string; ms: number;
  /** Which seat dropped it and in what role. */
  role: 'host' | 'guest' | 'solo';
  seat: number | null;
  name?: string;
  /** Set by the host on a mark that came over the link. */
  from?: { seat: number; name?: string; receivedAt: string };
  note: string;
  /** What kind of trouble the player said it was (broken, wrong rules, confusing, slow, ugly). */
  tag?: string;
  pin?: Pin;
  page: string; build: string; engine: string; room?: string;
  viewport: { w: number; h: number; dpr: number };
  ua: string;
  revision: number | null;
  /** On the host: which of the games it hosted this is about (`gameId`, src/autosave.ts), so an export after several scenarios finds the right journal. */
  game?: string;
  /** The table as this player saw it: the scenario, round, phase, whose turn, where the figures stood. */
  state: Record<string, unknown>;
  /** What was on screen: the status line, the decision bar, the open drawer. */
  screen: Record<string, unknown>;
  trail: TrailEvent[];
  image?: MarkImage;
  /** Guest only: the host has acknowledged it. */
  sent?: boolean;
}
/** An error the page saw (kept even when nobody dropped a mark). */
export interface ErrorRecord { at: string; ms: number; message: string; where?: string; stack?: string; revision?: number }
export interface Saved { schema: typeof MARK_SCHEMA; session: string; marks: Mark[]; errors: ErrorRecord[] }

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const LIMITS = {
  /** Marks kept, newest last. */ marks: 40,
  /** Errors kept. */ errors: 60,
  /** The most the stored JSON may weigh (characters): well under the browser's quota, which journals share. */ bytes: 1_200_000,
  /** A screenshot's base64 length for a mark kept here, and for one that crosses the link. */ image: 150_000, wireImage: 70_000,
  /** The most events in a mark's trail, and the most characters in a note. */ trail: 250, note: 1000,
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Checks a mark (our own, or one that came over the link from a guest) and returns a clean copy; throws on one that is not a mark. */
export function validateMark(raw: unknown, wire = false): Mark {
  if (!isObject(raw) || raw.schema !== MARK_SCHEMA) throw Error('Not a mark.');
  if (typeof raw.id !== 'string' || !/^[\w-]{6,64}$/.test(raw.id)) throw Error('A mark needs an id.');
  const vp = isObject(raw.viewport) ? raw.viewport : {};
  const trail = (Array.isArray(raw.trail) ? raw.trail : []).filter((e): e is TrailEvent => isObject(e) && typeof e.kind === 'string' && typeof e.ms === 'number').slice(-LIMITS.trail)
    .map(e => ({ kind: str(e.kind, 24), detail: small(e.detail, 2000), ms: num(e.ms), at: num(e.at), ...(typeof e.rev === 'number' ? { rev: e.rev } : {}) }));
  const pin = isObject(raw.pin) && typeof raw.pin.x === 'number' && typeof raw.pin.y === 'number'
    ? { x: Math.min(1, Math.max(0, raw.pin.x)), y: Math.min(1, Math.max(0, raw.pin.y)), el: str(raw.pin.el, 160),
      ...(isObject(raw.pin.hex) && typeof raw.pin.hex.q === 'number' && typeof raw.pin.hex.r === 'number' ? { hex: { q: raw.pin.hex.q, r: raw.pin.hex.r } } : {}),
      ...(typeof raw.pin.figure === 'string' ? { figure: str(raw.pin.figure, 60) } : {}), ...(typeof raw.pin.prop === 'string' ? { prop: str(raw.pin.prop, 60) } : {}),
      ...(isObject(raw.pin.log) && typeof raw.pin.log.revision === 'number' ? { log: { revision: raw.pin.log.revision, text: str(raw.pin.log.text, 300) } } : {}) } : undefined;
  let image: MarkImage | undefined;
  if (isObject(raw.image) && typeof raw.image.data === 'string' && /^image\/(webp|jpeg|png)$/.test(String(raw.image.type)) && /^[A-Za-z0-9+/=]+$/.test(raw.image.data)
    && raw.image.data.length <= (wire ? LIMITS.wireImage : LIMITS.image)) {
    image = { type: raw.image.type as MarkImage['type'], w: num(raw.image.w), h: num(raw.image.h), data: raw.image.data, ...(raw.image.layers === 'page' || raw.image.layers === 'canvas' ? { layers: raw.image.layers } : {}) };
  }
  const role = raw.role === 'host' || raw.role === 'guest' ? raw.role : 'solo';
  return {
    schema: MARK_SCHEMA, id: raw.id, at: str(raw.at, 40) || new Date().toISOString(), ms: num(raw.ms), role, seat: typeof raw.seat === 'number' ? raw.seat : null,
    ...(typeof raw.name === 'string' ? { name: str(raw.name, 40) } : {}),
    ...(isObject(raw.from) ? { from: { seat: num(raw.from.seat), ...(typeof raw.from.name === 'string' ? { name: str(raw.from.name, 40) } : {}), receivedAt: str(raw.from.receivedAt, 40) } } : {}),
    note: str(raw.note, LIMITS.note), ...(typeof raw.tag === 'string' && raw.tag ? { tag: str(raw.tag, 24) } : {}), ...(pin ? { pin } : {}),
    page: str(raw.page, 200), build: str(raw.build, 80), engine: str(raw.engine, 80), ...(typeof raw.room === 'string' ? { room: str(raw.room, 80) } : {}), ...(typeof raw.game === 'string' ? { game: str(raw.game, 120) } : {}),
    viewport: { w: num(vp.w), h: num(vp.h), dpr: num(vp.dpr) || 1 }, ua: str(raw.ua, 240),
    revision: typeof raw.revision === 'number' ? raw.revision : null, state: small(raw.state, 24_000), screen: small(raw.screen, 6000), trail, ...(image ? { image } : {}),
    ...(typeof raw.sent === 'boolean' ? { sent: raw.sent } : {}),
  };
}
/** A plain object that fits in `max` JSON characters, or a note that it did not. */
function small(v: unknown, max: number): Record<string, unknown> {
  if (!isObject(v)) return {};
  try { const s = JSON.stringify(v); return s.length <= max ? JSON.parse(s) as Record<string, unknown> : { truncated: true }; } catch { return {}; }
}

/** How much a value weighs once stored. */
const weight = (v: unknown) => JSON.stringify(v).length;

/**
 * Brings a saved set under the byte limit: first screenshots go (oldest marks first, the newest few keep theirs),
 * then the oldest marks, then older errors. A mark is never cut in half; the newest mark always stays.
 */
export function fit(saved: Saved, bytes = LIMITS.bytes): Saved {
  const s: Saved = { ...saved, marks: saved.marks.slice(-LIMITS.marks), errors: saved.errors.slice(-LIMITS.errors) };
  const total = () => weight(s);
  for (const keep of [8, 4, 2, 1, 0]) {
    if (total() <= bytes) return s;
    s.marks = s.marks.map((m, i) => (i < s.marks.length - keep && m.image ? { ...m, image: undefined } : m)).map(m => { if (!m.image) delete m.image; return m; });
  }
  while (total() > bytes && s.marks.length > 1) s.marks.shift();
  while (total() > bytes && s.errors.length > 5) s.errors.shift();
  if (total() > bytes && s.marks[0]) s.marks[0] = { ...s.marks[0], trail: s.marks[0].trail.slice(-60) };
  return s;
}

/** The marks and errors kept in this browser. */
export class MarkStore {
  private saved: Saved;
  constructor(private readonly store: Store | null, readonly session: string = crypto.randomUUID()) {
    this.saved = { schema: MARK_SCHEMA, session, marks: [], errors: [] };
    const read = this.read();
    if (read) this.saved = { ...read, session: read.session ?? session };
  }
  /** What another tab of this browser kept, so a write here does not throw its marks away. */
  private read(): (Omit<Saved, 'session'> & { session?: string }) | null {
    if (!this.store) return null;
    try {
      const raw = JSON.parse(this.store.getItem(KEY) ?? 'null') as unknown;
      if (!isObject(raw) || raw.schema !== MARK_SCHEMA || !Array.isArray(raw.marks)) return null;
      const marks: Mark[] = [];
      for (const m of raw.marks) { try { marks.push(validateMark(m)); } catch { /* a damaged mark is dropped */ } }
      return { schema: MARK_SCHEMA, session: typeof raw.session === 'string' ? raw.session : undefined, marks, errors: Array.isArray(raw.errors) ? (raw.errors as ErrorRecord[]).filter(e => isObject(e) && typeof e.message === 'string').slice(-LIMITS.errors) : [] };
    } catch { return null; /* unreadable storage */ }
  }
  /** Takes in the marks another tab wrote since this one last looked (its own copy of a mark wins). */
  private sync() {
    const other = this.read();
    if (!other) return;
    // The same mark in both: the host's copy (it says who sent it) wins over the sender's own, whichever tab holds it.
    const byId = new Map(other.marks.map(m => [m.id, m]));
    // Whichever copy knows the host acknowledged it, the merged one does too.
    const merged = this.saved.marks.map(m => {
      const o = byId.get(m.id); byId.delete(m.id);
      const kept = o && o.from && !m.from ? o : m;
      return o?.sent && !kept.sent || m.sent && !kept.sent ? { ...kept, sent: true } : kept;
    });
    this.saved.marks = [...merged, ...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
  }
  /**
   * Another tab wrote. Two tabs can both read before either's write arrives, so the later write may lack what this tab had added
   * (who sent a mark, that it was acknowledged): put it back. Each of these is only ever added, so the tabs settle.
   */
  reconcile() {
    const other = this.read();
    if (!other) return;
    const byId = new Map(other.marks.map(m => [m.id, m]));
    const lost = this.saved.marks.some(m => { const o = byId.get(m.id); return Boolean(o && (m.from && !o.from || m.sent && !o.sent)); });
    if (!lost) return;
    this.sync();
    this.write();
  }
  list(): readonly Mark[] { this.sync(); return this.saved.marks; }
  errors(): readonly ErrorRecord[] { return this.saved.errors; }
  get(id: string) { return this.saved.marks.find(m => m.id === id); }
  /** Keeps a mark (a mark with an id already here is left alone). Returns whether it was new. */
  add(mark: Mark): boolean {
    // New to this tab is what counts: another tab of the same browser (a guest beside its host) may have stored its own copy already.
    if (this.saved.marks.some(m => m.id === mark.id)) return false;
    this.sync();
    this.saved.marks = [...this.saved.marks.filter(m => m.id !== mark.id), mark];
    this.write();
    return true;
  }
  update(id: string, patch: Partial<Mark>) {
    this.sync();
    const i = this.saved.marks.findIndex(m => m.id === id);
    if (i < 0) return;
    this.saved.marks[i] = { ...this.saved.marks[i], ...patch };
    this.write();
  }
  remove(id: string) { this.sync(); this.saved.marks = this.saved.marks.filter(m => m.id !== id); this.write(); }
  clear() { this.saved.marks = []; this.saved.errors = []; this.write(); }
  addError(e: ErrorRecord) {
    const last = this.saved.errors.at(-1);
    if (last && last.message === e.message && last.where === e.where) return;
    this.saved.errors.push(e);
    this.write();
  }
  /** What is kept, for an export. */
  snapshot(): Saved { return { ...this.saved, marks: [...this.saved.marks], errors: [...this.saved.errors] }; }
  private write() {
    this.saved = fit(this.saved);
    if (!this.store) return;
    // A full storage must not break the page: drop screenshots, then older marks, and try again.
    for (let attempt = 0; attempt < 4; attempt++) {
      try { this.store.setItem(KEY, JSON.stringify(this.saved)); return; } catch {
        this.saved = fit(this.saved, Math.floor(weight(this.saved) * .6));
      }
    }
    try { this.store.removeItem(KEY); } catch { /* nothing more to do */ }
  }
}
