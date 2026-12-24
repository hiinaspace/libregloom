// Game files over the session link. The host offers a manifest of the packs it shares; the guest asks, by hash, for what
// it lacks, in chunks it requests a few at a time (so a slow link is never flooded), keeps the pieces it has when the link
// drops, and checks every file's hash before it is stored. The host serves only the files of its shared packs.
import { sha256 } from './hash';
import type { AssetStore } from './store';
import { transferStatus } from './status';
import { HASH, LIMITS, validateManifest, type PackFile, type PackManifest } from './types';

/** Raw bytes per chunk: about 44 KB once base64 and JSON are on it, well under the session link's packet limit. */
export const CHUNK = 32 * 1024;
/** Chunks a guest keeps in flight at once. */
export const WINDOW = 6;

export type AssetPacket =
  | { type: 'asset'; op: 'hello' }
  | { type: 'asset'; op: 'offer'; packs: PackManifest[] }
  | { type: 'asset'; op: 'get'; id: number; hash: string; off: number; len: number }
  | { type: 'asset'; op: 'chunk'; id: number; hash: string; off: number; data: string }
  | { type: 'asset'; op: 'gone'; id: number; hash: string };

export const isAssetPacket = (p: unknown): p is AssetPacket => typeof p === 'object' && p !== null && (p as { type?: unknown }).type === 'asset';

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---- the host ---------------------------------------------------------------------------------------------------------

export interface HostOffer {
  /** Called before each offer so a dev host can copy its dev routes into the store first. */
  prepare?: () => Promise<void>;
}

/** Files the host keeps in memory while guests fetch them: guests who joined together are rarely on the same one. */
const OPEN_FILES = 4;

/** Answers a guest's requests from the host's store. One per session; `handle` is called with each asset packet of any link. */
export class AssetHost {
  /** By hash, the least recently used first. The promise is kept, so requests that arrive during a read wait for it in their order. */
  private readonly open = new Map<string, Promise<Uint8Array | null>>();
  private shared: Promise<{ packs: PackManifest[]; hashes: Set<string> }> | null = null;
  private off: () => void;
  constructor(private readonly store: AssetStore, private readonly opts: HostOffer = {}) {
    this.off = store.onChange(() => { this.shared = null; this.open.clear(); });
  }
  close() { this.off(); }
  private offered() {
    this.shared ??= (async () => {
      await this.opts.prepare?.();
      const packs = (await this.store.packs()).filter(p => p.share === 'guests' && !validateManifest(p));
      return { packs, hashes: new Set(packs.flatMap(p => p.files.map(f => f.hash))) };
    })();
    return this.shared;
  }
  private bytes(hash: string) {
    const read = this.open.get(hash) ?? this.store.getByHash(hash).then(f => f?.bytes ?? null);
    this.open.delete(hash); this.open.set(hash, read);
    read.catch(() => { if (this.open.get(hash) === read) this.open.delete(hash); });
    for (const old of this.open.keys()) { if (this.open.size <= OPEN_FILES) break; this.open.delete(old); }
    return read;
  }
  async handle(packet: AssetPacket, reply: (p: AssetPacket) => void): Promise<void> {
    if (packet.op === 'hello') { reply({ type: 'asset', op: 'offer', packs: (await this.offered()).packs }); return; }
    if (packet.op !== 'get') return;
    const { id, hash } = packet;
    const off = packet.off, len = packet.len;
    if (typeof hash !== 'string' || !HASH.test(hash) || !Number.isSafeInteger(off) || off < 0 || !Number.isSafeInteger(len) || len < 1 || !Number.isSafeInteger(id)) return;
    if (!(await this.offered()).hashes.has(hash)) { reply({ type: 'asset', op: 'gone', id, hash }); return; }
    const bytes = await this.bytes(hash);
    if (!bytes || off >= bytes.length) { reply({ type: 'asset', op: 'gone', id, hash }); return; }
    reply({ type: 'asset', op: 'chunk', id, hash, off, data: toBase64(bytes.subarray(off, off + Math.min(len, CHUNK))) });
  }
}

// ---- the guest --------------------------------------------------------------------------------------------------------

export interface ReceiverOptions {
  window?: number;
  /** How long without a chunk before the outstanding requests go out again. */
  stallMs?: number;
  /** How many bytes of a file to receive between writes of its partial copy. */
  saveEvery?: number;
  now?: () => number;
}

interface Job { pack: PackManifest; file: PackFile }

