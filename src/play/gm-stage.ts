// The host's GM-mode session as a staged, paused batch.
//
// While GM mode is on the table is paused for everyone: the host's edits are run against a private copy of the table (nothing
// is journaled) and broadcast to every seat as a *pending batch*, so each client draws them as ghosts, paths and changed values
// while the host talks them through. Commit sends the list as ONE `gm-commit` journal entry that animates for everyone;
// Discard drops it. The pending batch is ephemeral host state: it rides snapshots (so a reconnect or a late joiner sees it) and
// is never part of a journal.
//
// Other modules stage an edit with `stageEdit(action)` (the drag that moves a piece, the figure panel, the draw pickers).
import { batchChanges, batchGhosts, type BatchGhost } from './gm-batch';
import type { Action, PlayState, PlayView, Rules } from './rules';

/** What the host sends each seat while GM mode is on: the table is paused, and (with edits) what the staged table looks like. */
export interface PendingBatch {
  /** The live revision the edits sit on. A client ignores the batch if its table is at another revision. */
  base: number;
  /** How many edits are staged. 0: the table is paused and nothing is staged yet. */
  edits: number;
  /** The changes in plain words, old to new. */
  summary: string[];
  /** The host's note for the log. */
  note: string;
  /** Where moved figures stood at the checkpoint. */
  ghosts: BatchGhost[];
  /** The fields of the seat's staged view that differ from the live view (never the log; see `overlayPending`). */
  patch: Record<string, unknown> | null;
}

/** What the stage needs from the page. */
export interface StageEnv {
  /** The table the host runs: its live history (grows as commands land), its rules and how to name a card. Null when there is none. */
  table(): { history: readonly PlayState[]; rules: Pick<Rules, 'apply' | 'view'>; cardName(id: number): string } | null;
  /** The staged list changed: draw it and tell the seats. */
  changed(): void;
  /** An edit could not be staged. */
  refused(message: string): void;
}

let env: StageEnv | null = null;
let actions: Action[] = [];
/** The live history, then one state per staged edit. */
let states: PlayState[] = [];
let base = -1;
let note = '';

/** Hooks the page up. Call once the host's table is open. */
export function attachStage(next: StageEnv | null) { env = next; actions = []; states = []; base = -1; note = ''; }

/** The live table moved on (a command landed): run the staged edits on top of it again. False (and the stage dropped) if one no longer applies. */
function restage(list: Action[]): boolean {
  const table = env?.table();
  if (!table) return false;
  const history = [...table.history];
  try {
    for (const action of list) history.push(table.rules.apply(history, { id: `gm${history.length}`, revision: history.length - 1, seat: 0, action }, true));
  } catch (error) { env!.refused(`GM edit refused: ${(error as Error).message}`); return false; }
  actions = list; states = history; base = table.history.length - 1;
  if (!list.length) { states = []; }
  return true;
}
const stale = () => { const t = env?.table(); return Boolean(t && actions.length && t.history.length - 1 !== base); };
/** Brings the staged table up to the live one if it moved. */
function fresh() { if (stale() && !restage(actions)) { actions = []; states = []; base = -1; } }

/** Stages one edit: the table the host sees (and every seat, once told) shows it applied; nothing is journaled. False if the rules refuse it. */
export function stageEdit(action: Action): boolean {
  if (!env?.table()) return false;
  fresh();
  if (!restage([...actions, action])) { env.changed(); return false; }
  env.changed();
  return true;
}

