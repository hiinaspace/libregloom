// Seats for a played scenario over the same transports as the Salt Vault
// table (src/link.ts locally, src/remote-link.ts online). The host owns the
// journal in localStorage and sends each seat its own filtered view; guests
// keep no state of their own. Same protocol as src/multiplayer.ts, but generic
// over the game and the number of seats.
// TODO: move src/multiplayer.ts onto this once the zoo branch has landed.
import { localLinks, type Connect, type Link } from '../link';
import { remoteLinks } from '../remote-link';

/** The wire the tables run over. The state bench swaps in a fake one (src/bench/fake-net.ts) behind the same functions. */
export const transport = { local: localLinks, remote: remoteLinks };
export function useTransport(replacement: Partial<typeof transport>) { Object.assign(transport, replacement); }

export interface Game<A, S, V> {
  seats: number;
  apply(history: readonly S[], command: { id: string; revision: number; seat: number; action: A }): S;
  view(history: readonly S[], seat: number): V;
}
type Command<A> = { id: string; revision: number; seat: number; action: A };
export interface StoredJournal<A> { seed: number; commands: Command<A>[] }

/** Liveness: the host pings each seat, the seat answers; either side marks the other away after `lostMs` of silence. */
export const heartbeat = { pingMs: 2000, lostMs: 6500 };

type GuestPacket<A> = { type: 'join'; token: string; instance: string } | { type: 'pong' } | { type: 'command'; id: string; revision: number; action: A };
type HostPacket<V> = { type: 'snapshot'; view: V; seat: number; ack?: string; error?: string } | { type: 'superseded' } | { type: 'refused' } | { type: 'ping' };
export type Render<V> = (view: V | null, message?: string) => void;

const MAX_GUESTS = 3;
export const playKey = (room: string) => `libregloom-play:${room}`;

/** room.secret1.secret2.secret3[.password] — one secret per guest seat. */
export function tableCode(online = false) {
  return Array.from({ length: MAX_GUESTS + 1 + (online ? 1 : 0) }, () => crypto.randomUUID()).join('.');
}
export const roomOf = (code: string) => code.split('.')[0];

export function seatInvite(code: string, seat: number, hostIdentity?: string) {
  const parts = code.split('.');
  const token = `${parts[0]}.${seat}.${parts[seat]}`;
  const password = parts[MAX_GUESTS + 1];
  return password && hostIdentity ? `${token}.${password}.${hostIdentity}` : token;
}

export function hostTable<A, S, V>(
  code: string, game: Game<A, S, V>, history: S[], journal: StoredJournal<A>,
  render: Render<V>, onHostIdentity?: (identity: string) => void, onPresence?: (away: number[]) => void,
) {
  const parts = code.split('.');
  const room = parts[0];
  const password = parts[MAX_GUESTS + 1];
  const key = playKey(room);
  const guests = new Map<number, Link>();
  const owners = new Map<number, string>();
  const retired = new Set<string>();
  const heard = new Map<number, number>();
  const away = new Set<number>();
  let stop = () => {};
  let release = () => {};
  let ready = false;
  let closed = false;

  const publish = (seat: number, ack?: string, error?: string) => {
    const view = game.view(history, seat);
    if (seat === 0) render(view, error);
    else guests.get(seat)?.send({ type: 'snapshot', view, seat, ack, error } satisfies HostPacket<V>);
  };
  let lastError = '';
  function accept(command: Command<A>): boolean {
    if (journal.commands.some(e => e.seat === command.seat && e.id === command.id)) { publish(command.seat, command.id); return true; }
    try {
      if (typeof command.id !== 'string' || !Number.isSafeInteger(command.revision)) throw Error('Invalid command.');
      const next = game.apply(history, command);
      const updated = { ...journal, commands: [...journal.commands, command] };
      localStorage.setItem(key, JSON.stringify(updated));
      journal = updated;
      history.push(next);
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Command failed.';
      publish(command.seat, command.id, lastError);
      return false;
    }
    for (let seat = 0; seat < game.seats; seat++) publish(seat, seat === command.seat ? command.id : undefined);
    return true;
  }
  function supersede(link: Link) {
    link.send({ type: 'superseded' } satisfies HostPacket<V>);
    setTimeout(() => link.close(), 1000);
  }
  const connect: Connect = link => {
    let seat: number | undefined;
    return {
      receive(packet) {
        const input = packet as GuestPacket<A>;
        if (seat !== undefined && guests.get(seat) === link) {
          heard.set(seat, Date.now());
          if (away.delete(seat)) onPresence?.([...away]);
          if (input?.type === 'pong') return;
        }
        if (input?.type === 'join' && seat === undefined) {
          for (let candidate = 1; candidate < game.seats; candidate++) {
            if (input.token === seatInvite(code, candidate)) seat = candidate;
          }
          if (seat === undefined || typeof input.instance !== 'string') {
            // An invitation from another table: say so, so the guest stops knocking.
            link.send({ type: 'refused' } satisfies HostPacket<V>);
            setTimeout(() => link.close(), 2500);
            return;
          }
          if (retired.has(input.instance)) { supersede(link); return; }
          const previous = guests.get(seat);
          const owner = owners.get(seat);
          owners.set(seat, input.instance);
          guests.set(seat, link);
          heard.set(seat, Date.now());
          if (away.delete(seat)) onPresence?.([...away]);
          if (owner !== undefined && owner !== input.instance) { retired.add(owner); if (previous) supersede(previous); }
          else previous?.close();
          publish(seat);
        } else if (seat !== undefined && guests.get(seat) === link) {
          if (input?.type === 'join') publish(seat);
          if (input?.type === 'command') accept({ id: input.id, revision: input.revision, action: input.action, seat });
        }
      },
      closed() { if (seat !== undefined && guests.get(seat) === link) { guests.delete(seat); heard.delete(seat); if (away.delete(seat)) onPresence?.([...away]); } },
    };
  };
  const beat = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [seat, link] of guests) {
      link.send({ type: 'ping' } satisfies HostPacket<V>);
      if (!away.has(seat) && now - (heard.get(seat) ?? now) > heartbeat.lostMs) { away.add(seat); changed = true; }
    }
    if (changed) onPresence?.([...away]);
  }, heartbeat.pingMs);

  void navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (closed) return;
    if (!lock) { render(null, 'This table is already hosted in another tab.'); return; }
    localStorage.setItem(key, JSON.stringify(journal));
    stop = password
      ? transport.remote({ room, password, onHostIdentity, onError: message => publish(0, undefined, message) }, connect)
      : transport.local(room, true, connect);
    ready = true;
    publish(0);
    await new Promise<void>(resolve => { release = resolve; });
  });
  return {
    /** The host's own command; false when the table refused it (see `error`). */
    submit(action: A) { return ready && accept({ id: crypto.randomUUID(), seat: 0, revision: history.length - 1, action }); },
    error: () => lastError,
    connected: () => [...guests.keys()],
    /** Seats that are joined but have been silent past the heartbeat window. */
    away: () => [...away],
    close() { closed = true; clearInterval(beat); stop(); release(); },
  };
}

