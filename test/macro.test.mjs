import test from "node:test";
import assert from "node:assert/strict";
import {
  parseNews,
  fred,
  brief,
  domestic,
  macroService,
  historical,
} from "../apps/server/macro.ts";
import { openStore } from "../apps/server/store.ts";
const now = Date.parse("2026-02-01T00:00:00Z");
test("国内公告排除外站、未来日期和重复链接", () => {
  const item = {
    TITLE: "政策",
    URL: "https://www.gov.cn/test",
    DOCRELPUBTIME: "2026-01-28",
  };
  assert.equal(
    parseNews(
      "gov",
      JSON.stringify([
        item,
        item,
        { ...item, URL: "https://other.test/" },
        { ...item, URL: "/b", DOCRELPUBTIME: "2026-03-01" },
      ]),
      now,
    ).length,
    1,
  );
});
test("海外公告按北京时间归日", () => {
  const item =
    "<item><title>FOMC</title><link><![CDATA[https://www.federalreserve.gov/test]]></link><pubDate>Wed, 28 Jan 2026 19:00:00 GMT</pubDate></item>";
  assert.equal(parseNews("fed", item, now)[0].day, "2026-01-29");
});
test("经济指标正负方向、同比基期和缺月", () => {
  assert.equal(
    domestic([{ title: "2025年12月份居民消费价格同比下降0.4%" }])[0].value,
    -0.4,
  );
  const metrics = fred(
    "prices",
    "2024-10-01,100\n2024-11-01,\n2024-12-01,110\n2025-10-01,110\n2025-11-01,119\n2025-12-01,121",
    now,
  );
  assert.equal(metrics[0].value, 10);
  assert.equal(
    brief({ at: now, feeds: [{ metrics, items: [] }] }).metrics[0].change,
    null,
  );
});
test("回看时不得使用未来采集的版本", () => {
  const db = openStore(":memory:"),
    service = macroService(db);
  db.put("macro", String(now), { at: now, feeds: [] });
  assert.equal(service.at(now - 1), null);
  assert.equal(historical(service.at(now), "2026-01-31"), null);
  assert.equal(service.at(now).at, now);
  db.db.close();
});
