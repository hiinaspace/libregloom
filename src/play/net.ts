// A room of players for a played scenario, over the same transports as the Salt Vault table (src/link.ts locally,
// src/remote-link.ts online). The host owns the journal in localStorage and sends each player a view filtered for them;
// guests keep no state of their own. Generic over the game.
//
// Nobody sits in a chair. Everyone who opens the room link is a player: an id the host hands out (the host is 0), a name
// they give, and nothing else. What a player controls is the game's business (a character has at most one controlling player,
// a player may control several; src/play/rules.ts and src/camp/state.ts), so a player with no characters is simply
// watching, and nothing about them blocks a ready check. The transport only knows who is connected, who is away, and that a
// dropped player's id, name and identity stay theirs until the host removes them.
//
// A session may also carry a camp (src/camp): the party, who plays whom, ready marks and the next scenario, which outlive any
// one table. Camp commands, names, presence and chat ride the same links; the table journal is untouched.
// A snapshot says which phase the session is in, and one without a phase is a table, as every snapshot was before camp.
//
// Links: one room link for everyone (it makes a new player and hands back that player's own link, which a reload or another
// device uses to come back as the same player), optional per-player links the host mints, and the seat links of older
// versions, which keep working: seat N is player N.
// TODO: move src/multiplayer.ts onto this once the zoo branch has landed.
import { keepSession, type Keeping } from '../autosave';
import { saveGame } from '../save';
import { localLinks, type Connect, type Link } from '../link';
import { remoteLinks } from '../remote-link';
import { isAssetPacket, type AssetPacket } from '../assets/transfer';

/** The wire the tables run over. The state bench swaps in a fake one (src/bench/fake-net.ts) behind the same functions. */
export const transport = { local: localLinks, remote: remoteLinks };
export function useTransport(replacement: Partial<typeof transport>) { Object.assign(transport, replacement); }

export interface Game<A, S, V> {
  /** Unused since players replaced seats; callers that still pass it are ignored. */
  seats?: number;
  apply(history: readonly S[], command: { id: string; revision: number; seat: number; action: A }): S;
  view(history: readonly S[], seat: number): V;
  /** Why a live command from this player is refused before it reaches `apply` (a player with no character is only watching). Replays do not ask, so saved tables always load. */
  allows?(history: readonly S[], command: { seat: number; action: A }): string | null;
}
type Command<A> = { id: string; revision: number; seat: number; action: A };
export interface StoredJournal<A> { seed: number; commands: Command<A>[] }
/** A table the host runs: the game, its history and the journal behind it. */
export interface TableParts<A, S, V> { game: Game<A, S, V>; history: S[]; journal: StoredJournal<A> }

/** Liveness: the host pings each player, the player answers; either side marks the other away after `lostMs` of silence. */
export const heartbeat = { pingMs: 2000, lostMs: 6500, /** How often a guest that lost the host tries to reach it again. */ retryMs: 4000 };
/** What a guest says while the host is out of reach (the page adds how long, and the retries). */
export const LOST = 'Lost the host — reconnecting…';

/** Where a session is: in camp, or at a table. A snapshot without a phase is a table. */
export type Phase = 'camp' | 'table';
/**
 * A person in the room. `seat` is the player id (0 is the host; older code called it a seat). `away` is true while the player is
 * not connected or has gone silent; their characters stay theirs. `invited` marks a player the host made a link for who has not come yet.
 */
export interface PlayerInfo { seat: number; name: string; host: boolean; connected: boolean; away: boolean; silentMs: number; invited?: boolean }
/** A line of chat. `seat` is null for a line from the session itself ("Vessa joined"). Chat is not in any journal. */
export interface ChatLine { n: number; at: number; seat: number | null; name: string; text: string }
/** What a player knows of the room besides the table. */
export interface SessionInfo<C> { phase: Phase; camp: C | null; players: PlayerInfo[]; you: number; error?: string }

/** The camp's side of the protocol, supplied by src/camp: its state lives there, the session carries it. */
export interface CampHooks<C> {
  /** The camp as one player sees it. */
  view(seat: number): C;
  /** Applies a camp command; throws a message for the player when it is refused. May be async (starting a table loads content). */
  apply(seat: number, action: unknown): void | Promise<void>;
  /** A player gave their name (on every join, and when they change it). */
  joined(seat: number, name: string): void;
  /** Names the camp already knows, by player id, so a restarted host recognises its players. */
  names(): Record<number, string>;
  /** The host removed a player: their characters go back to the bench. */
  removed?(seat: number): void;
}

/** A ping on the board: who, and which hex. Never part of a journal. */
export interface PingNote { from: string; hex: { q: number; r: number } }
/**
 * Signals that ride the session beside the table but are not in any journal: the host's pending GM batch and pings on the board.
 * The page installs the handlers and calls the senders; the session of this page (host or guest) fills in the senders.
 */
export const signals: {
  /** On a guest: the host's pending batch arrived with a snapshot (null when there is none). */
  pending?(batch: unknown): void;
  /** A ping from someone else. */
  ping?(note: PingNote): void;
  /** On the host: why a player's command is refused right now, or null. Runs before the rules see it. */
  gate?(seat: number, action: unknown): string | null;
  /** On the host: what each player is told about the pending batch (null: nothing pending). Sends it to everyone at once. */
  setPending?(compute: ((seat: number) => unknown) | null): void;
  /** Pings a hex: from the host to everyone, or from a guest through the host. False when there is no session to ping through. */
  sendPing?(hex: { q: number; r: number }): boolean;
} = {};
/** The least time between two pings from one person. */
export const PING_GAP_MS = 350;
const pingHex = (raw: unknown) => {
  const hex = raw as { q?: unknown; r?: unknown } | null;
  return hex && Number.isInteger(hex.q) && Number.isInteger(hex.r) && Math.abs(hex.q as number) < 200 && Math.abs(hex.r as number) < 200 ? { q: hex.q as number, r: hex.r as number } : null;
};

