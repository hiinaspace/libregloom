// Online transport over the libregloom-relay WebSocket (relay/worker.ts): the host holds one socket for the whole room and
// the relay tags each guest's frames with its peer id; a guest holds one socket whose other end is the host. Frames are
// documented in relay/routing.ts. Selected by remote-link.ts when VITE_RELAY_URL is set.
import type { Connect, Link } from './link';
import type { RemoteOptions } from './remote-link';

/** How often each end asks the relay for a sign of life, and how long it waits for any before it takes the connection for dead. */
const PING_MS = 10_000, SILENT_MS = 20_000;

const randomId = (bytes = 12) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('');

async function roomKey(room: string, password: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`libregloom-relay-v1\n${room}\n${password}`));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

// A host reload keeps its identity, so invitation links stay valid.
function hostIdentity(room: string) {
  const key = `libregloom-relay-host:${room}`;
  try {
    const kept = localStorage.getItem(key);
    if (kept && /^[A-Za-z0-9_-]{6,64}$/.test(kept)) return kept;
    const fresh = randomId();
    localStorage.setItem(key, fresh);
    return fresh;
  } catch { return randomId(); }
}

export function relayLinks(base: string, options: RemoteOptions, connected: Connect) {
  const isHost = !options.hostId;
  const identity = options.hostId ?? hostIdentity(options.room);
  const self = isHost ? identity : randomId();
  const origin = base.replace(/^http/, 'ws').replace(/\/+$/, '');
  let stopped = false;
  let socket: WebSocket | undefined;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  const key = roomKey(options.room, options.password);

  // Host side: one Link per guest peer. Guest side: one Link, the host.
  const peers = new Map<string, ReturnType<Connect>>();
  let hostSide: ReturnType<Connect> | undefined;

  function forget(peer: string) {
    const callbacks = peers.get(peer);
    peers.delete(peer);
    callbacks?.closed();
  }

  function onFrame(data: string) {
    if (data === 'pong') return;
    try {
      if (!isHost) { hostSide?.receive(JSON.parse(data)); return; }
      const [kind, peer, ...rest] = data.split('|');
      if (kind === 'j') {
        forget(peer);
        const ws = socket!;
        const link: Link = {
          send(packet) { if (ws.readyState === WebSocket.OPEN) ws.send(`m|${peer}|${JSON.stringify(packet)}`); },
          close() { if (ws.readyState === WebSocket.OPEN) ws.send(`d|${peer}`); forget(peer); },
        };
        peers.set(peer, connected(link));
      } else if (kind === 'l') forget(peer);
      else if (kind === 'm') peers.get(peer)?.receive(JSON.parse(rest.join('|')));
    } catch { /* Ignore malformed packets. */ }
  }

  async function open() {
    retry = undefined;
    if (stopped) return;
    const url = `${origin}/room/${await key}?role=${isHost ? 'host' : 'guest'}&peer=${self}&host=${identity}`;
    if (stopped) return;
    const ws = socket = new WebSocket(url);
    // A connection can die without a word (a laptop that slept, a switch of networks): the socket says it is open for minutes more.
    // `asked` is when the oldest unanswered ping went out; anything heard, or an upload that is still moving, answers it.
    let asked: number | null = null, queued = 0;
    const down = (code: number) => {
      if (socket !== ws) return;
      socket = undefined;
      clearInterval(beat);
      for (const peer of [...peers.keys()]) forget(peer);
      const callbacks = hostSide;
      hostSide = undefined;
      callbacks?.closed();
      if (stopped) return;
      if (code === 4001) { stopped = true; options.onError('This table was opened in another tab.'); return; }
      options.onError(code === 4004 ? 'Waiting for the host…' : 'Reconnecting to the relay…');
      const delay = code === 4004 ? 1500 : Math.min(500 * 2 ** attempt, 5000);
      attempt++;
      retry = setTimeout(() => void open(), delay);
    };
    ws.onopen = () => {
      if (stopped || socket !== ws) return ws.close();
      attempt = 0;
      beat = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount < queued) asked = null;
        queued = ws.bufferedAmount;
        if (asked !== null && Date.now() - asked >= SILENT_MS) { down(0); ws.close(); return; }
        asked ??= Date.now();
        ws.send('ping');
      }, PING_MS);
      if (!isHost) {
        hostSide = connected({
          send(packet) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(packet)); },
          close() { stopped = true; ws.close(); },
        });
      }
    };
    ws.onmessage = event => { asked = null; if (socket === ws && typeof event.data === 'string') onFrame(event.data); };
    ws.onclose = event => down(event.code);
    ws.onerror = () => {}; // onclose follows
  }

  void open();
  if (isHost) options.onHostIdentity?.(identity);
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(beat);
    const ws = socket;
    socket = undefined;
    for (const peer of [...peers.keys()]) forget(peer);
    hostSide?.closed();
    hostSide = undefined;
    ws?.close();
  };
}
