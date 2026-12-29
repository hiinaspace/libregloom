// What a host can wrongly share: an offline table's link (this browser only), and the host's own address. LINK_SHOT=<dir> saves pictures.
import { expect, test } from '@playwright/test';
import { ready } from './play-helpers';

const out = process.env.LINK_SHOT;

for (const online of [false, true]) {
  test(`${online ? 'an online table does not call its link' : 'an offline table says its link is'} this browser only, and a friend with the host's address is told what to ask for`, async ({ page, browser }) => {
    await page.goto('/play.html?fixture=salt-vault');
    if (online) await page.getByLabel('Online (friends on other networks)').check();
    await page.getByRole('button', { name: 'Host this table' }).click();
    await ready(page);
    await expect(page.locator('#seats [data-testid="room-open"]')).toBeAttached({ timeout: 15_000 });
    await expect(page.locator('#seats [data-testid="offline-link"]')).toHaveCount(online ? 0 : 1);
    if (out) {
      if (!await page.locator('#seats [data-testid="room-link"]').isVisible()) await page.getByRole('button', { name: /^Seats, rulings/ }).click();
      await page.screenshot({ path: `${out}/${online ? 'online' : 'offline'}.png` });
    }
    // Another browser profile, as a friend's computer would be.
    const friend = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const theirs = await friend.newPage();
      await theirs.goto(page.url());
      await expect(theirs.locator('#flow-end')).toContainText('not an invitation');
      await expect(theirs.locator('#flow-end')).toContainText('Copy room link');
      expect(await theirs.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('libregloom-play')))).toEqual([]);
      if (out) await theirs.screenshot({ path: `${out}/friend.png` });
    } finally { await friend.close(); }
  });
}

test("a friend with a camp host's own address is told what to ask for, and a second look by the host still opens the camp", async ({ page, browser }) => {
  await page.goto('/camp.html?bundled');
  await page.getByLabel('Your name').fill('Host');
  await page.getByRole('button', { name: 'Pitch camp' }).click();
  await expect(page.getByTestId('room-link').first()).toBeVisible({ timeout: 30_000 });
  // The host's code is not in the address to be copied, and a reload still finds the game (#20).
  const address = page.url(), code = await page.evaluate(() => (history.state as { host: string }).host);
  expect(new URL(address).hash).toBe('#host&camp=1');
  expect(address).not.toContain(code.split('.')[1] ?? code);
  const friend = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const theirs = await friend.newPage();
    await theirs.goto(address);
    await expect(theirs.locator('#flow-end')).toContainText('not an invitation');
    if (out) await theirs.screenshot({ path: `${out}/friend-camp.png` });
  } finally { await friend.close(); }
  await page.reload();
  await expect(page.getByTestId('room-link').first()).toBeVisible({ timeout: 30_000 });
});

test("a table's host address carries no code, survives a reload, and hosts nothing anywhere else", async ({ page, browser }) => {
  await page.goto('/play.html?fixture=salt-vault&host'); await ready(page);
  expect(new URL(page.url()).hash).toBe('#host');
  await page.reload(); await ready(page);
  await expect(page.locator('#flow-end')).toBeHidden();
  const friend = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const theirs = await friend.newPage();
    await theirs.goto(page.url());
    await expect(theirs.locator('#flow-end')).toContainText('not an invitation');
    expect(await theirs.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('libregloom-play')))).toEqual([]);
  } finally { await friend.close(); }
});
