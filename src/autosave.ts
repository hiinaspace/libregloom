// A second copy of every game this browser hosts, kept by itself as play goes on (IndexedDB, so it does not share the 5 MB of
// local storage). It is what "Continue" on the camp page opens after a closed tab or a crash: the host's own address, which is
// otherwise only in that tab. Every scenario played is kept as well, also after the party went back to camp, to save to a file later.
import { hostAddress } from './play/host-address';
import { backupIs, onGameSaved, savedGame, unsavedKeys } from './save';
import type { Mark, MarkImage } from './feedback/store';

/** A room this browser hosts, and everything it saved, by storage key. */
export interface KeptSession { room: string; href: string; at: number; title: string; players: string[]; atTable: boolean; round?: number; data: Record<string, string>; /** Keys local storage had no room for: here is their only copy. */ unsaved: string[] }
/** One scenario played, with its journal as of the last move. */
export interface KeptGame { id: string; room: string; at: number; title: string; revision: number; journal: unknown }
export const gameId = (room: string, seed: number) => `${room}:${seed}`;
export interface Keeping { title: string; players: string[]; atTable: boolean; round?: number; game?: { seed: number; title: string; revision: number; journal: unknown } }

export const KEEP = { sessions: 12, games: 60, shots: 400 };
type Name = 'sessions' | 'games' | 'shots';

let opened: Promise<IDBDatabase> | undefined;
const db = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const open = indexedDB.open('libregloom-autosave', 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('sessions', { keyPath: 'room' }).createIndex('at', 'at');
    open.result.createObjectStore('games', { keyPath: 'id' }).createIndex('at', 'at');
    open.result.createObjectStore('shots', { keyPath: 'id' }).createIndex('at', 'at');
  };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => { opened = undefined; reject(open.error); };
}));
async function read<T>(name: Name, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const r = run((await db()).transaction(name, 'readonly').objectStore(name));
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
/** Writes rows, and lets the oldest go beyond what each store keeps. */
async function write(rows: Partial<Record<Name, object>>) {
  const names = Object.keys(rows) as Name[];
  const tx = (await db()).transaction(names, 'readwrite');
  const finished = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error); });
  for (const name of names) {
    const store = tx.objectStore(name);
    store.put(rows[name]!);
    const count = store.count();
    count.onsuccess = () => {
      let over = count.result - KEEP[name];
      if (over <= 0) return;
      const old = store.index('at').openCursor();
      old.onsuccess = () => { if (old.result && over-- > 0) { old.result.delete(); old.result.continue(); } };
    };
  }
  await finished;
}

/**
 * When local storage was last in step with the second copy. Browsers write local storage to disk seconds late (Firefox), so after a
 * crash it can hold an older game than the copy does. The stamp goes in before the copy is written and local storage keeps its order,
 * so a stamp older than the copy means the game beside it is older too.
 */
const stampKey = (room: string) => `lg-kept:${room}`;
const stampOf = (room: string) => Number(localStorage.getItem(stampKey(room)) ?? 0);
const stamp = (room: string, at: number) => { try { localStorage.setItem(stampKey(room), String(at)); } catch { /* full: the copy is then the newer one, and right */ } };

/** Keeps a hosted room from now on: once at the start and after every save. Returns what stops it. */
export function keepSession(room: string, now: () => Keeping): () => void {
  // Only a page that is the host's own address can be opened again (the bench hosts tables on pages of its own).
  if (!hostAddress(room)) return () => {};
  if (typeof indexedDB === 'undefined') { backupIs('none'); return () => backupIs('ok'); }
  const mine = (key: string) => key.startsWith('libregloom') && key.endsWith(`:${room}`);
  let busy = false, again = false, stopped = false;
  const save = async () => {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        await Promise.resolve(); // the caller writes first and updates its state after
        const { game, ...about } = now();
        const at = Math.max(Date.now(), stampOf(room) + 1); // later than the last, also when the clock was set back
        stamp(room, at);
        const unsaved = unsavedKeys().filter(mine);
        const keys = new Set([...Object.keys(localStorage).filter(mine), ...unsaved]);
        const data = Object.fromEntries([...keys].map(k => [k, savedGame(k)!]));
        await write({
          sessions: { room, href: hostAddress(room) ?? '', at, ...about, data, unsaved } satisfies KeptSession,
          ...(game && game.revision > 0 ? { games: { id: gameId(room, game.seed), room, at, title: game.title, revision: game.revision, journal: game.journal } satisfies KeptGame } : {}),
        });
        if (!stopped) backupIs('ok');
      } while (again && !stopped);
    } catch (error) {
      console.warn('The second copy of this game could not be written.', error);
      if (!stopped) backupIs((error as Error | null)?.name === 'QuotaExceededError' ? 'full' : 'failed');
    } finally { busy = false; }
  };
  const off = onGameSaved(key => { if (mine(key)) void save(); });
  void save();
  return () => { stopped = true; off(); backupIs('ok'); };
}

const newest = <T extends { at: number }>(rows: T[]) => rows.sort((a, b) => b.at - a.at);
export const keptSessions = async () => newest(await read<KeptSession[]>('sessions', s => s.getAll()));
export const keptGames = async () => newest(await read<KeptGame[]>('games', s => s.getAll()));

/** Puts back what local storage lost, holds an older version of or never had room for, so the host's address opens at the last move. False when there is no room for it. */
export function restore(s: KeptSession): boolean {
  const behind = stampOf(s.room) < s.at;
  for (const [key, value] of Object.entries(s.data)) {
    if (!behind && localStorage.getItem(key) !== null && !s.unsaved.includes(key)) continue;
    try { localStorage.setItem(key, value); } catch { return false; }
  }
  if (behind) stamp(s.room, s.at);
  return true;
}
/** Before a host's own page reads its game: brings local storage up to the second copy, however the page was opened. False when there is no room for it. */
export async function catchUp(room: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  try {
    const kept = await Promise.race([read<KeptSession | undefined>('sessions', s => s.get(room)), new Promise<undefined>(done => setTimeout(done, 4000))]);
    return kept ? restore(kept) : true;
  } catch { return true; } // no second copy to be had: play from local storage
}

/** Every mark with its screenshot: local storage drops the older pictures and then the older marks, this keeps them for the export. */
export const keepMark = (mark: Mark) => { if (typeof indexedDB !== 'undefined') void write({ shots: { id: mark.id, at: Date.now(), image: mark.image, mark } }).catch(() => { /* the mark itself is in local storage */ }); };
export const keptMarks = async () => { try { return (await read<{ id: string; image?: MarkImage; mark?: Mark }[]>('shots', s => s.getAll())); } catch { return []; } };
export const dropMarks = async (ids?: string[]) => { try { const s = (await db()).transaction('shots', 'readwrite').objectStore('shots'); if (ids) for (const id of ids) s.delete(id); else s.clear(); } catch { /* nothing kept */ } };
