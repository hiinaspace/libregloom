// Marks and the trail, for every player. A button on the table drops a mark ("something is wrong here"): a screenshot
// taken at that moment, where the player pointed, a note, the table as they saw it and the trail of what they did and
// what went wrong just before. Marks are kept in this browser (bounded), sent to the host of the table over the session
// link, and exported by the player as one zip of JSON to send over chat. Nothing else leaves the browser.
import { dropMarks, gameId, keepMark, keptGames, keptMarks } from '../autosave';
import './feedback.css';
import { ENGINE_VERSION } from '../version';
import { bundleMarks, bundleName } from './bundle';
import { installCapture } from './capture';
import { capturePage, encodeImage, type Captured } from './snapshot';
import { KEY as KEY_MARKS, LIMITS, MARK_SCHEMA, MarkStore, validateMark, type Mark, type MarkImage, type Pin } from './store';
import { actionSummary, elementName, Trail, type TrailEvent } from './trail';

/** What the page tells the feedback layer about the table, set once the page knows it. */
export interface FeedbackContext {
  /** The table as this seat sees it (the page's own view type, read loosely), or null in camp and in a lobby. */
  view(): unknown;
  role(): 'host' | 'guest' | 'solo';
  seat(): number | null;
  name(): string | undefined;
  /** The table's room (never its password or invitation). */
  room(): string | undefined;
  /** The host's journal, for an export. */
  journal(): { name: string; value: unknown } | null;
  /** The host's game on the table now (see `Mark.game`); null in camp and on a guest. */
  game?(): string | null;
  /** Sends a mark to the host; false when there is no link now. */
  send(mark: Mark): boolean;
  /** What is under a screen point on the 3D table (a hex, a figure, a prop), if anything. */
  pick(x: number, y: number): { hex?: { q: number; r: number }; figure?: string; prop?: string } | null;
}

type Loose = Record<string, unknown>;
const KEY_TRAIL = 'libregloom-feedback:trail';
const TAGS = ['broken', 'wrong rules', 'confusing', 'slow', 'ugly'] as const;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const { class: className, ...rest } = props as { class?: string };
  const node = Object.assign(document.createElement(tag), rest);
  if (className) node.className = className;
  node.append(...kids);
  return node;
};
const FLAG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>';

/** The table as a mark records it: enough to see the board and the turn, not the whole view. */
export function stateOf(v: unknown): Loose {
  const view = v as Loose | null;
  if (!view || typeof view !== 'object') return {};
  const figures = Array.isArray(view.figures) ? (view.figures as Loose[]) : [];
  const current = view.current as Loose | null | undefined;
  const hero = view.hero as Loose | null | undefined;
  return {
    title: view.title, scenario: view.scenarioId, round: view.round, phase: view.phase, revision: view.revision, level: view.level,
    current: current ? { kind: current.kind, name: current.name, id: current.id } : null,
    elements: view.elements,
    figures: figures.map(f => ({ id: f.id, label: f.label, kind: f.kind, hex: f.hex && typeof f.hex === 'object' ? `${(f.hex as Loose).q},${(f.hex as Loose).r}` : undefined, hp: f.hp, max: f.maxHp, alive: f.alive, conditions: f.conditions, ...(f.elite ? { elite: true } : {}) })),
    props: Array.isArray((view.board as Loose | undefined)?.props) ? ((view.board as Loose).props as Loose[]).map(p => `${p.id}:${p.kind}@${(p.hex as Loose).q},${(p.hex as Loose).r}${p.open ? ':open' : ''}${p.value !== undefined ? `:${p.value}` : ''}`) : [],
    heroStep: hero ? { source: hero.source, choice: (hero.choice as Loose | undefined)?.kind, left: hero.left } : undefined,
    result: view.result,
  };
}

