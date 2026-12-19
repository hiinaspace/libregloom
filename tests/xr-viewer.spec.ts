import { expect, test } from '@playwright/test';

test('@visual XR tabletop runs without private assets, switches wall modes and fills two slots', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.route('**/private/gh2e-art/**', (r) => r.fulfill({ status: 404 }));
  await page.goto('/xr.html');
  const read = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            xrStudy: { ready: boolean; cards: number[]; cuts: number };
          }
        ).xrStudy,
    );
  await expect.poll(async () => (await read())?.ready).toBe(true);
  await expect(page.locator('#map')).toHaveValue('study');
  await page.selectOption('#walls', 'Full');
  await expect.poll(async () => (await read()).cuts).toBe(0);
  await page.selectOption('#walls', 'Low');
  await expect.poll(async () => (await read()).cuts).toBe(22);
  for (const mode of ['Ghost', 'Focus', 'Cut']) await page.selectOption('#walls', mode);
  await expect.poll(async () => (await read()).cuts).toBeGreaterThan(0);
  // Real canvas clicks at the resting camera, independent of the raycaster's projection.
  await page.mouse.click(385, 535);
  await page.mouse.click(490, 535);
  await page.mouse.click(590, 535);
  expect((await read()).cards).toEqual([0, 1]);
  await page.click('#reset');
  expect((await read()).cards).toEqual([]);
  expect(errors).toEqual([]);
});
