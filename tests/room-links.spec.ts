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