export class Feedback {
  readonly trail = new Trail();
  readonly store: MarkStore;
  private ctx: FeedbackContext | null = null;
  /** Small copies of screenshots, for the link (kept for resends; lost on reload, when the host gets the mark without one). */
  private readonly wire = new Map<string, MarkImage>();
  private root!: HTMLElement;
  private fab!: HTMLButtonElement;
  private count!: HTMLElement;
  private panel!: HTMLElement;
  private toastEl!: HTMLElement;
  private flow: { cap: Captured; pin?: Pin; layer?: HTMLElement; dialog?: HTMLElement } | null = null;
  private lastRevision: number | undefined;
  private stopCapture: () => void = () => {};
  private resendTimer: ReturnType<typeof setInterval> | undefined;

  constructor(store: MarkStore = new MarkStore(typeof localStorage !== 'undefined' ? localStorage : null)) { this.store = store; }

  /** Starts listening and mounts the button. Idempotent. */
  install(ctx: FeedbackContext) {
    this.ctx = ctx;
    if (this.root) return;
    try { this.trail.restore(JSON.parse(localStorage.getItem(KEY_TRAIL) ?? '[]') as TrailEvent[]); } catch { /* a damaged trail is ignored */ }
    this.stopCapture = installCapture({
      trail: this.trail, own: e => Boolean(e.closest('.fb-root')), revision: () => this.trail.revision,
      onError: e => this.store.addError(e),
    });
    addEventListener('storage', e => { if (e.key === KEY_MARKS) this.store.reconcile(); });
    addEventListener('pagehide', () => { try { localStorage.setItem(KEY_TRAIL, JSON.stringify(this.trail.recent(120))); } catch { /* storage full: the trail stays in memory */ } });
    this.mount();
    // Marks a guest could not send (no link at the time) go again until the host acknowledges them.
    this.resendTimer = setInterval(() => this.resend(), 6000);
  }
  /** Replaces the context (the page learns its host or guest link after the first draw). */
  configure(ctx: FeedbackContext) { this.ctx = ctx; this.resend(); }

  // ---- what the table tells the trail ---------------------------------------------------------------------------------

  /** A game action the player sent (or the host applied for them). */
  action(action: unknown) { this.trail.push('action', actionSummary(action)); }
  /** A view arrived: the revision moves on (recorded when it changes). */
  view(v: { revision?: number; round?: number; phase?: string } | null) {
    if (!v || typeof v.revision !== 'number') return;
    this.trail.revision = v.revision;
    if (v.revision !== this.lastRevision) { this.lastRevision = v.revision; this.trail.push('view', { round: v.round, phase: v.phase }); }
  }
  /** A click on the 3D table and what it picked. */
  board(pick: { figure?: string; prop?: string; hex?: { q: number; r: number } }) {
    this.trail.push('board', { ...(pick.figure ? { figure: pick.figure } : {}), ...(pick.prop ? { prop: pick.prop } : {}), ...(pick.hex ? { hex: `${pick.hex.q},${pick.hex.r}` } : {}) });
  }
  /** The table said something to the player (a refusal, a lost host): recorded when it is a complaint. */
  message(text: string | undefined) {
    if (!text) return;
    const t = text.replace(/\s+/g, ' ').slice(0, 220);
    if (/refus|cannot|can't|not allowed|did not|didn't|invalid|lost the host|reconnect|no longer|wrong|must |need to |only |too far|out of reach/i.test(t)) {
      this.trail.push(/lost the host|reconnect/i.test(t) ? 'net' : 'refused', { text: t });
    }
  }
  net(state: string, detail: Loose = {}) { this.trail.push('net', { state, ...detail }); }

  // ---- marks ------------------------------------------------------------------------------------------------------------

