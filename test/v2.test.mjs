import test from "node:test";
import assert from "node:assert/strict";
import { factors, overview, rankTheme } from "../packages/research/analysis.ts";
import {
  templates,
  evaluate,
  validate,
} from "../packages/research/strategy.ts";
import { simulate } from "../packages/research/backtest.ts";
import { openStore } from "../apps/server/store.ts";
import { createAPI } from "../apps/server/api.ts";
const bars = Array.from({ length: 65 }, (_, i) => ({
  d: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
  c: 10 + i / 10,
  o: 10 + i / 10,
  h: 11 + i / 10,
  l: 9 + i / 10,
  v: 100,
}));
test("均线窗口、前高与缺失值", () => {
  assert.equal(factors(bars.slice(0, 10)).MA20, null);
  assert.equal(factors(bars).MA5, 16.2);
  assert.equal(factors(bars).priorHigh, 17.3);
  assert.equal(factors(bars).ATR, 2);
});
test("晋级率仅统计昨日涨停，炸板排除回封", () => {
  const a = {
    code: "a",
    active: true,
    price: 11,
    amount: 1000,
    limitUp: 11,
    high: 11,
    pct: 10,
    limitState: "limitUp",
  };
  const m = overview([a, { ...a, code: "b", limitState: "normal" }], {
    limits: { a: 2, b: 1 },
    score: 50,
  });
  assert.equal(m.promotion, 50);
  assert.equal(m.brokenRate, 50);
  assert.equal(m.height, 3);
});
test("题材缺乏成分股不作为零分", () => {
  const t = rankTheme({ pct: 0, inflowRatio: 0, pctD5: 0 }, [], null);
  assert.equal(t.score, 50);
  assert.equal(t.breadth, null);
  assert.equal(t.change, null);
});
test("条件组、交叉、区间、空值、非法字段", () => {
  for (const s of templates) assert.ok(validate(s.conditions));
  const c = {
    type: "AND",
    children: [
      { field: "close", operator: "crossUp", value: "MA5" },
      {
        type: "OR",
        children: [
          { field: "pct", operator: "between", value: [1, 3], offset: 1 },
        ],
      },
    ],
  };
  assert.ok(validate(c));
  assert.ok(!evaluate(c, []).matched);
  assert.ok(
    evaluate(c, [
      { pct: 2, close: 5, MA5: 6 },
      { close: 7, MA5: 6 },
    ]).matched,
  );
  assert.ok(!validate({ field: "constructor", operator: "=", value: 1 }));
});
const st = { conditions: { field: "close", operator: ">", value: 0 } };
const opts = {
  start: bars[1].d,
  end: bars[9].d,
  capital: 100000,
  days: 1,
  position: 1,
  stop: 0.05,
  fee: 0.0003,
  slip: 0,
  tax: 0.0005,
};
test("信号次日买、T+1 卖出，费用和整手生效", () => {
  const r = simulate(bars, st, opts, 0.1);
  const t = r.trades[0];
  assert.equal(t.buy, bars[2].d);
  assert.equal(t.sell, bars[3].d);
  assert.equal(t.qty % 100, 0);
  assert.ok(t.pnl < t.qty * 0.1);
});
test("停牌、开盘封涨停不能买入，跌停延迟卖出", () => {
  const a = structuredClone(bars);
  a[2].v = 0;
  a[3].o = 12;
  a[5].o = 9;
  const r = simulate(a, st, opts, 0.1);
  assert.equal(r.blocked, 3);
  assert.equal(r.trades[0].buy, a[4].d);
  assert.equal(r.trades[0].sell, a[6].d);
});
test("不以未来题材填充过去信号", () => {
  const r = simulate(
    bars,
    { conditions: { field: "themeScore", operator: ">", value: 60 } },
    opts,
    0.1,
    new Map([[bars[8].d, { themeScore: 90 }]]),
  );
  assert.equal(r.trades.length, 0);
  assert.equal(r.holding.buy, bars[9].d);
});
test("同日同版本信号幂等", () => {
  const db = openStore(":memory:");
  const s = { day: "d", strategy: "s1", code: "a", version: 1 };
  assert.equal(db.save(s), 1);
  assert.equal(db.save(s), 0);
  assert.equal(db.save({ ...s, version: 2 }), 1);
  db.db.close();
});
test("API 策略版本并发、快照、题材详情和复盘", async () => {
  process.env.RESEARCH_DB = ":memory:";
  const s = {
    code: "sh600519",
    active: true,
    pct: 3,
    price: 10,
    high: 11,
    amount: 1e7,
    name: "测试",
  };
  const state = {
    quoteDate: "2025-01-02",
    quoteTime: "15:01:00",
    stocks: [s],
    stocksMap: new Map([[s.code, s]]),
    meta: {},
    indices: [],
  };
  const service = {
    concepts: [{ code: "T", name: "题材", pct: 3, pctD5: 3, inflowRatio: 1 }],
    boardCache: new Map(),
    fullCache: new Map(),
    ensureFull: async () => ({ rows: [s] }),
  };
  const { app, refresh } = createAPI(state, service, () => {});
  refresh();
  const request = (url, method = "GET", payload) =>
    app.inject({
      url: "/api/" + url,
      method,
      payload,
      headers: { host: "localhost" },
    });
  const body = (await request("strategies/s1")).json();
  assert.equal((await request("strategies/s1", "PUT", body)).json().version, 2);
  assert.equal((await request("strategies/s1", "PUT", body)).statusCode, 409);
  assert.equal((await request("strategies/s1/versions")).json().length, 2);
  assert.equal((await request("themes/T/stocks")).json()[0].code, s.code);
  assert.equal((await request("themes/T/history")).json().length, 1);
  assert.equal(
    (
      await request("reviews", "POST", { day: state.quoteDate, note: "复盘" })
    ).json().note,
    "复盘",
  );
  assert.equal(
    (await request("devices/register", "POST", { token: "bad" })).statusCode,
    400,
  );
  await app.close();
});
