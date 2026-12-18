// Run against the built offline HTML. A local ZIP argument exercises the base controls.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const browser = await chromium.launch({
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1250, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  await page.goto(pathToFileURL(process.argv[2]).href);
  const board = page.locator("main");
  const status = page.locator("output");
  const level = () => board.getAttribute("data-rooms");
  await page.locator("canvas").waitFor();
  if (process.argv[3]) {
    await page.setInputFiles("input", process.argv[3]);
    await page.locator("#cast").waitFor({ timeout: 5000 });
    assert.equal(
      await page.locator("#brass").getAttribute("aria-pressed"),
      "true",
    );
    const variants = new Set();
    for (const mode of ["plain", "brass", "bare"]) {
      await page.locator("#" + mode).click();
      variants.add((await board.screenshot()).toString("base64"));
    }
    assert.equal(variants.size, 3);
  }
  if (await page.locator("#harbor").count()) {
    const states = new Set();
    for (const id of ["harbor", "customs", "salvage", "stacked"]) {
      await page.locator("#" + id).click();
      assert.equal(
        await page.locator("#" + id).getAttribute("aria-pressed"),
        "true",
      );
      states.add((await board.screenshot()).toString("base64"));
    }
    assert.equal(states.size, 4);
    await page.keyboard.press("o");
    await page.waitForFunction(
      () => !document.querySelector("#reset").disabled,
    );
    assert.equal(await level(), "2");
    assert.ok(await page.locator("#advance").isDisabled());
    await page.keyboard.press("r");
    assert.equal(await level(), "1");
    for (const id of [
      "walk",
      "wall",
      "table",
      "wad",
      "rgb",
      "low",
      "full",
      "cut",
    ])
      await page.locator("#" + id).click();
    assert.ok(Number(await board.getAttribute("data-lowered")) > 0);
  } else {
    for (const [x, y, pattern] of [
      [476, 532, /Treasure/],
      [628, 488, /Spike trap/],
      [772, 391, /Bear trap/],
      [827, 546, /Gold pile/],
      [486, 434, /Blocked/],
      [620, 565, /Difficult/],
      [593, 322, /Open door/],
    ]) {
      await page.mouse.move(x, y);
      assert.match(await status.textContent(), pattern);
    }
    for (const [x, y, n] of [
      [593, 322, 2],
      [758, 289, 3],
    ]) {
      await page.mouse.move(x, y);
      assert.equal(await status.textContent(), "Open door");
      await page.mouse.click(x, y);
      await page.waitForFunction(
        (n) =>
          document.querySelector("main").dataset.rooms === String(n) &&
          document.querySelector("#reset").disabled === false,
        n,
        { timeout: 6000 },
      );
    }
    assert.ok(await page.locator("#advance").isDisabled());
    await page.locator("#reset").click();
    assert.equal(await level(), "1");
    await page.mouse.move(540, 490);
    await page.mouse.down();
    await page.mouse.move(925, 495, { steps: 8 });
    // Visibility is frozen until release, even after a large orbit.
    assert.equal(await board.getAttribute("data-lowered"), "1");
    await page.mouse.up();
    assert.equal(await level(), "1");
    assert.ok(Number(await board.getAttribute("data-lowered")) > 0);
    const clear = await board.screenshot();
    await page.locator("#full").click();
    assert.equal(await board.getAttribute("data-lowered"), "0");
    assert.ok(!clear.equals(await board.screenshot()));
    await page.locator("#fade").click();
    assert.ok(!clear.equals(await board.screenshot()));
    await page.locator("#low").click();
    assert.equal(await board.getAttribute("data-lowered"), "5");
    await page.mouse.move(620, 440);
    await page.mouse.down();
    await page.mouse.move(370, 630, { steps: 5 });
    await page.mouse.up();
    assert.equal(await board.getAttribute("data-lowered"), "5");
    for (let i = 1; i <= 5; i++) await page.keyboard.press(String(i));
  }
  assert.deepEqual(errors, []);
  console.log("Passages smoke test passed");
} finally {
  await browser.close();
}