type GuestPacket<A> =
  | { type: 'join'; token: string; instance: string; name?: string }
  | { type: 'pong' }
  /** The player changed their name. */
  | { type: 'name'; name: string }
  | { type: 'command'; id: string; revision: number; action: A; scope?: 'camp' }
  | { type: 'chat'; text: string }
  /** A player's mark ("something is wrong here", src/feedback): kept by the host, never part of a journal. */
  | { type: 'mark'; mark: unknown }
  /** A replay (src/play/replay.ts) asks for the table as it was at two revisions; the host answers with those views for this player. */
  | { type: 'replay'; id: string; from: number; to: number }
  /** A ping on the board (a hex); the host passes it on with the sender's name. */
  | { type: 'point'; hex: { q: number; r: number } }
  | AssetPacket;
type HostPacket<V, C> =
  | { type: 'snapshot'; view: V | null; seat: number; ack?: string; error?: string; phase?: Phase; camp?: C; players?: PlayerInfo[]; /** The host's pending GM batch for this player (see src/play/gm-stage.ts). */ pending?: unknown }
  /** Someone pinged a hex. */
  | { type: 'pointed'; from: string; hex: { q: number; r: number } }
  /** Who this player is (their id), and the link that returns to them: a reload or another device opens it to be the same player. */
  | { type: 'welcome'; seat: number; invite?: string }
  | { type: 'chat'; lines: ChatLine[]; replace?: boolean }
  | { type: 'mark-ack'; id: string }
  | { type: 'replay'; id: string; before: V | null; after: V | null }
  | { type: 'superseded' } | { type: 'refused' } | { type: 'ping' }
  | AssetPacket;
/** The most a mark may weigh on the wire (JSON characters): a screenshot at most, never a journal. */
export const MAX_MARK_CHARS = 150_000;
/** `ended` marks a message that ends the flow (a refused invitation, a player taken over): the page shows it as a dialog, not a passing notice. */
export type Render<V> = (view: V | null, message?: string, ended?: boolean) => void;

/** How many seat links an older table code carries; they still open, as players 1 to 3. */
const LEGACY_SEATS = 3;
const MAX_CHAT = 200;
export const playKey = (room: string) => `libregloom-play:${room}`;
/** Who the host has met in this room: identity to player id, and the identities it removed. Kept in the host's browser. */
export const rosterKey = (room: string) => `libregloom-roster:${room}`;
const cleanName = (name: unknown) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 24) : '');
const hex32 = () => crypto.randomUUID().replace(/-/g, '');

/** room.secret1.secret2.secret3[.password].watch — the three secrets after the room are the old seat links; the last part is the room link. */
export function tableCode(online = false) {
  const secrets = Array.from({ length: LEGACY_SEATS + 1 + (online ? 1 : 0) }, () => crypto.randomUUID());
  return [...secrets, `w${hex32()}`].join('.');
}
export const roomOf = (code: string) => code.split('.')[0];
const WATCH = /^w[\da-f]{32}$/;
const IDENTITY = /^[\da-f]{32}$/;
/** The parts of a table code. Codes made before the room link have no `watch`. */
export function codeParts(code: string) {
  const parts = code.split('.');
  const watch = parts.length > LEGACY_SEATS + 1 && WATCH.test(parts[parts.length - 1]) ? parts[parts.length - 1] : undefined;
  return { room: parts[0], password: parts[LEGACY_SEATS + 1] && !WATCH.test(parts[LEGACY_SEATS + 1]) ? parts[LEGACY_SEATS + 1] : undefined, watch };
}
/** Whether a table code is for the online relay (it carries a password). */
export const isOnline = (code: string) => codeParts(code).password !== undefined;

/** An older seat link (still honoured: it opens as that player). */
export function seatInvite(code: string, seat: number, hostIdentity?: string) {
  const parts = code.split('.');
  const token = `${parts[0]}.${seat}.${parts[seat]}`;
  const { password } = codeParts(code);
  return password && hostIdentity ? `${token}.${password}.${hostIdentity}` : token;
}
/** The one link for everyone: opening it makes a new player (null for a code made before the room link; the old seat links still work there). */
export function roomInvite(code: string, hostIdentity?: string) {
  const { room, watch, password } = codeParts(code);
  if (!watch) return null;
  const token = `${room}.w.${watch}`;
  return password && hostIdentity ? `${token}.${password}.${hostIdentity}` : token;
}
/** The watch link of the version that had spectators is the room link now. */
export const spectatorInvite = roomInvite;
/** A link for one player: opening it, on any device, is that player (their characters, their name). */
export function playerInvite(code: string, identity: string, hostIdentity?: string) {
  const { room, password } = codeParts(code);
  const token = `${room}.p.${identity}`;
  return password && hostIdentity ? `${token}.${password}.${hostIdentity}` : token;
}

