// Sketch C: camp-centred. The session's home is a camp view (party, characters, next scenario, chat).
// "Go to the table" opens the table; a win or a loss returns everyone to camp. A reconnect lands wherever the session is.
import { HEROES, SCENARIOS, Session, presenceText, type Cmd, type Snapshot } from './sim';
import { chatView, copyText, crest, devOverlay, h, inviteUrl, playerOf, syncProblem, trackSnapshot } from './common';
import { mountTable } from './table';

const session = new Session({ autoAssign: false });
document.body.className = 'sketch';
const app = h('div', { class: 'c-app' }); document.body.append(app);
const chat = chatView();
let table: ReturnType<typeof mountTable> | undefined;
let screen = ''; let menu: string | null = null; let confirmGo = false; let chatOpen = true; let dismissed = 0;
const act = (c: Cmd) => session.me.act(c);
chat.onSay(text => act({ t: 'chat', text }));
devOverlay(session);
if (session.role === 'guest' && session.invite !== 'ok') session.joinAsGuest('Guest');

function entry() {
  const isHost = session.role === 'host';
  const name = h('input', { value: isHost ? 'Aldous' : '', placeholder: 'Your name', maxlength: '16', 'aria-label': 'Your name' }) as HTMLInputElement;
  const go = () => { const n = name.value.trim(); if (!n) { name.focus(); return; } isHost ? session.createHost(n) : session.joinAsGuest(n); };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  queueMicrotask(() => name.focus());
  return h('div', { class: 'c-entry' }, h('div', { class: 'panel c-card' }, h('h2', {}, isHost ? 'Pitch a camp' : 'Join the camp'), name,
    h('button', { class: 'btn primary', type: 'button', onclick: go }, isHost ? 'Pitch camp' : 'Join')));
}

const head = h('header', { class: 'c-head' });
const banner = h('div', { class: 'c-banner' });
const party = h('div', { class: 'c-party' });
const next = h('div', { class: 'c-next panel' });
const gathered = h('div', { class: 'c-gathered' });
function campScreen() {
  return h('div', { class: 'c-camp' }, head, banner,
    h('div', { class: 'c-cols' },
      h('main', { class: 'c-main' }, party, next),
      h('aside', { class: 'c-side panel' }, h('h3', {}, 'Around the fire'), gathered, chat.root)));
}
function fillCamp(s: Snapshot) {
  chat.root.hidden = false;
  const me = session.me; const isHost = me.role === 'host'; const hostName = s.players.find(p => p.host)?.name;
  head.replaceChildren(h('h1', {}, `${hostName}'s camp`),
    isHost ? h('span', { class: 'c-inv' },
      h('button', { class: 'btn small', type: 'button', title: inviteUrl(session.host!.invite()), onclick: (e: Event) => copyText(inviteUrl(session.host!.invite()), e.currentTarget as HTMLElement) }, 'Copy invite'),
      h('button', { class: 'btn small', type: 'button', title: 'Old links stop working', onclick: () => session.host!.rotateInvite() }, 'New link')) : '');
  banner.replaceChildren(...(s.result && dismissed !== s.rev - 0 && !seenResult(s) ? [h('div', { class: 'panel c-result ' + s.result },
    h('b', {}, `${SCENARIOS.find(x => x.id === s.scenario)?.name}: ${s.result === 'won' ? 'won' : 'lost'}`), h('span', { class: 'dim' }, s.result === 'won' ? 'The party is back in camp.' : 'The party limps back to camp.'),
    h('button', { class: 'btn tiny', type: 'button', onclick: () => { dismissedFor = s.chat.length; paint(); } }, 'Dismiss'))] : []));
  const mine = HEROES.filter(x => s.assign[x.id] === me.id);
  party.replaceChildren(...HEROES.map(hero => {
    const owner = playerOf(s, s.assign[hero.id]); const own = owner?.id === me.id;
    const pill = owner
      ? h('button', { class: 'c-pill' + (own ? ' mine' : ''), type: 'button', disabled: !isHost && !own, onclick: () => { if (isHost) { menu = menu === hero.id ? null : hero.id; paint(); } else act({ t: 'release', hero: hero.id }); }, title: isHost ? 'Change player' : 'Give this character up' },
        h('span', { class: `dot ${owner.presence}` }), owner.name + (own ? ' (you)' : ''), isHost ? ' ▾' : own ? ' ×' : '')
      : isHost ? h('button', { class: 'c-pill open', type: 'button', onclick: () => { menu = menu === hero.id ? null : hero.id; paint(); } }, 'Choose player ▾')
        : h('button', { class: 'btn primary small', type: 'button', onclick: () => act({ t: 'claim', hero: hero.id }) }, 'Take');
    const menuEl = isHost && menu === hero.id ? h('div', { class: 'c-menu' },
      ...s.players.map(p => h('button', { class: 'btn tiny', type: 'button', onclick: () => { menu = null; act({ t: 'assign', hero: hero.id, to: p.id }); } }, p.name)),
      h('button', { class: 'btn tiny', type: 'button', onclick: () => { menu = null; act({ t: 'assign', hero: hero.id, to: null }); } }, 'nobody')) : null;
    return h('div', { class: 'c-hero panel' + (own ? ' mine' : '') + (owner ? '' : ' open') }, crest(hero.id), h('h2', {}, hero.name),
      owner?.presence && owner.presence !== 'here' ? h('span', { class: `presence ${owner.presence}`, 'data-pid': owner.id }, presenceText(owner)) : null, pill, menuEl);
  }));
  const prompt = mine.length ? '' : 'No character yet. Take an open one.';
  next.replaceChildren(
    h('div', { class: 'c-nexthead' }, h('h3', {}, 'Next scenario'), prompt ? h('span', { class: 'banner' }, prompt) : ''),
    h('div', { class: 'c-scn' }, ...SCENARIOS.map(x => isHost
      ? h('button', { class: 'btn' + (x.id === s.scenario ? ' on' : ''), type: 'button', title: x.note, onclick: () => act({ t: 'scenario', id: x.id }) }, x.name)
      : x.id === s.scenario ? h('b', {}, x.name) : '')),
    isHost ? (confirmGo
      ? h('span', { class: 'c-go' }, 'Take everyone to the table?', h('button', { class: 'btn primary', type: 'button', onclick: () => { confirmGo = false; act({ t: 'start' }); } }, 'Go'), h('button', { class: 'btn', type: 'button', onclick: () => { confirmGo = false; paint(); } }, 'Not yet'))
      : h('button', { class: 'btn primary c-gobtn', type: 'button', onclick: () => { confirmGo = true; paint(); } }, 'Go to the table'))
      : h('span', { class: 'dim' }, 'The host takes the camp to the table.'));
  gathered.replaceChildren(...s.players.map(p => h('div', { class: 'c-person' + (p.id === me.id ? ' me' : '') },
    h('span', { class: `dot ${p.presence}` }), h('b', {}, p.name + (p.id === me.id ? ' (you)' : '')), p.host ? h('span', { class: 'tag host' }, 'host') : '',
    p.presence === 'here' ? '' : h('span', { class: `presence ${p.presence}`, 'data-pid': p.id }, presenceText(p)),
    isHost && !p.host ? h('button', { class: 'btn tiny c-kick', type: 'button', onclick: () => act({ t: 'kick', player: p.id }) }, 'Remove') : '')));
}
let dismissedFor = -1;
const seenResult = (s: Snapshot) => dismissedFor === s.chat.length;

