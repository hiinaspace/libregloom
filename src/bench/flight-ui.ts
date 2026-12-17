// The flight page: bench.html#flight=<id>. The state runs in a frame (the real play page) with a dock under it
// that holds the question, the bookmark button and the vote prompt.
import { findBenchState } from './runtime';
import { download } from './moment';
import { FlightRecorder, TAGS, VOTES, findFlight, missingStates, unfinishedRun, type Flight, type Tag, type Vote } from './flight';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const { class: className, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (className) node.className = String(className);
  node.append(...kids);
  return node;
};
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function runFlightPage(root: HTMLElement, id: string) {
  const flight = findFlight(id);
  document.body.classList.add('flight-page');
  if (!flight) { root.replaceChildren(el('h1', { textContent: 'No such flight' }), el('p', {}, `There is no flight named ${id}. `, el('a', { href: './bench.html', textContent: 'Back to the bench' }))); return; }
  intro(root, flight);
}

function intro(root: HTMLElement, flight: Flight) {
  const missing = missingStates(flight, s => Boolean(findBenchState(s)));
  const player = el('input', { placeholder: 'Your name or handle (optional)', ariaLabel: 'Name for the results' });
  const resume = unfinishedRun(flight.id, localStorage);
  const start = (from?: ReturnType<typeof unfinishedRun>) => run(root, new FlightRecorder(flight, { store: localStorage, player: player.value.trim(), ...(from ? { resume: from } : {}) }));
  root.replaceChildren(
    el('h1', { textContent: flight.title }),
    el('p', { class: 'bench-intro', textContent: flight.intro ?? '' }),
    el('p', { class: 'bench-intro', textContent: `${flight.entries.length} states. Your votes are saved in this browser as you go, and a results file downloads at the end for you to send back.` }),
    ...(missing.length ? [el('p', { class: 'bench-message', textContent: `This flight uses states this browser does not have: ${missing.join(', ')}. Load their files on the bench page first.` })] : []),
    el('div', { class: 'bench-actions' }, player,
      el('button', { type: 'button', class: 'bench-primary', textContent: 'Begin', disabled: missing.length > 0, onclick: () => start() }),
      ...(resume ? [el('button', { type: 'button', textContent: `Resume (${resume.entries.filter(e => e.vote).length} of ${resume.entries.length} done)`, onclick: () => start(resume) })] : []),
      el('a', { href: './bench.html', textContent: 'Back to the bench' })));
}

function run(root: HTMLElement, rec: FlightRecorder) {
  if (rec.done) { finish(root, rec); return; }
  const i = rec.index;
  const total = rec.results.entries.length;
  const entry = rec.entry;
  rec.begin();
  const frame = el('iframe', { class: 'flight-frame', src: `./play.html#bench=${encodeURIComponent(entry.state)}&flight=1`, title: entry.state });
  const timer = el('span', { class: 'flight-timer', textContent: '0:00' });
  const marks = el('span', { class: 'flight-marks' });
  const tick = setInterval(() => { timer.textContent = clock(rec.elapsed()); }, 500);
  const bookmark = el('button', { type: 'button', textContent: 'Bookmark this moment', accessKey: 'b', onclick: () => {
    rec.bookmark();
    marks.textContent = `${entry.bookmarks.length} bookmarked`;
  } });
  const done = el('button', { type: 'button', class: 'bench-primary', textContent: 'Done: how did it feel?', onclick: () => ask() });
  const dock = el('div', { class: 'flight-dock' },
    el('div', { class: 'flight-step', textContent: `${i + 1} / ${total}` }),
    el('p', { class: 'flight-question', textContent: entry.question }),
    timer, marks, bookmark, done);
  root.replaceChildren(frame, dock);

  function ask() {
    clearInterval(tick);
    rec.stop();
    let vote: Vote | null = null;
    let tag: Tag | null = null;
    const note = el('input', { type: 'text', class: 'flight-note', placeholder: 'Anything to add? (optional)', ariaLabel: 'Note' });
    const next = el('button', { type: 'button', class: 'bench-primary', textContent: i + 1 === total ? 'Finish' : 'Next state', disabled: true, onclick: () => {
      rec.vote(vote!, tag, note.value);
      run(root, rec);
    } });
    const voteButtons = VOTES.map(v => el('button', { type: 'button', class: `vote vote-${v}`, textContent: v === 'good' ? 'Good' : v === 'meh' ? 'Meh' : 'Bad', accessKey: String(VOTES.indexOf(v) + 1),
      onclick: () => { vote = v; for (const b of voteButtons) b.setAttribute('aria-pressed', String(b === voteButtons[VOTES.indexOf(v)])); next.disabled = false; } }));
    const tagButtons = TAGS.map(t => el('button', { type: 'button', class: 'tag', textContent: t,
      onclick: () => { tag = tag === t ? null : t; for (const b of tagButtons) b.setAttribute('aria-pressed', String(b.textContent === tag)); } }));
    for (const b of [...voteButtons, ...tagButtons]) b.setAttribute('aria-pressed', 'false');
    const prompt = el('div', { class: 'flight-vote', role: 'dialog', ariaLabel: 'Vote' },
      el('div', { class: 'flight-row' }, el('span', { class: 'flight-step', textContent: `${i + 1} / ${total}` }), ...voteButtons,
        el('span', { class: 'flight-sep' }), ...tagButtons),
      el('div', { class: 'flight-row' }, note, el('span', { class: 'flight-timer', textContent: `${clock(entry.seconds)} here${entry.bookmarks.length ? `, ${entry.bookmarks.length} bookmarked` : ''}` }), next));
    dock.replaceWith(prompt);
    const first = voteButtons[0];
    first.focus();
  }
}

function finish(root: HTMLElement, rec: FlightRecorder) {
  const text = rec.file();
  const again = el('button', { type: 'button', class: 'bench-primary', textContent: 'Download results again', onclick: () => download(rec.fileName(), text) });
  const tally = (v: Vote) => rec.results.entries.filter(e => e.vote === v).length;
  root.replaceChildren(
    el('h1', { textContent: 'That is the flight' }),
    el('p', { class: 'bench-intro', textContent: `${tally('good')} good, ${tally('meh')} meh, ${tally('bad')} bad. The results file (${rec.fileName()}) was downloaded; send it back to whoever sent you the flight.` }),
    el('ul', { class: 'flight-list' }, ...rec.results.entries.map(e => el('li', {}, el('b', { textContent: `${e.vote} `, class: `vote-${e.vote}` }), `${e.state}${e.tag ? ` · ${e.tag}` : ''}${e.note ? ` · ${e.note}` : ''}`))),
    el('div', { class: 'bench-actions' }, again, el('a', { href: './bench.html', textContent: 'Back to the bench' })));
  download(rec.fileName(), text);
  rec.discard();
}
