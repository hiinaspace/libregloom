// Sketch B: a pre-game lobby screen. Roster with a slot per character, chat column, ready check, Start.
// The table opens when the host starts; chat carries over as a collapsible dock; a result returns to the lobby.
import { HEROES, SCENARIOS, Session, presenceText, heroName, type Cmd, type Snapshot } from './sim';
import { chatView, copyText, crest, devOverlay, h, heroOf, inviteUrl, modal, playerOf, presenceSpan, syncProblem, trackSnapshot } from './common';
import { mountTable } from './table';

const session = new Session({ autoAssign: false, botStartsWhenReady: true });
document.body.className = 'sketch';
const app = h('div', { class: 'b-app' }); document.body.append(app);
const chat = chatView();
let table: ReturnType<typeof mountTable> | undefined;
let screen = ''; let chatOpen = true; let unread = 0; let lastChat = 0;
const act = (c: Cmd) => session.me.act(c);
chat.onSay(text => act({ t: 'chat', text }));
devOverlay(session);
if (session.role === 'guest' && session.invite !== 'ok') session.joinAsGuest('Guest');

function startScreen(): HTMLElement {
  const isHost = session.role === 'host';
  const name = h('input', { value: isHost ? 'Aldous' : '', placeholder: isHost ? 'Your name' : 'Your name, e.g. Corvin', maxlength: '16', 'aria-label': 'Your name', autofocus: true }) as HTMLInputElement;
  const go = () => { if (!name.value.trim()) { name.focus(); return; } isHost ? session.createHost(name.value.trim()) : session.joinAsGuest(name.value.trim()); };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  return h('div', { class: 'b-start' },
    h('div', { class: 'panel b-card' },
      h('h1', {}, 'Libregloom'),
      h('h2', {}, isHost ? 'Host a table' : 'Brannoch invited you to a table'),
      h('p', { class: 'dim' }, isHost ? 'Create the table, then send the invite link to your friends.' : 'Enter the name your friends will see. You choose a character next.'),
      h('label', {}, 'Your name', name),
      h('button', { class: 'btn primary', type: 'button', onclick: go }, isHost ? 'Create table' : 'Join table')));
}

