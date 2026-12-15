import assert from 'node:assert/strict';
import { SignalEngine } from '../lib/engine.js';
import { limitInfo, finalizeStock, round2 } from '../lib/market.js';

const TRADING = { code: 'trading', isTrading: true, isLive: true };

function makeStock(code, name, price, prevClose, overrides = {}) {
  const { limitPct, board, isST, isNew } = limitInfo(code, name);
  const s = {
    code,
    symbol: code.slice(2),
    name,
    board,
    isST,
    isNew,
    limitPct,
    price,
    prevClose,
    open: prevClose,
    high: price,
    low: price,
    pct: (price / prevClose - 1) * 100,
    change: price - prevClose,
    volume: 1000000,
    amount: 100e6,
    turnover: 5,
    volumeRatio: 1.5,
    speed: 0,
    mainInflow: 1000,
    circMktCap: 100,
    totalMktCap: 120,
    pe: 20,
    pb: 3,
    tickTime: '10:00:00',
    hasRange: true,
    hasFlow: true,
    active: true,
    limitUp: null,
    limitDown: null,
    limitState: 'normal',
    source: 'test',
    ...overrides,
  };
  if (overrides.pct === undefined) s.pct = (price / prevClose - 1) * 100;
  finalizeStock(s);
  return s;
}

// 1) 涨跌幅限制口径
assert.equal(limitInfo('sh600000', '浦发银行').limitPct, 0.10);
assert.equal(limitInfo('sh600000', 'ST示例').limitPct, 0.05);
assert.equal(limitInfo('sz300001', '创业示例').limitPct, 0.20);
assert.equal(limitInfo('sz300002', 'ST创业').limitPct, 0.20);
assert.equal(limitInfo('sh688001', '科创示例').limitPct, 0.20);
assert.equal(limitInfo('bj920001', '北交示例').limitPct, 0.30);
assert.equal(limitInfo('sh600001', 'N新股').limitPct, null);
assert.equal(limitInfo('sh600001', 'C次新').limitPct, null);
const st = makeStock('sh600000', 'ST示例', 10.5, 10);
assert.equal(st.limitUp, 10.5);
assert.equal(st.limitState, 'limitUp');
const cy = makeStock('sz300001', '创业示例', 12, 10);
assert.equal(cy.limitUp, 12);
assert.equal(cy.limitState, 'limitUp');

// 2) 快照信号
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0); // 北京时间 10:00
  const a = makeStock('sh600001', '封板样例', 11, 10);
  const b = makeStock('sh600002', '普通样例', 10.2, 10);
  const res = engine.process([a, b], t0, TRADING, '2026-12-15');
  assert.equal(res.snapshot, true);
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].type, 'limit_up');
  assert.equal(res.events[0].code, 'sh600001');
  assert.equal(res.events[0].snapshot, true);
  assert.equal(res.events[0].strength, 95);
}

// 3) 炸板 -> 回封
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0);
  const a0 = makeStock('sh600001', '封板样例', 11, 10);
  engine.process([a0], t0, TRADING, '2026-12-15');
  const a1 = makeStock('sh600001', '封板样例', 10.9, 10);
  let res = engine.process([a1], t0 + 3000, TRADING, '2026-12-15');
  assert.ok(res.events.some((e) => e.type === 'break_board'), '应识别炸板');
  const a2 = makeStock('sh600001', '封板样例', 11, 10);
  res = engine.process([a2], t0 + 6000, TRADING, '2026-12-15');
  assert.ok(res.events.some((e) => e.type === 'reseal'), '应识别回封');
}