  private build(note: string, pin: Pin | undefined, tag: string | undefined, cap: Captured | null): { mark: Mark; wire?: MarkImage } {
    const ctx = this.ctx!;
    const v = ctx.view() as { revision?: number } | null;
    const game = ctx.game?.();
    const text = (sel: string, n = 300) => (document.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const drawer = document.querySelector<HTMLElement>('#hud-drawers .hud-drawer:not([hidden])')?.id;
    const image = cap ? encodeImage(cap, pin) : undefined;
    const wire = cap && image && image.data.length > LIMITS.wireImage ? encodeImage(cap, pin, LIMITS.wireImage - 2000) : image;
    const mark: Mark = {
      schema: MARK_SCHEMA, id: crypto.randomUUID(), at: new Date().toISOString(), ms: Math.round(performance.now()),
      role: ctx.role(), seat: ctx.seat(), ...(ctx.name() ? { name: ctx.name() } : {}),
      note: note.trim().slice(0, LIMITS.note), ...(tag ? { tag } : {}), ...(pin ? { pin } : {}),
      page: location.pathname.split('/').pop() || '/', build: ENGINE_VERSION, engine: ENGINE_VERSION, ...(ctx.room() ? { room: ctx.room() } : {}), ...(game ? { game } : {}),
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }, ua: navigator.userAgent.slice(0, 200),
      revision: typeof v?.revision === 'number' ? v.revision : null, state: stateOf(v),
      screen: { message: text('#message'), decision: text('#decision'), round: text('#round', 60), title: text('#title', 80), drawer, gm: document.body.classList.contains('gm-mode'), top: document.querySelector('#top-view')?.getAttribute('aria-pressed') === 'true' },
      trail: this.trail.recent(LIMITS.trail), ...(image ? { image } : {}),
    };
    return { mark, wire: wire && wire.data.length <= LIMITS.wireImage ? wire : undefined };
  }

  /** Drops a mark now (the button's flow ends here; tests call it directly). Returns the mark kept. */
  drop(opts: { note?: string; pin?: Pin; tag?: string; screenshot?: boolean; cap?: Captured } = {}): Mark {
    if (!this.ctx) throw Error('Feedback is not installed.');
    const cap = opts.cap ?? (opts.screenshot === false ? null : (() => { try { return capturePage(e => e.classList.contains('fb-root')); } catch { return null; } })());
    const { mark, wire } = this.build(opts.note ?? '', opts.pin, opts.tag, cap);
    this.trail.push('mark', { id: mark.id.slice(0, 8) });
    mark.trail = this.trail.recent(LIMITS.trail);
    this.store.add(mark);
    keepMark(mark);
    if (wire) this.wire.set(mark.id, wire);
    this.paint();
    if (mark.role === 'guest') this.sendOne(mark);
    return mark;
  }

  private wireCopy(m: Mark): Mark {
    const image = this.wire.get(m.id);
    const { image: _full, sent: _sent, ...rest } = m;
    void _full; void _sent;
    return { ...rest, ...(image ? { image } : {}) } as Mark;
  }
  private sendOne(m: Mark) {
    if (!this.ctx || m.sent || m.from) return false;
    try { return this.ctx.send(this.wireCopy(m)); } catch { return false; }
  }
  private resend() {
    if (this.ctx?.role() !== 'guest') return;
    for (const m of this.store.list()) if (m.role === 'guest' && !m.sent && !m.from && this.sendOne(m)) break;
  }
  /** The host acknowledged a mark this seat sent. */
  ack(id: string) { this.store.update(id, { sent: true }); this.wire.delete(id); this.paint(); }
  /** The host received a mark over the link. */
  receive(seat: number, raw: unknown, name?: string) {
    let mark: Mark;
    try { mark = validateMark(raw, true); } catch { return; }
    const { sent: _sent, ...rest } = mark;
    void _sent;
    const game = this.ctx?.game?.();
    const kept: Mark = { ...rest, ...(game ? { game } : {}), role: 'guest', seat, from: { seat, ...(name ? { name } : {}), receivedAt: new Date().toISOString() } };
    if (!this.store.add(kept)) return;
    keepMark(kept);
    this.trail.push('mark', { from: seat, id: kept.id.slice(0, 8) });
    this.paint();
    this.toast(`${name || `Seat ${seat + 1}`} marked something${kept.note ? `: ${kept.note.slice(0, 80)}` : ''}`);
  }

