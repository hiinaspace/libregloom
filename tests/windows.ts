import type { BrowserContext, Page } from '@playwright/test';

/**
 * Another page in the same context, in a window of its own.
 *
 * `context.newPage()` opens a tab, and Chromium runs every tab but the front one at about one frame a second. Input waits for a
 * frame, so on a table with three tabs each click on a tab behind took 2 s and each step of a drag 1 s (measured 2026-12-23).
 * Every window has a front tab, so pages opened here all run at full speed. They still share storage and BroadcastChannel.
 */
export async function newWindow(context: BrowserContext): Promise<Page> {
  const opener = context.pages()[0];
  if (!opener) return context.newPage();
  const cdp = await context.newCDPSession(opener);
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  const browser = await context.browser()!.newBrowserCDPSession();
  const opened = context.waitForEvent('page');
  await browser.send('Target.createTarget', { url: 'about:blank', newWindow: true, browserContextId: targetInfo.browserContextId });
  const page = await opened;
  await Promise.all([cdp.detach(), browser.detach()]);
  const size = opener.viewportSize();
  if (size) await page.setViewportSize(size);
  return page;
}
