// Resolves ?fixture= names in the browser: bundled ones (src/content/zoo) plus
// local/<name> for fixtures saved in this browser's localStorage.
import { bundledFixture } from '../content/zoo';
import type { Fixture } from '../engine/fixture';

export { allZoo, zooDeck } from '../content/zoo';
const savedKey = (name: string) => `libregloom-fixture:${name}`;
export const fixtureName = (value: string) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(value);

export function findFixture(name: string): Fixture | null {
  const bundled = bundledFixture(name);
  if (bundled) return bundled;
  const [source, id] = name.split('/');
  if (source === 'local' && id && fixtureName(id)) {
    try {
      const raw = localStorage.getItem(savedKey(id));
      return raw ? JSON.parse(raw) as Fixture : null;
    } catch { return null; }
  }
  return null;
}

export function saveFixture(name: string, fixture: Fixture) {
  if (!fixtureName(name)) throw Error('Use lowercase letters, digits and dashes.');
  localStorage.setItem(savedKey(name), JSON.stringify({ ...fixture, id: name }));
}

export function savedFixtures() {
  const names: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('libregloom-fixture:')) names.push(key.slice('libregloom-fixture:'.length));
  }
  return names.sort();
}
