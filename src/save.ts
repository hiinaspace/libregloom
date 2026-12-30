// Saving a game in this browser. Storage can be full (every table and party hosted here shares about 5 MB), and that must not
// stop a game: what could not be written waits in memory, the host is told, and every later save tries the waiting ones again.

/** The latest value of everything that could not be written yet. */
const waiting = new Map<string, string>();
let banner: HTMLElement | null = null;

/** The second copy (src/autosave.ts): `failed` and `full` are a write that did not work, `none` a browser that cannot keep one at all. */
export type Backup = 'ok' | 'failed' | 'full' | 'none';
let backup: Backup = 'ok', noneTimer: ReturnType<typeof setTimeout> | undefined;
/** How long the notice stays when nothing will ever change it. */
const NONE_MS = 15_000;

const put = (key: string, value: string) => { try { localStorage.setItem(key, value); return true; } catch { return false; } };

function leaving(e: BeforeUnloadEvent) { e.preventDefault(); }
/** What to tell the host, the worst first. Null when there is nothing to say. */
function warning(): [string, string] | null {
  if (waiting.size) return ['This browser’s storage is full. New moves are not being saved.', ' Keep playing, but keep this tab open, and save the game to a file before you close it.'];
  if (backup === 'ok') return null;
  if (backup === 'none') return ['This browser cannot keep a backup of this game.', ' Moves are still saved as usual. Save the game to a file now and then to have a copy of your own.'];
  return ['This game is not being backed up in this browser.', ` Keep playing: moves are still saved as usual. Save the game to a file to have a copy of your own.${backup === 'full' ? ' Freeing disk space may help.' : ''}`];
}
function paint() {
  if (typeof document === 'undefined' || !document.body) return;
  if (waiting.size) addEventListener('beforeunload', leaving); else removeEventListener('beforeunload', leaving);
  const said = warning();
  if (!said) { banner?.remove(); banner = null; return; }
  // Left alone while it says the same, so a screen reader hears it once for a run of failures.
  if (banner?.textContent === said.join('')) return;
  if (!banner) {
    banner = document.createElement('div');
    banner.className = 'save-warning';
    banner.dataset.testid = 'save-warning';
    banner.setAttribute('role', 'alert');
    document.body.append(banner);
  }
  const strong = document.createElement('strong');
  strong.textContent = said[0];
  banner.replaceChildren(strong, said[1]);
}
/** How the second copy is doing, after each try at writing it. */
export function backupIs(state: Backup) {
  clearTimeout(noneTimer);
  backup = state;
  paint();
  if (state === 'none') noneTimer = setTimeout(() => backupIs('ok'), NONE_MS);
}

const listeners = new Set<(key: string) => void>();
/** Calls back after every save of a piece of a game. Returns what stops it. */
export const onGameSaved = (f: (key: string) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** The pieces that are only in memory, for want of room. */
export const unsavedKeys = () => [...waiting.keys()];

/** Writes a piece of the game, or keeps it to write later. Never throws. */
export function saveGame(key: string, value: unknown) {
  waiting.set(key, JSON.stringify(value));
  for (const [k, v] of waiting) if (put(k, v)) waiting.delete(k);
  paint();
  for (const f of listeners) f(key);
}

/** The latest version of a piece of the game: the one still waiting for room, else the stored one. Read a running game with this, never from storage directly. */
export const savedGame = (key: string) => waiting.get(key) ?? localStorage.getItem(key);

export const NO_ROOM = 'This browser’s storage is full, so a new game cannot be saved here. Start it in another browser, or clear this site’s old data after saving any party you want to keep.';
/** Writes something the next page needs before it can open. False when there is no room. */
export function saveNow(key: string, value: unknown) {
  if (!put(key, JSON.stringify(value))) return false;
  waiting.delete(key); paint(); // an older version still waiting must not replace it later
  return true;
}
/** Remembers a small convenience, such as a name. Losing it is harmless. */
export const remember = (key: string, value: string) => { put(key, value); };
