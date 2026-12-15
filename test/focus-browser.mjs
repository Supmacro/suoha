import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "msedge" });
const base = process.env.BASE || "http://127.0.0.1:8789";
try {
  for (const path of ["/", "/research/"]) {
    const page = await b.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + path);
    const radar = page.locator("mainline-radar");
    await radar.locator("button.stock").first().waitFor();
    for (const width of [1360, 390]) {
      await page.setViewportSize({ width, height: 850 });
      assert.equal(await radar.locator("article").count(), 3);
      const bounds = await radar.evaluate((e) => [
        e.getBoundingClientRect().right,
        innerWidth,
      ]);
      assert.ok(bounds[0] <= bounds[1] + 1);
      await radar.locator("[data-tab=events]").click();
      await radar
        .getByText(
          /当日暂无关键异动|集体启动|领涨联动|强度回落|分歧回流|疑似换位|联动延续/,
        )
        .first()
        .waitFor();
      await radar.locator("[data-tab=top]").click();
      if (process.env.SHOTS)
        await page.screenshot({
          path:
            ".mobile-build/" +
            (path === "/" ? "root" : "research") +
            width +
            ".png",
        });
    }
    await radar.locator("[data-stock]").first().click();
    await (
      path === "/" ? page.locator("#drawer.open") : page.getByText("策略匹配")
    ).waitFor();
    await page.reload();
    await radar.locator("[data-theme]").first().click();
    await (
      path === "/"
        ? page.locator("#themeDrawer.open")
        : page.locator("article.detail")
    ).waitFor();
    assert.deepEqual(errors, []);
    console.log(path, "passed");
    await page.close();
  }
} finally {
  await b.close();
}