export interface HostOptions<A, S, V, C> {
  /** The table to run; absent while the session is in camp. */
  table?: TableParts<A, S, V>;
  camp?: CampHooks<C>;
  /** The host's table view (and a message), as `render` always was. Not called in camp, where there is no table. */
  render: Render<V>;
  /** The host's own session info (phase, camp, players), after every change. */
  onInfo?: (info: SessionInfo<C>) => void;
  /** New chat lines for the host's own screen; `replace` carries the whole log. */
  onChat?: (lines: ChatLine[], replace: boolean) => void;
  hostName?: string;
  /** Chat kept for the session (the camp keeps it in this browser). */
  chatStore?: { load(): ChatLine[]; save(lines: ChatLine[]): void };
  onHostIdentity?: (identity: string) => void;
  onPresence?: (away: number[]) => void;
  /** Whether a player still holds characters: such a player stays in the list while away, and their id is never handed to anyone else. */
  holds?: (seat: number) => boolean;
  /** A player sent a mark; the host keeps it (and answers with an acknowledgement). */
  onMark?: (seat: number, mark: unknown) => void;
  /** The host removed a player (after the camp was told): the page lets go of what they held at the table. */
  onRemoved?: (seat: number) => void;
  /** Game files asked for over the link (src/assets/transfer.ts): called with the request and a way to answer it. */
  onAsset?: (packet: AssetPacket, reply: (packet: AssetPacket) => void) => void;
}

/** A person the host knows. They stay known (id, name, identity) while they are away. */
interface Member { id: number; identity: string; name: string; link: Link | null; instance: string | null; heard: number; seen: number; away: boolean; invited: boolean }

