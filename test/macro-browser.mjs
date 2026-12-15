import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.goto((process.env.BASE || "http://127.0.0.1:8789") + "/research/");
  await page.getByText("查看政策原文").first().click();
  await page.locator(".news").first().waitFor();
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 850 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.getByRole("button", { name: "海外", exact: true }).click();
  await page.locator(".macro input").fill("美联储");
  assert.match(await page.locator(".news").first().innerText(), /美联储/);
  await page.locator(".macro input").fill("");
  await page.getByRole("button", { name: "国内政策" }).click();
  await page.locator(".news button").first().click();
  await page.getByText("政策与基本面线索").first().waitFor();
  await page.getByRole("button", { name: "每日复盘" }).click();
  await page.getByText("政策与经济背景").click();
  await page.getByText("当日宏观归档").first().waitFor();
  assert.deepEqual(errors, []);
  console.log("macro browser OK");
} finally {
  await browser.close();
}
