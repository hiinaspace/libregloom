import type { BrowserContext, WebSocketRoute } from '@playwright/test';

interface Event { id: string; kind: number; created_at: number; tags: string[][] }
interface Filter { kinds?: number[]; since?: number; '#x'?: string[] }
/** The relay that introduces the two browsers to each other; the game itself runs over WebRTC between them. */
export function testRelay() {
  const history = new Map<string, Event>(); const sockets = new Map<WebSocketRoute, Map<string, Filter>>();
  const deliver = (socket: WebSocketRoute, id: string, f: Filter, e: Event) => {
    if (f.kinds && !f.kinds.includes(e.kind)) return;
    if (f.since && e.created_at < f.since) return;
    if (f['#x'] && !e.tags.some(([k, v]) => k === 'x' && f['#x']!.includes(v))) return;
    socket.send(JSON.stringify(['EVENT', id, e]));
  };
  return (context: BrowserContext) => context.routeWebSocket('ws://127.0.0.1:4189/', socket => {
    const mine = new Map<string, Filter>(); sockets.set(socket, mine);
    socket.onClose(() => { sockets.delete(socket); });
    socket.onMessage(msg => {
      const [action, arg, filter] = JSON.parse(String(msg));
      if (action === 'REQ') { mine.set(arg, filter); for (const e of history.values()) deliver(socket, arg, filter, e); socket.send(JSON.stringify(['EOSE', arg])); }
      else if (action === 'CLOSE') mine.delete(arg);
      else if (action === 'EVENT') {
        socket.send(JSON.stringify(['OK', arg.id, true, '']));
        if (history.has(arg.id)) return;
        history.set(arg.id, arg);
        for (const [client, filters] of sockets) for (const [id, wanted] of filters) deliver(client, id, wanted, arg);
      }
    });
  });
}