export function hostSession<A, S, V, C = never>(code: string, options: HostOptions<A, S, V, C>) {
  const { room, password } = codeParts(code);
  const key = playKey(room);
  const { camp, render } = options;
  let table = options.table;
  const members = new Map<number, Member>();
  /** identity to player id; `seat:N` is the identity of an older seat link. */
  const identities = new Map<string, number>();
  const banned = new Set<string>();
  /** A tab that opened the room link, by its instance id, so the link's repeated knocks make one player. */
  const byInstance = new Map<string, string>();
  const retired = new Set<string>();
  const announced = new Set<number>();
  const campSeen = new Set<string>();
  let identity = '';
  const chat: ChatLine[] = options.chatStore?.load() ?? [];
  let chatN = chat.reduce((n, l) => Math.max(n, l.n), 0);
  let hostName = options.hostName ?? 'Host';
  /** What each player is told about the host's pending GM batch (see `signals.setPending`), and when each person last pinged. */
  let pendingFor: ((seat: number) => unknown) | null = null;
  const lastPing = new Map<string, number>();
  let stop = () => {};
  let release = () => {};
  let stopKeeping = () => {};
  /** What the browser's second copy says about this room (src/autosave.ts). */
  const keeping = (): Keeping => {
    const s = table?.history.at(-1) as { title?: string; round?: number } | undefined;
    const journal = table?.journal as { seed?: number; commands: unknown[] } | undefined;
    return {
      title: s?.title ?? 'Camp', players: [hostName, ...[...members.values()].filter(m => m.id !== 0).map(m => m.name)], atTable: Boolean(table), ...(s?.round ? { round: s.round } : {}),
      ...(journal ? { game: { seed: journal.seed ?? 0, title: s?.title ?? 'A table', revision: journal.commands.length, journal } } : {}),
    };
  };
  let ready = false;
  let closed = false;
  const phase = (): Phase => (table ? 'table' : 'camp');
  const holds = (id: number) => Boolean(options.holds?.(id));

  // ---- who the host has met -----------------------------------------------------------------------------------------
  function loadRoster() {
    try {
      const raw = JSON.parse(localStorage.getItem(rosterKey(room)) ?? 'null') as { identities?: Record<string, number>; names?: Record<string, string>; banned?: string[] } | null;
      for (const [id, pid] of Object.entries(raw?.identities ?? {})) {
        if (!Number.isInteger(pid) || pid < 1) continue;
        identities.set(id, pid);
        members.set(pid, { id: pid, identity: id, name: raw?.names?.[String(pid)] ?? '', link: null, instance: null, heard: 0, seen: 0, away: false, invited: false });
      }
      for (const id of raw?.banned ?? []) banned.add(id);
    } catch { /* an unreadable roster starts over: players come back by their links */ }
  }
  function saveRoster() {
    const names: Record<string, string> = {};
    for (const m of members.values()) if (m.name) names[String(m.id)] = m.name;
    saveGame(rosterKey(room), { identities: Object.fromEntries(identities), names, banned: [...banned] });
  }
  loadRoster();
  const nameOf = (id: number) => (id === 0 ? hostName : camp?.names()[id] ?? members.get(id)?.name ?? '') || `Player ${id + 1}`;
  /** The smallest id nobody has, has held, or has been named under. */
  function allocate() {
    const named = camp?.names() ?? {};
    for (let n = 1; ; n++) if (!members.has(n) && !(n in named)) return n;
  }
  function register(identityId: string, id: number, invited = false) {
    identities.set(identityId, id);
    const member: Member = members.get(id) ?? { id, identity: identityId, name: camp?.names()[id] ?? '', link: null, instance: null, heard: 0, seen: 0, away: false, invited };
    member.identity = identityId;
    members.set(id, member);
    saveRoster();
    return member;
  }

  const listed = (m: Member) => m.link !== null || m.invited || holds(m.id);
  function players(): PlayerInfo[] {
    const now = Date.now();
    const out: PlayerInfo[] = [{ seat: 0, name: hostName, host: true, connected: true, away: false, silentMs: 0 }];
    for (const m of [...members.values()].sort((a, b) => a.id - b.id)) {
      if (!listed(m)) continue;
      const connected = m.link !== null;
      out.push({ seat: m.id, name: nameOf(m.id), host: false, connected, away: !connected || m.away, silentMs: m.seen ? Math.max(0, now - m.seen) : 0, ...(m.invited && !connected ? { invited: true } : {}) });
    }
    return out;
  }
  const connectedMembers = () => [...members.values()].filter(m => m.link);
  function infoFor(seat: number, error?: string): SessionInfo<C> {
    return { phase: phase(), camp: camp ? camp.view(seat) : null, players: players(), you: seat, ...(error ? { error } : {}) };
  }
  const pendingOf = (seat: number) => (table && pendingFor ? pendingFor(seat) ?? undefined : undefined);
  const publish = (seat: number, ack?: string, error?: string) => {
    const view = table ? table.game.view(table.history, seat) : null;
    if (seat === 0) {
      if (table) render(view, error);
      options.onInfo?.(infoFor(0, error));
    } else {
      const packet: HostPacket<V, C> = { type: 'snapshot', view, seat, ack, error, phase: phase(), players: players(), pending: pendingOf(seat) };
      if (camp) packet.camp = camp.view(seat);
      members.get(seat)?.link?.send(packet);
    }
  };
  const publishAll = (ackSeat?: number, ack?: string) => {
    publish(0, 0 === ackSeat ? ack : undefined);
    for (const m of connectedMembers()) publish(m.id, m.id === ackSeat ? ack : undefined);
  };

  // ---- chat: outside every journal, kept for the session ------------------------------------------------------------
  const saveChat = () => options.chatStore?.save(chat.slice(-MAX_CHAT));
  function say(text: string, seat: number | null = null, name = '') {
    const line: ChatLine = { n: ++chatN, at: Date.now(), seat, name, text };
    chat.push(line);
    if (chat.length > MAX_CHAT) chat.splice(0, chat.length - MAX_CHAT);
    saveChat();
    options.onChat?.([line], false);
    for (const m of connectedMembers()) m.link!.send({ type: 'chat', lines: [line] } satisfies HostPacket<V, C>);
  }

  /** The table as it was at two earlier revisions, as this player sees it, for a replay on their own screen. Nothing is changed. */
  function answerReplay(link: Link, seat: number, input: { id?: unknown; from?: unknown; to?: unknown }) {
    const id = typeof input.id === 'string' && input.id.length <= 64 ? input.id : '';
    if (!id) return;
    const { from, to } = input;
    const last = table ? table.history.length - 1 : -1;
    const ok = typeof from === 'number' && typeof to === 'number' && Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from < to && to <= last;
    link.send({ type: 'replay', id, before: ok ? table!.game.view(table!.history.slice(0, (from as number) + 1), seat) : null,
      after: ok ? table!.game.view(table!.history.slice(0, (to as number) + 1), seat) : null } satisfies HostPacket<V, C>);
  }
  /** A ping from player `seat`: rate-limited, then told to everyone else. */
  function point(seat: number, raw: unknown) {
    const hex = pingHex(raw);
    const now = Date.now();
    const who = `p${seat}`;
    if (!hex || now - (lastPing.get(who) ?? 0) < PING_GAP_MS) return;
    lastPing.set(who, now);
    const from = nameOf(seat);
    const packet: HostPacket<V, C> = { type: 'pointed', from, hex };
    for (const m of connectedMembers()) if (m.id !== seat) m.link!.send(packet);
    if (seat !== 0) signals.ping?.({ from, hex });
  }

  let lastError = '';
  function accept(command: Command<A>): boolean {
    if (!table) { publish(command.seat, command.id, 'The party is in camp; there is no table yet.'); return false; }
    if (table.journal.commands.some(e => e.seat === command.seat && e.id === command.id)) { publish(command.seat, command.id); return true; }
    try {
      if (typeof command.id !== 'string' || !Number.isSafeInteger(command.revision)) throw Error('Invalid command.');
      const refused = signals.gate?.(command.seat, command.action) ?? table.game.allows?.(table.history, command);
      if (refused) throw Error(refused);
      const next = table.game.apply(table.history, command);
      const updated = { ...table.journal, commands: [...table.journal.commands, command] };
      saveGame(key, updated);
      table.journal = updated;
      table.history.push(next);
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Command failed.';
      publish(command.seat, command.id, lastError);
      return false;
    }
    publishAll(command.seat, command.id);
    return true;
  }
  /** A camp command. Camp commands do not carry a revision: each says what it wants, and the camp decides whether it still applies. */
  async function acceptCamp(seat: number, id: string, action: unknown): Promise<boolean> {
    if (!camp) return false;
    if (typeof id !== 'string' || campSeen.has(`${seat}:${id}`)) { publish(seat, id); return true; }
    try {
      await camp.apply(seat, action);
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'That did not work.';
      publish(seat, id, lastError);
      return false;
    }
    campSeen.add(`${seat}:${id}`);
    if (campSeen.size > 500) campSeen.delete(campSeen.values().next().value!);
    publishAll(seat, id);
    return true;
  }
  function supersede(link: Link) {
    link.send({ type: 'superseded' } satisfies HostPacket<V, C>);
    setTimeout(() => link.close(), 1000);
  }
  const awayIds = () => [...members.values()].filter(m => m.link && m.away).map(m => m.id);
  const setName = (m: Member, raw: unknown) => {
    const name = cleanName(raw);
    if (!name || nameOf(m.id) === name && m.name === name) return false;
    const before = m.name || nameOf(m.id);
    m.name = name;
    if (camp && camp.names()[m.id] !== name) camp.joined(m.id, name);
    saveRoster();
    if (before !== name && announced.has(m.id)) say(`${before} is now ${name}.`);
    return true;
  };

  /** Who a join is for: the older seat links, the room link (a new player, or the one this tab already made) or a player's own link. Null: refuse. */
  function resolve(input: Extract<GuestPacket<A>, { type: 'join' }>): { identity: string; id: number; welcome: boolean } | null {
    for (let n = 1; n <= LEGACY_SEATS; n++) if (input.token === seatInvite(code, n)) {
      // Seat N is player N, unless someone who came by the room link already has that number.
      const taken = members.get(n);
      return taken && taken.identity !== `seat:${n}` ? null : { identity: `seat:${n}`, id: n, welcome: false };
    }
    const room = roomInvite(code);
    if (room && input.token === room.split('.').slice(0, 3).join('.')) {
      const known = byInstance.get(input.instance);
      const id = known === undefined ? undefined : identities.get(known);
      if (known !== undefined && id !== undefined) return { identity: known, id, welcome: true };
      return { identity: hex32(), id: allocate(), welcome: true };
    }
    const own = input.token.split('.');
    if (own[1] === 'p' && own.length === 3 && IDENTITY.test(own[2]) && identities.has(own[2])) return { identity: own[2], id: identities.get(own[2])!, welcome: false };
    return null;
  }

  const connect: Connect = link => {
    let me: number | undefined;
    const mine = () => (me !== undefined && members.get(me)?.link === link ? members.get(me)! : undefined);
    return {
      receive(packet) {
        const input = packet as GuestPacket<A>;
        const member = mine();
        if (member) {
          member.heard = Date.now(); member.seen = Date.now();
          if (member.away) { member.away = false; options.onPresence?.(awayIds()); if (camp) say(`${nameOf(member.id)} is back.`); publishAll(); }
          if (input?.type === 'pong') return;
        }
        // Game files: any player who has joined may ask; the answer goes back on the same link.
        if (isAssetPacket(packet)) { if (member) options.onAsset?.(packet, p => link.send(p)); return; }
        if (input?.type === 'join' && me === undefined) {
          if (typeof input.token !== 'string' || typeof input.instance !== 'string') { link.send({ type: 'refused' } satisfies HostPacket<V, C>); setTimeout(() => link.close(), 2500); return; }
          const who = resolve(input);
          if (!who || banned.has(who.identity)) {
            // An invitation from another table, or one the host took back: say so, so the guest stops knocking.
            link.send({ type: 'refused' } satisfies HostPacket<V, C>);
            setTimeout(() => link.close(), 2500);
            return;
          }
          if (retired.has(input.instance)) { supersede(link); return; }
          const person = members.get(who.id)?.identity === who.identity ? members.get(who.id)! : register(who.identity, who.id);
          if (who.welcome) byInstance.set(input.instance, who.identity);
          const previous = person.link;
          const owner = person.instance;
          person.instance = input.instance;
          person.link = link; person.heard = Date.now(); person.seen = Date.now(); person.invited = false;
          me = person.id;
          const wasAway = person.away;
          person.away = false;
          if (wasAway) options.onPresence?.(awayIds());
          if (owner !== null && owner !== input.instance) { retired.add(owner); if (previous) supersede(previous); }
          else previous?.close();
          setName(person, input.name);
          if (who.welcome) link.send({ type: 'welcome', seat: person.id, invite: playerInvite(code, person.identity, identity || undefined) } satisfies HostPacket<V, C>);
          if (camp && !announced.has(person.id)) { announced.add(person.id); say(`${nameOf(person.id)} joined.`); }
          else announced.add(person.id);
          publish(person.id);
          if (camp) link.send({ type: 'chat', lines: chat.slice(-MAX_CHAT), replace: true } satisfies HostPacket<V, C>);
          // The others see the new face.
          for (const other of [0, ...connectedMembers().map(m => m.id)]) if (other !== person.id) publish(other);
        } else if (member) {
          if (input?.type === 'join') publish(member.id);
          if (input?.type === 'name') { if (setName(member, input.name)) publishAll(); }
          if (input?.type === 'replay') answerReplay(link, member.id, input);
          if (input?.type === 'point') point(member.id, input.hex);
          if (input?.type === 'command') {
            if (input.scope === 'camp') void acceptCamp(member.id, input.id, input.action);
            else accept({ id: input.id, revision: input.revision, action: input.action, seat: member.id });
          }
          if (input?.type === 'mark' && input.mark && typeof input.mark === 'object') {
            const id = (input.mark as { id?: unknown }).id;
            let size = Infinity;
            try { size = JSON.stringify(input.mark).length; } catch { /* not JSON */ }
            if (typeof id === 'string' && size <= MAX_MARK_CHARS) { options.onMark?.(member.id, input.mark); link.send({ type: 'mark-ack', id } satisfies HostPacket<V, C>); }
          }
          if (input?.type === 'chat') {
            const text = typeof input.text === 'string' ? input.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
            if (text) say(text, member.id, nameOf(member.id));
          }
        }
      },
      closed() {
        const member = mine();
        if (!member) return;
        const wasAway = member.away;
        member.link = null; member.away = false;
        if (wasAway) options.onPresence?.(awayIds());
        if (!closed) publishAll();
      },
    };
  };
  const beat = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const m of connectedMembers()) {
      m.link!.send({ type: 'ping' } satisfies HostPacket<V, C>);
      if (!m.away && now - m.heard > heartbeat.lostMs) { m.away = true; changed = true; }
      // Someone with nothing to hold who stopped answering has left: they are dropped from the list, and come back by themselves when the link does.
      if (m.away && !holds(m.id) && now - m.heard > heartbeat.lostMs * 3) { const link = m.link!; m.link = null; m.away = false; link.close(); changed = true; }
    }
    if (changed) { options.onPresence?.(awayIds()); publishAll(); }
  }, heartbeat.pingMs);

  void navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (closed) return;
    if (!lock) { render(null, 'This table is already hosted in another tab.', true); return; }
    if (table) saveGame(key, table.journal);
    stopKeeping = keepSession(room, keeping);
    stop = password
      ? transport.remote({ room, password, onHostIdentity: id => { identity = id; options.onHostIdentity?.(id); }, onError: message => publish(0, undefined, message) }, connect)
      : transport.local(room, true, connect);
    ready = true;
    publish(0);
    await new Promise<void>(resolve => { release = resolve; });
  });
  const api = {
    /** The host's own table command; false when the table refused it (see `error`). */
    submit(action: A) { return ready && !!table && accept({ id: crypto.randomUUID(), seat: 0, revision: table.history.length - 1, action }); },
    /** The host's own camp command. Resolves false when the camp refused it (see `error`). */
    async submitCamp(action: unknown) {
      if (!ready) return false;
      const id = crypto.randomUUID();
      const ok = await acceptCamp(0, id, action);
      if (!ok) options.onInfo?.(infoFor(0, lastError));
      return ok;
    },
    error: () => lastError,
    /** The ids of the players connected now (not the host). */
    connected: () => connectedMembers().map(m => m.id),
    /** Players who are connected but have been silent past the heartbeat window. */
    away: awayIds,
    players,
    /** Chat from the host. */
    chat(text: string) { const t = text.replace(/\s+/g, ' ').trim().slice(0, 300); if (t) say(t, 0, hostName); },
    chatLog: () => chat.slice(),
    /** The link for a known player: opening it on any device is that player. Null for the host, and for an online table whose network identity is not known yet. */
    playerLink(id: number) {
      const m = members.get(id);
      if (!m || m.identity.startsWith('seat:')) return null;
      if (password && !identity) return null;
      return playerInvite(code, m.identity, identity || undefined);
    },
    /** Makes a player the host can send a link to before they come (a name is optional: they can give their own). */
    invite(name?: string): { id: number; link: string | null } {
      const id = allocate();
      const member = register(hex32(), id, true);
      const clean = cleanName(name);
      if (clean) setName(member, clean);
      publishAll();
      return { id, link: api.playerLink(id) };
    },
    /** A system line in the chat ("Vessa took the Brute"). */
    note(text: string) { say(text); },
    setHostName(name: string) { hostName = cleanName(name) || hostName; if (ready) publishAll(); },
    /** A table starts (or the session reopens at one): every player gets their view. The caller has saved the journal. */
    startTable(next: TableParts<A, S, V>) { table = next; saveGame(key, next.journal); },
    /** The table is over: the session is back in camp. */
    endTable() { table = undefined; },
    /** Sends every player the current camp, players and table. Call after anything the camp changed behind the session's back. */
    refresh() { if (ready) publishAll(); },
    phase,
    close() { closed = true; clearInterval(beat); stopKeeping(); stop(); release(); },
    /** The host removes a player: their characters have no player, their link no longer works, and they are told to stop. */
    kick(id: number) {
      const m = members.get(id);
      if (!m) return;
      const link = m.link;
      if (m.instance) retired.add(m.instance);
      banned.add(m.identity);
      identities.delete(m.identity);
      members.delete(id);
      for (const [tab, who] of byInstance) if (who === m.identity) byInstance.delete(tab);
      saveRoster();
      camp?.removed?.(id);
      options.onRemoved?.(id);
      say(`${m.name || `Player ${id + 1}`} was removed.`);
      if (link) { link.send({ type: 'superseded' } satisfies HostPacket<V, C>); setTimeout(() => link.close(), 500); }
      publishAll();
    },
  };
  // Signals for this page: the pending batch the players are told about, and the host's own pings.
  signals.setPending = compute => { pendingFor = compute; if (ready) publishAll(); };
  signals.sendPing = hex => { if (!ready) return false; point(0, hex); return true; };
  return api;
}

