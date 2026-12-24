// camp.html: where a host pitches a camp. Names the host, picks the campaign (the private import, or the bundled
// demo party), makes the session and opens it on the play page, where the camp lives.
import { NO_ROOM, remember, saveNow } from '../save';
import '../style.css';
import './camp.css';
import { EDITIONS, currentEdition, editionName, importCommand } from '../edition';
import { fetchImport } from '../campaign/data';
import { importBase } from '../edition';
import { gameFilesPanel } from '../assets/ui';
import { startFilesLink } from '../assets/files-link';
import { tableCode } from '../play/net';
import { newCampaignKind } from './new-campaign';
import { campKey, newSession, type CampSave } from './state';
import { continuePanel } from './continue';
import { h } from './ui';

startFilesLink();
const main = document.querySelector<HTMLElement>('#camp-main')!;
const edition = currentEdition();
const name = h('input', { type: 'text', maxLength: 24, value: localStorage.getItem('libregloom:name') ?? '', placeholder: 'Your name', 'aria-label': 'Your name' });
// On a deployed site friends are always elsewhere, so a camp is online unless the host says otherwise; a dev server keeps the old default.
const online = h('input', { type: 'checkbox', id: 'online', ...(/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? {} : { checked: true }) });
const bundled = h('input', { type: 'checkbox', id: 'bundled', checked: new URLSearchParams(location.search).has('bundled') });
const fresh = h('input', { type: 'checkbox', id: 'new-campaign', checked: new URLSearchParams(location.search).has('new') });
const message = h('p', { class: 'err', role: 'alert' });
const picker = h('select', { 'aria-label': 'Game', onchange: () => { const u = new URL(location.href); u.searchParams.set('edition', picker.value); location.href = u.href; } },
  ...EDITIONS.map(e => h('option', { value: e.id, selected: e.id === edition }, e.name)));

async function pitch() {
  const who = name.value.replace(/\s+/g, ' ').trim();
  if (!who) { message.textContent = 'Give yourself a name.'; name.focus(); return; }
  message.textContent = '';
  if (!bundled.checked) {
    try { await fetchImport(importBase(edition)); } catch (error) {
      message.textContent = `${(error as Error).message} Import the ${editionName(edition)} game files under "Game files" below (on a dev machine: run "${importCommand(edition)}"), or try the bundled demo party.`;
      return;
    }
  }
  remember('libregloom:name', who);
  const code = tableCode(online.checked);
  const save: CampSave = { version: 1, base: newSession(who), commands: [], meta: { edition, ...(bundled.checked ? { bundled: true } : {}), ...(fresh.checked && !bundled.checked && newCampaignKind(edition) ? { newCampaign: true } : {}) } };
  if (!saveNow(campKey(code.split('.')[0]), save)) { message.textContent = NO_ROOM; return; }
  location.href = `./play.html?edition=${edition}#host=${code}&camp=1`;
}

const stack = h('div', { class: 'entry-stack' }, h('form', { class: 'camp-card entry', onsubmit: (e: Event) => { e.preventDefault(); void pitch(); } },
  h('h2', {}, 'Pitch a camp'),
  h('p', { class: 'muted' }, 'The camp is where your party gathers: pick who plays which character, choose the next scenario, and go to the table together.'),
  h('label', {}, 'Your name', name),
  h('label', {}, 'Game', picker),
  ...(newCampaignKind(edition) ? [h('label', { class: 'check', 'data-testid': 'new-campaign-row' }, fresh, ` New campaign (an empty ${editionName(edition)} party; everyone makes a character, and scenario 1 is open)`)] : []),
  h('label', { class: 'check' }, bundled, ` Use the bundled demo party (no import needed; ${editionName(edition)} is ignored)`),
  h('label', { class: 'check' }, online, ' Online (friends on other networks)'),
  message,
  h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn primary' }, 'Pitch camp'))),
  h('div', { class: 'camp-card entry' }, gameFilesPanel()));
main.replaceChildren(stack);
void continuePanel().then(p => { if (p) stack.prepend(p); }, error => console.warn('The games kept in this browser could not be read.', error));