/** Fetches what the host offers that this browser lacks. `send` returns false while there is no link. */
export class AssetReceiver {
  private readonly windowSize: number;
  private readonly stallMs: number;
  private readonly saveEvery: number;
  private readonly now: () => number;
  private run = 0;
  private jobs: Job[] = [];
  private offers: PackManifest[] = [];
  private cur: { job: Job; buf: Uint8Array; got: number; next: number; out: Map<number, number>; early: Map<number, number>; saved: number; tries: number; closing: boolean } | null = null;
  private seq = 0;
  private lastChunk = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private doneBytes = 0;
  private totalBytes = 0;
  private paused = false;
  private busy = false;
  constructor(private readonly store: AssetStore, private readonly send: (p: AssetPacket) => boolean | void, opts: ReceiverOptions = {}) {
    this.windowSize = opts.window ?? WINDOW; this.stallMs = opts.stallMs ?? 5000; this.saveEvery = opts.saveEvery ?? 1024 * 1024; this.now = opts.now ?? Date.now;
  }

  /** The link is up (first time, or again): ask for the manifest. A transfer in progress carries on from what it has. */
  start() {
    this.paused = false;
    if (transferStatus.get().state === 'none' || transferStatus.get().state === 'failed' || transferStatus.get().state === 'nothing') transferStatus.set({ state: 'waiting', note: '', paused: false });
    transferStatus.set({ paused: false });
    clearInterval(this.timer);
    this.timer = setInterval(() => this.watch(), Math.max(50, Math.min(1000, this.stallMs / 4)));
    this.send({ type: 'asset', op: 'hello' });
  }
  /** The link went away: keep what is here (including the partial file) and wait for `start` again. */
  async pause() {
    this.paused = true;
    transferStatus.set({ paused: true, note: 'waiting for the host' });
    if (this.cur) await this.savePartial(this.cur, true);
  }
  stop() { clearInterval(this.timer); this.run++; this.cur = null; this.jobs = []; }

  private async savePartial(c: NonNullable<AssetReceiver['cur']>, force = false) {
    if (c.got === 0 || (!force && c.got - c.saved < this.saveEvery)) return;
    c.saved = c.got;
    try { await this.store.putPartial(c.job.file.hash, c.buf.subarray(0, c.got)); } catch { /* a full disk only costs the resume */ }
  }

  async handle(packet: AssetPacket) {
    if (packet.op === 'offer') return this.offer(packet.packs);
    if (packet.op === 'chunk') return this.chunk(packet);
    if (packet.op === 'gone') return this.gone(packet);
  }

  private async offer(raw: unknown) {
    if (!Array.isArray(raw)) return;
    const run = ++this.run;
    const packs = raw.filter((p): p is PackManifest => !validateManifest(p) && (p as PackManifest).share === 'guests');
    this.offers = packs;
    const jobs: Job[] = [];
    const keep = new Set<string>();
    let figures = 0;
    for (const pack of packs) {
      if (pack.kind === 'figure') { figures += pack.size; if (figures > LIMITS.figures) continue; }
      keep.add(pack.id);
      for (const file of pack.files) {
        const have = await this.store.statFile(pack.id, file.path);
        if (have?.hash === file.hash) continue;
        // The same bytes may already be here under another name.
        const twin = await this.store.getByHash(file.hash);
        if (twin) { await this.store.putFile(pack.id, file.path, file.hash, twin.bytes); continue; }
        jobs.push({ pack, file });
      }
    }
    if (run !== this.run) return;
    if (this.cur) { await this.savePartial(this.cur, true); this.cur.closing = true; }
    this.cur = null;
    this.jobs = jobs;
    this.totalBytes = jobs.reduce((s, j) => s + j.file.size, 0);
    this.doneBytes = 0;
    if (!jobs.length) { await this.finishPacks(packs); transferStatus.set({ state: packs.length ? 'done' : 'nothing', bytesTotal: 0, bytesDone: 0, label: '', note: '', paused: false }); return; }
    transferStatus.set({ state: 'receiving', bytesTotal: this.totalBytes, bytesDone: 0, note: '', paused: this.paused });
    await this.nextFile(run);
  }

  /** Writes the manifest of every pack whose files are all here. */
  private async finishPacks(packs: PackManifest[]) {
    for (const pack of packs) {
      let whole = true;
      for (const f of pack.files) if ((await this.store.statFile(pack.id, f.path))?.hash !== f.hash) { whole = false; break; }
      if (whole) { await this.store.putPack({ ...pack, importedAt: Date.now() }); await this.store.pruneFiles(pack.id, pack.files.map(f => f.path)); }
    }
  }