  // ---- export ------------------------------------------------------------------------------------------------------------

  async exportZip(): Promise<{ name: string; bytes: Uint8Array }> {
    const journal = this.ctx?.journal() ?? undefined;
    let moment: unknown;
    if (journal) {
      try {
        const { momentOf } = await import('../bench/state');
        moment = momentOf(journal.value as Parameters<typeof momentOf>[0], { id: `marks-${journal.name.slice(0, 8)}`, title: 'Table from an exported mark', label: 'The table as it was when the marks were exported.' });
      } catch { /* a journal that is not a table's is exported as it is */ }
    }
    const now = new Date();
    const saved = this.store.snapshot();
    // Local storage lets older screenshots go, and then older marks; the browser's second copy has them.
    const second = await keptMarks(), pictures = new Map(second.map(r => [r.id, r.image])), here = new Set(saved.marks.map(m => m.id));
    saved.marks = [...saved.marks.map(m => { const image = m.image ?? pictures.get(m.id); return image ? { ...m, image } : m; }), ...second.flatMap(r => (r.mark && !here.has(r.id) ? [r.mark] : []))]
      .sort((a, b) => a.at.localeCompare(b.at));
    // Every scenario of this room, and any other a mark is about: an evening is more than the table that is open now.
    const seed = (journal?.value as { seed?: number } | undefined)?.seed, room = this.ctx?.room(), about = new Set(saved.marks.map(m => m.game));
    const current = journal && seed !== undefined ? gameId(journal.name, seed) : undefined;
    const games = this.ctx?.role() === 'guest' ? [] : (await keptGames().catch(() => [])).filter(g => g.id !== current && (g.room === room || about.has(g.id))).reverse();
    const bytes = bundleMarks(saved, { games, ...(current ? { current } : {}), build: ENGINE_VERSION, engine: ENGINE_VERSION, ...(journal ? { journal } : {}), ...(moment ? { moment } : {}), trail: this.trail.recent(600), now });
    return { name: bundleName(now, this.ctx?.room()), bytes };
  }
  private async download() {
    const { name, bytes } = await this.exportZip();
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
    this.toast(`Saved ${name}`);
  }

  // ---- the interface -----------------------------------------------------------------------------------------------------

