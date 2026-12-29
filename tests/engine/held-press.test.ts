// A guest's press made while the one before is unanswered is held and sent next, not dropped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeNet } from '../../src/bench/fake-net';
import { hostTable, joinTable, seatInvite, tableCode, transport, useTransport } from '../../src/play/net';
import type { PlayView } from '../../src/play/rules';
import { sleep, useFakeClock } from './clock';

useFakeClock();

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_k: string, _o: unknown, fn: (l: unknown) => Promise<void>) => fn({}) } } });

type Press = { type: string };
type Moment = Pick<PlayView, 'round' | 'phase'> & { current: Pick<NonNullable<PlayView['current']>, 'index'> };
/** A table that records what it took. 'no' is refused; 'turn' passes the turn on. */
const game = {
  seats: 2,
  apply: (history: readonly { turn: number; took: string[] }[], command: { action: Press }) => {
    if (command.action.type === 'no') throw Error('No.');
    const last = history.at(-1)!;
    return { turn: last.turn + (command.action.type === 'turn' ? 1 : 0), took: [...last.took, command.action.type] };
  },
  // Whose turn it is, shaped as the real table view says it.
  view: (history: readonly { turn: number; took: string[] }[]) => ({ revision: history.length - 1, took: history.at(-1)!.took,
    ...({ round: 1, phase: 'turns', current: { index: history.at(-1)!.turn } } satisfies Moment) }),
};
type View = ReturnType<typeof game.view>;

async function presses(...types: string[]) {
  const wire = { ...transport }, net = fakeNet('normal', { random: () => 0.5, slowMs: 100 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const host = hostTable(code, game, [{ turn: 0, took: [] }], { seed: 1, commands: [] }, () => {});
  let view: View | null = null;
  const guest = joinTable<Press, View>(seatInvite(code, 1), v => { if (v) view = v; });
  try {
    await sleep(100);
    net.setMode('slow'); // every message takes a tenth of a second, so the presses below land before any answer
    const accepted = types.map(type => guest.submit({ type }));
    await sleep(1000);
    return { accepted, took: (view as View | null)!.took };
  } finally { guest.close(); host.close(); net.close(); useTransport(wire); }
}

test('a second press is held and sent when the first is answered', async () => {
  assert.deepEqual(await presses('a', 'b'), { accepted: [true, true], took: ['a', 'b'] });
});
test('only one is held, and the same press twice is one press', async () => {
  assert.deepEqual(await presses('a', 'b', 'c'), { accepted: [true, true, false], took: ['a', 'b'] });
  assert.deepEqual(await presses('a', 'a'), { accepted: [true, false], took: ['a'] });
});
test('a held press is dropped when the one before is refused, or has passed the turn on', async () => {
  assert.deepEqual(await presses('no', 'b'), { accepted: [true, true], took: [] });
  assert.deepEqual(await presses('turn', 'b'), { accepted: [true, true], took: ['turn'] });
});
