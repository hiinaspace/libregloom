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
  if (await page.locator("#approach").count()) {
    const cells = await page
      .locator("#room")
      .evaluate((el) => JSON.parse(el.textContent).camp.cells);
    const playable = cells.filter((c) => c.north != null);
    const positions = playable
      .map((c) => [c.x, -c.z])
      .concat(cells.flatMap((c) => c.perimeter ?? []));
    assert.equal(
      new Set(positions.map((p) => p.join(","))).size,
      positions.length,
    );
    assert.ok(cells.some((c) => c.meadow?.length));
    for (const n of [2, 3]) {
      await page.click("#advance");
      await page.waitForFunction(
        (n) =>
          document.querySelector("main").dataset.rooms === String(n) &&
          !document.querySelector("#reset").disabled,
        n,
      );
    }
    assert.ok(await page.isDisabled("#advance"));
    const size = await page.textContent("#footprint");
    await page.click("#low");
    assert.equal(
      Number(await board.getAttribute("data-lowered")),
      cells.filter((c) => c.crown).length,
    );
    await page.click("#border");
    assert.notEqual(await page.textContent("#footprint"), size);
    assert.equal(
      Number(await board.getAttribute("data-lowered")),
      cells.filter((c) => c.crown && !c.rim).length,
    );
    await page.click("#full");
    assert.equal(await board.getAttribute("data-lowered"), "0");
    await page.click("#reset");
    assert.equal(await level(), "1");
  } else if (await page.locator("#earth").count()) {
    await page.waitForFunction(
      () =>
        document.querySelector("main").dataset.frames?.split(",").length === 13,
    );
    await page.click("#ritualist");
    const angles = Array.from({ length: 13 }, () => new Set());
    for (let i = 0; i < 8; i++) {
      (await board.getAttribute("data-frames"))
        .split(",")
        .forEach((angle, k) => angles[k].add(angle));
      await page.click("#turn");
    }
    assert.deepEqual(angles.map((frames) => frames.size), Array(13).fill(8));
    await page.click("#paper");
    for (let i = 0; i < 8; i++) {
      assert.match(
        await board.getAttribute("data-frames"),
        /^[04](,[04]){12}$/,
      );
      await page.click("#turn");
    }
    await page.click("#paper");
    const layout = await page.locator("#room").evaluate((el) => {
      const { cells, mesh } = JSON.parse(el.textContent).crypt;
      const parts = new Set(
        Object.keys(mesh).map((k) => k.slice(k.indexOf(":") + 1)),
      );
      return {
        doors: cells
          .filter((c) => c.kind === "door")
          .map((c) => [c.room, c.to]),
        owned: cells.every((c, i) =>
          Object.keys(c.models ?? {}).every((part) =>
            parts.has(i + ":" + part),
          ),
        ),
      };
    });
    assert.deepEqual(layout, {
      doors: [
        [0, 1],
        [0, 2],
      ],
      owned: true,
    });
    for (const path of [
      [1, 2],
      [2, 1],
    ]) {
      const visible = [0];
      await page.click("#reset");
      assert.equal(await board.getAttribute("data-shown"), "0");
      for (const id of path) {
        await page.click(id === 1 ? "#earth" : "#frost");
        visible.push(id);
        await page.waitForFunction(
          (expected) =>
            document.querySelector("main").dataset.shown === expected &&
            !document.querySelector("#reset").disabled,
          visible.join(","),
        );
      }
      assert.ok(await page.isDisabled("#advance"));
      await page.click("#demon");
      await page.click("#onRubble");
      assert.equal(
        await page.getAttribute("#onRubble", "aria-pressed"),
        "true",
      );
      await page.click("#onRubble");
      await page.click("#shrine");
      await page.click("#table");
    }
  } else if (await page.locator("#sunken").count()) {
    // Every cut has an independently compiled base and upper solid.
    const boards = await page.locator("#room").evaluate((el) =>
      Object.values(JSON.parse(el.textContent)).map((room) => {
        const groups = new Set(
          Object.keys(room.mesh).map((k) => k.slice(k.indexOf(":") + 1)),
        );
        // World faces assigned by rectangular bounds used to leave fragments
        // floating in unrevealed rooms. Each prop now has its own BSP model.
        if (Object.keys(room.mesh).some((k) => /:[01]$/.test(k))) return false;
        for (const [i, c] of room.cells.entries()) {
          if (c.models?.prop && !groups.has(i + ":prop")) return false;
          if (c.kind === "water" && !room.mesh["pool:" + i + ":prop"])
            return false;
        }
        return room.cells.every((c, i) => {
          const expected =
            c.kind === "wall"
              ? ["base", "wall"]
              : c.kind === "door"
                ? ["frame", "left", "right"]
                : c.kind === "platform"
                  ? ["base"]
                  : [];
          return expected.every((part) => groups.has(i + ":" + part));
        });
      }),
    );
    assert.deepEqual(boards, [true, true, true, true, true]);
    const coastal = await page.locator("#room").evaluate((el) => {
      const { eclipse, vessel, cove } = JSON.parse(el.textContent);
      function bays(room, material) {
        return Object.keys(room.mesh).filter(
          (k) => k.startsWith(material + ":") && k.endsWith(":wall"),
        ).length;
      }
      // The two returns must touch the jambs on the approach side, even
      // while the room behind the door is still hidden.
      const sealed = [eclipse, vessel, cove].every(({ cells }) => {
        const walls = cells.filter((c) => c.kind === "wall");
        return (
          walls.some(
            (w) => Math.abs(w.axis[0] * w.axis[1]) > 0.1 && w.half[0] > 45,
          ) &&
          cells
            .filter((d) => d.kind === "door")
            .every((d) => {
              const [a, b] = d.axis;
              return (
                Math.abs(Math.hypot(a, b) - 1) < 1e-5 &&
                [-1, 1].every((sign) =>
                  walls.some((w) => {
                    if (w.room !== d.room || w.half[1] !== 5) return false;
                    const dx = w.x - d.x,
                      dz = w.z - d.z;
                    return (
                      Math.abs(dx * b + dz * a) < 0.01 &&
                      Math.abs(sign * (dx * a - dz * b) - w.half[0] - 23) < 0.01
                    );
                  }),
                )
              );
            })
        );
      });
      const [a, b] = vessel.cells.find(
        (c) => c.kind === "door" && c.to === 3,
      ).axis;
      return {
        sealed,
        diagonal: Math.abs(a * b) > 0.4,
        motifs: [
          bays(eclipse, "corona"),
          bays(eclipse, "crescent"),
          bays(eclipse, "stars"),
          bays(vessel, "canvas"),
          bays(vessel, "net"),
        ],
      };
    });
    assert.deepEqual(coastal, {
      sealed: true,
      diagonal: true,
      motifs: [1, 1, 1, 1, 1],
    });
    const shown = () => board.getAttribute("data-shown");
    const finish = async (n) => {
      await page.waitForFunction(
        (n) =>
          document.querySelector("main").dataset.rooms === String(n) &&
          !document.querySelector("#reset").disabled,
        n,
        { timeout: 5000 },
      );
    };
    for (const [name, total] of Object.entries({
      sunken: 3,
      barrow: 6,
      cove: 7,
      eclipse: 3,
      vessel: 4,
    })) {
      await page.locator("#" + name).click();
      assert.equal(await shown(), "0");

      for (let n = 2; n <= total; n++) {
        if (name === "barrow" && n === 3) {
          // Click a right-hand branch before the earlier left-hand rooms.
          const { x, y, width, height } = await board.boundingBox();
          const px = x + width / 2 + 0.13 * height,
            py = y + 0.31 * height;
          await page.mouse.move(px, py);
          assert.equal(await status.textContent(), "Open door");
          await page.mouse.click(px, py);
        } else await page.keyboard.press("o");
        await finish(n);
        if (name === "barrow" && n === 3) assert.equal(await shown(), "0,1,5");
      }
      assert.ok(await page.locator("#advance").isDisabled());
      for (const key of ["w", "e", "t", "k", "u", "c"])
        await page.keyboard.press(key);
      await page.keyboard.press("r");
      assert.equal(await shown(), "0");
    }
  } else if (await page.locator("#harbor").count()) {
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
    const { hasLoot, hasBench } = await page.locator("#room").evaluate((el) => {
      const { cells } = JSON.parse(el.textContent).crossing;
      return {
        hasLoot: cells.some((c) => c.models?.loot),
        hasBench: cells.some((c) => c.kind === "bench" && c.models?.obstacle),
      };
    });
    if (hasLoot) {
      for (const [x, y] of [[476, 532], [827, 546]]) {
        await page.mouse.move(x, y);
        assert.match(await status.textContent(), /Click to collect/);
        const before = await board.screenshot();
        await page.mouse.click(x, y);
        assert.match(await status.textContent(), /Click to restore/);
        assert.ok(!before.equals(await board.screenshot()));
        await page.mouse.click(x, y);
        assert.ok(before.equals(await board.screenshot()));
      }
      await page.mouse.click(476, 532);
    }
    const roster = process.argv[3]
      ? parseInt(await page.textContent("#cast"), 10)
      : 0;
    const visible = () => board.getAttribute("data-figures");
    assert.equal(await page.isVisible("#placement"), roster > 0);
    if (roster) {
      assert.ok(await page.isDisabled("#gate2"));
      await page.click("#gate1");
      assert.equal(await visible(), String(Math.min(2, Math.ceil(roster / 2))));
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
      if (n === 2 && hasBench) {
        const left = [577, 392];
        const right = [623, 376];
        await page.mouse.move(...left);
        assert.match(await status.textContent(), /bench · Click to clear/);
        const before = await board.screenshot();
        await page.mouse.click(...left);
        assert.match(await status.textContent(), /Clear floor/);
        await page.mouse.move(...right);
        assert.match(await status.textContent(), /Click to restore bench/);
        assert.ok(!before.equals(await board.screenshot()));
        await page.mouse.click(...right);
        await page.mouse.move(...left);
        assert.match(await status.textContent(), /bench · Click to clear/);
        assert.ok(before.equals(await board.screenshot()));
        await page.mouse.click(480, 410);
        assert.match(await status.textContent(), /Click to restore rock/);
        assert.ok(!before.equals(await board.screenshot()));
        await page.mouse.click(480, 410);
        assert.match(await status.textContent(), /Boulders · Click to clear/);
        assert.ok(before.equals(await board.screenshot()));
      }
      if (roster) {
        assert.equal(await visible(), String(Math.min(n * 2, roster)));
        if (n === 2) {
          await page.click("#gate2");
          assert.equal(await visible(), String(Math.min(3, Math.ceil(roster / 2))));
        }
      }
    }
    assert.ok(await page.locator("#advance").isDisabled());
    await page.locator("#reset").click();
    assert.equal(await level(), "1");
    if (hasLoot) {
      await page.mouse.move(476, 532);
      assert.match(await status.textContent(), /Click to collect/);
    }
    if (roster) {
      assert.equal(await page.getAttribute("#spread", "aria-pressed"), "true");
      assert.equal(await visible(), String(Math.min(6, roster)));
      assert.ok(await page.isDisabled("#gate2"));
    }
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