  private toast(text: string) {
    this.toastEl.textContent = text; this.toastEl.hidden = false;
    clearTimeout((this.toastEl as unknown as { t?: ReturnType<typeof setTimeout> }).t);
    (this.toastEl as unknown as { t?: ReturnType<typeof setTimeout> }).t = setTimeout(() => { this.toastEl.hidden = true; }, 4200);
  }
  private mount() {
    this.fab = el('button', { type: 'button', class: 'fb-fab', title: 'Something wrong? Mark it: a screenshot and a note for whoever runs the game', onclick: () => this.begin() });
    this.fab.setAttribute('aria-label', 'Mark a problem');
    this.fab.innerHTML = `${FLAG}<span class="fb-label">Mark</span>`;
    this.count = el('span', { class: 'fb-count', hidden: true });
    this.count.setAttribute('role', 'status');
    const list = el('button', { type: 'button', class: 'fb-list-btn', title: 'Your marks: export or delete them', onclick: () => this.togglePanel() });
    list.setAttribute('aria-label', 'Your marks');
    list.append(this.count);
    this.panel = el('section', { class: 'fb-panel hud-panel', hidden: true });
    this.panel.setAttribute('aria-label', 'Marks');
    this.toastEl = el('p', { class: 'fb-toast', hidden: true });
    this.toastEl.setAttribute('role', 'status');
    this.root = el('div', { class: 'fb-root' }, el('div', { class: 'fb-dock' }, this.fab, list), this.panel, this.toastEl);
    document.body.append(this.root);
    this.paint();
  }
  private paint() {
    if (!this.root) return;
    const marks = this.store.list();
    this.count.textContent = String(marks.length);
    this.count.hidden = marks.length === 0;
    this.root.classList.toggle('has-marks', marks.length > 0);
    if (!this.panel.hidden) this.fillPanel();
  }
  togglePanel(open = this.panel.hidden) {
    this.panel.hidden = !open;
    if (open) { this.toastEl.hidden = true; this.fillPanel(); }
  }
  private fillPanel() {
    const marks = [...this.store.list()].reverse();
    const host = this.ctx?.role() === 'host';
    const row = (m: Mark) => {
      const who = m.from ? `from ${m.from.name || `seat ${m.from.seat + 1}`}` : m.role === 'guest' ? (m.sent ? 'sent to the host' : 'waiting to reach the host') : 'kept here';
      const del = el('button', { type: 'button', class: 'fb-x', textContent: '×', title: 'Delete this mark', onclick: () => { this.store.remove(m.id); void dropMarks([m.id]); this.wire.delete(m.id); this.paint(); } });
      del.setAttribute('aria-label', 'Delete this mark');
      return el('li', {}, el('div', { class: 'fb-row-main' }, el('b', { textContent: m.note || '(no note)' }), el('span', { class: 'fb-row-meta', textContent: `${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${who}${m.tag ? ` · ${m.tag}` : ''}${m.revision !== null ? ` · revision ${m.revision}` : ''}` })), del);
    };
    this.panel.replaceChildren(
      el('div', { class: 'fb-head' }, el('b', { textContent: 'Marks' }), el('button', { type: 'button', class: 'fb-x', textContent: '×', onclick: () => this.togglePanel(false), title: 'Close' })),
      el('p', { class: 'fb-help', textContent: marks.length ? (host ? 'Your marks and the ones your guests sent. Export them to send over chat.' : 'Kept in this browser. Export them to send over chat; the host also gets each one while you are connected.') : 'No marks yet. Use the Mark button when something is wrong.' }),
      el('ul', { class: 'fb-list' }, ...marks.map(row)),
      el('div', { class: 'fb-actions' },
        el('button', { type: 'button', class: 'fb-primary', textContent: 'Export zip', disabled: marks.length === 0 && this.store.errors().length === 0, onclick: () => void this.download() }),
        el('button', { type: 'button', textContent: 'Clear all', disabled: marks.length === 0, onclick: () => { if (confirm('Delete every mark kept in this browser?')) { void dropMarks(); this.store.clear(); this.wire.clear(); this.paint(); } } })));
  }

