// The bench inside the play page (play.html#bench=<id>): turns a state into the table the page boots, installs
// the fake network, plays a session state's script against the real host and guest code, and mounts the dev
// overlay. main.ts calls `openBench` before it boots and `rendered` after each draw.
import { zooDeck } from '../content/zoo';
import { fixtureTable } from '../engine/table';
import { hostTable, joinTable, playKey, roomOf, seatInvite, tableCode, useTransport } from '../play/net';
import { createRules, type Journal } from '../play/rules';
import { buildJournal, journalOf, NET_MODES, type BenchSession, type BenchState, type BenchUi, type NetMode } from './state';
import { benchState } from './states';
import { FAKE_HOST_ID, fakeNet, type FakeNet } from './fake-net';
import { loadBenchState } from './store';

export type BenchBoot =
  | { kind: 'host'; code: string }
  | { kind: 'guest'; invite: string }
  | { kind: 'lobby'; fault?: 'import' }
  | { kind: 'message'; text: string };

export interface OpenBench {
  state: BenchState;
  net: FakeNet;
  boot: BenchBoot;
  /** The interface flags to apply once the first view is drawn. */
  ui: BenchUi;
  close(): void;
}

/** A state by id: bundled, or saved in this browser (local/<id> or the bare id). */
export function findBenchState(id: string): BenchState | null {
  return benchState(id) ?? loadBenchState(id.replace(/^local\//, ''));
}

/** Stores a journal as a table saved in this browser and returns its code. */
export function storeTable(journal: Journal, online = false) {
  const code = tableCode(online);
  localStorage.setItem(playKey(roomOf(code)), JSON.stringify(journal));
  return code;
}

function journalFor(session: BenchSession): Journal | null {
  const t = session.table;
  if (!t) return null;
  return buildJournal(t.source, t.steps, { seed: t.seed, monsters: t.monsters }).journal;
}

/** A host that runs in the page without a screen, so the visible guest talks to the real host code over the fake wire. */
function backgroundHost(code: string, journal: Journal) {
  const fixture = journal.setup.fixture!;
  const { rules } = fixtureTable(fixture, zooDeck);
  const history = rules.replay(journal);
  return hostTable(code, { seats: history[0].players, apply: rules.apply, view: rules.view }, history, journal, () => {});
}

export async function openBench(id: string): Promise<OpenBench> {
  const state = findBenchState(id);
  if (!state) throw Error(`No bench state named ${id}. The bench page lists them.`);
  const net = fakeNet(state.kind === 'session' ? state.net.mode : 'normal');
  useTransport({ local: net.local, remote: net.remote });
  const timers: ReturnType<typeof setTimeout>[] = [];
  const closers: (() => void)[] = [() => net.close()];
  const done = (boot: BenchBoot): OpenBench => ({ state, net, boot, ui: state.ui ?? {}, close: () => { for (const t of timers) clearTimeout(t); for (const c of closers) c(); } });

  if (state.kind === 'table') return done({ kind: 'host', code: storeTable(journalOf(state)) });

  for (const e of state.net.script ?? []) timers.push(setTimeout(() => net.setMode(e.mode), e.at));
  const journal = journalFor(state);
  switch (state.scenario) {
    case 'host-invite': return done({ kind: 'host', code: storeTable(journal!, true) });
    case 'saved-table': return done({ kind: 'host', code: storeTable(journal!) });
    case 'old-save': {
      // A table saved before monsters and characters played themselves has neither flag in its setup.
      delete journal!.setup.monsters; delete journal!.setup.heroes;
      return done({ kind: 'host', code: storeTable(journal!) });
    }
    case 'unreplayable-save': {
      journal!.commands.push({ id: 'old-1', revision: journal!.commands.length, seat: 0, action: { type: 'use', card: 99999, half: 'top' } });
      return done({ kind: 'host', code: storeTable(journal!) });
    }
    case 'missing-import': return done({ kind: 'lobby', fault: 'import' });
    case 'wrong-code': return done({ kind: 'guest', invite: 'this-is-not-an-invitation' });
    case 'guest-joins': case 'expired-invite': case 'host-drops': case 'host-silent': case 'seat-reopened': {
      const code = tableCode(true);
      const host = backgroundHost(code, journal!);
      closers.push(() => host.close());
      let invite = seatInvite(code, 1, FAKE_HOST_ID);
      if (state.scenario === 'expired-invite') invite = seatInvite(`${code.split('.')[0]}.${crypto.randomUUID()}.${crypto.randomUUID()}.${crypto.randomUUID()}.${code.split('.')[4]}`, 1, FAKE_HOST_ID);
      if (state.scenario === 'seat-reopened') {
        timers.push(setTimeout(() => { const other = joinTable(invite, () => {}); closers.push(() => other.close()); }, 3000));
      }
      return done({ kind: 'guest', invite });
    }
  }
}

// ---- overlay ----------------------------------------------------------------------------------------------------

const MODE_HELP: Record<NetMode, string> = {
  normal: 'Messages arrive at once.',
  slow: 'Every message takes about a second and a half.',
  drop: 'Half of the messages are lost.',
  refuse: 'The host closes every link and turns guests away.',
  vanish: 'Messages go nowhere and nobody is told.',
};

/** The dev overlay: a Bench button in the toolbar that opens the fake network switch, saving and the way back. */
export function mountOverlay(open: OpenBench, actions: { save?: () => void }) {
  const bar = document.querySelector('.toolbar-cluster');
  if (!bar) return;
  const pop = document.createElement('section');
  pop.className = 'bench-pop';
  pop.hidden = true;
  pop.setAttribute('aria-label', 'State bench');
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'tool-btn'; btn.textContent = 'Bench'; btn.id = 'bench-toggle';
  btn.setAttribute('aria-expanded', 'false');
  btn.onclick = () => { pop.hidden = !pop.hidden; btn.setAttribute('aria-expanded', String(!pop.hidden)); };
  bar.prepend(btn);

  const heading = document.createElement('h3');
  heading.textContent = open.state.title;
  const label = document.createElement('p');
  label.className = 'bench-label';
  label.textContent = open.state.label;
  const fieldset = document.createElement('fieldset');
  fieldset.className = 'bench-net';
  const legend = document.createElement('legend');
  legend.textContent = 'Fake network';
  fieldset.append(legend);
  const stats = document.createElement('p');
  stats.className = 'bench-stats';
  const help = document.createElement('p');
  help.className = 'bench-help';
  const refresh = () => {
    const s = open.net.stats();
    stats.textContent = `${s.connections} connection${s.connections === 1 ? '' : 's'} · ${s.sent} sent · ${s.lost} lost`;
    help.textContent = MODE_HELP[open.net.mode()];
    for (const input of Array.from(fieldset.querySelectorAll('input'))) input.checked = input.value === open.net.mode();
  };
  for (const mode of NET_MODES) {
    const input = document.createElement('input');
    input.type = 'radio'; input.name = 'bench-net'; input.value = mode;
    input.onchange = () => open.net.setMode(mode);
    const l = document.createElement('label');
    l.className = 'bench-mode';
    l.append(input, ` ${mode}`);
    fieldset.append(l);
  }
  fieldset.append(help, stats);
  const row = document.createElement('div');
  row.className = 'bench-row';
  const make = (text: string, onclick: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = onclick; return b; };
  const back = document.createElement('a');
  back.href = './bench.html'; back.textContent = 'All states'; back.className = 'bench-link';
  row.append(make('Start over', () => location.reload()), ...(actions.save ? [make('Save this moment', actions.save)] : []), ...(/flight=1/.test(location.hash) ? [] : [back]));
  pop.append(heading, label, fieldset, row);
  document.body.append(pop);
  open.net.onMode(refresh);
  const poll = setInterval(refresh, 700);
  refresh();
  return () => { clearInterval(poll); pop.remove(); btn.remove(); };
}
