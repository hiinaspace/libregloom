// "Game files" in the host's browser: what is stored, the buttons to import from the host's own files (or, on a dev server,
// from its /private routes), and a delete for each pack. A friend who joins never sees this: they receive what the host shares.
import './assets.css';
import { bytesText } from './format';
import { cleanLink, currentLink, loadFilesLink, saveLink } from './files-link';
import { classify, devEntries, entriesOfFiles, importPacks, type Classified, type Entry } from './import';
import { assetStore, type AssetStore } from './store';
import type { PackManifest } from './types';

type Kid = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...kids.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

const KIND_WORD: Record<PackManifest['kind'], string> = { import: 'game data', art: 'board art', figure: 'figure' };

export interface GameFilesOptions { store?: AssetStore; /** Called after a pack is added or removed. */ changed?: () => void }

/** Builds the panel; it keeps itself current. */
export function gameFilesPanel(options: GameFilesOptions = {}): HTMLElement {
  const store = options.store ?? assetStore();
  const list = h('ul', { class: 'gf-list', 'data-testid': 'gf-list' });
  const status = h('p', { class: 'gf-status', role: 'status', 'data-testid': 'gf-status' });
  const dev = h('button', { type: 'button', class: 'btn small', hidden: true, 'data-testid': 'gf-dev' }, 'Pull from this dev server');
  const busy = (on: boolean) => { root.querySelectorAll<HTMLButtonElement>("button, input").forEach(b => { b.disabled = on; }); };

  const run = async (entries: Entry[]) => {
    busy(true);
    status.className = 'gf-status';
    status.textContent = 'Looking at the files…';
    try {
      const found: Classified = await classify(entries);
      if (!found.packs.length) { status.className = 'gf-status err'; status.textContent = 'Nothing there looks like game files: choose the folder an import wrote (it has a manifest.json), or the art files (camp.json, crypt.json, standees.zip).'; return; }
      const made = await importPacks(store, found.packs, p => { status.textContent = `${p.label}: ${p.done} of ${p.total} files…`; });
      status.textContent = `Stored ${made.map(m => `${m.label} (${bytesText(m.size)})`).join(', ')}.${found.problems.length ? ` ${found.problems.join(' ')}` : ''}`;
      options.changed?.();
    } catch (error) {
      status.className = 'gf-status err';
      status.textContent = (error as Error).message;
    } finally { busy(false); void paint(); }
  };

  const pickFolder = h('input', { type: 'file', class: 'gf-input', webkitdirectory: true, 'aria-label': 'Choose a folder of game files', 'data-testid': 'gf-folder', onchange: () => { if (pickFolder.files?.length) void run(entriesOfFiles(pickFolder.files)); pickFolder.value = ''; } });
  const pickFiles = h('input', { type: 'file', class: 'gf-input', multiple: true, accept: '.json,.zip', 'aria-label': 'Choose game files', 'data-testid': 'gf-files', onchange: () => { if (pickFiles.files?.length) void run(entriesOfFiles(pickFiles.files)); pickFiles.value = ''; } });
  // The browser's own file pickers, opened from our buttons.
  const folderBtn = h('button', { type: 'button', class: 'btn primary small', onclick: () => pickFolder.click() }, 'Choose a folder…');
  const filesBtn = h('button', { type: 'button', class: 'btn small', onclick: () => pickFiles.click() }, 'Choose files…');
  dev.addEventListener('click', () => { void devEntries().then(run); });

  async function paint() {
    const packs = (await store.packs()).sort((a, b) => (a.id < b.id ? -1 : 1));
    list.replaceChildren(...(packs.length ? packs.map(row) : [h('li', { class: 'gf-empty' }, 'No game files in this browser yet. Load your game files: choose the folders your imports wrote (each has a manifest.json) and the art folder (camp.json, crypt.json, standees.zip). You can pick the folder that holds them all at once.')]));
    folderBtn.textContent = packs.length ? 'Choose a folder…' : 'Load your game files…';
  }
  function row(p: PackManifest) {
    const del = h('button', { type: 'button', class: 'btn tiny', 'data-testid': `gf-delete-${p.id}`, 'aria-label': `Delete ${p.label}` }, 'Delete');
    let armed = false;
    del.addEventListener('click', () => {
      if (!armed) { armed = true; del.textContent = 'Delete for good?'; del.classList.add('danger'); setTimeout(() => { armed = false; del.textContent = 'Delete'; del.classList.remove('danger'); }, 4000); return; }
      void store.deletePack(p.id).then(() => { status.className = 'gf-status'; status.textContent = `Deleted ${p.label}.`; options.changed?.(); return paint(); });
    });
    return h('li', { class: 'gf-row', 'data-pack': p.id },
      h('span', { class: 'gf-name' }, p.label),
      h('span', { class: 'gf-meta' }, `${KIND_WORD[p.kind]} · ${p.files.length} file${p.files.length === 1 ? '' : 's'} · ${bytesText(p.size)}`),
      h('span', { class: `tag ${p.share === 'guests' ? 'good' : ''}`, title: p.share === 'guests' ? 'Friends who join receive this over the session link.' : 'Only this browser needs this.' }, p.share === 'guests' ? 'shared with guests' : 'stays here'),
      h('span', { class: 'gf-ver', title: `Hash ${p.hash.slice(0, 12)}` }, `v ${p.version.slice(0, 12)}`),
      del);
  }

  const link = h('input', { type: 'url', class: 'gf-link', placeholder: 'https://… a zip of your game files', value: currentLink() ?? '', 'aria-label': 'Files link', 'data-testid': 'gf-link' });
  const useLink = h('button', { type: 'button', class: 'btn small', 'data-testid': 'gf-link-load', onclick: () => {
    const url = cleanLink(link.value);
    if (!url) { saveLink(''); status.className = 'gf-status err'; status.textContent = link.value ? 'The files link must be an https address.' : 'The files link is cleared.'; return; }
    saveLink(url); busy(true); status.className = 'gf-status'; status.textContent = 'Fetching the zip…';
    void loadFilesLink(url, { store, force: true }).then(ids => { status.textContent = `Stored ${ids.join(', ')}.`; options.changed?.(); }).catch(e => { status.className = 'gf-status err'; status.textContent = (e as Error).message; }).finally(() => { busy(false); void paint(); });
  } }, 'Load from link');
  const root = h('section', { class: 'gf', 'aria-label': 'Game files', 'data-testid': 'game-files' },
    h('h3', {}, 'Game files in this browser'),
    h('p', { class: 'muted gf-note' }, 'Import the game files you own once. They stay in this browser, for this address (', h('b', { 'data-testid': 'gf-origin' }, location.host), '): another address of the game does not see them. Friends who join your table receive your game data and board art over the session link and keep it for next time; nobody can export it.'),
    list, status,
    h('div', { class: 'gf-actions' }, folderBtn, filesBtn, dev, pickFolder, pickFiles),
    h('div', { class: 'gf-actions' }, h('label', { class: 'gf-linklabel' }, 'Files link ', link), useLink),
    h('p', { class: 'muted gf-note' }, 'A zip of your game files on a static server. It is loaded once, and your invite links carry it so friends can fetch it themselves.'));
  void paint();
  store.onChange(() => { void paint(); });
  void devEntries().then(e => { dev.hidden = e.length === 0; });
  return root;
}
