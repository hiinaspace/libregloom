// Loopback viewer for a headset tunnel. No general Vite or game-data routes.
import { build } from 'vite';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { checkoutLabel } from './lib/build-label';

const port = Number(process.env.PORT ?? 19322);
const root = process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom');
const result = await build({
  configFile: false,
  publicDir: false,
  define: { __LIBREGLOOM_BUILD__: JSON.stringify(checkoutLabel()) },
  build: { write: false, rollupOptions: { input: 'xr.html' } },
});
if (!('output' in result)) throw Error('Expected one viewer bundle');
const files = new Map(result.output.map((f) => ['/' + f.fileName, f.type === 'chunk' ? f.code : f.source]));
createServer((req, res) => {
  const path = req.url?.split('?')[0] ?? '';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const missing = () => {
    res.writeHead(404);
    res.end();
  };
  if (req.method !== 'GET' || !['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host ?? ''))
    return missing();
  const file = files.get(path);
  if (file != null) {
    res.setHeader('Content-Type', path.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript');
    res.end(file);
    return;
  }
  const match = path.match(/^\/private\/gh2e-art\/(camp|crypt)\.json$/);
  if (!match || !process.argv.includes('--art')) return missing();
  res.setHeader('Content-Type', 'application/json');
  createReadStream(join(root, 'gh2e-art', match[1] + '.json'))
    .on('error', () => {
      if (res.headersSent) res.destroy();
      else missing();
    })
    .pipe(res);
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/xr.html'));
