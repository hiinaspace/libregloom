// Dragging cards with the pointer (mouse, pen or touch): a small helper for the hand, its two choice zones and the piles.
// A drag starts after the pointer has moved a few pixels, so a plain click still clicks (and a drag never also clicks).
// Drop zones are any elements carrying `data-drop="<name>"`; a drop lands on the one under the pointer. Everything the helper
// draws (the floating copy, the highlight on the zone under the pointer, an insertion marker on a row) is cleaned up when the
// drag ends, however it ends (drop, Escape, the page re-drawing the source row).
export interface Drop {
  /** The zone's `data-drop` name. */
  zone: string;
  /** The row of the zone under the pointer (a `[data-card]` element), with whether the pointer is in its lower half. */
  over: number | null;
  after: boolean;
}
export interface DragSpec {
  /** What the drag carries (a card id), and where it started. */
  card: number;
  from: string;
  /** Zones this card may be dropped on; others are not highlighted and ignore the drop. */
  accepts: (zone: string) => boolean;
  onDrop: (drop: Drop) => void;
}

const THRESHOLD = 6;
let active: { ghost: HTMLElement; marker: HTMLElement | null; zone: HTMLElement | null; stop: () => void } | null = null;

/** Whether a drag is under way (the page defers redrawing while it is). */
export const dragging = () => active !== null;

function dropAt(x: number, y: number, spec: DragSpec): { zone: HTMLElement; drop: Drop; row: HTMLElement | null } | null {
  const under = document.elementFromPoint(x, y);
  const zone = under?.closest<HTMLElement>('[data-drop]') ?? null;
  if (!zone || !spec.accepts(zone.dataset.drop!)) return null;
  const rows = Array.from(zone.querySelectorAll<HTMLElement>('[data-card]')).filter(r => Number(r.dataset.card) !== spec.card && r.closest('[data-drop]') === zone);
  // A list reorders by the row's lower half; a grid (rows side by side) by its right half.
  const grid = zone.dataset.order === 'grid';
  let row: HTMLElement | null = null;
  for (const r of rows) { const b = r.getBoundingClientRect(); if (y >= b.top && y <= b.bottom && (!grid || (x >= b.left && x <= b.right))) { row = r; break; } }
  let after = false;
  if (row) { const b = row.getBoundingClientRect(); after = grid ? x > b.left + b.width / 2 : y > b.top + b.height / 2; }
  else if (rows.length && zone.dataset.order !== undefined) {
    // In a gap, or past the last row: the nearest row, and the side of it the pointer is on.
    let best = Infinity;
    for (const r of rows) {
      const b = r.getBoundingClientRect();
      const d = Math.hypot(x - (b.left + b.width / 2), y - (b.top + b.height / 2));
      if (d < best) { best = d; row = r; }
    }
    const b = row!.getBoundingClientRect();
    after = grid ? (y > b.bottom || (y >= b.top && x > b.left + b.width / 2)) : y > b.top + b.height / 2;
  }
  return { zone, drop: { zone: zone.dataset.drop!, over: row ? Number(row.dataset.card) : null, after }, row };
}

/** Makes `el` draggable by the pointer. `spec` is read when the drag starts. */
export function draggable(el: HTMLElement, spec: () => DragSpec | null) {
  el.addEventListener('pointerdown', down => {
    if (down.button !== 0 || (down.target as Element).closest('button:not([data-card])')) return;
    const s = spec();
    if (!s) return;
    const sx = down.clientX, sy = down.clientY;
    let started = false;
    // Measured now: another player's move may draw the hand anew before the pointer has moved, and `el` is then off the page.
    const r = el.getBoundingClientRect();
    const begin = () => {
      started = true;
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.classList.add('drag-ghost');
      ghost.removeAttribute('id');
      Object.assign(ghost.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, pointerEvents: 'none', zIndex: '60', margin: '0' });
      document.body.append(ghost);
      document.body.classList.add('dragging-card');
      el.classList.add('drag-source');
      active = { ghost, marker: null, zone: null, stop: () => {} };
    };
    const clearMarks = () => {
      document.querySelectorAll('.drop-over, .drop-before, .drop-after').forEach(n => n.classList.remove('drop-over', 'drop-before', 'drop-after'));
    };
    const move = (e: PointerEvent) => {
      if (!started) { if (Math.hypot(e.clientX - sx, e.clientY - sy) < THRESHOLD) return; begin(); }
      if (!active) return;
      active.ghost.style.transform = `translate(${e.clientX - sx}px, ${e.clientY - sy}px)`;
      clearMarks();
      const hit = dropAt(e.clientX, e.clientY, s);
      if (hit) {
        hit.zone.classList.add('drop-over');
        if (hit.row && hit.zone.dataset.order !== undefined) hit.row.classList.add(hit.drop.after ? 'drop-after' : 'drop-before');
      }
      e.preventDefault();
    };
    const finish = (e: PointerEvent | null) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      if (!started) return;
      const hit = e ? dropAt(e.clientX, e.clientY, s) : null;
      active?.ghost.remove();
      active = null;
      document.body.classList.remove('dragging-card');
      clearMarks();
      document.querySelectorAll('.drag-source').forEach(n => n.classList.remove('drag-source'));
      // The click that follows a drag must not pick the card.
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      if (hit) s.onDrop(hit.drop);
    };
    const up = (e: PointerEvent) => finish(e);
    const cancel = () => finish(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  });
}

/** Marks an element as a drop zone. `order` zones also show an insertion marker between their rows. */
export function dropZone(el: HTMLElement, name: string, order: boolean | 'grid' = false): HTMLElement {
  el.dataset.drop = name;
  if (order) el.dataset.order = order === 'grid' ? 'grid' : '';
  return el;
}
