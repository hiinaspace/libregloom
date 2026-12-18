// Small helpers shared by the sketches: DOM building, the dev overlay, the live "N s ago" ticker.
import { heroCrestSvg } from '../../ui/crests';
import { HEROES, presenceText, type PlayerView, type Session, type Snapshot } from './sim';
import '../../style.css';
import './sketch.css';

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: (Node | string | null | false | undefined)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = String(v);
    else if (k === 'html') e.innerHTML = String(v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}
export const crest = (id: string) => h('span', { class: 'crest', html: heroCrestSvg(id) });
export const heroOf = (id: string) => HEROES.find(x => x.id === id)!;
export const playerOf = (s: Snapshot, id: string | null) => s.players.find(p => p.id === id);

/** Text that counts up on its own: <span data-live="presence" data-id=...>. */
export function presenceSpan(p: PlayerView) {
  return h('span', { class: `presence ${p.presence}`, 'data-pid': p.id }, presenceText(p));
}
let latest: Snapshot | null = null;
export function trackSnapshot(s: Snapshot | null) { latest = s; }
setInterval(() => {
  if (!latest) return;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-pid]'))) {
    const p = latest.players.find(q => q.id === el.dataset.pid); if (p) el.textContent = presenceText(p);
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-lost]'))) el.textContent = `${Math.max(0, Math.round((Date.now() - Number(el.dataset.lost)) / 1000))}`;
}, 400);

export async function copyText(text: string, btn: HTMLElement) {
  try { await navigator.clipboard.writeText(text); } catch { /* the sketch shows the link anyway */ }
  const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = old; }, 1400);
}
export const inviteUrl = (token: string) => `${location.origin}${location.pathname}?as=guest&join=${token}`;

/** Chat log + input. Keeps its input element across renders so typing is not interrupted. */
export function chatView(opts: { compact?: boolean } = {}) {
  const log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'chat-input', placeholder: 'Message the table', maxlength: '300', 'aria-label': 'Chat message' });
  const send = h('button', { class: 'btn small', type: 'button' }, 'Send');
  const root = h('div', { class: 'chat' + (opts.compact ? ' compact' : '') }, log, h('form', { class: 'chat-form', onsubmit: (e: Event) => { e.preventDefault(); if (input.value.trim()) { root.dispatchEvent(new CustomEvent('say', { detail: input.value })); input.value = ''; } } }, input, send));
  let seen = 0;
  return {
    root,
    onSay(fn: (text: string) => void) { root.addEventListener('say', e => fn((e as CustomEvent).detail)); },
    render(s: Snapshot, me: string | null) {
      const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
      log.replaceChildren(...s.chat.map(m => m.from === null
        ? h('div', { class: 'msg sys' }, m.text)
        : h('div', { class: 'msg' + (m.from === me ? ' mine' : '') }, h('b', {}, m.name), ' ', m.text)));
      const changed = s.chat.length !== seen; seen = s.chat.length;
      if (stick || changed) { log.scrollTop = log.scrollHeight; requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; }); }
    },
  };
}

/** Centered card/modal. Not a toast: it blocks the page behind it until acted on. */
export function modal(title: string, body: (Node | string)[], actions: Node[], tone: 'plain' | 'error' = 'plain') {
  const veil = h('div', { class: 'veil' },
    h('div', { class: `modal ${tone}`, role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title), ...body.map(b => typeof b === 'string' ? h('p', {}, b) : b), h('div', { class: 'actions' }, ...actions)));
  return veil;
}

