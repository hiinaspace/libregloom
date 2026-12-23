// One styled tooltip for every icon and keyword with an entry in ./glossary.ts: put `data-tip="<key>"` on any element and
// hovering or focusing it shows the icon, the name and a line or two on the mechanic. Replaces the browser's own tooltip.
import { glossOf } from './glossary';
import { iconHtml } from './icons';
import './icons/pack';

let box: HTMLElement | null = null;
let current: HTMLElement | null = null;
/** How long a tip outlives the pointer leaving its trigger: enough to cross the gap onto the tip. */
const LEAVE_MS = 220;
let leaving: ReturnType<typeof setTimeout> | undefined;
const stay = () => { clearTimeout(leaving); leaving = undefined; };
const leave = () => { if (leaving === undefined) leaving = setTimeout(hideTip, LEAVE_MS); };
/** Whether a point is on the open tip. The tip never takes the pointer itself (pointer-events: none), so it cannot cover a button, a drop
 *  target or the next icon in a row: those keep working through it. */
const onTip = (x: number, y: number) => {
  if (!box || box.hidden) return false;
  const r = box.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};

const tipBox = () => {
  if (box) return box;
  box = document.createElement('div');
  box.id = 'gloss-tip'; box.className = 'gloss-tip'; box.setAttribute('role', 'tooltip'); box.hidden = true;
  document.body.append(box);
  return box;
};

/** The tooltip's content for a key: icon, name, text. Exposed so tests and other views can build the same markup. */
export function tipContent(key: string, custom?: { name: string; text: string }): DocumentFragment | null {
  const g = custom ?? glossOf(key);
  if (!g) return null;
  const frag = document.createDocumentFragment();
  const icon = iconHtml(key);
  if (icon) { const i = document.createElement('span'); i.className = 'gt-icon'; i.innerHTML = icon; frag.append(i); }
  const body = document.createElement('div'); body.className = 'gt-body';
  const name = document.createElement('strong'); name.className = 'gt-name'; name.textContent = g.name;
  const text = document.createElement('p'); text.className = 'gt-text'; text.textContent = g.text;
  body.append(name, text);
  frag.append(body);
  return frag;
}

function place(anchor: HTMLElement) {
  const tip = tipBox();
  const a = anchor.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  let left = a.left + a.width / 2 - t.width / 2;
  left = Math.max(8, Math.min(left, innerWidth - t.width - 8));
  let top = a.top - t.height - 8;
  if (top < 8) top = Math.min(a.bottom + 8, innerHeight - t.height - 8);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function show(anchor: HTMLElement) {
  const key = anchor.dataset.tip;
  // An element can bring its own wording (a modifier card, a perk) with data-tip-name and data-tip-text.
  const custom = anchor.dataset.tipName && anchor.dataset.tipText ? { name: anchor.dataset.tipName, text: anchor.dataset.tipText } : undefined;
  const content = key ? tipContent(key, custom) : null;
  if (!content) return;
  const tip = tipBox();
  stay();
  current = anchor;
  tip.replaceChildren(content);
  tip.dataset.tip = key!;
  tip.hidden = false;
  // An open modal dialog (the camp's character screen) covers the page, so the tip goes inside it while one is up.
  const host = document.querySelector('dialog:modal') ?? document.body;
  if (tip.parentElement !== host) host.append(tip);
  place(anchor);
}
export function hideTip() {
  stay();
  current = null;
  if (!box) return;
  box.hidden = true;
}

/** Wires the page once: hover and keyboard focus on any `[data-tip]` element. */
export function installTooltips() {
  if (document.documentElement.dataset.glossTips) return;
  document.documentElement.dataset.glossTips = '1';
  const find = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
  document.addEventListener('mouseover', e => { const a = find(e); if (a && a !== current) show(a); });
  // Off the trigger the tip stays while the pointer is on it, and otherwise closes after a short delay.
  document.addEventListener('mousemove', e => { if (!current) return; if (find(e) === current || onTip(e.clientX, e.clientY)) stay(); else leave(); });
  document.addEventListener('mouseout', e => { if (current && !e.relatedTarget) leave(); });
  document.addEventListener('focusin', e => { const a = find(e); if (a) show(a); });
  document.addEventListener('focusout', () => hideTip());
  document.addEventListener('scroll', () => hideTip(), true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideTip(); });
}
/** Attributes that make an element show the tooltip for `key` (and read it for a screen reader). */
export const tipData = (key: string) => ({ data: { tip: key } });
