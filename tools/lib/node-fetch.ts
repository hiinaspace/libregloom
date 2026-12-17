// A content loader for Node tools and tests: reads an import's JSON files from
// a directory, the same paths the pages fetch from the dev server. Pages use
// browserFetch; engine and content modules only see the Fetch they are given.
import { readFile } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';
import type { Fetch } from '../../src/play/content';

export function nodeFetch(root: string): Fetch {
  const base = normalize(root);
  return async <V>(path: string) => {
    const file = normalize(join(base, path));
    if (!file.startsWith(base + sep)) throw Error(`${path}: outside the import`);
    return JSON.parse(await readFile(file, 'utf8')) as V;
  };
}
