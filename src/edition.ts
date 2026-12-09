// Which private import the pages read: the Digital import (Gloomhaven 1.0 and
// Jaws of the Lion from an owned Gloomhaven Digital install) or a Gloomhaven
// Secretariat import of one edition (tools/import-ghs.ts). Chosen with
// ?edition=<id> on any page and remembered per browser.

export const EDITIONS: { id: string; name: string }[] = [
  { id: 'gh2e', name: 'Gloomhaven Second Edition' },
  { id: 'fh', name: 'Frosthaven' },
  { id: 'gh', name: 'Gloomhaven' },
  { id: 'jotl', name: 'Jaws of the Lion' },
  { id: 'digital', name: 'Gloomhaven Digital import' },
];
const KEY = 'libregloom:edition';

export function currentEdition(): string {
  const wanted = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('edition');
  if (wanted && /^[a-z0-9-]+$/.test(wanted)) {
    try { localStorage.setItem(KEY, wanted); } catch { /* private mode */ }
    return wanted;
  }
  try { return localStorage.getItem(KEY) ?? 'digital'; } catch { return 'digital'; }
}

export const editionName = (id: string) => EDITIONS.find(e => e.id === id)?.name ?? id;
export const importBase = (edition = currentEdition()) => `/private/${edition}/`;
/** Storage keys stay unchanged for the Digital import so existing campaigns keep loading. */
export const editionKey = (key: string, edition = currentEdition()) => (edition === 'digital' ? key : `${key}:${edition}`);