// 4) 1 分钟放量上攻：大笔买入 + 主力抢筹
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0);
  const base = makeStock('sz000001', '拉升样例', 10.0, 10.0, { high: 10.0, low: 10.0, amount: 100e6, mainInflow: 1000 });
  engine.process([base], t0, TRADING, '2026-12-15');
  let all = [];
  for (let i = 1; i <= 22; i++) {
    const price = round2(10 + 0.014 * i); // 63 秒后约 +3.1%
    const s = makeStock('sz000001', '拉升样例', price, 10.0, {
      high: price, low: 10.0, amount: 100e6 + i * 4.2e6, mainInflow: 1000 + i * 150, volumeRatio: 1.8,
    });
    const res = engine.process([s], t0 + i * 3000, TRADING, '2026-12-15');
    all = all.concat(res.events);
  }
  assert.ok(all.some((e) => e.type === 'big_buy'), '应识别大笔买入');
  assert.ok(all.some((e) => e.type === 'main_inflow'), '应识别主力抢筹');
  assert.ok(!all.some((e) => e.snapshot), '实时信号不应标记为快照');
}

// 5) 火箭发射（3 分钟急拉）
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0);
  const base = makeStock('sz000002', '火箭样例', 10.0, 10.0, { high: 10.0, low: 10.0, amount: 80e6, mainInflow: 500 });
  engine.process([base], t0, TRADING, '2026-12-15');
  let all = [];
  for (let i = 1; i <= 64; i++) {
    // 前 120 秒横盘，随后 70 秒急拉约 6.6%，满足 3 分钟与 1 分钟双窗口条件
    const price = i <= 40 ? 10.0 : round2(10 + 0.03 * (i - 40));
    const s = makeStock('sz000002', '火箭样例', price, 10.0, {
      high: price, low: 10.0, amount: 80e6 + i * 3e6, mainInflow: 500 + i * 40,
    });
    const res = engine.process([s], t0 + i * 3000, TRADING, '2026-12-15');
    all = all.concat(res.events);
  }
  assert.ok(all.some((e) => e.type === 'rocket'), '应识别火箭发射');
}

// 6) 高台跳水
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0);
  const base = makeStock('sz000003', '跳水样例', 10.7, 10.0, { high: 10.8, low: 10.0, amount: 120e6, mainInflow: 2000 });
  engine.process([base], t0, TRADING, '2026-12-15');
  let all = [];
  for (let i = 1; i <= 72; i++) {
    const price = i <= 12 ? 10.7 : round2(Math.max(10.0, 10.7 - 0.0118 * (i - 12))); // 约 70 秒内从 10.7 跌至 10.0
    const s = makeStock('sz000003', '跳水样例', price, 10.0, {
      high: 10.8, low: 10.0, amount: 120e6 + i * 2e6, mainInflow: 2000 - i * 20,
    });
    const res = engine.process([s], t0 + i * 3000, TRADING, '2026-12-15');
    all = all.concat(res.events);
  }
  assert.ok(all.some((e) => e.type === 'dive' || e.type === 'plunge'), '应识别跳水信号');
}

// 7) 午间休市不产生量价信号
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 3, 0, 0); // 11:00 北京时间
  const base = makeStock('sz000004', '午休样例', 10.0, 10.0, { high: 10.0, low: 10.0, amount: 60e6, mainInflow: 200 });
  engine.process([base], t0, TRADING, '2026-12-15');
  const LUNCH = { code: 'lunch', isTrading: false, isLive: false };
  let all = [];
  for (let i = 1; i <= 30; i++) {
    const price = round2(10 + 0.025 * i);
    const s = makeStock('sz000004', '午休样例', price, 10.0, { high: price, low: 10.0, amount: 60e6 + i * 8e6, mainInflow: 200 + i * 300 });
    const res = engine.process([s], t0 + i * 3000, LUNCH, '2026-12-15');
    all = all.concat(res.events);
  }
  assert.equal(all.length, 0, '午休期间不应产生量价异动');
}

// 8) 新交易日重置并生成新快照
{
  const engine = new SignalEngine();
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0);
  engine.process([makeStock('sh600001', '封板样例', 11, 10)], t0, TRADING, '2026-12-15');
  const t1 = t0 + 24 * 3600 * 1000;
  const res = engine.process([makeStock('sh600001', '封板样例', 11, 10)], t1, TRADING, '2026-12-16');
  assert.equal(res.newDay, true);
  assert.equal(res.snapshot, true);
  assert.equal(res.events[0].type, 'limit_up');
}

console.log('engine tests passed: 8/8');
