// The hand and the card piles of the character on screen: card selection with a primary and a secondary slot, side by side and
// card-sized, that you drag cards into in any order (a preview of the turn: pointing at a half lights its pair, as it will once
// the cards are committed), the hand reordered by dragging, the discard, lost and active piles under it, the card previewed
// larger beside the list, and the equipped item slots beside the cards in play. Cards reach a slot only by dragging; the
// keyboard has its own keys on a focused card (1, 2, Enter), and a click only shows the larger card.
// The choice itself is plain data (./hand-pick.ts); this file draws it and wires the pointer.
import { cardEl, linkHalves } from './card-view';
import { draggable, dropZone, type Drop } from './drag';
import { firstEmpty, fromSlots, inOrder, isPicked, reorder, swapSlots, toSlot, type Pick, type Slot } from './hand-pick';
import { $, button, h, type Child } from './dom';
import type { CardFace, PlayView, Zone } from './rules';

type SeatHero = PlayView['heroes'][number];
export type PileName = 'discard' | 'lost' | 'active';
const PILES: { name: PileName; title: string }[] = [{ name: 'discard', title: 'Discarded' }, { name: 'lost', title: 'Lost' }, { name: 'active', title: 'Active' }];

export interface HandCtx {
  hero: SeatHero;
  pick: Pick;
  /** Cards may be dragged between the hand and the piles (the host in GM mode only: outside it the piles are read-only). */
  moveCards: boolean;
  gm: boolean;
  /** The choice changed (a drop, a key). */
  set(p: Pick): void;
  /** Move a card to another zone at the table (an engine `zone` action). */
  move(card: number, to: Zone): void;
  /** Redraw after an order change that the table does not know about. */
  repaint(): void;
  /** A pile whose cards are the choice (a long rest: which discard to lose): a click picks one. */
  choose?: { pile: PileName; chosen: number | null; on(card: CardFace): void };
  /** Cards may be lost instead of suffering damage: they go to the lost pile as a choice, and the table hears of it only when it is confirmed. */
  lose?: { spare: CardFace[]; chosen: number[]; set(ids: number[]): void };
}

/** The cards chosen to lose after one more goes to the lost pile: one from the hand, or two from the discard pile, never both. */
export function loseAlso(chosen: number[], card: number, from: 'hand' | 'discard', discard: number[]) {
  return from === 'hand' ? [card] : [...chosen.filter(id => id !== card && discard.includes(id)), card].slice(-2);
}

// ---- the order the player keeps the hand and each pile in (a view of their own; the table does not know it) ----
const orders: Record<string, number[]> = {};
const orderKey = (hero: string, zone: string) => `${hero}:${zone}`;
const sorted = (hero: string, zone: string, cards: CardFace[]) => {
  const ids = inOrder(cards.map(c => c.id), orders[orderKey(hero, zone)]);
  return ids.map(id => cards.find(c => c.id === id)!);
};
function reorderIn(hero: string, zone: string, cards: CardFace[], card: number, d: Drop) {
  const ids = sorted(hero, zone, cards).map(c => c.id);
  orders[orderKey(hero, zone)] = reorder(ids, card, d.over, d.after);
}

// ---- the larger card beside a row ----
const peek = { timer: undefined as ReturnType<typeof setTimeout> | undefined, wired: false };
export function showPeek(card: CardFace, row: HTMLElement, flags: { picked?: boolean; lead?: boolean } = {}) {
  clearTimeout(peek.timer);
  const box = $('#card-peek');
  if (!peek.wired) {
    peek.wired = true;
    // The enlarged card can be pointed at (its icons have tooltips), so moving onto it keeps it up.
    box.addEventListener('pointerenter', () => clearTimeout(peek.timer));
    box.addEventListener('pointerleave', hidePeek);
  }
  box.replaceChildren(cardEl(card, { size: 'full', picked: flags.picked, lead: flags.lead }));
  box.hidden = false;
  const col = $('#hud-hero-cluster').getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const height = box.offsetHeight || 330;
  box.style.left = `${Math.round(col.right + 10)}px`;
  // Beside the row, but never over the decision bar: the card can be pointed at, so it must not cover a button.
  const bar = document.querySelector<HTMLElement>('#decision-wrap')?.getBoundingClientRect();
  const floor = bar && bar.height > 0 ? bar.top - 8 : innerHeight - 20;
  box.style.top = `${Math.round(Math.max(70, Math.min(Math.max(r.top + r.height / 2 - height / 2, 70), floor - height)))}px`;
}
export function hidePeek() {
  clearTimeout(peek.timer);
  peek.timer = setTimeout(() => { $('#card-peek').hidden = true; }, 160);
}
/** A row shows the card larger on the pointer, on keyboard focus and on a click (touch has no pointer to hover with). */
export function peekable<E extends HTMLElement>(row: E, card: CardFace, flags: () => { picked?: boolean; lead?: boolean } = () => ({})): E {
  const show = () => { if (!document.body.classList.contains('dragging-card')) showPeek(card, row, flags()); };
  row.addEventListener('pointerenter', show);
  row.addEventListener('pointerleave', hidePeek);
  row.addEventListener('focus', show);
  row.addEventListener('blur', hidePeek);
  row.addEventListener('click', show);
  return row;
}

