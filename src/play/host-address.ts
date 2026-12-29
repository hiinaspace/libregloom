// The host's code is the table's master key, and an address bar gets copied to friends (#20). Once the page has read the code it
// is taken out of the address and kept with this tab's history entry instead, which a reload, back and forward and a restored
// session keep, and a copied address does not carry. `#host=<code>` still opens the game (a new camp, Continue); it then reads `#host`.
type State = { host?: string } | null;

const kept = () => (typeof history === 'undefined' ? undefined : (history.state as State)?.host);

/** On a host's own page: its code ('' when the address has none and this tab never held one). Null on any other page. */
export function takeHostAddress(): string | null {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('host')) return null;
  const given = params.get('host');
  if (!given) return kept() ?? '';
  const hash = location.hash.slice(1).split('&').map(part => (part.startsWith('host=') ? 'host' : part)).join('&');
  history.replaceState({ ...(history.state as State), host: given }, '', `${location.pathname}${location.search}#${hash}`);
  return given;
}

/** The address that opens this game again in this browser, code and all: what "Continue" keeps. Null when this page is not a host's own. */
export function hostAddress(room: string): string | null {
  if (typeof location === 'undefined') return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get('host') || (params.has('host') ? kept() : undefined);
  if (!code?.startsWith(room)) return null;
  const rest = location.hash.slice(1).split('&').filter(part => part !== 'host' && !part.startsWith('host='));
  return `${location.pathname}${location.search}#${[`host=${code}`, ...rest].join('&')}`;
}