export function parseInvite(invite: string) {
  const [room, seatText, secret, password, hostId, ...extra] = invite.split('.');
  const seat = Number(seatText);
  const uuid = /^[\da-f-]{36}$/i;
  if (!uuid.test(room) || !uuid.test(secret ?? '') || !Number.isInteger(seat) || seat < 1 || seat > MAX_GUESTS || extra.length
    || (password !== undefined && (!uuid.test(password) || !hostId || !/^[\w-]+$/.test(hostId)))) {
    throw Error('Invalid seat invitation.');
  }
  return { room, seat, token: [room, seatText, secret].join('.'), password, hostId };
}

export function joinTable<A, V extends { revision: number }>(invite: string, render: Render<V>) {
  const { room, seat, token, password, hostId } = parseInvite(invite);
  const instance = crypto.randomUUID();
  let active: Link | undefined;
  let view: V | null = null;
  let pending: GuestPacket<A> | undefined;
  let joinRetry: ReturnType<typeof setInterval> | undefined;
  // Nobody answering is not an error the transports report: say so after a while.
  let lastHeard = Date.now();
  let lost = false;
  const silence = setTimeout(() => { if (!view) render(null, 'No answer from the host yet. If this goes on, check the invitation or ask the host for a new link.'); }, 8000);
  const connect: Connect = link => {
    active = link;
    const requestSeat = () => link.send({ type: 'join', token, instance } satisfies GuestPacket<A>);
    requestSeat();
    clearInterval(joinRetry);
    joinRetry = setInterval(requestSeat, 900);
    return {
      receive(packet) {
        const next = packet as HostPacket<V>;
        lastHeard = Date.now();
        if (next?.type === 'ping') {
          link.send({ type: 'pong' } satisfies GuestPacket<A>);
          if (lost) { lost = false; requestSeat(); }
          return;
        }
        if (next?.type === 'superseded') {
          active = undefined; view = null; pending = undefined;
          clearInterval(joinRetry); clearTimeout(silence); stop();
          render(null, 'This seat was opened in another tab.');
          return;
        }
        if (next?.type === 'refused') {
          active = undefined; view = null; pending = undefined;
          clearInterval(joinRetry); clearTimeout(silence); stop();
          render(null, 'This invitation is no longer valid. Ask the host for a new link.');
          return;
        }
        if (next?.type !== 'snapshot' || next.seat !== seat) return;
        clearInterval(joinRetry); clearTimeout(silence);
        const reconnect = view === null;
        lost = false;
        view = next.view;
        if (pending?.type === 'command' && next.ack === pending.id) pending = undefined;
        if (reconnect && pending) link.send(pending);
        render(view, next.error);
      },
      closed() {
        if (active !== link) return;
        clearInterval(joinRetry);
        view = null; active = undefined;
        render(null, 'Reconnecting…');
      },
    };
  };
  const stop = password && hostId
    ? transport.remote({ room, password, hostId, onError: message => render(view, message) }, connect)
    : transport.local(room, false, connect);
  // A command the host has not acknowledged goes out again; the host drops
  // duplicates by id, so a lost packet cannot wedge the seat.
  const watch = setInterval(() => {
    if (!view || lost || Date.now() - lastHeard <= heartbeat.lostMs) return;
    lost = true;
    render(view, 'Lost the host — reconnecting…');
  }, 1000);
  const resend = setInterval(() => { if (pending) active?.send(pending); }, 3000);
  return {
    seat,
    submit(action: A) {
      if (!view || pending) return false;
      pending = { type: 'command', id: crypto.randomUUID(), revision: view.revision, action };
      active?.send(pending);
      return true;
    },
    lost: () => lost,
    close() { clearInterval(joinRetry); clearInterval(resend); clearInterval(watch); clearTimeout(silence); stop(); },
  };
}