// ---- card selection ----
const MOVE_ZONES = ['hand', 'discard', 'lost', 'active'];
const SLOT_LABEL: Record<Slot, string> = { primary: 'Primary', secondary: 'Secondary' };
/** After a redraw the keyboard stays on the card it was moving. */
const refocus = (id: number) => queueMicrotask(() => document.querySelector<HTMLElement>(`#tray [data-card="${id}"]`)?.focus());

/** The two slots side by side, then the hand under them and the piles under that. */
export function selectParts(ctx: HandCtx): HTMLElement[] {
  const hand = ctx.hero.hand ?? [];
  const byId = new Map(hand.map(c => [c.id, c]));
  const inSlot = (name: Slot) => byId.get(ctx.pick[name] ?? -1);

  const dropped = (card: number, from: string, d: Drop) => {
    if (d.zone === 'primary' || d.zone === 'secondary') { ctx.set(toSlot(ctx.pick, card, d.zone as Slot)); return; }
    if (d.zone === 'hand') {
      reorderIn(ctx.hero.id, 'hand', hand, card, d);
      if (from === 'primary' || from === 'secondary') { ctx.set(fromSlots(ctx.pick, card)); return; }
      ctx.repaint();
      return;
    }
    if (MOVE_ZONES.includes(d.zone) && ctx.moveCards) ctx.move(card, d.zone as Zone);
  };
  const dragSpec = (card: CardFace, from: 'hand' | Slot) => () => ({
    card: card.id, from,
    accepts: (z: string) => z === 'primary' || z === 'secondary' || z === 'hand' || (ctx.moveCards && MOVE_ZONES.includes(z)),
    onDrop: (d: Drop) => dropped(card.id, from, d),
  });

  /** A row of the hand: dragged into a slot. Pointing at it shows the card larger; a click does not choose it. */
  const row = (card: CardFace) => {
    const el = cardEl(card, { size: 'list' });
    el.dataset.card = String(card.id);
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-keyshortcuts', '1 2 Enter');
    el.setAttribute('aria-label', `${card.name}, initiative ${card.initiative}. Drag it into a slot, or press 1 for the primary slot, 2 for the secondary, Enter for the first empty one.`);
    el.onkeydown = e => {
      const slot: Slot | null = e.key === '1' ? 'primary' : e.key === '2' ? 'secondary' : e.key === 'Enter' || e.key === ' ' ? firstEmpty(ctx.pick) : null;
      if (!slot) return;
      e.preventDefault();
      ctx.set(toSlot(ctx.pick, card.id, slot));
      refocus(card.id);
    };
    draggable(el, dragSpec(card, 'hand'));
    return peekable(el, card);
  };

  /** A card in a slot: drawn as the turn will draw it, so pointing at a half lights its pair. */
  const slotCard = (card: CardFace, name: Slot) => {
    const el = cardEl(card, { size: 'small', lead: name === 'primary', picked: name === 'secondary', half: () => ({ state: 'preview' }), basic: () => ({ state: 'preview' }) });
    el.dataset.card = String(card.id);
    el.tabIndex = 0;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', `${card.name}, in the ${name} slot. Press Delete to return it to the hand, the left or right arrow to move it to the other slot.`);
    el.onkeydown = e => {
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); ctx.set(fromSlots(ctx.pick, card.id)); refocus(card.id); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); ctx.set(toSlot(ctx.pick, card.id, e.key === 'ArrowLeft' ? 'primary' : 'secondary')); refocus(card.id); }
    };
    draggable(el, dragSpec(card, name));
    return el;
  };

  const slot = (name: Slot) => {
    const card = inSlot(name);
    return dropZone(h('div', { className: `pick-zone ${name}${card ? ' filled' : ''}`, aria: { label: `${SLOT_LABEL[name]} card slot${card ? '' : ', empty'}` } },
      card ? slotCard(card, name) : h('div', { className: 'pz-empty' },
        h('strong', { textContent: SLOT_LABEL[name] }),
        h('span', { textContent: name === 'primary' ? 'drag a card here · sets initiative' : 'drag a second card here' }))), name);
  };
  const any = ctx.pick.primary !== null || ctx.pick.secondary !== null;
  const slotRow = h('div', { className: 'ps-row' }, slot('primary'), slot('secondary'));
  linkHalves(slotRow);
  const slots = h('div', { className: 'pick-slots' },
    h('div', { className: 'ps-head' },
      h('span', { textContent: 'Primary · lead' }),
      button('⇅', () => ctx.set(swapSlots(ctx.pick)), { className: 'pz-swap', disabled: !any, title: 'Swap the two slots: the other card leads', aria: { label: 'Swap lead and second card' } }),
      h('span', { textContent: 'Secondary' })),
    slotRow);

  const rest = sorted(ctx.hero.id, 'hand', hand).filter(c => !isPicked(ctx.pick, c.id));
  const list = dropZone(h('div', { className: 'card-list hand grid', aria: { label: 'Your hand' } },
    ...(rest.length ? rest.map(row) : [h('p', { className: 'tray-note', textContent: hand.length ? 'The rest of your hand is in the slots above.' : 'Your hand is empty.' })])), 'hand', 'grid');
  return [slots, list, pilesEl(ctx)];
}