  /** The button: freeze a picture of the page, ask where, ask what. */
  begin() {
    if (this.flow || !this.ctx) return;
    this.panel.hidden = true;
    let cap: Captured;
    try { cap = capturePage(e => e.classList.contains('fb-root')); } catch { cap = { canvas: document.createElement('canvas'), layers: 'canvas', scale: 1 }; }
    this.flow = { cap };
    const banner = el('div', { class: 'fb-banner' }, el('b', { textContent: 'Click what is wrong' }), el('span', { textContent: ' · Enter to skip pointing · Esc to cancel' }));
    const layer = el('div', { class: 'fb-aim' }, banner);
    layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-label', 'Point at what is wrong');
    this.flow.layer = layer;
    layer.addEventListener('pointerdown', e => {
      e.preventDefault();
      const pin = this.pinAt(e.clientX, e.clientY, layer);
      this.flow!.pin = pin;
      this.ask(pin);
    });
    document.body.append(layer);
    const keys = (e: KeyboardEvent) => {
      if (!this.flow?.layer) { removeEventListener('keydown', keys, true); return; }
      if (this.flow.dialog) return; // the note's own keys (Ctrl+Enter saves, Esc cancels) are handled by the dialog
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); this.end(); }
      else if (e.key === 'Enter') { e.stopImmediatePropagation(); e.preventDefault(); this.ask(undefined); }
    };
    addEventListener('keydown', keys, true);
    this.trail.push('click', { el: 'fb-mark-button' });
  }
  private pinAt(x: number, y: number, layer: HTMLElement): Pin {
    layer.style.pointerEvents = 'none';
    const under = document.elementsFromPoint(x, y).find(e => !e.closest('.fb-root, .fb-aim')) ?? null;
    layer.style.pointerEvents = '';
    const picked = under?.tagName === 'CANVAS' ? this.ctx?.pick(x, y) ?? null : null;
    const row = under?.closest('#game-log li'), revision = Number(row?.querySelector('.log-revision')?.textContent ?? NaN);
    const log = row && Number.isInteger(revision) ? { revision, text: (row.querySelector('.log-text')?.textContent ?? '').slice(0, 300) } : undefined;
    return { x: x / innerWidth, y: y / innerHeight, el: elementName(under), ...(log ? { log } : {}), ...(picked?.hex ? { hex: picked.hex } : {}), ...(picked?.figure ? { figure: picked.figure } : {}), ...(picked?.prop ? { prop: picked.prop } : {}) };
  }
  private ask(pin: Pin | undefined) {
    const flow = this.flow;
    if (!flow || flow.dialog) return;
    flow.layer?.classList.add('asking');
    flow.layer?.querySelector('.fb-banner')?.remove();
    if (pin && flow.layer) {
      const ring = el('div', { class: 'fb-ring' });
      ring.style.left = `${pin.x * 100}%`; ring.style.top = `${pin.y * 100}%`;
      flow.layer.append(ring);
    }
    const note = el('textarea', { class: 'fb-note', rows: 3, maxLength: LIMITS.note, placeholder: 'What went wrong? (optional)' });
    note.setAttribute('aria-label', 'What went wrong');
    let tag: string | undefined;
    const chips = TAGS.map(t => {
      const b = el('button', { type: 'button', class: 'fb-chip', textContent: t, onclick: () => { tag = tag === t ? undefined : t; for (const c of chips) c.setAttribute('aria-pressed', String(c.textContent === tag)); } });
      b.setAttribute('aria-pressed', 'false');
      return b;
    });
    const where = pin ? `Pointing at ${pin.figure ? `figure ${pin.figure}` : pin.prop ? `prop ${pin.prop}` : pin.hex ? `hex ${pin.hex.q},${pin.hex.r}` : pin.el}.` : 'Not pointing at anything.';
    const save = () => { this.drop({ note: note.value, pin, tag, cap: flow.cap }); this.end(); this.toast(this.ctx?.role() === 'guest' ? 'Mark saved and sent to the host.' : 'Mark saved. Export it from the marks list.'); };
    const form = el('form', { class: 'fb-dialog hud-panel', onsubmit: (e: Event) => { e.preventDefault(); save(); } },
      el('b', { textContent: 'Mark this moment' }), el('p', { class: 'fb-where', textContent: where }), note,
      el('div', { class: 'fb-chips' }, ...chips),
      el('div', { class: 'fb-actions' }, el('button', { type: 'submit', class: 'fb-primary', textContent: 'Save mark' }), el('button', { type: 'button', textContent: 'Cancel', onclick: () => this.end() })));
    form.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); this.end(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
    });
    flow.dialog = form;
    this.root.append(form);
    note.focus();
  }
  private end() {
    this.flow?.layer?.remove(); this.flow?.dialog?.remove();
    this.flow = null;
  }

  /** For tests: remove the listeners and the interface. */
  dispose() { this.stopCapture(); clearInterval(this.resendTimer); this.end(); this.root?.remove(); }
}

/** The page's feedback: created on first use. */
let shared: Feedback | null = null;
export function feedback() { return (shared ??= new Feedback()); }
