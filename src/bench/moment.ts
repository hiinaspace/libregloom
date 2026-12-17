// "Save this moment as a bench state": the live table's journal as a bench state, kept in this browser and
// downloaded as a JSON file that loads back on the bench page (or on a friend's).
import type { Journal } from '../play/rules';
import { momentOf, type BenchTable, type BenchUi } from './state';
import { benchId, saveBenchState } from './store';

export function download(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function saveMoment(journal: Journal, meta: { title: string; label?: string; group?: string; ui?: BenchUi }): BenchTable {
  const state = momentOf(journal, { id: benchId(meta.title), title: meta.title.trim(), label: meta.label?.trim() || undefined, group: meta.group, ui: meta.ui });
  saveBenchState(state);
  download(`bench-${state.id}.json`, JSON.stringify(state, null, 2));
  return state;
}
