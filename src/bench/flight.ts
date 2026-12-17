// Flights: a manifest strings bench states into an ordered run, each with a short question. The player votes
// after each state (good / meh / bad), may add a tag and a note, and may bookmark a moment at any time. The
// results file is one JSON per run: kept in localStorage while the run goes on, downloaded at the end.
// This module has no DOM; the page (flight-ui.ts) drives it. tools/flight-summary.ts merges result files.
import { benchState } from './states';
import { ENGINE_VERSION } from '../version';
import firstFlight from '../../flights/first-flight.json' with { type: 'json' };

export const FLIGHT_SCHEMA = 1;
export const VOTES = ['good', 'meh', 'bad'] as const;
export const TAGS = ['confusing', 'slow', 'ugly', 'great'] as const;
export type Vote = typeof VOTES[number];
export type Tag = typeof TAGS[number];

export interface FlightEntry {
  /** A bench state id (bundled, or one saved on the player's machine). */
  state: string;
  /** The one thing to judge in this state. */
  question: string;
}
export interface Flight { schema: typeof FLIGHT_SCHEMA; id: string; title: string; intro?: string; entries: FlightEntry[] }

export interface Bookmark { /** Seconds after the state opened. */ at: number; note?: string }
export interface EntryResult {
  state: string; question: string; engine: string;
  vote: Vote | null; tag: Tag | null; note: string;
  /** Seconds from opening the state to asking for the vote. */
  seconds: number; bookmarks: Bookmark[];
}
export interface FlightResults {
  schema: typeof FLIGHT_SCHEMA; flight: string; run: string; engine: string; player: string;
  startedAt: string; finishedAt: string | null; entries: EntryResult[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateFlight(raw: unknown): Flight {
  if (!isObject(raw) || raw.schema !== FLIGHT_SCHEMA) throw Error('Not a flight (schema 1).');
  if (typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(raw.id)) throw Error('A flight needs an id (lowercase, digits, dashes).');
  if (typeof raw.title !== 'string' || !raw.title.trim()) throw Error('A flight needs a title.');
  if (!Array.isArray(raw.entries) || !raw.entries.length || raw.entries.length > 40) throw Error('A flight needs between 1 and 40 entries.');
  for (const e of raw.entries) {
    if (!isObject(e) || typeof e.state !== 'string' || typeof e.question !== 'string' || !e.question.trim()) throw Error('Each entry needs a state and a question.');
  }
  return raw as unknown as Flight;
}

/** Checks a results file; throws with the first problem. */
export function validateResults(raw: unknown): FlightResults {
  if (!isObject(raw) || raw.schema !== FLIGHT_SCHEMA) throw Error('Not a flight result (schema 1).');
  for (const k of ['flight', 'run', 'engine', 'startedAt'] as const) if (typeof raw[k] !== 'string' || !raw[k]) throw Error(`A result needs a ${k}.`);
  if (typeof raw.player !== 'string') throw Error('A result needs a player (it may be empty).');
  if (raw.finishedAt !== null && typeof raw.finishedAt !== 'string') throw Error('finishedAt is a time or null.');
  if (!Array.isArray(raw.entries)) throw Error('A result lists its entries.');
  for (const e of raw.entries as unknown[]) {
    if (!isObject(e) || typeof e.state !== 'string' || typeof e.engine !== 'string' || typeof e.question !== 'string') throw Error('An entry names its state, engine and question.');
    if (e.vote !== null && !VOTES.includes(e.vote as Vote)) throw Error(`Unknown vote ${String(e.vote)}.`);
    if (e.tag !== null && !TAGS.includes(e.tag as Tag)) throw Error(`Unknown tag ${String(e.tag)}.`);
    if (typeof e.note !== 'string' || typeof e.seconds !== 'number' || !Number.isFinite(e.seconds) || e.seconds < 0) throw Error('An entry has a note and the seconds spent.');
    if (!Array.isArray(e.bookmarks) || (e.bookmarks as unknown[]).some(b => !isObject(b) || typeof b.at !== 'number')) throw Error('Bookmarks are { at, note? }.');
  }
  return raw as unknown as FlightResults;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const RUN_PREFIX = 'libregloom-flight-run:';
const FLIGHT_PREFIX = 'libregloom-flight:';

/** Records one run. The clock and store are injected so the whole thing runs headless. */
export class FlightRecorder {
  readonly results: FlightResults;
  private opened = 0;
  private frozen: number | null = null;
  constructor(readonly flight: Flight, private readonly opts: { clock?: () => number; store?: Store; player?: string; run?: string; resume?: FlightResults } = {}) {
    const clock = opts.clock ?? Date.now;
    this.results = opts.resume ?? {
      schema: FLIGHT_SCHEMA, flight: flight.id, run: opts.run ?? crypto.randomUUID(), engine: ENGINE_VERSION, player: opts.player ?? '',
      startedAt: new Date(clock()).toISOString(), finishedAt: null,
      entries: flight.entries.map(e => ({ state: e.state, question: e.question, engine: ENGINE_VERSION, vote: null, tag: null, note: '', seconds: 0, bookmarks: [] })),
    };
    this.save();
  }
  private now() { return (this.opts.clock ?? Date.now)(); }
  private save() { this.opts.store?.setItem(RUN_PREFIX + this.results.run, JSON.stringify(this.results)); }

  /** The first entry still without a vote (the end when all have one). */
  get index() { const i = this.results.entries.findIndex(e => e.vote === null); return i < 0 ? this.results.entries.length : i; }
  get done() { return this.index >= this.results.entries.length; }
  /** The entry being judged, or undefined at the end. */
  get entry() { return this.results.entries[this.index]; }

  /** The player opens the current state: the clock starts. */
  begin() { this.opened = this.now(); this.frozen = null; this.entry.engine = ENGINE_VERSION; this.save(); }
  /** Seconds since the state opened (frozen once the vote prompt is up). */
  elapsed() { return this.frozen ?? Math.max(0, (this.now() - this.opened) / 1000); }
  bookmark(note?: string) {
    this.entry.bookmarks.push({ at: Math.round(this.elapsed() * 10) / 10, ...(note?.trim() ? { note: note.trim() } : {}) });
    this.save();
  }
  /** The player is done looking: time stops and the vote is asked for. */
  stop() { this.frozen = this.elapsed(); this.entry.seconds = Math.round(this.frozen * 10) / 10; this.save(); }
  vote(vote: Vote, tag: Tag | null = null, note = '') {
    if (!VOTES.includes(vote) || (tag !== null && !TAGS.includes(tag))) throw Error('Unknown vote or tag.');
    if (this.frozen === null) this.stop();
    Object.assign(this.entry, { vote, tag, note: note.trim() });
    // The entry now has its vote, so `index` already points at the next one.
    if (this.done) this.results.finishedAt = new Date(this.now()).toISOString();
    this.save();
    this.frozen = null;
  }
  discard() { this.opts.store?.removeItem(RUN_PREFIX + this.results.run); }
  /** The file the player sends back. */
  file() { return JSON.stringify(this.results, null, 2); }
  fileName() { return `flight-${this.flight.id}-${this.results.run.slice(0, 8)}.json`; }
}

/** An unfinished run of this flight kept in the store, if any. */
export function unfinishedRun(flightId: string, store: Store): FlightResults | null {
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key?.startsWith(RUN_PREFIX)) continue;
    try {
      const r = validateResults(JSON.parse(store.getItem(key)!));
      if (r.flight === flightId && r.finishedAt === null) return r;
    } catch { /* a damaged run is ignored */ }
  }
  return null;
}

export const bundledFlights: Flight[] = [validateFlight(firstFlight)];
export const flightHref = (id: string) => `./bench.html#flight=${encodeURIComponent(id)}`;

export function savedFlights(store: Store = localStorage): Flight[] {
  const out: Flight[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key?.startsWith(FLIGHT_PREFIX)) continue;
    try { out.push(validateFlight(JSON.parse(store.getItem(key)!))); } catch { /* ignored */ }
  }
  return out;
}

/** Reads a flight file and keeps it in this browser. */
export function flightFromFile(text: string, store: Store = localStorage): Flight {
  const flight = validateFlight(JSON.parse(text));
  store.setItem(FLIGHT_PREFIX + flight.id, JSON.stringify(flight));
  return flight;
}

export const findFlight = (id: string) => [...bundledFlights, ...savedFlights()].find(f => f.id === id);

/** Entries whose state is neither bundled nor saved on this machine (a friend's flight over a state you do not have). */
export function missingStates(flight: Flight, known: (id: string) => boolean) {
  return flight.entries.filter(e => !known(e.state)).map(e => e.state);
}
export const knownBundled = (id: string) => Boolean(benchState(id));
