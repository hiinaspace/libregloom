// The bench page: named states to jump into, grouped by theme, and the flights that string them together.
import '../style.css';
import './bench.css';
import { benchStates } from './states';
import { SESSION_GROUPS, TABLE_GROUPS } from './states';
import type { BenchState } from './state';
import { importBenchFile, removeBenchState, savedBenchStates } from './store';
import { flightHref, bundledFlights, flightFromFile, savedFlights } from './flight';
import { runFlightPage } from './flight-ui';

const main = document.querySelector<HTMLElement>('#bench-main')!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string | null)[]): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k): k is Node | string => k !== null));
  return node;
};
const openHref = (s: BenchState) => `./play.html#bench=${encodeURIComponent(s.id)}`;

function group(name: string, states: BenchState[], onRemove?: (s: BenchState) => void) {
  if (!states.length) return null;
  return el('section', { className: 'bench-group' }, el('h3', { textContent: name }),
    el('ul', {}, ...states.map(s => el('li', {}, el('a', { href: openHref(s), className: 'bench-open' }, el('b', { textContent: s.title }), el('span', { textContent: s.label })),
      ...(onRemove ? [el('button', { type: 'button', className: 'bench-x', textContent: 'Remove', onclick: () => onRemove(s), ariaLabel: `Remove ${s.title}` })] : [])))));
}

function render() {
  const saved = savedBenchStates();
  const flights = [...bundledFlights, ...savedFlights()];
  const fileInput = el('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      const raw = JSON.parse(text);
      if (raw?.entries) { const f = flightFromFile(text); message.textContent = `Loaded the flight ${f.title}.`; }
      else { const s = importBenchFile(text); message.textContent = `Loaded ${s.title}.`; }
      render();
    } catch (error) { message.textContent = `That file is not a bench state or a flight: ${(error as Error).message}`; }
  } });
  const message = el('p', { className: 'bench-message', role: 'status' });
  main.replaceChildren(
    el('h1', { textContent: 'State bench' }),
    el('p', { className: 'bench-intro', textContent: 'Each state opens the real table, on the real engine, in one awkward moment. Jump in, poke at it, then go back. A flight runs a handful of them in order and asks what you thought.' }),
    el('div', { className: 'bench-actions' },
      ...flights.map(f => el('a', { className: 'bench-primary', href: flightHref(f.id), textContent: `Start ${f.title.toLowerCase()}` })),
      el('button', { type: 'button', textContent: 'Load a state or flight file…', onclick: () => fileInput.click() }), fileInput),
    message,
    el('div', { className: 'bench-columns' },
      el('div', {}, el('h2', { textContent: 'Table' }), ...TABLE_GROUPS.map(g => group(g, benchStates.filter(s => s.kind === 'table' && s.group === g)))),
      el('div', {}, el('h2', { textContent: 'Session' }), ...SESSION_GROUPS.map(g => group(g, benchStates.filter(s => s.kind === 'session' && s.group === g))))),
    ...(saved.length ? [el('h2', { textContent: `Saved in this browser (${saved.length})` }), group('From live tables and files', saved, s => { removeBenchState(s.id); render(); })!] : []),
  );
}

if (/^#flight=/.test(location.hash)) runFlightPage(main, decodeURIComponent(location.hash.slice('#flight='.length)));
else render();
window.addEventListener('hashchange', () => location.reload());
