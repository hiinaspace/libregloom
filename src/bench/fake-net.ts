// A fake network behind the real transport interface (src/link.ts, src/remote-link.ts): the table's host
// and guest code run unchanged, and the "wire" between them lives in the page. The wire can be switched
// at any moment:
//   normal   messages arrive almost at once
//   slow     every message takes about a second and a half
//   drop     half of the messages are lost
//   refuse   the host closes every link and turns new connections away
//   vanish   messages go nowhere and nobody is told (a peer that fell off the network)
// No DOM beyond timers; the page's overlay and the tests both drive it through `setMode`.
import type { Connect, Link } from '../link';
import type { RemoteOptions } from '../remote-link';
import type { NetMode } from './state';

type Callbacks = ReturnType<Connect>;
interface Side { connected: Connect; options?: RemoteOptions }
interface Pair { host: { link: Link; callbacks: Callbacks }; guest: { link: Link; callbacks: Callbacks }; dead: boolean }

export const SLOW_MS = 1500;
/** The identity the fake host announces on the network, which the seat links carry. */
export const FAKE_HOST_ID = 'benchhost';

export interface FakeNet {
  mode(): NetMode;
  setMode(mode: NetMode): void;
  onMode(listener: (mode: NetMode) => void): () => void;
  /** Counts for the overlay and the tests. */
  stats(): { sent: number; delivered: number; lost: number; connections: number };
  /** The transport functions to hand to `useTransport`. */
  local(room: string, host: boolean, connected: Connect): () => void;
  remote(options: RemoteOptions, connected: Connect): () => void;
  /** Stops every timer and link. */
  close(): void;
}

export function fakeNet(initial: NetMode = 'normal', opts: { random?: () => number; slowMs?: number } = {}): FakeNet {
  const random = opts.random ?? Math.random;
  const slowMs = opts.slowMs ?? SLOW_MS;
  let mode = initial;
  const listeners = new Set<(mode: NetMode) => void>();
  const hosts = new Map<string, Side>();
  const guests = new Map<symbol, { room: string; side: Side; pair?: Pair; stopped: boolean; retry?: ReturnType<typeof setTimeout> }>();
  const pairs = new Set<Pair>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const stats = { sent: 0, delivered: 0, lost: 0, connections: 0 };

  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
  };
  const delay = () => (mode === 'slow' ? slowMs * (0.8 + random() * 0.4) : 1 + random() * 4);

  /** Carries a packet across, as the current mode says. */
  function carry(pair: Pair, to: 'host' | 'guest', packet: unknown) {
    stats.sent++;
    if (pair.dead || mode === 'vanish' || mode === 'refuse' || (mode === 'drop' && random() < 0.5)) { stats.lost++; return; }
    // The packet is copied as a real wire would, so neither side can reach into the other's objects.
    const copy = JSON.parse(JSON.stringify(packet));
    later(() => {
      if (pair.dead || mode === 'vanish' || mode === 'refuse') { stats.lost++; return; }
      stats.delivered++;
      pair[to].callbacks.receive(copy);
    }, delay());
  }

  function kill(pair: Pair, tell: boolean) {
    // (connect is declared below; it is only called from timers)
    if (pair.dead) return;
    pair.dead = true;
    pairs.delete(pair);
    if (tell) { pair.host.callbacks.closed(); pair.guest.callbacks.closed(); }
    // A guest whose link went away knocks again, as discovery does on the real transports.
    for (const [id, g] of guests) if (g.pair === pair && !g.stopped) { g.pair = undefined; later(() => connect(g.room, id), delay()); }
  }

  function connect(room: string, guestId: symbol) {
    const g = guests.get(guestId);
    const host = hosts.get(room);
    if (!g || g.stopped || g.pair) return;
    if (!host || mode === 'refuse' || mode === 'vanish') {
      // Nobody answers (no such table, a host that refuses, or one that has gone): try again shortly, as discovery does.
      if (mode === 'refuse') g.side.options?.onError('The host refused the connection.');
      g.retry = setTimeout(() => connect(room, guestId), 1500);
      return;
    }
    const pair: Pair = { dead: false } as Pair;
    const hostLink: Link = { send: p => carry(pair, 'guest', p), close: () => kill(pair, true) };
    const guestLink: Link = { send: p => carry(pair, 'host', p), close: () => kill(pair, true) };
    pair.host = { link: hostLink, callbacks: host.connected(hostLink) };
    pair.guest = { link: guestLink, callbacks: g.side.connected(guestLink) };
    pairs.add(pair);
    g.pair = pair;
    stats.connections++;
  }

  function register(room: string, isHost: boolean, side: Side) {
    if (isHost) {
      hosts.set(room, side);
      if (side.options) later(() => { if (hosts.get(room) === side) side.options?.onHostIdentity?.(FAKE_HOST_ID); }, mode === 'slow' ? slowMs * 0.8 : 40);
      return () => {
        if (hosts.get(room) === side) hosts.delete(room);
        for (const p of [...pairs]) if (p.host.callbacks && p.host.link) kill(p, true);
      };
    }
    const id = Symbol('guest');
    guests.set(id, { room, side, stopped: false });
    later(() => connect(room, id), delay());
    return () => {
      const g = guests.get(id);
      if (!g) return;
      g.stopped = true;
      clearTimeout(g.retry);
      guests.delete(id);
      if (g.pair) kill(g.pair, false);
    };
  }

  return {
    mode: () => mode,
    setMode(next) {
      if (next === mode) return;
      mode = next;
      // A host that refuses closes what it has: both sides are told, and the guests go back to knocking.
      if (next === 'refuse') for (const p of [...pairs]) kill(p, true);
      for (const l of listeners) l(next);
    },
    onMode(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    stats: () => ({ ...stats }),
    local: (room, host, connected) => register(room, host, { connected }),
    remote: (options, connected) => register(options.room, !options.hostId, { connected, options }),
    close() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const g of guests.values()) { g.stopped = true; clearTimeout(g.retry); }
      for (const p of [...pairs]) kill(p, false);
      guests.clear(); hosts.clear();
    },
  };
}
