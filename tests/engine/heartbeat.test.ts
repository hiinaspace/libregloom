// Seat liveness: the host pings, a seat that hears nothing says the host is lost and recovers when it returns,
// and the host marks a silent seat as away. Transport only: the journal is never touched.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeNet } from '../../src/bench/fake-net';
import { heartbeat, hostTable, joinTable, seatInvite, tableCode, useTransport, transport } from '../../src/play/net';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_k: string, _o: unknown, fn: (l: unknown) => Promise<void>) => fn({}) } } });

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const game = { seats: 2, apply: (h: readonly number[]) => h.length, view: (h: readonly number[]) => ({ revision: h.length - 1 }) };

test('a vanished host is reported by the seat, and the seat recovers when the host returns', async () => {
  const saved = { ...heartbeat }, wire = { ...transport };
  Object.assign(heartbeat, { pingMs: 20, lostMs: 150 });
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const away: number[][] = [];
  const host = hostTable(code, game, [0], { seed: 1, commands: [] }, () => {}, undefined, a => away.push(a));
  const messages: (string | undefined)[] = [];
  const guest = joinTable(seatInvite(code, 1), (view, message) => { if (view) messages.push(message); });
  try {
    await sleep(100);
    assert.deepEqual(host.connected(), [1]);
    assert.equal(guest.lost(), false);
    net.setMode('vanish');
    await sleep(1300); // the guest's watch ticks once a second
    assert.equal(guest.lost(), true);
    assert.ok(messages.includes('Lost the host — reconnecting…'));
    assert.deepEqual(host.away(), [1], 'the host marks the silent seat as away');
    net.setMode('normal');
    await sleep(250);
    assert.equal(guest.lost(), false);
    assert.deepEqual(host.away(), []);
    assert.equal(messages.at(-1), undefined, 'the message clears with the next snapshot');
    assert.ok(away.some(a => a.includes(1)) && away.at(-1)!.length === 0);
  } finally {
    guest.close(); host.close(); net.close(); Object.assign(heartbeat, saved); useTransport(wire);
  }
});

test('a healthy seat is never marked away or lost', async () => {
  const saved = { ...heartbeat }, wire = { ...transport };
  Object.assign(heartbeat, { pingMs: 20, lostMs: 150 });
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const host = hostTable(code, game, [0], { seed: 1, commands: [] }, () => {});
  const guest = joinTable(seatInvite(code, 1), () => {});
  try {
    await sleep(1400);
    assert.equal(guest.lost(), false);
    assert.deepEqual(host.away(), []);
  } finally {
    guest.close(); host.close(); net.close(); Object.assign(heartbeat, saved); useTransport(wire);
  }
});
