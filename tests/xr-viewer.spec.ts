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
            xrStudy: { ready: boolean; cards: number[]; mode: string; looks: string[]; cuts: number };
          }
        ).xrStudy,
    );
  await expect.poll(async () => (await read())?.ready).toBe(true);
  await expect(page.locator('#map')).toHaveValue('study');
  expect((await read()).looks).toEqual(['Standee Earth', 'Standee Frost', 'Standee Cultist', 'Standee Night']);
  // Hit the actual 3D controls. Each selection must be reflected in the DOM radio group.
  for (const [x, mode] of [
    [430, 'Ghost'],
    [540, 'Focus'],
    [660, 'Full'],
    [780, 'Low'],
    [320, 'Cut'],
  ] as const) {
    await page.mouse.click(x, 438);
    await expect(page.locator('#walls :checked')).toHaveValue(mode);
    expect((await read()).mode).toBe(mode);
  }
  const choose = async (mode: string) => {
    await page.getByRole('radio', { name: mode, exact: true }).check();
    await expect(page.locator('#walls :checked')).toHaveCount(1);
    await expect(page.locator('#walls :checked')).toHaveValue(mode);
  };
  await choose('Full');
  await expect.poll(async () => (await read()).cuts).toBe(0);
  await choose('Low');
  await expect.poll(async () => (await read()).cuts).toBe(22);
  for (const mode of ['Ghost', 'Focus', 'Cut']) await choose(mode);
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

test('@visual XR viewer mixes pack models and directional standees', async ({ page, request }) => {
  for (const file of ['crypt.json', 'camp.json', 'standees.zip']) {
    const r = await request.get('/private/gh2e-art/' + file);
    test.skip(!r.ok() || r.headers()['content-type']?.includes('html'), 'no private art');
    await r.dispose();
  }
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/xr.html');
  const cast = () => page.evaluate(() => (window as unknown as { xrStudy: { looks: string[] } }).xrStudy?.looks);
  await expect
    .poll(cast, { timeout: 15000 })
    .toEqual(['3D Bruiser', '3D Spellweaver', 'Standee Cultist', 'Standee Night']);
  await page.mouse.click(360, 628);
  await expect
    .poll(cast, { timeout: 15000 })
    .toEqual(['3D Cragheart', '3D Silent-Knife', 'Standee Earth', 'Standee Frost']);
  await expect(page.locator('#map')).toHaveValue('camp');
});
