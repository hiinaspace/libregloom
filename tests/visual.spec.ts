// The visual tier: the few checks that need the page to really rasterize (the rest of the suite runs on the no-draw build, see
// src/gl.ts). Everything here is tagged @visual, so `npm run test:visual` runs just these and the default suite runs them too.
import { expect, test } from '@playwright/test';

const canvasData = (page: import('@playwright/test').Page) => page.locator('#stage canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL());

test('the table really draws, and turning the camera changes the picture', { tag: '@visual' }, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/play.html?fixture=zoo/conditions-gallery&host=1');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'ready', { timeout: 30_000 });
  // A dark board with figures, tiles and torchlight does not compress to almost nothing the way a cleared canvas does.
  await expect.poll(async () => (await canvasData(page)).length, { timeout: 30_000 }).toBeGreaterThan(20_000);
  const before = await canvasData(page);
  const box = (await page.locator('#stage canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => canvasData(page), { timeout: 15_000 }).not.toBe(before);
  expect(errors).toEqual([]);
});

// Chrome falls back to software without saying so: check that the page got the renderer playwright.config.ts asked for.
test('the visual tier renders on the renderer it was asked for', { tag: '@visual' }, async ({ page }) => {
  await page.goto('/zoo.html');
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl')!;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  test.info().annotations.push({ type: 'renderer', description: renderer });
  console.log(`webgl renderer: ${renderer}`);
  if (process.env.LIBREGLOOM_TEST_GPU !== '0') expect(renderer).not.toMatch(/swiftshader|llvmpipe/i);
  else expect(renderer).toMatch(/swiftshader|llvmpipe|software/i);
});
