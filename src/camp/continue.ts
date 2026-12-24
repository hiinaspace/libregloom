// The camp page's way back into a game this browser hosted: the last one first, earlier ones and saved scenarios under it.
import { keptGames, keptSessions, restore, type KeptGame, type KeptSession } from '../autosave';
import type { Journal } from '../play/rules';
import { scenarioFile, scenarioFileName } from '../play/scenario-file';
import { NO_ROOM } from '../save';
import { h } from './ui';

const when = (at: number) => {
  const min = Math.round((Date.now() - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const about = (s: KeptSession) => [s.atTable ? (s.round ? `round ${s.round}` : 'at the table') : 'in camp', s.players.join(', '), when(s.at)].filter(Boolean).join(' · ');

function saveFile(g: KeptGame) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(scenarioFile(g.journal as Journal, g.title, g.revision))], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: scenarioFileName(g.title, g.revision) });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/** Null when this browser has hosted nothing yet. */
export async function continuePanel(): Promise<HTMLElement | null> {
  const [sessions, games] = await Promise.all([keptSessions(), keptGames()]);
  if (!sessions.length) return null;
  const message = h('p', { class: 'err', role: 'alert' });
  const open = (s: KeptSession) => { if (!restore(s)) { message.textContent = NO_ROOM; return; } location.href = s.href; };
  const [last, ...older] = sessions;
  const row = (title: string, meta: string, label: string, run: () => void) => h('li', { class: 'gf-row' }, h('span', { class: 'gf-name' }, title), h('span', { class: 'gf-meta' }, meta), h('button', { type: 'button', class: 'btn small', onclick: run }, label));
  return h('section', { class: 'camp-card entry continue', 'data-testid': 'continue', 'aria-label': 'Continue' },
    h('h2', {}, 'Continue'),
    h('div', { class: 'continue-last' }, h('div', {}, h('b', {}, last.title), h('p', { class: 'muted' }, about(last))),
      h('button', { type: 'button', class: 'btn primary', onclick: () => open(last) }, 'Continue')),
    message,
    ...(older.length || games.length ? [h('details', {}, h('summary', {}, 'Earlier games'),
      ...(older.length ? [h('ul', { class: 'gf-list' }, ...older.map(s => row(s.title, about(s), 'Continue', () => open(s))))] : []),
      ...(games.length ? [h('p', { class: 'muted' }, 'Scenarios played, as of their last move:'),
        h('ul', { class: 'gf-list' }, ...games.map(g => row(g.title, `${g.revision} move${g.revision === 1 ? '' : 's'} · ${when(g.at)}`, 'Save to a file', () => saveFile(g))))] : []))] : []));
}