/** Asked whether to lose cards instead of suffering damage: the hand that can be lost, and the piles, with the lost pile to drag them to. */
export function loseParts(ctx: HandCtx): HTMLElement[] {
  const lose = ctx.lose!;
  const hand = sorted(ctx.hero.id, 'hand', lose.spare).filter(c => !lose.chosen.includes(c.id));
  const list = dropZone(h('div', { className: 'card-list hand grid', aria: { label: 'Your hand' } },
    ...(hand.length ? hand.map(card => {
      const el = cardEl(card, { size: 'list' });
      loseRow(ctx, el, card, 'hand');
      return peekable(el, card);
    }) : [h('p', { className: 'tray-note', textContent: 'No other card in your hand.' })])), 'hand', 'grid');
  return [list, pilesEl(ctx)];
}
/** Makes a card's row one that goes to the lost pile (or comes back from it) by dragging, or with Enter. */
function loseRow(ctx: HandCtx, el: HTMLElement, card: CardFace, from: 'hand' | 'discard' | 'lost') {
  const lose = ctx.lose!;
  const act = () => lose.set(from === 'lost' ? lose.chosen.filter(id => id !== card.id) : loseAlso(lose.chosen, card.id, from, ctx.hero.discard.map(c => c.id)));
  el.dataset.card = String(card.id);
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', from === 'lost' ? `${card.name}, about to be lost. Drag it back, or press Enter to keep it.` : `${card.name}. Drag it to the lost pile, or press Enter, to lose it.`);
  el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); refocus(card.id); } };
  draggable(el, () => ({ card: card.id, from, accepts: z => from === 'lost' ? z === 'hand' || z === 'discard' : z === 'lost', onDrop: act }));
}