/** The dev overlay: toggle a peer's state, the wire, the view, and what the host does. */
export function devOverlay(session: Session, extra?: (box: HTMLElement) => void) {
  const box = h('aside', { class: 'dev', 'aria-label': 'Dev overlay' });
  const body = h('div', { class: 'dev-body' });
  let open = false;
  const toggle = h('button', { class: 'dev-toggle', type: 'button', 'aria-expanded': 'false', onclick: () => { open = !open; body.hidden = !open; toggle.setAttribute('aria-expanded', String(open)); toggle.textContent = open ? 'dev ▾' : 'dev ▸'; } }, 'dev ▸');
  body.hidden = true;
  const b = (label: string, fn: () => void) => h('button', { class: 'btn tiny', type: 'button', onclick: fn }, label);
  const link = (label: string, qs: string) => h('a', { class: 'btn tiny', href: `${location.pathname}?${qs}` }, label);
  const render = () => {
    const mine = session.me.snap;
    body.replaceChildren(
      h('div', { class: 'dev-row' }, h('span', {}, 'View as'), link('host', 'as=host'), link('guest', 'as=guest'), link('guest, old invite', 'as=guest&invite=expired'), link('guest, wrong invite', 'as=guest&invite=wrong')),
      h('div', { class: 'dev-row' }, h('span', {}, 'Wire'),
        ...(['normal', 'slow', 'vanish', 'refuse'] as const).map(m => h('button', { class: 'btn tiny' + (session.net.mode() === m ? ' on' : ''), type: 'button', onclick: () => { session.setNet(m); render(); } }, m)),
        b('host drops 10 s', () => session.hostDrops(10000))),
      ...session.peers.map(p => h('div', { class: 'dev-row' }, h('span', {}, p.name),
        b(p.guest.silent ? 'back' : 'away', () => { p.guest.silent = !p.guest.silent; render(); }),
        b('reconnect 8 s', () => p.guest.drop(8000)),
        b('kick', () => { if (p.guest.you) session.hostAct({ t: 'kick', player: p.guest.you }); }))),
      h('div', { class: 'dev-row' }, h('span', {}, 'Host'),
        b('new invite', () => { session.host?.rotateInvite(); }),
        ...(session.role === 'guest' ? [b('start', () => session.hostAct({ t: 'start' })), b('win', () => session.hostAct({ t: 'finish', result: 'won' })), b('lose', () => session.hostAct({ t: 'finish', result: 'lost' }))] : [])),
      ...(session.role === 'guest' ? [h('div', { class: 'dev-row' }, h('span', {}, 'Me'), b('reconnect 5 s', () => session.guest?.drop(5000)), b('host removes me', () => { if (session.guest?.you) session.hostAct({ t: 'kick', player: session.guest.you }); }), link('auto-assign off', 'as=guest&auto=0'))] : []),
      h('div', { class: 'dev-row dim' }, mine ? `phase ${mine.phase} · rev ${mine.rev}` : 'no session yet'),
    );
    extra?.(body);
  };
  session.subscribe(() => { if (open) render(); });
  toggle.addEventListener('click', render);
  box.append(toggle, body); document.body.append(box);
  render();
}

/** The centered dialogs for a refused or ended connection, shared by all three sketches. */
export function problemModal(session: Session, defaultName: string): HTMLElement | null {
  const g = session.guest; if (!g) return null;
  if (g.conn === 'kicked') {
    return modal('You were removed from this table', ['The host removed you. Your character was released.'],
      [h('a', { class: 'btn primary', href: `${location.pathname}?as=guest` }, 'Join again with another name')]);
  }
  if (g.conn !== 'refused') return null;
  const expired = g.why === 'expired';
  const link = h('input', { placeholder: 'Paste the new invite link', 'aria-label': 'New invite link' }) as HTMLInputElement;
  const name = h('input', { value: g.name === 'Guest' ? defaultName : g.name, maxlength: '16', 'aria-label': 'Your name' }) as HTMLInputElement;
  const ask = h('button', { class: 'btn', type: 'button' }, 'Ask the host for a new link');
  const go = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Join with this link');
  ask.addEventListener('click', () => {
    (ask as HTMLButtonElement).disabled = true; ask.textContent = 'Asked. Waiting for the host…';
    setTimeout(() => { link.value = inviteUrl(session.host!.invite()); ask.textContent = 'The host sent a new link'; (go as HTMLButtonElement).disabled = false; }, 1600);
  });
  link.addEventListener('input', () => { (go as HTMLButtonElement).disabled = !link.value.trim(); });
  go.addEventListener('click', () => {
    const t = link.value.includes('join=') ? new URL(link.value).searchParams.get('join')! : link.value.trim();
    session.joinAsGuest(name.value.trim() || 'Guest', t);
  });
  return modal(expired ? 'This invitation has expired' : 'This invitation does not match an open table',
    [expired ? 'The host made a newer invite, so this link no longer works. You were not added to the table.' : 'The link may be mistyped or for a table that has closed. You were not added to the table.',
      h('label', {}, 'Your name', name), h('label', {}, 'New invite link', link)],
    [ask, go], 'error');
}

let problemKey = '';
/** Shows the problem modal once per state change, so typing in it is not wiped by chatter behind it. */
export function syncProblem(session: Session, defaultName: string) {
  const g = session.guest; const key = g ? `${g.conn}|${g.why}|${g.token}|${g.name}` : '';
  if (key === problemKey) return; problemKey = key;
  document.querySelector('.veil')?.remove();
  const m = problemModal(session, defaultName); if (m) document.body.append(m);
}
