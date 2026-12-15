import assert from 'node:assert/strict';
import { computeChips, aggregateDailyBars } from '../lib/kline.js';

function makeBars(n, fn) {
  const bars = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10);
    const b = fn(i, n);
    bars.push({ d, o: b.o ?? b.l, c: b.c, h: b.h, l: b.l, v: b.v });
  }
  return bars;
}

// 1) 数据不足 / 无法确定流通股本时返回 null
assert.equal(computeChips([], {}), null);
assert.equal(computeChips(makeBars(4, () => ({ c: 10, h: 10.5, l: 9.5, v: 1000 })), { floatShares: 1e7 }), null);
assert.equal(computeChips(makeBars(30, () => ({ c: 10, h: 10.5, l: 9.5, v: 0 })), { floatShares: 1e7 }), null);

// 2) 上升趋势：现价为区间最高，获利比例应接近 100%，平均成本位于区间内且偏向近期
const upBars = makeBars(90, (i) => {
  const l = 10 + i * 0.1;
  return { l, h: l + 0.5, c: l + 0.45, v: 20000 };
});
const up = computeChips(upBars, { floatShares: 20_000_000, bins: 120 });
assert.ok(up, '筹码结果不应为空');
assert.equal(up.asOf, upBars[89].d);
assert.equal(up.lookback, 90);
assert.equal(up.activeDays, 90);
assert.equal(up.bins, 120);
assert.ok(up.profitRatio > 99, `上升趋势获利比例应接近 100，实际 ${up.profitRatio}`);
assert.ok(up.avgCost > 14 && up.avgCost < up.range.high, `平均成本应在区间内偏上，实际 ${up.avgCost}`);
assert.ok(up.range.low <= up.cost90.low && up.cost90.low < up.cost90.high && up.cost90.high <= up.range.high);
assert.ok(up.cost90.low <= up.cost70.low && up.cost70.high <= up.cost90.high);
assert.ok(up.cost90.concentration > 0 && up.cost70.concentration <= up.cost90.concentration + 1e-9);
assert.ok(Array.isArray(up.levels) && up.levels.length >= 10);
const maxW = Math.max(...up.levels.map((l) => l.w));
assert.ok(Math.abs(maxW - 1) < 1e-6, 'levels 中最大权重应归一化为 1');
const sumS = up.levels.reduce((s, l) => s + l.s, 0);
assert.ok(sumS > 95 && sumS < 100.5, `筹码占比合计应约为 100，实际 ${sumS}`);
assert.equal(up.estimatedFloat, false);

// 3) 下降趋势：现价为区间最低，获利比例应很低
const downBars = makeBars(90, (i) => {
  const h = 20 - i * 0.1;
  return { l: h - 0.5, h, c: h - 0.45, v: 20000 };
});
const down = computeChips(downBars, { floatShares: 20_000_000 });
assert.ok(down.profitRatio < 20, `下降趋势获利比例应很低，实际 ${down.profitRatio}`);
assert.ok(down.avgCost > down.range.low && down.avgCost < down.range.high);

// 4) lookback 截断：只使用最近 N 根日线
const longBars = makeBars(250, (i) => {
  const l = 5 + i * 0.05;
  return { l, h: l + 0.3, c: l + 0.25, v: 5000 };
});
const lim = computeChips(longBars, { floatShares: 50_000_000, lookback: 60 });
assert.equal(lim.lookback, 60);
assert.equal(lim.activeDays, 60);
assert.equal(lim.asOf, longBars[249].d);
assert.ok(lim.range.low >= longBars[190].l - 1e-6, '截断窗口外的低价筹码不应参与计算');

// 5) 流通股本缺省时：优先用换手率反推，其次 3% 兜底并标记 estimatedFloat
const smallBars = makeBars(30, (i) => {
  const l = 10 + i * 0.05;
  return { l, h: l + 0.4, c: l + 0.3, v: 10000 };
});
const byTurnover = computeChips(smallBars, { turnoverPct: 5 });
assert.ok(byTurnover);
assert.ok(Math.abs(byTurnover.floatShares - (10000 * 100) / 0.05) <= 2, `换手率反推流通股本异常：${byTurnover.floatShares}`);
assert.equal(byTurnover.estimatedFloat, false);
const byFallback = computeChips(smallBars, {});
assert.ok(byFallback);
assert.equal(byFallback.estimatedFloat, true);
assert.ok(Math.abs(byFallback.floatShares - (10000 * 100) / 0.03) <= 2);

// 6) 一字板（最高价 = 最低价）不报错，且价格区间被展开
const flatBars = makeBars(30, (i) => ({ l: 10, h: 10, c: 10, v: 5000 }));
const flat = computeChips(flatBars, { floatShares: 10_000_000 });
assert.ok(flat);
assert.ok(flat.range.high > flat.range.low);
assert.equal(flat.activeDays, 30);
assert.ok(flat.avgCost >= 9.9 && flat.avgCost <= 10.1);

// 7) 停牌日（成交量为 0）不计入 activeDays，也不改变筹码分布
const withHalt = makeBars(40, (i) => {
  const l = 10 + i * 0.05;
  return { l, h: l + 0.4, c: l + 0.3, v: i % 4 === 0 ? 0 : 10000 };
});
const halted = computeChips(withHalt, { floatShares: 30_000_000 });
assert.ok(halted);
assert.equal(halted.lookback, 40);
assert.equal(halted.activeDays, 30);

console.log('kline.test.mjs OK');

// 跨年同周、跨月、节后首个交易日及未结束周期
const days = [
  { d: '2024-12-31', o: 8, c: 9, h: 11, l: 7, v: 12 },
  { d: '2025-01-02', o: 9, c: 10, h: 10, l: 6, v: 18 },
  { d: '2025-01-06', o: 10, c: 12, h: 13, l: 10, v: 25 },
];
assert.deepEqual(aggregateDailyBars(days, 'week'), [
  { d: '2025-01-02', o: 8, c: 10, h: 11, l: 6, v: 30, pct: 0 },
  { ...days[2], pct: 20 },
]);
assert.deepEqual(aggregateDailyBars(days, 'month'), [
  { ...days[0], pct: 0 },
  { d: '2025-01-06', o: 9, c: 12, h: 13, l: 6, v: 43, pct: 33.33 },
]);