// ------------------------------------------------------------------ lobby
const roster = h('div', { class: 'b-roster' });
const people = h('div', { class: 'b-people' });
const foot = h('div', { class: 'b-foot' });
const status = h('div', { class: 'b-status' });
const hostbar = h('div', { class: 'b-hostbar' });
const conn = h('div', { class: 'b-conn' });
const resultBanner = h('div', {});
function lobbyScreen(): HTMLElement {
  return h('div', { class: 'b-lobby' },
    h('header', { class: 'b-head' }, h('h1', {}, 'Libregloom'), h('span', { class: 'dim' }, 'Pre-game lobby'), conn),
    h('div', { class: 'b-cols' },
      h('section', { class: 'panel b-left' }, status, resultBanner, hostbar, h('h3', {}, 'Party'), roster, h('h3', {}, 'At the table'), people, foot),
      h('aside', { class: 'panel b-chatcol' }, h('h3', { class: 'pad' }, 'Table chat'), chat.root)));
}
function fillLobby(s: Snapshot) {
  chat.root.hidden = false;
  const me = session.me; const isHost = me.role === 'host';
  const mine = HEROES.filter(x => s.assign[x.id] === me.id);
  status.replaceChildren(mine.length
    ? h('div', { class: 'banner quiet' }, `You are ${playerOf(s, me.id)?.name ?? ""}. You play the ${mine.map(x => x.name).join(' and the ')}.`)
    : h('div', { class: 'banner' }, `You are ${playerOf(s, me.id)?.name ?? ""}, with no character yet. Take an open slot below.`));
  resultBanner.replaceChildren(...(s.result ? [h('div', { class: 'banner ' + (s.result === 'won' ? 'quiet' : '') }, s.result === 'won' ? 'Scenario won. Back in the lobby: pick the next scenario and ready up.' : 'Scenario lost. Back in the lobby: try again or pick another.')] : []));
  hostbar.replaceChildren(isHost ? h('div', { class: 'invite-box' },
    h('input', { readonly: true, value: inviteUrl(session.host!.invite()), 'aria-label': 'Invite link' }),
    h('button', { class: 'btn', type: 'button', onclick: (e: Event) => copyText(inviteUrl(session.host!.invite()), e.currentTarget as HTMLElement) }, 'Copy invite'),
    h('button', { class: 'btn', type: 'button', title: 'Old links stop working', onclick: () => session.host!.rotateInvite() }, 'New link')) : h('div', {}),
    h('label', { class: 'b-scn' }, 'Scenario',
      isHost ? h('select', { onchange: (e: Event) => act({ t: 'scenario', id: (e.target as HTMLSelectElement).value }) },
        ...SCENARIOS.map(x => h('option', { value: x.id, selected: x.id === s.scenario }, x.name))) : h('b', {}, SCENARIOS.find(x => x.id === s.scenario)?.name ?? '')));
  roster.replaceChildren(...HEROES.map(hero => {
    const owner = playerOf(s, s.assign[hero.id]);
    const own = owner?.id === me.id;
    const who = owner
      ? h('div', { class: 'b-who' }, h('span', { class: `dot ${owner.presence}` }), h('b', {}, owner.name + (own ? ' (you)' : '')), presenceSpan(owner))
      : h('div', { class: 'b-who dim' }, 'open');
    const ctl: Node[] = [];
    if (isHost) ctl.push(h('select', { 'aria-label': `Assign ${hero.name}`, onchange: (e: Event) => act({ t: 'assign', hero: hero.id, to: (e.target as HTMLSelectElement).value || null }) },
      h('option', { value: '' }, 'open'), ...s.players.map(p => h('option', { value: p.id, selected: p.id === owner?.id }, p.name))));
    else if (!owner) ctl.push(h('button', { class: 'btn primary small', type: 'button', onclick: () => act({ t: 'claim', hero: hero.id }) }, 'Take'));
    else if (own) ctl.push(h('button', { class: 'btn small', type: 'button', onclick: () => act({ t: 'release', hero: hero.id }) }, 'Give up'));
    else ctl.push(h('span', {}));
    return h('div', { class: 'b-slot' + (own ? ' mine' : '') + (owner ? '' : ' empty') }, crest(hero.id), h('div', { class: 'b-hero' }, h('b', {}, hero.name)), who, ...ctl);
  }));
  people.replaceChildren(...s.players.map(p => h('div', { class: 'b-person' },
    h('span', { class: `dot ${p.presence}` }), h('b', {}, p.name), p.host ? h('span', { class: 'tag host' }, 'host') : p.ready ? h('span', { class: 'tag ready' }, 'ready') : h('span', { class: 'tag' }, 'not ready'),
    h('span', { class: 'dim' }, HEROES.filter(x => s.assign[x.id] === p.id).map(x => x.name).join(', ') || 'no character'),
    presenceSpan(p),
    isHost && !p.host ? h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'kick', player: p.id }) }, 'Remove') : null)));
  const guests = s.players.filter(p => !p.host);
  const waiting = guests.filter(p => !p.ready || p.presence !== 'here');
  const meP = playerOf(s, me.id)!;
  if (isHost) {
    const openHeroes = HEROES.filter(x => !s.assign[x.id]);
    foot.replaceChildren(
      h('span', { class: 'dim' }, waiting.length ? `Waiting for ${waiting.map(p => p.name).join(', ')}.` : guests.length ? 'Everyone is ready.' : 'Nobody has joined yet.'),
      openHeroes.length ? h('span', { class: 'dim' }, `The host plays: ${openHeroes.map(x => x.name).join(', ')}.`) : h('span', {}),
      h('button', { class: 'btn ' + (waiting.length || !guests.length ? '' : 'primary'), type: 'button', onclick: () => act({ t: 'start' }) }, waiting.length ? 'Start anyway' : 'Start scenario'));
  } else {
    foot.replaceChildren(h('span', { class: 'dim' }, meP.ready ? 'You are ready. The host starts when everyone is.' : 'Ready when you are with your character.'),
      h('button', { class: 'btn ' + (meP.ready ? '' : 'primary'), type: 'button', onclick: () => act({ t: 'ready', on: !meP.ready }) }, meP.ready ? 'Not ready' : 'Ready'));
  }
}