export function hostTable<A, S, V>(
  code: string, game: Game<A, S, V>, history: S[], journal: StoredJournal<A>,
  render: Render<V>, onHostIdentity?: (identity: string) => void, onPresence?: (away: number[]) => void, extra: Partial<HostOptions<A, S, V, never>> = {},
) {
  return hostSession<A, S, V>(code, { table: { game, history, journal }, render, onHostIdentity, onPresence, ...extra });
}

/** What an invitation is: the room link (`room`), one player's own link (`player`), or an older seat link (`seat`, which also carries its number). */
export function parseInvite(invite: string) {
  const [room, kindText, secret, password, hostId, ...extra] = invite.split('.');
  const uuid = /^[\da-f-]{36}$/i;
  const kind = kindText === 'w' ? 'room' : kindText === 'p' ? 'player' : 'seat';
  const seat = kind === 'seat' ? Number(kindText) : undefined;
  const secretOk = kind === 'room' ? WATCH.test(secret ?? '') : kind === 'player' ? IDENTITY.test(secret ?? '') : uuid.test(secret ?? '');
  if (!uuid.test(room) || !secretOk || (kind === 'seat' && !(Number.isInteger(seat) && seat! >= 1 && seat! <= LEGACY_SEATS)) || extra.length
    || (password !== undefined && (!uuid.test(password) || !hostId || !/^[\w-]+$/.test(hostId)))) {
    throw Error('Invalid invitation.');
  }
  return { room, kind, seat, identity: kind === 'player' ? secret : undefined, token: [room, kindText, secret].join('.'), password, hostId };
}

