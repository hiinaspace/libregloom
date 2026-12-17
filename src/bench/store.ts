// Saved bench states live in this browser's localStorage under libregloom-bench:<id>, in the same JSON
// that a downloaded file holds. A file can be loaded back (the bench page's "Load a state file").
import { validateBenchState, type BenchState } from './state';

const PREFIX = 'libregloom-bench:';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export function saveBenchState(state: BenchState, store: Store = localStorage) {
  validateBenchState(state);
  store.setItem(PREFIX + state.id, JSON.stringify(state));
}

export function loadBenchState(id: string, store: Store = localStorage): BenchState | null {
  const raw = store.getItem(PREFIX + id);
  if (!raw) return null;
  try { return validateBenchState(JSON.parse(raw)); } catch { return null; }
}

export function savedBenchStates(store: Store = localStorage): BenchState[] {
  const out: BenchState[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(PREFIX)) { const s = loadBenchState(key.slice(PREFIX.length), store); if (s) out.push(s); }
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

export function removeBenchState(id: string, store: Store = localStorage) { store.removeItem(PREFIX + id); }

/** Reads a state from the text of a downloaded file and stores it; returns it. */
export function importBenchFile(text: string, store: Store = localStorage): BenchState {
  const state = validateBenchState(JSON.parse(text));
  saveBenchState(state, store);
  return state;
}

/** An id for a new saved state from its title: lowercase, dashes, and a short suffix so two saves never collide. */
export function benchId(title: string, suffix = Date.now().toString(36).slice(-4)) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'moment';
  return `${slug}-${suffix}`;
}
