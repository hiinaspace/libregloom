// Sketch A: the table is always the backdrop; players, characters and chat are overlays on top of it.
import { HEROES, SCENARIOS, Session, presenceText, type Cmd, type Snapshot } from './sim';
import { chatView, copyText, crest, devOverlay, h, heroOf, inviteUrl, playerOf, syncProblem, trackSnapshot } from './common';
import { mountTable } from './table';

const session = new Session({ autoAssign: true });
document.body.className = 'sketch';
const stage = h('div', { class: 'stage' }); document.body.append(stage);
const table = mountTable(stage);
const layer = h('div', { class: 'a-layer' }); document.body.append(layer);
const chat = chatView({ compact: true });
const act = (c: Cmd) => session.me.act(c);
chat.onSay(text => act({ t: 'chat', text }));
devOverlay(session);
if (session.role === 'guest' && session.invite !== 'ok') session.joinAsGuest('Guest');

let picked: string | null = null;     // a character chosen by click, waiting for a player row
let confirmStart = false; let chatOpen = true; let built = ''; let dragHero = '';
const panel = h('section', { class: 'panel a-players' });
const dock = h('section', { class: 'panel a-chat' });
const top = h('div', { class: 'a-top' });
const lost = h('div', { class: 'a-lost banner' });
const dockHead = h('button', { class: 'a-dockhead', type: 'button', onclick: () => { chatOpen = !chatOpen; paint(); } }, 'Chat');

function entryCard() {
  const isHost = session.role === 'host';
  const name = h('input', { value: isHost ? 'Aldous' : '', placeholder: 'Your name', maxlength: '16', 'aria-label': 'Your name' }) as HTMLInputElement;
  const go = () => { const n = name.value.trim(); if (!n) { name.focus(); return; } isHost ? session.createHost(n) : session.joinAsGuest(n); };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  const card = h('div', { class: 'panel a-card' }, h('h2', {}, isHost ? 'Host a table' : 'Join Brannoch'), name,
    h('button', { class: 'btn primary', type: 'button', onclick: go }, isHost ? 'Create table' : 'Join'));
  queueMicrotask(() => name.focus());
  return h('div', { class: 'a-center' }, card);
}

function playersPanel(s: Snapshot) {
  const me = session.me; const isHost = me.role === 'host';
  const mine = HEROES.filter(x => s.assign[x.id] === me.id);
  const you = h('div', { class: 'a-you' + (mine.length ? '' : ' empty') },
    mine.length ? h('span', {}, 'You play ', ...mine.map(x => h('b', {}, x.name))) : h('span', {}, 'You have no character. Click or drag one below to take it.'));
  const chip = (id: string, owner: string | null) => {
    const own = owner === me.id; const x = heroOf(id);
    const el = h('span', { class: 'chip' + (own ? ' mine' : '') + (owner ? '' : ' open') + (picked === id ? ' drop-ok' : ''), draggable: 'true', 'data-hero': id, title: owner ? `${x.name}: click to pick up, drag to give` : `${x.name}: open, click to take`,
      ondragstart: (e: DragEvent) => { dragHero = id; e.dataTransfer?.setData('text/plain', id); },
      onclick: (e: Event) => { e.stopPropagation(); if (!owner && !isHost) { act({ t: 'claim', hero: id }); return; } picked = picked === id ? null : id; paint(); } },
      crest(id), x.name);
    return el;
  };
  const drop = (el: HTMLElement, to: string | null) => {
    el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop-ok'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop-ok'));
    el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('drop-ok'); place(dragHero, to); });
    el.addEventListener('click', () => { if (picked) place(picked, to); });
  };
  const place = (hero: string, to: string | null) => {
    picked = null; if (!hero) return;
    if (isHost) act({ t: 'assign', hero, to });
    else if (to === me.id && !s.assign[hero]) act({ t: 'claim', hero });
    else if (to === null && s.assign[hero] === me.id) act({ t: 'release', hero });
    paint();
  };
  const rows = s.players.map(p => {
    const row = h('div', { class: 'a-row' + (p.id === me.id ? ' me' : '') },
      h('span', { class: `dot ${p.presence}` }), h('b', {}, p.name + (p.id === me.id ? ' (you)' : '')),
      p.host ? h('span', { class: 'tag host' }, 'host') : null,
      p.presence === 'here' ? null : h('span', { class: `presence ${p.presence}`, 'data-pid': p.id }, presenceText(p)),
      h('span', { class: 'a-chips' }, ...HEROES.filter(x => s.assign[x.id] === p.id).map(x => chip(x.id, p.id))),
      isHost && !p.host ? h('button', { class: 'btn tiny a-kick', type: 'button', title: `Remove ${p.name}`, onclick: (e: Event) => { e.stopPropagation(); act({ t: 'kick', player: p.id }); } }, 'Remove') : null);
    drop(row, p.id); return row;
  });
  const free = HEROES.filter(x => !s.assign[x.id]);
  const tray = h('div', { class: 'a-tray' }, h('span', { class: 'dim' }, 'Open'), h('span', { class: 'a-chips' }, ...(free.length ? free.map(x => chip(x.id, null)) : [h('span', { class: 'dim' }, 'none')])));
  drop(tray, null);
  const inv = isHost ? h('div', { class: 'a-inv' }, h('button', { class: 'btn small', type: 'button', title: inviteUrl(session.host!.invite()), onclick: (e: Event) => copyText(inviteUrl(session.host!.invite()), e.currentTarget as HTMLElement) }, 'Copy invite'),
    h('button', { class: 'btn small', type: 'button', title: 'Old links stop working', onclick: () => session.host!.rotateInvite() }, 'New link')) : null;
  panel.replaceChildren(h('div', { class: 'a-phead' }, h('h3', {}, 'Players'), inv), you, ...rows, tray);
}

