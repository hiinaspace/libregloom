// The page's end of the relay when a connection dies without a word (a laptop that slept, a switch of networks): the socket still
// says it is open and nothing comes through. Real relay rules (relay/routing.ts), fake sockets and a fake clock.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { join, leave, message, type Sock } from '../../relay/routing.ts';
import { relayLinks } from '../../src/relay-link.ts';

/** The relay's own view of its sockets: a dead one stays in the list, as it does on the real relay until its side notices. */
let live: Fake[] = [];
let made: Fake[] = [];
class Fake {
  static OPEN = 1;
  readyState = 0; bufferedAmount = 0; dead = false; silent = false;
  onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: (e: { code: number }) => void; onerror?: () => void;
  sock: Sock;
  constructor(url: string) {
    const q = new URL(url).searchParams;
    this.sock = { ref: this, role: q.get('role') as Sock['role'], peer: q.get('peer')!, host: q.get('host')!, send: f => this.deliver(f), close: code => { live = live.filter(s => s !== this); if (!this.dead) this.end(code); } };
    made.push(this);
    queueMicrotask(() => { this.readyState = 1; const others = live.map(s => s.sock); live.push(this); this.onopen?.(); join(others, this.sock); });
  }
  private deliver(data: string) { if (!this.dead) this.onmessage?.({ data }); }
  private end(code: number) { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code }); }
  send(data: string) {
    if (this.dead) return;
    if (data === 'ping') { if (!this.silent) this.deliver('pong'); return; }
    message(live.map(s => s.sock), this.sock, data);
  }
  close() { if (this.dead) return; live = live.filter(s => s !== this); leave(live.map(s => s.sock), this.sock); this.end(1000); }
}
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(done => setImmediate(done)); };
const pass = async (seconds: number) => { for (let s = 0; s < seconds; s++) { mock.timers.tick(1000); await flush(); } };

beforeEach(() => {
  live = []; made = [];
  // The real digest finishes on another thread, whenever that gets a turn: here it is done at once, so the fake clock is the only clock.
  mock.method(crypto.subtle, 'digest', async (_: string, data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest()).buffer);
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  Object.assign(globalThis, { WebSocket: Fake, localStorage: { getItem: () => null, setItem: () => {} } });
});
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

/** A host and a guest that have met, each keeping what it hears. */
async function room() {
  const heard = { host: [] as unknown[], guest: [] as unknown[] }; let identity = '';
  let toGuest: { send(p: unknown): void } | undefined, toHost: { send(p: unknown): void } | undefined;
  const common = { room: 'room', password: 'pw', onError() {} };
  const stops = [relayLinks('ws://relay', { ...common, onHostIdentity: (id: string) => { identity = id; } }, link => { toGuest = link; return { receive: p => { heard.host.push(p); }, closed() {} }; })];
  await flush(); await pass(1);
  stops.push(relayLinks('ws://relay', { ...common, hostId: identity }, link => { toHost = link; return { receive: p => { heard.guest.push(p); }, closed() {} }; }));
  await flush(); await pass(1);
  const talk = async (word: string) => { toHost!.send(`${word}?`); toGuest!.send(`${word}!`); await flush(); return heard.host.includes(`${word}?`) && heard.guest.includes(`${word}!`); };
  return { talk, stop: () => stops.forEach(s => s()), of: (role: string) => made.filter(s => s.sock.role === role) };
}

for (const role of ['guest', 'host']) test(`a ${role} whose connection died without a word is back within a minute`, async () => {
  const r = await room();
  assert.ok(await r.talk('hello'));
  r.of(role)[0].dead = true;
  assert.equal(await r.talk('lost'), false);
  await pass(60);
  assert.ok(await r.talk('back'), 'both hear each other again');
  assert.equal(r.of(role).length, 2, 'it connected again once');
  r.stop();
});

test('a quiet table keeps its connections', async () => {
  const r = await room();
  await pass(600);
  assert.equal(made.length, 2);
  assert.ok(await r.talk('still here'));
  r.stop();
});

test('answers held up behind a large upload do not end the connection while the upload moves', async () => {
  const r = await room(); const host = r.of('host')[0];
  host.silent = true; host.bufferedAmount = 9_000_000;
  for (let i = 0; i < 80; i++) { host.bufferedAmount -= 100_000; await pass(1); }
  assert.equal(r.of('host').length, 1);
  host.silent = false; host.bufferedAmount = 0;
  await pass(60);
  assert.equal(r.of('host').length, 1);
  r.stop();
});
