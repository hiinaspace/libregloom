import { defineConfig } from '@playwright/test';

const port = process.env.LIBREGLOOM_TEST_PORT ?? '4187';
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests',
  // tests/engine is the headless suite (npm test).
  testIgnore: ['engine/**'],
  workers: 1,
  use: {
    viewport: { width: 1440, height: 900 },
    baseURL: url,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: `npm run dev -- --port ${Number(port)} --strictPort`,
    url,
    env: { VITE_TRYSTERO_RELAY: process.env.LIBREGLOOM_PUBLIC_RELAYS ? '' : 'ws://127.0.0.1:4189' },
  },
});