export interface JoinOptions<V, C> {
  render: Render<V>;
  /** The player's session info after every snapshot; null while the link is down, with what to tell the person. */
  onInfo?: (info: SessionInfo<C> | null, message?: string) => void;
  onChat?: (lines: ChatLine[], replace: boolean) => void;
  /** The name the person gave; sent with every join. */
  name?: string;
  /** The host made this person a player: their id, and the link that returns to them (the page puts it in the address bar so a reload comes back as the same player). */
  onWelcome?: (seat: number, invite?: string) => void;
  /** The host kept a mark this player sent. */
  onMarkAck?: (id: string) => void;
  /** A session that only stands in for a person (the bench's peers) does not take over the page's signals. */
  quiet?: boolean;
  /** Game files from the host (src/assets/transfer.ts). */
  onAsset?: (packet: AssetPacket) => void;
  /** The link to the host came up (the first snapshot, and again after every reconnection) or went away. */
  onLink?: (up: boolean) => void;
}

/** What of a table view says whose moment it is (PlayView has these; no `turn`). */
type Moment = { round?: number; phase?: string; current?: { index: number } | null };

export function joinSession<A, V extends { revision: number }, C = never>(invite: string, options: JoinOptions<V, C>) {
  const { render } = options;
  const parsed = parseInvite(invite);
  const { room, password, hostId } = parsed;
  // The player id is the host's to give: an older seat link knows it, the others learn it from the first snapshot. The token follows the welcome so a reconnection lands on the same player.
  let seat: number | undefined = parsed.seat;
  let token = parsed.token;
  const instance = crypto.randomUUID();
  let name = cleanName(options.name);
  let active: Link | undefined;
  let view: V | null = null;
  /** True from the first snapshot until the link goes. The view is null in camp, where there is no table. */
  let linked = false;
  let pending: GuestPacket<A> | undefined;
  /** A press made while the last one was unanswered, with the table it was made on: sent when the answer comes. */
  let held: { action: A; on: V } | undefined;
  /** Whether it is still the same round, phase and turn: a press held over into another would mean something else. */
  const sameMoment = (a: V, b: V) => {
    const [x, y] = [a as Moment, b as Moment];
    return x.round === y.round && x.phase === y.phase && x.current?.index === y.current?.index;
  };
  const send = (action: A, revision: number) => {
    pending = { type: 'command', id: crypto.randomUUID(), revision, action };
    active?.send(pending);
  };
  /** Camp commands the host has not acknowledged, sent again until it does. */
  const campPending = new Map<string, GuestPacket<A>>();
  let joinRetry: ReturnType<typeof setInterval> | undefined;
  /** Replay requests waiting for the host's answer, by id. */
  const replays = new Map<string, (views: { before: V; after: V } | null) => void>();
  // Nobody answering is not an error the transports report: say so after a while.
  let lastHeard = Date.now();
  let lost = false;
  /** When the host was last heard, from the moment the link went quiet or closed until a table comes back. */
  let lostAt: number | null = null;
  /** Whether a table was ever shown: after that, trouble is "lost the host", not a first connection that never came. */
  let everSeen = false;
  /** The reconnection attempts made since the connection went down, and when the last one went out. */
  let tries = { count: 0, at: 0 };
  /** When the guest noticed the host was gone (the first retry comes a beat after that). */
  let noticed = 0;
  const silence = setTimeout(() => {
    if (linked) return;
    const text = 'No answer from the host yet. If this goes on, check the invitation or ask the host for a new link.';
    render(null, text); options.onInfo?.(null, text);
  }, 8000);
  const joinPacket = (): GuestPacket<A> => ({ type: 'join', token, instance, ...(name ? { name } : {}) });
  const connect: Connect = link => {
    active = link;
    const knock = () => link.send(joinPacket());
    knock();
    clearInterval(joinRetry);
    joinRetry = setInterval(knock, 900);
    return {
      receive(packet) {
        const next = packet as HostPacket<V, C>;
        lastHeard = Date.now();
        if (next?.type === 'ping') {
          link.send({ type: 'pong' } satisfies GuestPacket<A>);
          if (lost) { lost = false; knock(); options.onLink?.(true); }
          return;
        }
        if (next?.type === 'chat') { if (Array.isArray(next.lines)) options.onChat?.(next.lines, Boolean(next.replace)); return; }
        if (next?.type === 'welcome') {
          seat = next.seat;
          if (next.invite) { try { token = parseInvite(next.invite).token; } catch { /* the old token stays */ } }
          options.onWelcome?.(seat, next.invite);
          return;
        }
        if (next?.type === 'replay') { const done = replays.get(next.id); if (done) { replays.delete(next.id); done(next.before && next.after ? { before: next.before, after: next.after } : null); } return; }
        if (isAssetPacket(next)) { options.onAsset?.(next); return; }
        if (next?.type === 'mark-ack') { if (typeof next.id === 'string') options.onMarkAck?.(next.id); return; }
        if (next?.type === 'pointed') { const hex = pingHex(next.hex); if (hex && !options.quiet) signals.ping?.({ from: cleanName(next.from) || 'Someone', hex }); return; }
        if (next?.type === 'superseded') {
          active = undefined; view = null; linked = false; pending = undefined; held = undefined; campPending.clear();
          clearInterval(joinRetry); clearTimeout(silence); stop();
          render(null, 'You are in this room from another tab, so this one has stopped.', true);
          return;
        }
        if (next?.type === 'refused') {
          active = undefined; view = null; linked = false; pending = undefined; held = undefined; campPending.clear();
          clearInterval(joinRetry); clearTimeout(silence); stop();
          render(null, 'This invitation is no longer valid. Ask the host for a new link.', true);
          return;
        }
        if (next?.type !== 'snapshot' || (seat !== undefined && next.seat !== seat)) return;
        seat = next.seat;
        clearInterval(joinRetry); clearTimeout(silence);
        const reconnect = !linked;
        lost = false; lostAt = null; linked = true; everSeen = true; tries = { count: 0, at: 0 };
        view = next.view ?? null;
        if (pending?.type === 'command' && next.ack === pending.id) {
          pending = undefined;
          // A refused press takes the one made after it down with it: that one was made expecting this to happen.
          const then = held; held = undefined;
          if (then && view && !next.error && sameMoment(then.on, view)) send(then.action, view.revision);
        }
        if (next.ack) campPending.delete(next.ack);
        if (reconnect) options.onLink?.(true);
        if (reconnect) { if (pending) link.send(pending); for (const p of campPending.values()) link.send(p); }
        // A snapshot with no phase is a table, as it was before there was a camp.
        const phase: Phase = next.phase ?? 'table';
        options.onInfo?.({ phase, camp: next.camp ?? null, players: next.players ?? [], you: seat, ...(next.error ? { error: next.error } : {}) });
        if (!options.quiet) signals.pending?.(phase === 'table' ? next.pending ?? null : null);
        if (phase === 'table') render(view, next.error);
        else render(null, '');
      },
      closed() {
        if (active !== link) return;
        clearInterval(joinRetry);
        view = null; linked = false; active = undefined; held = undefined;
        options.onLink?.(false);
        lostAt ??= lastHeard; noticed = Date.now();
        render(null, everSeen ? LOST : 'Reconnecting…');
        options.onInfo?.(null, everSeen ? LOST : 'Reconnecting…');
      },
    };
  };
  // The network's own complaints (a relay that is down, a host that turns us away for a moment) are not shown once a table has been:
  // the banner already says the host is lost and the retries say what is being done. Only a refusal from the host's own packet ends the flow.
  const open = () => password && hostId
    ? transport.remote({ room, password, hostId, onError: message => { if (lostAt === null && !everSeen) render(view, message); } }, connect)
    : transport.local(room, false, connect);
  let stop = open();
  if (!options.quiet) signals.sendPing = hex => { if (!linked || !active) return false; active.send({ type: 'point', hex } satisfies GuestPacket<A>); return true; };
  const retry = (reopen: boolean) => {
    tries = { count: tries.count + 1, at: Date.now() };
    if (reopen) { stop(); stop = open(); }
    else active?.send(joinPacket());
    render(view, LOST);
    options.onInfo?.(null, LOST);
  };
  // A command the host has not acknowledged goes out again; the host drops
  // duplicates by id, so a lost packet cannot wedge the player.
  const watch = setInterval(() => {
    if (lostAt !== null && everSeen) {
      // Every few seconds while the host is out of reach: knock again on the open link, or open the connection afresh if it closed.
      if (Date.now() - Math.max(tries.at, noticed) >= heartbeat.retryMs) retry(!active);
      return;
    }
    if (!linked || lost || Date.now() - lastHeard <= heartbeat.lostMs) return;
    lost = true; lostAt = lastHeard; noticed = Date.now();
    options.onLink?.(false);
    render(view, LOST);
    options.onInfo?.(null, LOST);
  }, 1000);
  const resend = setInterval(() => { if (pending) active?.send(pending); for (const p of campPending.values()) active?.send(p); }, 3000);
  return {
    /** This player's id: known from the first snapshot (at once for an older seat link). */
    get seat() { return seat; },
    /** Sends a command, or holds it until the one before is answered. False when neither can be done. */
    submit(action: A) {
      if (!view) return false;
      if (!pending) { send(action, view.revision); return true; }
      // One is held, no more. The same press again is a double click, not a second wish.
      if (held || (pending.type === 'command' && JSON.stringify(pending.action) === JSON.stringify(action))) return false;
      held = { action, on: view };
      return true;
    },
    /** A camp command: sent at once and again until the host acknowledges it. */
    submitCamp(action: unknown) {
      if (!linked) return false;
      const packet: GuestPacket<A> = { type: 'command', id: crypto.randomUUID(), revision: 0, action: action as A, scope: 'camp' };
      campPending.set((packet as { id: string }).id, packet);
      active?.send(packet);
      return true;
    },
    chat(text: string) { if (linked) active?.send({ type: 'chat', text } satisfies GuestPacket<A>); },
    /** The table as it was at revisions `from` and `to`, for a replay on this screen; null when the host does not answer. */
    replay(from: number, to: number): Promise<{ before: V; after: V } | null> {
      if (!linked || !active) return Promise.resolve(null);
      const id = crypto.randomUUID();
      return new Promise(resolve => {
        const timer = setTimeout(() => { replays.delete(id); resolve(null); }, 8000);
        replays.set(id, views => { clearTimeout(timer); resolve(views); });
        active!.send({ type: 'replay', id, from, to } satisfies GuestPacket<A>);
      });
    },
    /** The player gives (or changes) their name; the host tells everyone. */
    rename(next: string) {
      const clean = cleanName(next);
      if (!clean) return false;
      name = clean;
      if (linked) active?.send({ type: 'name', name: clean } satisfies GuestPacket<A>);
      return true;
    },
    /** Sends a game-file request to the host; false while there is no link. */
    sendAsset(packet: AssetPacket) { if (!linked || !active) return false; active.send(packet); return true; },
    /** Sends a mark to the host; false when there is no link now (the page sends it again when there is). */
    mark(mark: { id: string }) { if (!linked || !active) return false; active.send({ type: 'mark', mark } satisfies GuestPacket<A>); return true; },
    linked: () => linked,
    lost: () => lost,
    /** How many times the guest has tried to get the host back since the connection went down, and when it last did (epoch ms). */
    retries: () => (lostAt === null ? null : tries),
    /** Epoch milliseconds when the host was last heard, while the connection is down; null otherwise. */
    lostSince: () => lostAt,
    close() { clearInterval(joinRetry); clearInterval(resend); clearInterval(watch); clearTimeout(silence); stop(); },
  };
}

export function joinTable<A, V extends { revision: number }>(invite: string, render: Render<V>, extra: Partial<JoinOptions<V, never>> = {}) {
  return joinSession<A, V>(invite, { render, ...extra });
}
