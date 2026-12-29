// A clock the session tests turn by hand. Heartbeats, retries and message delays run on it, so a machine starved of CPU
// gives the same result as an idle one: time passes only when a test says so, after what was due has run.
import { afterEach, beforeEach, mock } from 'node:test';

const turn = () => new Promise<void>(resolve => setImmediate(resolve));

/** Call inside a file or a describe block: its tests run on the hand-turned clock. */
export function useFakeClock() {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 }));
  afterEach(() => mock.timers.reset());
}

/** Lets `ms` pass, a millisecond at a time, running whatever each one brings due (and what that schedules). */
export async function sleep(ms: number) {
  for (let i = 0; i < ms; i++) { mock.timers.tick(1); await turn(); }
}

export async function until(check: () => boolean, ms = 3000) {
  for (let i = 0; !check(); i++) {
    if (i >= ms) throw Error(`timed out: ${check.toString()}`);
    mock.timers.tick(1); await turn();
  }
}
