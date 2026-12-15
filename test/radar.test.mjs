import test from "node:test";
import assert from "node:assert/strict";
import { ThemeRadar, persistence } from "../packages/research/radar.ts";
import { themeIndex } from "../apps/server/theme-index.ts";
import { openStore } from "../apps/server/store.ts";

function scenario() {
  const radar = new ThemeRadar();
  const stocks = Array.from({ length: 105 }, (_, i) => ({
    code: "s" + i,
    name: "股票" + i,
    price: 100,
    high: 100,
    pct: 0,
    amount: 1e8,
    active: true,
  }));
  const group = stocks.slice(0, 5);
  const scan = (sec, changes = [], extra = {}) => {
    for (const [i, pct] of changes.entries()) {
      stocks[i].pct = pct;
      stocks[i].price = 100 + pct;
      stocks[i].high = Math.max(stocks[i].high, 100 + pct);
    }
    return radar.scan({
      day: "2026-12-15",
      time: "09:31:00",
      at: 100000 + sec * 1000,
      live: true,
      stocks,
      themes: [{ code: "A", name: "主线", score: 75, total: 5 }],
      members: new Map([["A", group]]),
      limits: {},
      ...extra,
    });
  };
  return { scan, radar, group, stocks };
}
test("先动与跟随分开统计，重复刷新不触发第二次", () => {
  const { scan } = scenario();
  scan(0);
  scan(15, [2]);
  const x = scan(18, [2.4, 1, 1, 1]);
  assert.equal(x.incoming[0].type, "集体启动");
  assert.equal(x.top[0].picks[0].follow, 3);
  assert.equal(x.top[0].picks[1].follow, 0);
  assert.equal(scan(18).incoming.length, 0);
  assert.equal(scan(24).incoming[0].type, "领涨联动");
  assert.equal(scan(27).incoming.length, 0);
});
test("大盘普涨和单股冲高不构成集体启动", () => {
  const { scan, stocks } = scenario();
  scan(0);
  assert.equal(
    scan(
      15,
      stocks.map(() => 2),
    ).incoming.length,
    0,
  );
  assert.equal(scan(30, [8, 2, 2, 2, 2]).incoming.length, 0);
});
test("启动后回落，只有再度联动才记录回流", () => {
  const { scan } = scenario();
  scan(0);
  scan(15, [2, 2, 2, 2, 2]);
  scan(30);
  const weak = scan(45, [0.4, 0.4, 0.4, 0.4, 0.4]);
  assert.equal(weak.top[0].phase, "分歧");
  assert.equal(scan(60, [2.5, 0.4, 0.4, 0.4, 0.4]).top[0].phase, "分歧");
  const back = scan(75, [3, 2, 2, 2, 2]);
  assert.ok(back.incoming.some((a) => a.type === "分歧回流"));
  assert.equal(back.top[0].phase, "回流");
});
test("断档、休市及跨日清空时间窗口，旧信号不跨日", () => {
  const { scan } = scenario();
  scan(0);
  scan(15, [1, 1, 1, 1]);
  assert.equal(scan(100, [4, 4, 4, 4]).incoming.length, 0);
  assert.equal(scan(115, [7, 7, 7], { live: false }).top[0].phase, "快照");
  assert.equal(scan(120, [9, 9, 9]).incoming.length, 0);
  assert.equal(scan(135, [], { day: "2026-12-16" }).alerts.length, 0);
});
test("高度重合的主题仅占一个位置，样本不足时跳过", () => {
  const { scan, group } = scenario();
  const x = scan(0, [], {
    themes: ["A", "B", "C"].map((code) => ({ code, name: code, score: 70 })),
    members: new Map([
      ["A", group],
      ["B", group.slice(1)],
      ["C", []],
    ]),
  });
  assert.equal(x.covered, 2);
  assert.equal(x.top.length, 1);
});
test("持续性只用前五条可见的历史归档，空缺不填零", () => {
  const scores = [80, 70, 40, 50, 90, 0].map((v) => new Map([["A", v]]));
  assert.equal(persistence("A", scores.slice(0, 1)), null);
  assert.deepEqual(persistence("A", scores), { days: 5, strong: 3, score: 63 });
});
test("题材索引只缓存代码，同日重载使用最新价，过期或缺失不混入", () => {
  const db = openStore(":memory:");
  const service = {
    ready: false,
    concepts: [{ code: "A" }],
    selectedCodes: ["A"],
    boardCache: new Map([
      ["A", { rows: [{ code: "s" }], full: true, total: 1 }],
    ]),
  };
  const stocks = new Map([["s", { price: 10, active: true }]]);
  themeIndex(service, db)("d1", stocks);
  service.selectedCodes = [];
  stocks.get("s").price = 11;
  const get = themeIndex(service, db);
  assert.equal(get("d1", stocks).map.get("A")[0].price, 11);
  assert.equal(get("d2", stocks).map.size, 0);
  db.db.close();
});

test("待更新成分不触发联动，切换股票需连续三次领先", () => {
  const { scan, group, stocks } = scenario();
  group.push(stocks[5], stocks[6]);
  scan(0);
  assert.equal(
    scan(15, [1, 1, 1], { pending: new Set(["A"]) }).incoming.length,
    0,
  );
  scan(18, [2, 1, 1]);
  scan(33, [2, 1, 1, 4]);
  const first = scan(36, [3, 2, 2, 8, 1, 1, 1]);
  assert.equal(
    first.incoming.some((x) => x.type === "疑似换位"),
    false,
  );
  scan(39);
  assert.equal(
    scan(42).incoming.some((x) => x.type === "疑似换位"),
    true,
  );
});
