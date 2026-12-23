// The camp's screen: the party as large character cards, one player area per person at the fire, a bench, the next
// scenario and a chat dock. Drag a card into a player area to give it to them (or onto the bench to put it back); a
// small menu on every card does the same without a mouse. Clicking a card opens it. It draws what the host sent
// (src/camp/view.ts) and sends camp commands; it owns no state of the session.
import type { CampaignAction } from '../campaign/state';
import type { QuestStatus } from '../import/digital';
import { ago } from '../play/clock';
import type { ChatLine, PlayerInfo, SessionInfo } from '../play/net';
import { btn, crest, h } from './dom';
import { figureStill } from './figure';
import { createCharacterModal } from './modal';
import { createShop } from './shop-ui';
import { openLoadDialog, openSaveDialog, type FilesIO } from './files-ui';
import { peoplePanel, type PeopleCharacter, type PeopleIO } from './people';
import { startCheck, type CampAction } from './state';
import type { CampView, MemberView } from './view';
import './camp.css';

export interface CampIO {
  send(action: CampAction): void;
  edit(action: CampaignAction): void;
  chat(text: string): void;
  /** The room's links, names and the host's say over players (src/camp/people.ts). */
  people?: PeopleIO;
  /** Host only: saving and loading the party as files. */
  files?: FilesIO;
}

export { h } from './dom';

// ---- the name card: a guest asks for a name before joining -----------------------------------------------------------

