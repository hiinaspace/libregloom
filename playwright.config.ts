import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { defineConfig } from '@playwright/test';

// Each checkout gets its own pair of dev-server ports (functional, and visual at +11), picked from its path, so test runs in two
// worktrees on one machine never collide. The main checkout keeps 4187. LIBREGLOOM_TEST_PORT overrides.
const checkoutPort = () => {
  const dir = process.cwd();
  if (!dir.includes('/.claude/worktrees/')) return 4187;
  let h = 0;
  for (const c of dir) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 4300 + (h % 200) * 20;
};
const port = process.env.LIBREGLOOM_TEST_PORT ?? String(checkoutPort());
// Tests that draw use the integrated GPU when this machine has one (a Linux render device): on the cluster the visual tier took about
// 1200 CPU-seconds in software and 130 on the GPU (two runs each, 2026-12-30). LIBREGLOOM_TEST_GPU overrides: egl (ANGLE over Mesa's EGL, the default),
// vulkan or 1 (ANGLE over Vulkan), 0 (software). The visual tier checks which renderer it really got.
const wantGpu = process.env.LIBREGLOOM_TEST_GPU || (process.platform === 'linux' && existsSync('/dev/dri/renderD128') ? 'egl' : '0');
process.env.LIBREGLOOM_TEST_GPU = wantGpu;
const gpu = wantGpu !== '0';
const glArgs = gpu ? ['--use-gl=angle', `--use-angle=${wantGpu === 'egl' ? 'gl-egl' : 'vulkan'}`, ...(wantGpu === 'egl' ? [] : ['--enable-features=Vulkan']), '--ignore-gpu-blocklist', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const url = `http://127.0.0.1:${port}`;
// Two Firefox profiles on one machine, with no network besides loopback, have to be allowed to reach each other over it.
const firefoxUserPrefs = { 'media.peerconnection.ice.loopback': true, 'media.peerconnection.ice.obfuscate_host_addresses': false };
// Tests tagged @slow (two whole games, several minutes between them) are for the merge gate: LIBREGLOOM_SLOW=1 (npm run verify:slow, cluster-test --slow).
const skipped = [...(process.env.LIBREGLOOM_SLOW ? [] : [/@slow/])];
// The functional suite never draws: its pages get a stand-in renderer (VITE_TEST_DRAW=0, src/gl.ts), so there is no WebGL
// context and no software rasterizing at all. Tests tagged @visual (pixels, motion, recordings) run in the `visual` project
// against a second dev server that really draws. LIBREGLOOM_TEST_DRAW=1 makes every test draw, and so does setting any
// screenshot or recording variable (LIBREGLOOM_SHOTS, LIBREGLOOM_UI2..4, *_SCREENSHOT), since those are for people to look at.
const wantsImages = Object.keys(process.env).some(k => /^LIBREGLOOM_(SHOTS|PLAY_SCREENSHOTS|UI\d|\w*SCREENSHOTS?)$/.test(k) && process.env[k]);
const drawAll = process.env.LIBREGLOOM_TEST_DRAW === '1' || wantsImages;
const drawPort = Number(port) + 11;

// LIBREGLOOM_OFFLINE=1 (the cluster runner, a pod with only a loopback interface): fail every non-loopback lookup at once, since the
// pages' web font links would otherwise hang their load event, and let WebRTC peers connect over loopback with plain host candidates.
const offline = process.env.LIBREGLOOM_OFFLINE
  ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--allow-loopback-in-peer-connection', '--disable-features=WebRtcHideLocalIpsWithMdns']
  : [];

// Without drawing, 4, 8 and 12 workers on 8 CPUs all finish the suite in about 4 minutes (the longest specs set the wall time), so
// CPUs/2 is enough; `npm run test:visual` takes 2 (software WebGL uses every core it gets). LIBREGLOOM_WORKERS or --workers override.
const defaultWorkers = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
const lowfx = (process.env.LIBREGLOOM_TEST_LOWFX ?? (gpu ? '0' : '1')) === '1' ? '1' : '';
const relay = process.env.LIBREGLOOM_PUBLIC_RELAYS ? '' : 'ws://127.0.0.1:4189';
const launchOptions = (draw: boolean) => ({ executablePath: process.env.CHROMIUM_PATH, args: [...(draw ? glArgs : []), ...offline] });
const server = (p: number, draw: boolean) => ({
  command: `npm run dev -- --port ${p} --strictPort`,
  url: `http://127.0.0.1:${p}`,
  env: { VITE_TEST_LOWFX: draw ? lowfx : '', VITE_TEST_DRAW: draw ? '1' : '0', VITE_TRYSTERO_RELAY: relay },
});

export default defineConfig({
  testDir: './tests',
  // tests/engine is the headless suite (npm test).
  testIgnore: ['engine/**'],
  // Specs share nothing but the dev servers: each test gets its own browser context, and the online relay is an in-test route. So files and tests run in parallel; LIBREGLOOM_WORKERS (or --workers) overrides the default.
  workers: Number(process.env.LIBREGLOOM_WORKERS) || defaultWorkers,
  use: {
    viewport: { width: 1440, height: 900 },
    // Walks, reveals and camera moves happen at once, so the suite does not wait on animation. Specs about motion opt back in.
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'functional', grepInvert: drawAll ? skipped : [...skipped, /@visual/], use: { baseURL: url, launchOptions: launchOptions(drawAll) } },
    // Software drawing is slow: the slowest cluster node takes about twice as long as the others, and two drawn tests share it. These limits only bound a hang.
    ...(drawAll ? [] : [{ name: 'visual', grep: /@visual/, grepInvert: skipped, timeout: 90_000, expect: { timeout: 15_000 }, use: { baseURL: `http://127.0.0.1:${drawPort}`, launchOptions: launchOptions(true) } }]),
    // The join flow once more in Firefox, which the group uses (#29). Needs Playwright's Firefox (the dev shell and cluster image have it).
    ...(process.env.LIBREGLOOM_FIREFOX && !process.env.LIBREGLOOM_URL ? [{ name: 'firefox', testMatch: 'acceptance.spec.ts', use: { browserName: 'firefox' as const, baseURL: url, launchOptions: { firefoxUserPrefs } } }] : []),
  ],
  webServer: [server(Number(port), drawAll), ...(drawAll ? [] : [server(drawPort, true)])],
});