// ------------------------------------------------------------------ table
let tableBits: { dock: HTMLElement; strip: HTMLElement; bar: HTMLElement } | undefined;
function tableScreen(): HTMLElement {
  const stage = h('div', { class: 'stage' });
  const strip = h('div', { class: 'b-strip panel' });
  const bar = h('div', { class: 'b-tbar panel' });
  const dock = h('div', { class: 'b-dock panel' });
  tableBits = { dock, strip, bar };
  const root = h('div', { class: 'b-table' }, stage, bar, strip, dock);
  queueMicrotask(() => { table = mountTable(stage); render(); });
  return root;
}
function fillTable(s: Snapshot) {
  const { dock, strip, bar } = tableBits!; const isHost = session.me.role === 'host';
  bar.replaceChildren(h('b', { class: 'tbtitle' }, SCENARIOS.find(x => x.id === s.scenario)?.name ?? ''), h('span', { class: 'dim' }, `Round ${s.round}`),
    isHost ? h('span', { class: 'b-sk' }, h('span', { class: 'dim' }, 'sketch controls'),
      h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'finish', result: 'won' }) }, 'Win scenario'),
      h('button', { class: 'btn tiny', type: 'button', onclick: () => act({ t: 'finish', result: 'lost' }) }, 'Lose scenario')) : '');
  strip.replaceChildren(...s.players.map(p => h('span', { class: 'b-spl' }, h('span', { class: `dot ${p.presence}` }), h('b', {}, p.name), p.presence === 'here' ? null : h('span', { class: `presence ${p.presence}`, 'data-pid': p.id }, presenceText(p)))));
  table?.setStandees(HEROES.map(x => ({ id: x.id, name: x.name, color: x.color, player: playerOf(s, s.assign[x.id])?.name ?? null, away: playerOf(s, s.assign[x.id])?.presence !== 'here' && !!s.assign[x.id] })));
  const head = dock.querySelector<HTMLElement>('.b-dockhead') ?? dock.appendChild(h('button', { class: 'b-dockhead', type: 'button', onclick: () => { chatOpen = !chatOpen; unread = 0; render(); } }));
  head.setAttribute('aria-expanded', String(chatOpen));
  head.replaceChildren(`Chat ${chatOpen ? '▾' : '▸'}`, !chatOpen && unread ? h('span', { class: 'tag host' }, String(unread)) : '');
  dock.className = 'b-dock panel' + (chatOpen ? '' : ' closed');
  if (chat.root.parentElement !== dock) dock.append(chat.root);
  chat.root.hidden = !chatOpen;
}

// ------------------------------------------------------------------ render
function render() {
  const me = session.me; const s = me.snap; trackSnapshot(s);
  syncProblem(session, '');
  const want = !s ? (session.guest && (session.guest.conn === 'connecting' || session.guest.conn === 'refused') && session.invite !== 'ok' && !s ? 'wait' : 'start') : s.phase === 'table' ? 'table' : 'lobby';
  const key = s ? want : (me.conn === 'connecting' ? 'wait' : want);
  if (key !== screen) {
    table?.dispose(); table = undefined; screen = key;
    app.replaceChildren(key === 'start' ? startScreen() : key === 'wait' ? h('div', { class: 'b-start' }, h('p', { class: 'dim' }, 'Connecting…')) : key === 'table' ? tableScreen() : lobbyScreen());
  }
  if (!s) return;
  const added = s.chat.length - lastChat; if (!chatOpen && screen === 'table' && added > 0) unread += added; lastChat = s.chat.length;
  chat.render(s, me.id);
  if (screen === 'lobby') fillLobby(s); else fillTable(s);
  const c = document.querySelector<HTMLElement>('.b-conn') ?? (screen === 'table' ? document.body : null);
  const lost = me.role === 'guest' && me.conn === 'lost';
  document.querySelector('.b-lostbar')?.remove();
  if (lost) document.body.append(h('div', { class: 'b-lostbar banner' }, 'Connection to the host lost ', h('b', { 'data-lost': String(me.lostAt) }, String(Math.round((Date.now() - (me.lostAt ?? Date.now())) / 1000))), ' s ago. Reconnecting by itself…'));
  void c; void modal; void heroName; void heroOf;
}
session.subscribe(render); render();