let tb: { bar: HTMLElement; strip: HTMLElement; dock: HTMLElement; head: HTMLElement } | undefined;
function tableScreen() {
  const stage = h('div', { class: 'stage' }); const bar = h('div', { class: 'panel c-tbar' }); const strip = h('div', { class: 'panel c-strip' });
  const headBtn = h('button', { class: 'c-dockhead', type: 'button', onclick: () => { chatOpen = !chatOpen; paint(); } });
  const dock = h('div', { class: 'panel c-dock' }, headBtn);
  tb = { bar, strip, dock, head: headBtn };
  queueMicrotask(() => { table = mountTable(stage); paint(); });
  return h('div', { class: 'c-table' }, stage, bar, strip, dock);
}
function fillTable(s: Snapshot) {
  const { bar, strip, dock, head } = tb!; const isHost = session.me.role === 'host';
  bar.replaceChildren(h('b', {}, SCENARIOS.find(x => x.id === s.scenario)?.name ?? ''), h('span', { class: 'dim' }, `Round ${s.round}`),
    isHost ? h('span', { class: 'c-sk' }, h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'finish', result: 'won' }) }, 'Win'), h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'finish', result: 'lost' }) }, 'Lose'), h('button', { class: 'btn tiny', type: 'button', title: 'Back to camp without a result', onclick: () => act({ t: 'room' }) }, 'Camp')) : '');
  strip.replaceChildren(...s.players.map(p => h('span', { class: 'c-spl' }, h('span', { class: `dot ${p.presence}` }), h('b', {}, p.name), p.presence === 'here' ? '' : h('span', { class: `presence ${p.presence}`, 'data-pid': p.id }, presenceText(p)))));
  head.textContent = `Chat ${chatOpen ? '▾' : '▸'}`; head.setAttribute('aria-expanded', String(chatOpen));
  if (chat.root.parentElement !== dock) dock.append(chat.root);
  chat.root.hidden = !chatOpen; dock.className = 'panel c-dock' + (chatOpen ? '' : ' closed');
  table?.setStandees(HEROES.map(x => { const o = playerOf(s, s.assign[x.id]); return { id: x.id, name: x.name, color: x.color, player: o?.name ?? null, away: !!o && o.presence !== 'here' }; }));
}

function paint() {
  const me = session.me; const s = me.snap; trackSnapshot(s); syncProblem(session, '');
  const key = !s ? (me.conn === 'connecting' || session.guest?.conn === 'refused' ? 'wait' : 'entry') : s.phase === 'table' ? 'table' : 'camp';
  if (key !== screen) {
    table?.dispose(); table = undefined; screen = key;
    app.replaceChildren(key === 'entry' ? entry() : key === 'wait' ? h('div', { class: 'c-entry dim' }, 'Connecting…') : key === 'table' ? tableScreen() : campScreen());
  }
  document.querySelector('.c-lostbar')?.remove();
  if (!s) return;
  chat.render(s, me.id);
  if (key === 'camp') fillCamp(s); else fillTable(s);
  if (me.role === 'guest' && me.conn === 'lost') document.body.append(h('div', { class: 'c-lostbar banner' }, 'Connection to the host lost ', h('b', { 'data-lost': String(me.lostAt) }, String(Math.round((Date.now() - (me.lostAt ?? Date.now())) / 1000))), ' s ago. Reconnecting…'));
}
session.subscribe(paint); paint();
