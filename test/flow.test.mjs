import assert from 'node:assert/strict';
import { computeDarkSeries, judgeFlow } from '../lib/flow.js';

// ---------- judgeFlow ----------
{
  const r = judgeFlow({ mainRatio: 2.0, darkRatio: 1.0 });
  assert.equal(r.code, 'resonance_in');
  assert.equal(r.tone, 'bull');
  assert.ok(r.score > 50 && r.score <= 100);
  assert.ok(r.label && r.desc);
}
assert.equal(judgeFlow({ mainRatio: -2.0, darkRatio: 1.0 }).code, 'hidden_accum');
assert.equal(judgeFlow({ mainRatio: 2.0, darkRatio: -1.0 }).code, 'pump_distribute');
assert.equal(judgeFlow({ mainRatio: -2.0, darkRatio: -1.0 }).code, 'resonance_out');
assert.equal(judgeFlow({ mainRatio: -2.0, darkRatio: -1.0 }).tone, 'bear');
assert.equal(judgeFlow({ mainRatio: 0.3, darkRatio: 0.1 }).code, 'mild_in');
assert.equal(judgeFlow({ mainRatio: -0.3, darkRatio: -0.1 }).code, 'mild_out');
assert.equal(judgeFlow({ mainRatio: 0.1, darkRatio: 0.05 }).code, 'neutral');

// 阈值边界：|mainRatio| < 0.5 或 |darkRatio| < 0.4 时不算“共振”
assert.equal(judgeFlow({ mainRatio: 0.49, darkRatio: 2 }).code, 'mild_in');
assert.equal(judgeFlow({ mainRatio: 2, darkRatio: 0.39 }).code, 'mild_in');

// 缺失数据处理
const na = judgeFlow({ mainRatio: null, darkRatio: null });
assert.equal(na.code, 'unavailable');
assert.equal(na.score, null);
const onlyMain = judgeFlow({ mainRatio: 2, darkRatio: null });
assert.equal(onlyMain.code, 'mild_in');
const onlyDark = judgeFlow({ mainRatio: null, darkRatio: -2 });
assert.equal(onlyDark.code, 'mild_out');

// 评分区间限制在 0-100
assert.equal(judgeFlow({ mainRatio: 50, darkRatio: 50 }).score, 100);
assert.equal(judgeFlow({ mainRatio: -50, darkRatio: -50 }).score, 0);
assert.equal(judgeFlow({ mainRatio: 0, darkRatio: 0 }).score, 50);

// ---------- computeDarkSeries ----------
function makeMinuteBars(n, priceFn, opts = {}) {
  const bars = [];
  let cumVol = 0;
  let cumAmt = 0;
  for (let i = 0; i < n; i++) {
    const price = priceFn(i);
    const vol = opts.volFn ? opts.volFn(i) : 1000;
    const amount = vol * 100 * price;
    cumVol += vol;
    cumAmt += amount;
    const t = `${String(9 + Math.floor((30 + i) / 60)).padStart(2, '0')}:${String((30 + i) % 60).padStart(2, '0')}`;
    bars.push({ t, price, vol, amount: opts.noAmount ? null : amount, cumVol, cumAmt: opts.noCumAmt ? null : cumAmt });
  }
  return bars;
}

// 数据不足
assert.equal(computeDarkSeries([], 10), null);
assert.equal(computeDarkSeries(makeMinuteBars(9, () => 10), 10), null);

// 1) 价格恒定：无方向，暗盘净额应为 0，但活跃度 > 0
{
  const bars = makeMinuteBars(40, () => 10);
  const r = computeDarkSeries(bars, 10);
  assert.ok(r);
  assert.equal(r.dark, 0);
  assert.equal(r.activity > 0, true);
  assert.ok(r.activity < 100);
  assert.equal(r.series.length, 40);
  assert.equal(r.series[39].cum, 0);
  assert.equal(r.price, 10);
  assert.equal(r.pct, 0);
  assert.ok(r.amount > 0 && r.hiddenAmount > 0);
}

// 2) 持续上涨（价格高于累计均价 VWAP）：暗盘方向为正
{
  const bars = makeMinuteBars(40, (i) => 10 + i * 0.02);
  const r = computeDarkSeries(bars, 10);
  assert.ok(r.dark > 0, `上涨趋势暗盘应为正，实际 ${r.dark}`);
  assert.ok(r.ratio > 0);
  assert.ok(r.series[r.series.length - 1].cum > 0);
  // 累计序列单调不减
  for (let i = 1; i < r.series.length; i++) {
    assert.ok(r.series[i].cum >= r.series[i - 1].cum - 1e-9);
  }
  assert.ok(r.pct > 0);
}

// 3) 持续下跌（价格低于 VWAP）：暗盘方向为负
{
  const bars = makeMinuteBars(40, (i) => 20 - i * 0.04);
  const r = computeDarkSeries(bars, 20);
  assert.ok(r.dark < 0, `下跌趋势暗盘应为负，实际 ${r.dark}`);
  assert.ok(r.ratio < 0);
  assert.ok(r.pct < 0);
}

// 4) 放量分钟贡献更大：尾盘放量上涨应比均匀成交量产生更多暗盘净额
{
  const flatVol = makeMinuteBars(40, (i) => 10 + i * 0.02);
  const spikeVol = makeMinuteBars(40, (i) => 10 + i * 0.02, { volFn: (i) => (i >= 25 ? 4000 : 500) });
  const a = computeDarkSeries(flatVol, 10);
  const b = computeDarkSeries(spikeVol, 10);
  assert.ok(b.dark > 0);
  assert.ok(a.dark > 0);
  assert.ok(b.hiddenAmount > a.hiddenAmount, '放量应带来更高的隐蔽成交额');
}

// 5) 缺少 amount 时用 vol × 100 × price 估算
{
  const withAmt = computeDarkSeries(makeMinuteBars(30, (i) => 10 + i * 0.02), 10);
  const noAmt = computeDarkSeries(makeMinuteBars(30, (i) => 10 + i * 0.02, { noAmount: true }), 10);
  assert.ok(Math.abs(withAmt.dark - noAmt.dark) < 1e-6);
  assert.ok(Math.abs(withAmt.amount - noAmt.amount) < 1e-6);
}

// 6) 缺少累计成交额时 VWAP 退化为当前价（方向取分钟涨跌）
{
  const bars = makeMinuteBars(30, (i) => 10 + i * 0.02, { noCumAmt: true });
  const r = computeDarkSeries(bars, 10);
  assert.ok(r);
  assert.ok(r.dark > 0, '无 VWAP 时按分钟涨跌方向仍应识别为流入');
}

// 7) kappa 参数按比例缩放暗盘净额
{
  const bars = makeMinuteBars(30, (i) => 10 + i * 0.02);
  const r1 = computeDarkSeries(bars, 10, { kappa: 0.5 });
  const r2 = computeDarkSeries(bars, 10, { kappa: 1.0 });
  assert.ok(Math.abs(r2.dark - r1.dark * 2) < Math.max(1, Math.abs(r1.dark) * 0.01));
}

// 8) 单边一字涨停（分时价格不变，但 VWAP 低于现价）→ 视为承接，方向为正
{
  const bars = makeMinuteBars(30, () => 11);
  const r = computeDarkSeries(bars, 10);
  assert.equal(r.dark, 0);
  assert.equal(r.pct, 10);
}

console.log('flow.test.mjs OK');