export const staged = {
  get active() { return actions.length > 0; },
  get edits() { return actions.length; },
  get actions(): readonly Action[] { return actions; },
  get base() { return base; },
  get note() { return note; },
  set note(text: string) { note = text; },
  /** The stage is stale: the table moved on and the edits no longer apply (the page checks after each live change). */
  fresh,
  /** Takes back the last staged edit. */
  undoLast() {
    if (!actions.length) return;
    const rest = actions.slice(0, -1);
    if (rest.length && restage(rest)) { env?.changed(); return; }
    this.clear(); env?.changed();
  },
  /** Drops everything staged (discard, or the table was restored). Does not notify. */
  clear() { actions = []; states = []; base = -1; note = ''; },
  /** The plain-words list of changes. */
  changes(): string[] {
    const t = env?.table();
    if (!t || !actions.length) return [];
    fresh();
    return states.length ? batchChanges(t.history[base], states.at(-1)!, id => t.cardName(id)) : [];
  },
  /** Where moved figures were at the checkpoint. */
  ghosts(): BatchGhost[] {
    const t = env?.table();
    if (!t || !actions.length) return [];
    fresh();
    return states.length ? batchGhosts(t.history[base], states.at(-1)!) : [];
  },
  /** The staged table as `seat` sees it (or the live one if nothing is staged). */
  stagedView(seat: number): PlayView | null {
    const t = env?.table();
    if (!t || !actions.length) return null;
    fresh();
    return states.length ? t.rules.view(states, seat) : null;
  },
  /** The checkpoint's figure, to put the old values beside the new. */
  was(id: string) { const t = env?.table(); return t && actions.length ? t.history[base]?.figures.find(f => f.id === id) : undefined; },
  /** Hands over the staged list for the commit and clears the stage. */
  take(): { actions: Action[]; summary: string[]; note: string } | null {
    if (!actions.length) return null;
    const out = { actions: [...actions], summary: this.changes(), note: note.trim() };
    this.clear();
    return out;
  },
  /** What a seat is told: a paused table, and the staged table's difference from the live one. `live` is the seat's own live view. */
  pendingFor(seat: number, live: PlayView): PendingBatch {
    const t = env?.table();
    fresh();
    const view = this.stagedView(seat);
    return { base: t ? t.history.length - 1 : live.revision, edits: actions.length, summary: this.changes(), note: note.trim(), ghosts: this.ghosts(), patch: view ? viewPatch(live, view) : null };
  },
};

/** The top-level fields of `staged` whose value differs from `live`. The log and the seat are left out: each client builds its own. */
export function viewPatch(live: PlayView, next: PlayView): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const a = live as unknown as Record<string, unknown>, b = next as unknown as Record<string, unknown>;
  for (const key of Object.keys(b)) {
    if (key === 'log' || key === 'seat') continue;
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) out[key] = b[key];
  }
  return out;
}

/** The live view with a pending batch on top, as a client draws it: the staged table, and one log line for the edits waiting. */
export function overlayPending(live: PlayView, pending: PendingBatch | null | undefined, by = 'The host'): PlayView {
  if (!pending || !pending.edits || !pending.patch || pending.base !== live.revision) return live;
  const staged = { ...live, ...pending.patch } as PlayView;
  const log = [...live.log, { revision: staged.revision, round: staged.round, text: `${by} is adjusting the table: ${pending.edits} change${pending.edits === 1 ? '' : 's'} waiting to be committed`, icons: [], flips: [], active: true, pending: true } as PlayView['log'][number]];
  return { ...staged, log };
}

/** True when the pending batch applies to this live view and the table is paused. */
export const paused = (pending: PendingBatch | null | undefined, live: PlayView | null) => Boolean(pending && live && pending.base === live.revision);

/** What a seat other than the host may still send while the table is paused: choosing cards, taking a character, answering an attack on it, asking to go back. */
export const ALLOWED_WHILE_PAUSED = new Set(['plan', 'claim', 'propose', 'dismiss', 'note', 'defend']);
/** Edits by hand: the table's own numbers, piles and tokens, and a door, trap or treasure worked without a figure walking there (moves and the end of a turn do those by themselves). Only the host makes them, and only in GM mode. */
export const HAND_EDITS = new Set(['hp', 'condition', 'bonus', 'element', 'zone', 'xp', 'modifier-card', 'gm', 'door', 'trap', 'loot']);
/** Everything a seat other than the host may not send: the hand edits, and the host's own rulings. */
export const DIRECT_EDITS = new Set([...HAND_EDITS, 'gm-batch', 'gm-commit', 'result']);
/** Why a command from `seat` is refused while the host has the table paused (or null). Run on the host before the rules see the command. */
export function pauseGate(seat: number, action: { type?: string }, host: { gm: boolean }): string | null {
  const type = String(action?.type ?? '');
  if (seat === 0) return null;
  if (DIRECT_EDITS.has(type)) return 'Only the host edits the table by hand, in GM mode.';
  if (host.gm && !ALLOWED_WHILE_PAUSED.has(type)) return 'The host is adjusting the table. Try again when they are done.';
  return null;
}
