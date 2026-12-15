import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const width of [1360, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(12000);
    await p.goto((process.env.BASE || "http://127.0.0.1:8789") + "/research/");
    const click = (t) =>
      p.getByRole("button", { name: t, exact: true }).first().click();
    const wait = (t) => p.getByText(t, { exact: false }).first().waitFor();
    await wait("市场情绪");
    await p.locator("tbody tr").first().click();
    await wait("成分股");
    await p.locator(".detail .signal").first().click();
    await wait("策略匹配");
    await click("策略实验室");
    await wait("保存新版本");
    await click("回测中心");
    await p.locator("input[list]").fill("sh600519");
    await click("运行回测");
    await wait("策略净值");
    await click("每日复盘");
    await click("查询当日记录");
    await wait("本地摘要 ·");
    await click("龙头梯队");
    await wait("观察高度");
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(width, "passed");
    await p.close();
  }
} finally {
  await browser.close();
}