// ---- the piles ----
/** Discarded, lost and active cards, under the hand. Rows reorder by dragging; with "move cards" on, they also move between the zones. */
export function pilesEl(ctx: HandCtx): HTMLElement {
  const x = ctx.hero;
  const mk = (pile: { name: PileName; title: string }) => {
    const lose = ctx.lose;
    const canLose = lose && (lose.spare.length > 0 || x.discard.length > 1);
    // Cards about to be lost stand in the lost pile already, marked, until the choice is confirmed.
    const pending = lose && pile.name === 'lost' ? [...lose.spare, ...x.discard].filter(c => lose.chosen.includes(c.id)) : [];
    const cards = [...pending, ...sorted(x.id, pile.name, x[pile.name]).filter(c => pile.name !== 'discard' || !lose?.chosen.includes(c.id))];
    const picking = ctx.choose?.pile === pile.name ? ctx.choose : null;
    const rows = cards.map(card => {
      const row = h('div', { className: `pile-row${picking ? ' choosable' : ''}${picking?.chosen === card.id ? ' chosen' : ''}${card.top.lost || card.bottom.lost ? ' has-lost' : ''}`,
        data: { card: String(card.id) }, ...(picking ? { role: 'button', tabIndex: 0, aria: { label: `Lose ${card.name}`, pressed: String(picking.chosen === card.id) } } : {}) },
        h('span', { className: 'pi', textContent: String(card.initiative) }), h('span', { className: 'pn', textContent: card.name }));
      if (picking) {
        row.onclick = () => picking.on(card);
        row.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picking.on(card); } };
      }
      if (pending.includes(card)) { row.classList.add('pending'); row.append(h('span', { className: 'pd', textContent: 'pending' })); loseRow(ctx, row, card, 'lost'); return peekable(row, card); }
      if (lose && pile.name === 'discard' && x.discard.length > 1) { loseRow(ctx, row, card, 'discard'); return peekable(row, card); }
      draggable(row, () => ({
        card: card.id, from: pile.name,
        accepts: z => z === pile.name || (ctx.moveCards && MOVE_ZONES.includes(z)),
        onDrop: d => { if (d.zone === pile.name) { reorderIn(x.id, pile.name, x[pile.name], card.id, d); ctx.repaint(); } else if (ctx.moveCards) ctx.move(card.id, d.zone as Zone); },
      }));
      return peekable(row, card);
    });
    if (!cards.length && pile.name === 'active' && !ctx.moveCards) return null;
    return dropZone(h('section', { className: `pile ${pile.name}${rows.length ? '' : ' empty'}${canLose && pile.name === 'lost' ? ' wanted' : ''}`, aria: { label: `${pile.title} cards` } },
      h('h4', {}, h('span', { textContent: pile.title }), h('span', { className: 'pile-n', textContent: String(cards.length) })),
      canLose && pile.name === 'lost' && !pending.length ? h('p', { className: 'pile-hint', textContent: 'drag a card here to lose it' }) : null,
      h('div', { className: 'pile-rows' }, ...rows)), pile.name, true);
  };
  return h('div', { className: 'piles' },
    ctx.gm ? h('p', { className: 'piles-note', textContent: 'GM mode: drag cards between the hand and the piles.' }) : null,
    ...PILES.map(mk).filter(Boolean) as Child[]);
}

// ---- the equipped items beside the cards in play ----
const SLOT_SHORT: Record<string, string> = { head: 'Head', body: 'Body', legs: 'Legs', 'one hand': '1 hand', 'two hands': '2 hands', 'small item': 'Small', small: 'Small' };
/** One square per item the character brought: its slot, its name and whether it is ready, spent or consumed. A ready item is used with a click. */
export function itemColumn(x: SeatHero, can: boolean, use: (index: number) => void): HTMLElement | null {
  const items = x.items ?? [];
  if (!items.length) return null;
  return h('div', { className: 'item-slots', role: 'group', aria: { label: 'Equipped items' } }, ...items.map(i => {
    const ready = i.state === 'ready';
    const el = h('button', { type: 'button', className: `item-slot ${i.state}`, disabled: !can || !ready,
      title: `${i.name} · ${i.slot} · ${i.state}${i.uses ? ` ${i.used}/${i.uses}` : ''}${i.rows.length ? `\n${i.rows.join(' ')}` : ''}`, aria: { label: `Item ${i.name}, ${i.state}` },
      onclick: () => use(i.index) } as Partial<HTMLButtonElement>,
      h('span', { className: 'is-slot', textContent: SLOT_SHORT[i.slot.toLowerCase()] ?? i.slot }),
      h('span', { className: 'is-name', textContent: i.name }));
    return el;
  }));
}