/** A small centered card asking for a name. Resolves with it when the person joins. */
export function askName(options: { title: string; button: string; prefill?: string; note?: string }): Promise<string> {
  return new Promise(resolve => {
    const input = h('input', { type: 'text', maxLength: 24, placeholder: 'Your name', value: options.prefill ?? '', 'aria-label': 'Your name', autocomplete: 'nickname' });
    const go = () => { const name = input.value.replace(/\s+/g, ' ').trim(); if (!name) { input.focus(); return; } veil.remove(); resolve(name); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    const veil = h('div', { class: 'camp-veil', role: 'dialog', 'aria-modal': 'true', 'aria-label': options.title },
      h('form', { class: 'camp-card name-card', onsubmit: (e: Event) => { e.preventDefault(); go(); } },
        h('h2', {}, options.title), options.note ? h('p', { class: 'muted' }, options.note) : null,
        h('label', {}, 'Name', input), h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn primary' }, options.button))));
    document.body.append(veil);
    input.focus();
  });
}

// ---- chat --------------------------------------------------------------------------------------------------------------

export function createChat(send: (text: string) => void) {
  const log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Chat' });
  const input = h('input', { type: 'text', maxLength: 300, placeholder: 'Say something…', 'aria-label': 'Message' });
  const unread = h('span', { class: 'unread', hidden: true });
  const form = h('form', { class: 'chat-form', onsubmit: (e: Event) => { e.preventDefault(); const t = input.value.trim(); if (t) { send(t); input.value = ''; } } }, input, h('button', { type: 'submit', class: 'btn small' }, 'Send'));
  const toggle = h('button', { type: 'button', class: 'chat-head', 'aria-expanded': 'true' }, 'Chat ', unread);
  const root = h('section', { class: 'chat', 'aria-label': 'Chat' }, toggle, log, form);
  let open = true; let docked = false; let count = 0; let seenCount = 0;
  const setOpen = (on: boolean) => { open = on; root.classList.toggle('closed', !open); toggle.setAttribute('aria-expanded', String(open)); if (open) { seenCount = count; unread.hidden = true; log.scrollTop = log.scrollHeight; } };
  toggle.onclick = () => { if (docked) setOpen(!open); };
  return {
    root, input,
    lines(lines: ChatLine[], replace: boolean) {
      if (replace) { log.replaceChildren(); count = 0; }
      const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
      for (const l of lines) {
        log.append(l.seat === null ? h('p', { class: 'msg sys' }, l.text) : h('p', { class: 'msg' }, h('b', {}, l.name), ' ', l.text));
        count++;
      }
      if (stick || open) log.scrollTop = log.scrollHeight;
      if (docked && !open) { unread.hidden = false; unread.textContent = String(count - seenCount); }
    },
    /** In camp the chat is part of the page; at the table it is a panel that folds away. */
    dock(into: HTMLElement | null, collapsed = false) {
      docked = into === null || into === document.body;
      root.classList.toggle('docked', docked);
      (into ?? document.body).append(root);
      setOpen(!docked || !collapsed);
    },
  };
}

// ---- the camp ----------------------------------------------------------------------------------------------------------

export function createCamp(io: CampIO, mountAt: HTMLElement = document.body) {
  const root = h('div', { class: 'camp', 'data-testid': 'camp' });
  const chat = createChat(text => io.chat(text));
  mountAt.append(root);
  let info: SessionInfo<CampView> | null = null;
  let lastInfo: SessionInfo<CampView> | null = null;
  let receivedAt = Date.now();
  let notice = '';
  let dragging: string | null = null;
  let deferred = false;
  let openMember: string | null = null;
  let showing = true;
  let chatSlot: HTMLElement | null = null;
  const cm = createCharacterModal({ edit: action => io.edit(action) }, () => refreshModal());
  const shop = createShop({ edit: action => io.edit(action) }, {
    view: () => view(), mayEdit: m => mayEdit(m), openCharacter: id => open(id),
    whyNot: m => (view()?.session.phase !== 'camp' ? 'The party is at a table. Shop in camp.' : `Only ${owned(m) === null ? 'the host' : `${nameOf(owned(m)!)} or the host`} can shop for ${m.name}.`),
  });

  const view = () => info?.camp ?? null;
  const me = () => info?.you ?? 0;
  const isHost = () => me() === 0;
  const nameOf = (seat: number) => info?.players.find(p => p.seat === seat)?.name ?? `Player ${seat + 1}`;
  const owned = (m: MemberView) => view()?.session.assign[m.id] ?? null;
  const mayEdit = (m: MemberView) => !!view() && view()!.session.phase === 'camp' && (isHost() || owned(m) === me());

  /** Drops a card on a seat (null: the bench). The camp decides whether it is allowed and says so. */
  const give = (member: string, to: number | null) => io.send({ type: 'assign', member, to });

  function presence(p: PlayerInfo) {
    const since = receivedAt - p.silentMs;
    if (p.connected && !p.away) return h('span', { class: 'presence here' }, h('span', { class: 'dot' }), 'here');
    return h('span', { class: `presence ${p.connected ? 'away' : 'gone'}` }, h('span', { class: `dot ${p.connected ? 'away' : 'gone'}` }),
      h('span', { data: { since: String(since) } }, `${p.connected ? 'away' : 'left'} ${ago(Date.now() - since)}`));
  }

  // ---- cards ------------------------------------------------------------------------------------------------------------
  function menu(m: MemberView) {
    const v = view()!;
    const items: [string, () => void][] = [];
    const seat = owned(m);
    const people = info!.players;
    for (const p of people) {
      const allowed = isHost() || (p.seat === me() && seat === null);
      if (allowed && seat !== p.seat) items.push([p.seat === me() ? 'Play this character' : `Give to ${p.name}`, () => give(m.id, p.seat)]);
    }
    if (seat !== null && (isHost() || seat === me())) items.push(['Give up (back to the bench)', () => give(m.id, null)]);
    items.push(['Open', () => open(m.id)]);
    void v;
    const list = h('div', { class: 'card-menu', role: 'menu' }, ...items.map(([t, f]) => h('button', { type: 'button', role: 'menuitem', class: 'btn tiny', onclick: (e: Event) => { e.stopPropagation(); f(); } }, t)));
    list.hidden = true;
    const trigger = h('button', { type: 'button', class: 'card-more', 'aria-label': `Options for ${m.name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      onclick: (e: Event) => { e.stopPropagation(); list.hidden = !list.hidden; trigger.setAttribute('aria-expanded', String(!list.hidden)); if (!list.hidden) (list.querySelector('button') as HTMLElement)?.focus(); } }, '⋯');
    list.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Escape') { list.hidden = true; trigger.focus(); } });
    return h('div', { class: 'card-menu-wrap' }, trigger, list);
  }

  /** What the last scenario left on a character, until the next one starts or the party dismisses the banner. */
  function gains(id: string) {
    const last = view()?.session.last;
    if (!last || dismissedFor === JSON.stringify(last)) return null;
    const r = last.members.find(x => x.id === id);
    return r ? { xp: r.xp, gold: r.gold, checks: r.checks ?? 0, treasures: r.treasures.length } : null;
  }
  const plus = (n: number | undefined, what: string) => (n ? h('b', { class: 'delta', 'data-testid': `delta-${what}`, title: 'Since the scenario' }, `+${n}`) : null);
  const stills = new Map<string, string | null>();
  /** A still of the class's figure; cards are rebuilt often, so what has been drawn is kept. */
  function figureImg(classId: string) {
    const img = h('img', { class: 'cc-figure', alt: '', draggable: false, data: { figure: classId } });
    const have = stills.get(classId);
    if (have) img.src = have;
    else if (!stills.has(classId)) {
      stills.set(classId, null);
      void figureStill(classId, 72, 90).then(url => { stills.set(classId, url); if (url) root.querySelectorAll<HTMLImageElement>(`img.cc-figure[data-figure="${CSS.escape(classId)}"]`).forEach(i => { i.src = url; }); });
    }
    return img;
  }

  function card(m: MemberView, compact = false) {
    const seat = owned(m);
    const xp = m.nextXp ? Math.min(100, Math.round((m.xp / m.nextXp) * 100)) : 100;
    const mine = seat === me();
    const gain = gains(m.id);
    const draggable = !m.retired && view()!.session.phase === 'camp' && (isHost() || seat === null || mine);
    const el = h('article', {
      class: `char-card${m.retired ? ' retired' : ''}${mine && seat !== null ? ' mine' : ''}${compact ? ' compact' : ''}`, draggable, tabindex: 0, role: 'button',
      'aria-label': `${m.name}, ${m.className}, level ${m.level}. Open`, data: { member: m.id },
      onclick: () => open(m.id),
      onkeydown: (e: Event) => { const k = (e as KeyboardEvent).key; if ((k === 'Enter' || k === ' ') && e.target === el) { e.preventDefault(); open(m.id); } },
      ondragstart: (e: Event) => {
        const d = (e as DragEvent).dataTransfer;
        if (d) { d.setData('text/plain', m.id); d.effectAllowed = 'move'; }
        dragging = m.id; el.classList.add('dragging'); root.classList.add('is-dragging');
      },
      ondragend: () => { dragging = null; el.classList.remove('dragging'); root.classList.remove('is-dragging'); root.querySelectorAll('.drop-ok').forEach(z => z.classList.remove('drop-ok')); if (deferred) { deferred = false; paint(); } },
    },
    h('div', { class: 'cc-top' }, crest(m.classId), h('div', { class: 'cc-id' }, h('b', { class: 'cc-name' }, m.name), h('span', { class: 'cc-class' }, `${m.className} · level ${m.level}`))),
    h('div', { class: 'cc-body' },
      h('div', { class: 'cc-info' },
        h('div', { class: 'cc-xp', title: `${m.xp} XP${m.nextXp ? ` of ${m.nextXp} for level ${m.level + 1}` : ''}` },
          h('span', { class: 'bar' }, h('span', { style: `width:${xp}%` })), h('span', { class: 'num' }, m.nextXp ? `${m.xp} / ${m.nextXp} XP` : `${m.xp} XP`), plus(gain?.xp, 'xp')),
        h('div', { class: 'cc-stats' }, h('span', { title: 'Gold' }, `${m.gold} gold`, plus(gain?.gold, 'gold')), h('span', { title: 'Hit points' }, `${m.maxHp} HP`),
          m.checks || gain?.checks ? h('span', { title: 'Battle goal checkmarks' }, `${m.checks} ✓`, plus(gain?.checks, 'checks')) : null,
          gain?.treasures ? h('span', { title: 'Chests opened in the scenario' }, `${gain.treasures} chest${gain.treasures === 1 ? '' : 's'}`) : null,
          m.levelUp?.ok ? h('span', { class: 'tag good', title: `Enough XP for level ${m.levelUp.newLevel}`, 'data-testid': 'card-level-up' }, 'Level up!') : null,
          m.perkPoints ? h('span', { class: 'tag good', title: 'Perks to spend' }, `${m.perkPoints} perk${m.perkPoints > 1 ? 's' : ''}`) : null,
          m.problems.length ? h('span', { class: 'tag warn', title: m.problems.join(' ') }, '!') : null)),
      figureImg(m.classId)),
    m.retired ? h('span', { class: 'tag' }, 'Retired') : readyMark(m, seat),
    m.retired ? null : menu(m));
    return el;
  }

  /** A character in play shows whether it is ready, and its player (or the host) can change that. Readiness is the character's, not the player's. */
  function readyMark(m: MemberView, holder: number | null) {
    if (holder === null) return null;
    const on = Boolean(view()!.session.ready[m.id]);
    const can = view()!.session.phase === 'camp' && (isHost() || holder === me());
    return can
      ? h('button', { type: 'button', class: `cc-ready${on ? ' on' : ''}`, 'aria-pressed': String(on), 'data-testid': `ready-char-${m.id}`, title: on ? 'Ready. Click to take it back.' : `Mark ${m.name} ready`,
        onclick: (e: Event) => { e.stopPropagation(); io.send({ type: 'ready', on: !on, member: m.id }); } }, on ? 'Ready ✓' : 'Ready')
      : h('span', { class: `tag cc-ready${on ? ' good on' : ''}` }, on ? 'Ready' : 'Not ready');
  }

  function dropZone(el: HTMLElement, to: number | null) {
    const ok = () => dragging !== null;
    el.addEventListener('dragenter', e => { if (ok()) { e.preventDefault(); el.classList.add('drop-ok'); } });
    el.addEventListener('dragover', e => { if (ok()) { e.preventDefault(); (e as DragEvent).dataTransfer!.dropEffect = 'move'; el.classList.add('drop-ok'); } });
    el.addEventListener('dragleave', e => { if (!el.contains((e as DragEvent).relatedTarget as Node | null)) el.classList.remove('drop-ok'); });
    el.addEventListener('drop', e => {
      e.preventDefault(); el.classList.remove('drop-ok');
      const id = (e as DragEvent).dataTransfer?.getData('text/plain') || dragging;
      if (id) give(id, to);
    });
    return el;
  }

  // ---- the screen -------------------------------------------------------------------------------------------------------
  function playerArea(p: PlayerInfo, v: CampView) {
    const mine = p.seat === me();
    const chars = v.members.filter(m => !m.retired && v.session.assign[m.id] === p.seat);
    const ready = chars.length > 0 && chars.every(m => v.session.ready[m.id]);
    const canMark = (mine || isHost()) && v.session.phase === 'camp';
    const head = h('div', { class: 'pa-head' },
      h('b', { class: 'pa-name' }, p.name, mine ? ' (you)' : ''), p.host ? h('span', { class: 'tag host' }, 'host') : null, presence(p),
      h('span', { class: 'pa-spacer' }),
      chars.length ? (canMark
        ? h('button', { type: 'button', class: `btn small ready${ready ? ' on' : ''}`, 'aria-pressed': String(ready), 'data-testid': `ready-${p.seat}`,
          onclick: () => io.send({ type: 'ready', on: !ready, seat: p.seat }) }, ready ? (mine ? 'Ready ✓' : 'Ready ✓ (set)') : (mine ? 'Ready' : 'Mark ready'))
        : h('span', { class: `tag${ready ? ' good' : ''}` }, ready ? 'Ready' : 'Not ready'))
        : h('span', { class: 'tag', title: 'Watching: nothing waits for a player with no character.' }, 'Watching'));
    const body = h('div', { class: 'pa-body' }, ...chars.map(m => card(m)),
      chars.length ? null : h('p', { class: 'pa-empty' }, mine ? 'Drag a character here, or open a card’s menu and choose “Play this character”.' : 'Drop a character here.'));
    return dropZone(h('section', { class: `player-area${mine ? ' mine' : ''}${ready ? ' is-ready' : ''}`, 'aria-label': `${p.name}'s area`, data: { seat: String(p.seat) } }, head, body), p.seat);
  }

  let copyNote: HTMLElement | null = null;

  function newCharacterCard(v: CampView) {
    return h('button', { type: 'button', class: 'char-card new', onclick: () => recruit(v), 'aria-label': 'New character', 'data-testid': 'new-character' },
      h('span', { class: 'plus' }, '+'), h('b', {}, 'New character'), h('span', { class: 'muted' }, 'Pick a class and a name'));
  }

  function recruit(v: CampView) {
    const cls = h('select', { 'aria-label': 'Class' }, ...v.classes.map(c => h('option', { value: c.id }, c.name)));
    const name = h('input', { type: 'text', maxLength: 40, placeholder: 'Name', 'aria-label': 'Name' });
    const gold = h('input', { type: 'number', min: 0, max: 200, value: String(v.startingGold), 'aria-label': 'Starting gold' });
    const err = h('p', { class: 'err', role: 'alert' });
    const dlg = h('dialog', { class: 'camp-dialog new-char' },
      h('form', { method: 'dialog', onsubmit: (e: Event) => {
        e.preventDefault();
        if (!name.value.trim()) { err.textContent = 'Give the character a name.'; name.focus(); return; }
        io.edit({ type: 'recruit', name: name.value.trim(), classId: cls.value, gold: Math.max(0, Math.floor(Number(gold.value) || 0)) });
        dlg.close(); dlg.remove();
      } },
      h('h2', {}, 'New character'), h('p', { class: 'muted' }, 'Level 1, with the class’s first cards. It starts on the bench: drag it to your area to play it.'),
      h('label', {}, 'Class', cls), h('label', {}, 'Name', name), h('label', {}, 'Starting gold', gold), err,
      h('div', { class: 'row' }, btn('Cancel', () => { dlg.close(); dlg.remove(); }), h('button', { type: 'submit', class: 'btn primary' }, 'Create'))));
    document.body.append(dlg);
    dlg.showModal(); name.focus();
  }

  function scenarioPanel(v: CampView) {
    const s = v.session;
    const check = startCheck(s);
    const host = isHost();
    const list = h('ul', { class: 'scn-list', role: 'listbox', 'aria-label': 'Next scenario' }, ...v.scenarios.map(sc => h('li', {},
      h('button', { type: 'button', role: 'option', 'aria-selected': String(s.scenario === sc.id), class: `scn${s.scenario === sc.id ? ' picked' : ''}`, disabled: !host || s.phase !== 'camp',
        onclick: () => io.send({ type: 'scenario', id: s.scenario === sc.id ? null : sc.id }), data: { scenario: sc.id } },
      h('span', { class: 'scn-title' }, sc.title), h('span', { class: `tag ${sc.status}` }, sc.status)))));
    const waiting = check.waiting.map(id => { const m = v.members.find(x => x.id === id); return `${m?.name ?? id} (${nameOf(s.assign[id])})`; });
    const lit = check.ok && check.everyoneReady;
    const start = host
      ? h('button', { type: 'button', class: `btn big start${lit ? ' primary lit' : ''}`, 'data-testid': 'start', disabled: !check.ok,
        title: check.ok ? '' : check.reason, onclick: () => io.send({ type: 'start', anyway: !check.everyoneReady }) }, check.everyoneReady || !check.ok ? 'Start' : 'Start anyway')
      : h('p', { class: 'muted' }, s.scenario ? 'The host starts the scenario when everyone is ready.' : 'The host picks the next scenario.');
    const gmScenario = host && v.gm ? (() => {
      const pick = h('select', { 'aria-label': 'GM scenario to make available', 'data-testid': 'gm-scenario-picker' },
        ...v.gm.scenarios.filter(sc => sc.status === 'locked').map(sc => h('option', { value: sc.id }, sc.title)));
      const force = () => {
        const scenarios = Object.fromEntries(v.gm!.scenarios.map(sc => [sc.id, sc.status as QuestStatus]));
        io.edit({ type: 'gm-campaign', fields: { scenarios: { ...scenarios, [pick.value]: 'available' } } });
      };
      return pick.options.length ? h('div', { class: 'row gm-scenario' }, pick, btn('Make available', force, 'btn tiny', { 'data-testid': 'gm-make-scenario-available', title: 'GM: make a locked scenario available so the party can test it.' })) : null;
    })() : null;
    return h('section', { class: 'panel next', 'aria-label': 'Next scenario' },
      h('h3', {}, 'Next scenario'), list,
      h('p', { class: 'start-note', 'data-testid': 'start-note' }, !check.ok ? (check.reason ?? '') : check.everyoneReady ? 'Everyone is ready.' : `Waiting for ${waiting.join(', ')}.`),
      start, gmScenario);
  }

  function resultBanner(v: CampView) {
    const last = v.session.last;
    if (!last) return null;
    if (dismissedFor === JSON.stringify(last)) return null;
    return h('section', { class: `panel camp-result ${last.success ? 'won' : 'lost'}`, 'data-testid': 'camp-result' },
      h('div', {}, h('b', {}, `${last.title}: ${last.success ? 'won' : 'lost'}`), h('span', { class: 'muted' }, last.success ? ' The party is back at camp.' : ' The party limps back to camp.')),
      h('ul', { class: 'result-rows' }, ...last.members.map(r => h('li', {}, h('b', {}, r.name), ` +${r.xp} XP, +${r.gold} gold`,
        r.treasures.length ? ` · ${r.treasures.map(t => last.treasureRewards?.[t] ? `treasure ${t} — ${last.treasureRewards[t]}` : `treasure ${t}`).join('; ')}` : '', r.resources ? ` · ${Object.entries(r.resources).map(([k, n]) => `${n} ${k}`).join(', ')}` : ''))),
      last.campaignEvent ? h('p', { class: 'muted' }, last.campaignEvent) : null,
      btn('Dismiss', () => { dismissedFor = JSON.stringify(last); paint(); }, 'btn tiny'));
  }
  let dismissedFor = '';

  /** The camp's characters for the people panel: who holds each, whether it is ready, and the bench. */
  const peopleCharacters = (v: CampView): PeopleCharacter[] => v.members.filter(m => !m.retired).map(m => {
    const holder = v.session.assign[m.id] ?? null;
    return { id: m.id, name: m.name, holder, ready: holder !== null && Boolean(v.session.ready[m.id]), bench: holder === null };
  });
  // Typing a name must not be wiped by a repaint: the paint waits until the field is left.
  let typing = false;
  root.addEventListener('focusout', () => { if (typing) { typing = false; setTimeout(() => paint(), 0); } });

  function paint() {
    if (dragging) { deferred = true; return; }
    const at = document.activeElement as HTMLElement | null;
    if (at && root.contains(at) && at.matches('.people input')) { typing = true; return; }
    const v = view();
    const open = root.querySelector<HTMLElement>('.card-menu:not([hidden])');
    void open;
    if (!info || !v) {
      root.replaceChildren(h('div', { class: 'camp-wait' }, h('div', { class: 'panel' }, h('h2', {}, 'Joining the camp…'), h('p', { class: 'muted' }, notice || 'Looking for the host.'))));
      return;
    }
    const s = v.session;
    const players = info.players;
    // Everyone in the room has an area; one with no character only watches, and gates nothing.
    const areas = players.map(p => playerArea(p, v));
    const live = v.members.filter(m => !m.retired);
    const bench = live.filter(m => !(m.id in s.assign));
    const retired = v.members.filter(m => m.retired);
    const benchEl = dropZone(h('section', { class: 'bench', 'aria-label': 'Bench' },
      h('div', { class: 'pa-head' }, h('b', {}, 'Bench'), h('span', { class: 'muted' }, 'Characters nobody is playing')),
      h('div', { class: 'pa-body' }, ...bench.map(m => card(m)), newCharacterCard(v))), null);
    copyNote = h('span', { class: 'muted', role: 'status' }, notice);
    const banner = info.error ? h('p', { class: 'banner err', role: 'alert' }, info.error) : null;
    root.replaceChildren(...[
      h('div', { class: 'camp-head' },
        h('h1', {}, `${info.players.find(p => p.host)?.name ?? 'Host'}’s camp`), h('span', { class: 'muted' }, `${v.campaign} · ${live.length} character${live.length === 1 ? '' : 's'}`),
        h('span', { class: 'pa-spacer' }), copyNote,
        io.files ? btn('Save…', () => openSaveDialog(io.files!), 'btn', { 'data-testid': 'open-save', title: 'Save the campaign or characters to a file' }) : null,
        io.files ? btn('Load…', () => openLoadDialog(io.files!), 'btn', { 'data-testid': 'open-load', disabled: s.phase !== 'camp', title: s.phase === 'camp' ? 'Load characters or the campaign from a file' : 'The party is at a table' }) : null,
        v.shop ? btn('Shop', () => shop.open(), 'btn', { 'data-testid': 'open-shop', disabled: s.phase !== 'camp', title: s.phase === 'camp' ? 'Buy and sell items' : 'The party is at a table' }) : null),
      banner, !isHost() && s.phase === 'camp' && !Object.values(s.assign).includes(me())
        ? h('p', { class: 'banner watch-note', role: 'status', 'data-testid': 'watch-note' }, 'You have no character yet. Take one from the bench, start a new one, or just watch; nothing waits for you.') : null,
      resultBanner(v),
      h('div', { class: 'camp-cols' },
        h('div', { class: 'camp-main' }, h('div', { class: 'areas' }, ...areas), benchEl,
          retired.length ? h('section', { class: 'retired-row', 'aria-label': 'Retired' }, h('b', {}, 'Retired'), ...retired.map(m => card(m, true))) : null,
          v.limits.length ? h('details', { class: 'limits' }, h('summary', {}, 'What this import cannot give the camp'), h('ul', {}, ...v.limits.map(l => h('li', {}, l)))) : null),
        h('div', { class: 'camp-side' }, scenarioPanel(v),
          v.factions.length ? h('section', { class: 'panel factions', 'aria-label': 'Faction reputation' },
            h('h3', {}, 'Faction reputation'), ...v.factions.map(f => h('div', { class: 'row' }, f.name, h('b', {}, `${f.value} / ${f.max}`)))) : null,
          v.treasureHistory.length ? h('details', { class: 'panel' }, h('summary', {}, 'Collected treasure'),
            ...v.treasureHistory.map(line => h('p', {}, line))) : null,
          io.people ? peoplePanel({ players: info.players, you: me(), characters: peopleCharacters(v) }, io.people) : null,
          h('div', { class: 'chat-slot' })))].filter((x): x is HTMLElement => !!x));
    chatSlot = root.querySelector('.chat-slot');
    if (showing && chatSlot) chat.dock(chatSlot);
    if (openMember) refreshModal();
    shop.refresh();
  }

  // ---- the character modal --------------------------------------------------------------------------------------------
  let modal: HTMLDialogElement | null = null;
  function open(id: string) {
    openMember = id;
    if (!modal) {
      modal = h('dialog', { class: 'camp-dialog char-modal', 'aria-label': 'Character' });
      modal.addEventListener('close', () => { openMember = null; cm.reset(); });
      modal.addEventListener('click', e => { if (e.target === modal) modal!.close(); });
      document.body.append(modal);
    }
    cm.reset();
    refreshModal();
    if (!modal.open) modal.showModal();
  }
  function refreshModal() {
    const v = view();
    const m = v?.members.find(x => x.id === openMember);
    if (!modal || !v || !m) { if (modal?.open) modal.close(); return; }
    if (cm.busy()) return;
    const seat = owned(m);
    cm.fill(modal, m, {
      shop: v.shop && v.session.phase === 'camp' ? () => { modal!.close(); shop.open(m.id); } : undefined,
      edit: mayEdit(m), rename: mayEdit(m), gm: isHost() && v.session.phase === 'camp' ? v.gm ?? null : null, holder: seat === null ? 'On the bench' : `Played by ${nameOf(seat)}`, close: () => modal!.close(),
      note: mayEdit(m) ? null : v.session.phase !== 'camp' ? 'The party is at a table. Characters can be changed in camp.' : `Only ${seat === null ? 'the host' : `${nameOf(seat)} or the host`} can change ${m.name}.`,
    });
  }

  return {
    /** Opens a character's modal (the bench and the tests use it). */
    open,
    /** The session changed (or the link dropped: null with a message). */
    update(next: SessionInfo<CampView> | null, message?: string) {
      if (next) { info = next; lastInfo = next; receivedAt = Date.now(); notice = ''; } else { info = lastInfo ? { ...lastInfo, error: undefined } : null; notice = message ?? ''; }
      if (!next) { banner(message); return; }
      paint();
    },
    chatLines: (lines: ChatLine[], replace: boolean) => chat.lines(lines, replace),
    /** Camp or table: the camp covers the page in camp; at the table the chat becomes a panel and a finished scenario offers the way back. */
    phase(phase: 'camp' | 'table', _table?: { result: 'won' | 'lost' | null; title: string } | null) {
      showing = phase === 'camp';
      root.hidden = !showing;
      if (showing) { if (chatSlot) chat.dock(chatSlot); } else chat.dock(null, true);
    },
    chat,
    root,
    paint,
  };

  function banner(message?: string) {
    if (!root.hidden && info) {
      const b = root.querySelector('.camp-head');
      b?.querySelector('.link-lost')?.remove();
      if (message) b?.append(h('span', { class: 'tag warn link-lost', role: 'status' }, message));
    } else if (!info) paint();
  }
}
export type CampUi = ReturnType<typeof createCamp>;

// The presence labels count up between snapshots.
setInterval(() => {
  for (const span of Array.from(document.querySelectorAll<HTMLElement>('[data-since]'))) {
    const label = span.textContent!.split(' ')[0];
    span.textContent = `${label} ${ago(Date.now() - Number(span.dataset.since))}`;
  }
}, 1000);