  private async nextFile(run: number) {
    if (run !== this.run) return;
    const job = this.jobs.shift();
    if (!job) { await this.finishPacks(this.offers); if (run === this.run) transferStatus.set({ state: 'done', bytesDone: this.totalBytes, label: '', note: '', paused: false }); return; }
    const buf = new Uint8Array(job.file.size);
    let got = 0;
    try {
      const part = await this.store.getPartial(job.file.hash);
      if (part && part.length < job.file.size) { buf.set(part); got = part.length; }
    } catch { /* start over */ }
    if (run !== this.run) return;
    this.cur = { job, buf, got, next: got, out: new Map(), early: new Map(), saved: got, tries: 0, closing: false };
    this.lastChunk = this.now();
    transferStatus.set({ label: job.pack.label });
    this.report();
    if (job.file.size === 0) { await this.complete(run); return; }
    this.fill();
  }

  private report() {
    const c = this.cur;
    transferStatus.set({ bytesDone: Math.min(this.totalBytes, this.doneBytes + (c?.got ?? 0)), bytesTotal: this.totalBytes });
  }

  private fill() {
    const c = this.cur;
    if (!c || this.paused) return;
    while (c.out.size < this.windowSize && c.next < c.job.file.size) {
      const len = Math.min(CHUNK, c.job.file.size - c.next);
      const id = ++this.seq;
      if (this.send({ type: 'asset', op: 'get', id, hash: c.job.file.hash, off: c.next, len }) === false) return;
      c.out.set(id, c.next);
      c.next += len;
    }
  }

  private async chunk(p: Extract<AssetPacket, { op: 'chunk' }>) {
    const c = this.cur;
    if (!c || c.closing || p.hash !== c.job.file.hash || !c.out.has(p.id)) return;
    let data: Uint8Array;
    try { data = fromBase64(p.data); } catch { return; }
    c.out.delete(p.id);
    if (p.off < c.got || data.length === 0 || p.off + data.length > c.buf.length) { this.fill(); return; }
    c.buf.set(data, p.off);
    // A piece ahead of its turn is kept until the ones before it are here: `got` counts only what is whole from the start.
    c.early.set(p.off, data.length);
    for (let n = c.early.get(c.got); n !== undefined; n = c.early.get(c.got)) { c.early.delete(c.got); c.got += n; }
    this.lastChunk = this.now();
    this.report();
    if (c.got >= c.buf.length) { await this.complete(this.run); return; }
    this.fill();
    await this.savePartial(c);
  }

  private async complete(run: number) {
    const c = this.cur;
    if (!c || c.closing) return;
    c.closing = true;
    const { job, buf } = c;
    if (await sha256(buf) !== job.file.hash) {
      // Corrupt in transit: start the file again, a couple of times before giving up on it.
      try { await this.store.dropPartial(job.file.hash); } catch { /* none */ }
      if (run !== this.run) return;
      if (c.tries >= 2) { this.cur = null; transferStatus.set({ state: 'failed', note: `${job.file.path} would not verify` }); return; }
      const retry = { ...c, buf: new Uint8Array(job.file.size), got: 0, next: 0, out: new Map<number, number>(), early: new Map<number, number>(), saved: 0, tries: c.tries + 1, closing: false };
      this.cur = retry; this.lastChunk = this.now(); this.report(); this.fill();
      return;
    }
    await this.store.putFile(job.pack.id, job.file.path, job.file.hash, buf);
    try { await this.store.dropPartial(job.file.hash); } catch { /* none */ }
    if (run !== this.run) return;
    this.doneBytes += job.file.size;
    this.cur = null;
    this.report();
    await this.nextFile(run);
  }

  private gone(p: Extract<AssetPacket, { op: 'gone' }>) {
    const c = this.cur;
    if (!c || p.hash !== c.job.file.hash) return;
    // The host no longer has it (its packs changed): ask for the manifest again.
    this.cur = null; this.jobs = [];
    this.send({ type: 'asset', op: 'hello' });
  }

  private watch() {
    const c = this.cur;
    if (!c || c.closing || this.paused) return;
    if (this.now() - this.lastChunk >= this.stallMs) {
      // Requests went unanswered (a packet was lost, or the link was replaced): ask again from the last good byte.
      c.out.clear(); c.early.clear(); c.next = c.got; this.lastChunk = this.now();
      this.fill();
    }
  }
}