function topbar(s: Snapshot) {
  const isHost = session.me.role === 'host';
  const items: (Node | string)[] = [];
  if (s.phase === 'room') {
    items.push(isHost ? h('select', { 'aria-label': 'Scenario', onchange: (e: Event) => act({ t: 'scenario', id: (e.target as HTMLSelectElement).value }) },
      ...SCENARIOS.map(x => h('option', { value: x.id, selected: x.id === s.scenario }, x.name))) : h('b', {}, SCENARIOS.find(x => x.id === s.scenario)?.name ?? ''));
    if (isHost) items.push(confirmStart
      ? h('span', { class: 'a-confirm' }, 'Start for everyone?', h('button', { class: 'btn primary small', type: 'button', onclick: () => { confirmStart = false; act({ t: 'start' }); } }, 'Start'), h('button', { class: 'btn small', type: 'button', onclick: () => { confirmStart = false; paint(); } }, 'Not yet'))
      : h('button', { class: 'btn primary', type: 'button', onclick: () => { confirmStart = true; paint(); } }, 'Begin scenario'));
  } else {
    items.push(h('b', {}, SCENARIOS.find(x => x.id === s.scenario)?.name ?? ''), h('span', { class: 'dim' }, `Round ${s.round}`));
    if (isHost) items.push(h('span', { class: 'a-sk' }, h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'finish', result: 'won' }) }, 'Win'), h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'finish', result: 'lost' }) }, 'Lose')));
  }
  top.replaceChildren(...items);
}

function resultCard(s: Snapshot) {
  const isHost = session.me.role === 'host';
  return h('div', { class: 'a-center' }, h('div', { class: 'panel a-card' }, h('h2', {}, s.result === 'won' ? 'Scenario won' : 'Scenario lost'),
    isHost ? h('button', { class: 'btn primary', type: 'button', onclick: () => act({ t: 'room' }) }, 'Back to the players') : h('span', { class: 'dim' }, 'Waiting for the host.')));
}

function paint() {
  const me = session.me; const s = me.snap; trackSnapshot(s);
  syncProblem(session, '');
  const want = !s ? 'entry' : s.result && s.phase === 'room' ? 'result' : 'play';
  const wantKey = !s ? `entry|${me.conn}` : want;
  if (wantKey !== built) {
    built = wantKey; layer.replaceChildren();
    if (!s) { if (!(me.conn === 'connecting' || (session.guest?.conn === 'refused'))) layer.append(entryCard()); table.shift(0); }
    else { layer.append(top, panel, dock, lost); if (want === 'result') layer.append(resultCard(s)); }
  }
  if (!s) return;
  const compact = s.phase === 'table';
  panel.className = 'panel a-players' + (compact ? ' compact' : ''); dock.className = 'panel a-chat' + (chatOpen ? '' : ' closed') + (compact ? ' compact' : '');
  table.shift(compact ? 0 : 0.14);
  playersPanel(s); topbar(s); chat.render(s, me.id);
  dockHead.setAttribute('aria-expanded', String(chatOpen)); dockHead.textContent = `Chat ${chatOpen ? '▾' : '▸'}`;
  if (chat.root.parentElement !== dock) dock.replaceChildren(dockHead, chat.root);
  chat.root.hidden = !chatOpen;
  const isLost = me.role === 'guest' && me.conn === 'lost'; lost.hidden = !isLost;
  if (isLost) lost.replaceChildren('Connection lost ', h('b', { 'data-lost': String(me.lostAt) }, String(Math.round((Date.now() - (me.lostAt ?? Date.now())) / 1000))), ' s ago. Reconnecting…');
  table.setStandees(HEROES.map(x => { const o = playerOf(s, s.assign[x.id]); return { id: x.id, name: x.name, color: x.color, player: o?.name ?? null, away: !!o && o.presence !== 'here' }; }));
}
session.subscribe(paint); paint();
