// Who is in the room and who controls what. Everyone who opens the room link is a player; a character has at most one
// player (who may control several), and a player with none is just watching. The panel serves the camp and the table's
// drawer for everyone: any player can take an uncontrolled character, give one of theirs up or change their name; the
// host can also hand a character to someone else, make a link for one player, and remove people. It draws what the
// session says (src/play/net.ts, the camp or table view) and sends choices through `PeopleIO`; it owns no state.
import { ago } from '../play/clock';
import type { PlayerInfo } from '../play/net';
import { btn, h } from './dom';

/** A character as the panel needs it: who has it (null: nobody, so it waits) and whether it is ready. */
export interface PeopleCharacter { id: string; name: string; holder: number | null; ready?: boolean; /** Not in play (on the bench): it can be taken but gates nothing. */ bench?: boolean }
export interface PeopleInfo { players: PlayerInfo[]; you: number; characters: PeopleCharacter[] }
export interface PeopleIO {
  /** The viewer takes an uncontrolled character (the host may take any). */
  take(character: string): void;
  /** The host hands a character to a player. */
  give(character: string, to: number): void;
  /** The holder gives a character up (the host may take any from its player): nobody controls it afterwards. */
  release(character: string): void;
  /** The viewer's new name. */
  rename(name: string): void;
  /** Host only: the one link for everybody, or null while it is not ready (an online table waits for its network identity). */
  roomLink?(): string | null;
  /** Host only: the table is offline, so its links open in this browser and nowhere else. */
  offline?: boolean;
  /** Host only: a player's own link, a new player's link, and removing a player. */
  playerLink?(player: number): string | null;
  invite?(name?: string): void;
  kick?(player: number): void;
  copy(text: string, what: string): void;
}

const away = (p: PlayerInfo) => {
  if (!p.connected) return h('span', { class: 'tag away', title: 'Not connected. Their characters stay theirs until they come back or you move them.' }, p.invited ? 'invited' : h('span', { data: { since: String(Date.now() - p.silentMs) } }, `away ${ago(p.silentMs)}`));
  return p.away ? h('span', { class: 'tag away', title: 'Not answering. Their characters stay theirs.' }, h('span', { data: { since: String(Date.now() - p.silentMs) } }, `away ${ago(p.silentMs)}`)) : null;
};

export function peoplePanel(info: PeopleInfo, io: PeopleIO): HTMLElement {
  const host = info.you === 0;
  const roomLink = io.roomLink?.() ?? null;
  const copied = (what: string) => (io.offline ? `${what} (it works in this browser only)` : what);
  const nameOf = (id: number) => info.players.find(p => p.seat === id)?.name ?? `Player ${id + 1}`;
  const held = (id: number) => info.characters.filter(c => c.holder === id);
  const free = info.characters.filter(c => c.holder === null);
  const may = (c: PeopleCharacter) => host || c.holder === info.you;

  const nameInput = h('input', { type: 'text', maxLength: 24, value: nameOf(info.you), 'aria-label': 'Your name', 'data-testid': 'your-name' });
  const save = () => { const next = nameInput.value.replace(/\s+/g, ' ').trim(); if (next && next !== nameOf(info.you)) io.rename(next); };
  nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  nameInput.addEventListener('blur', save);

  const giveTo = (c: PeopleCharacter) => {
    const others = info.players.filter(p => p.seat !== c.holder);
    const pick = h('select', { 'aria-label': `Give ${c.name} to`, 'data-testid': `give-to-${c.id}` }, h('option', { value: '' }, 'Give to…'), ...others.map(p => h('option', { value: String(p.seat) }, p.name)));
    pick.addEventListener('change', () => { if (pick.value) io.give(c.id, Number(pick.value)); });
    return pick;
  };
  const chip = (c: PeopleCharacter, holder: PlayerInfo | null) => h('li', { class: `pchip${c.ready ? ' ready' : ''}${c.bench ? ' on-bench' : ''}`, data: { character: c.id } },
    h('span', { class: 'pchip-name' }, c.name), c.ready ? h('span', { class: 'tag good' }, 'ready') : null,
    holder === null
      ? btn(`Play ${c.name}`, () => io.take(c.id), 'btn tiny', { 'data-testid': `take-${c.id}`, title: info.you === 0 ? 'The host plays it.' : 'Take this character.' })
      : may(c) ? btn('Give up', () => io.release(c.id), 'btn tiny', { 'data-testid': `give-up-${c.id}`, title: `${c.name} will wait for someone to take it.` }) : null,
    host && holder !== null ? giveTo(c) : null);

  const row = (p: PlayerInfo) => {
    const mine = held(p.seat);
    const gone = !p.connected && !p.invited;
    return h('li', { class: `person${p.seat === info.you ? ' me' : ''}${gone ? ' is-away' : ''}`, data: { player: String(p.seat) } },
      h('div', { class: 'person-head' },
        h('b', {}, p.name), p.seat === info.you ? h('span', { class: 'tag' }, 'you') : null, p.host ? h('span', { class: 'tag host' }, 'host') : null,
        away(p), mine.length ? null : h('span', { class: 'tag', title: 'A player with no character only watches; nothing waits for them.' }, 'watching'),
        h('span', { class: 'pa-spacer' }),
        host && !p.host ? btn('Their link', () => { const link = io.playerLink?.(p.seat); if (link) io.copy(link, copied(`${p.name}’s link`)); }, 'btn tiny', { 'data-testid': `player-link-${p.seat}`, disabled: !io.playerLink?.(p.seat), title: 'A link that opens as this player on any device.' }) : null,
        host && !p.host && io.kick ? btn('Remove', () => io.kick!(p.seat), 'btn tiny', { 'data-testid': `kick-${p.seat}`, title: `Removes ${p.name}; their characters have no player until someone takes them.` }) : null),
      mine.length ? h('ul', { class: 'pchips' }, ...mine.map(c => chip(c, p))) : null);
  };

  return h('section', { class: 'people', 'aria-label': 'Players', 'data-testid': 'people' },
    h('div', { class: 'people-head' }, h('h3', {}, `Players (${info.players.length})`),
      roomLink ? h('span', { class: 'room-link-box' }, btn('Copy room link', () => io.copy(roomLink, copied('Room link')), 'btn tiny', { 'data-testid': 'room-link', title: io.offline ? 'This table is offline: the link opens in this browser only. For friends elsewhere, start again with Online ticked.' : 'One link for everyone: opening it makes a new player.' }),
        h('a', { class: 'btn tiny', href: roomLink, target: '_blank', rel: 'noopener', 'data-testid': 'room-open', title: 'Open the room link in a new tab' }, 'Open'),
        io.offline ? h('span', { class: 'tag away', 'data-testid': 'offline-link', title: 'This table is offline. For friends on other computers, start again with Online ticked.' }, 'this browser only') : null) : host ? h('span', { class: 'muted' }, 'The room link appears when the table is on the network.') : null,
      host && io.invite ? btn('Make a player link', () => io.invite!(), 'btn tiny', { 'data-testid': 'new-player-link', title: 'For one person: it opens as the same player on any device.' }) : null),
    h('label', { class: 'your-name' }, 'Your name ', nameInput),
    h('ul', { class: 'people-list' }, ...info.players.map(row)),
    free.length ? h('div', { class: 'people-free on-bench' }, h('span', { class: 'muted' }, 'Available to play: '), h('ul', { class: 'pchips' }, ...free.map(c => chip(c, null)))) : null);
}
