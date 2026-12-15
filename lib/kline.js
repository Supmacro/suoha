/**
 * K 线抓取与筹码峰（CYQ）计算
 *
 * K 线：腾讯前复权接口（日/周/月），失败时回退新浪不复权日线，按需合成周线和月线。
 * 筹码峰：基于近 180 个交易日的日线 OHLC + 换手率，采用经典“换手衰减 + 三角形分布”模型：
 *   - 每个交易日，老筹码按当日换手率衰减（保留 1 - 换手率）；
 *   - 新增筹码按换手率比例，在当日 [最低价, 最高价] 区间内以三角形分布（峰值位于当日均价）铺开；
 *   - 迭代后得到当前价格区间的筹码分布，并据此计算获利比例、平均成本、90%/70% 成本区间与集中度。
 * 该模型为公开的筹码分布近似算法，不同行情软件的衰减系数与分布假设不同，结果仅供参考。
 */

import { fetchJson, num } from './market.js';

const UA_REF = { Referer: 'https://gu.qq.com/' };
const PERIODS = new Set(['day', 'week', 'month']);
const KLINE_COUNT = { day: 260, week: 160, month: 60 };
const KLINE_TTL = { day: 45_000, week: 180_000, month: 600_000 };
const CHIP_TTL = 5 * 60_000;
const CACHE_MAX = 240;

const klineCache = new Map();
const sinaHistory = new Map();
const chipCache = new Map();

function cacheGet(map, key, ttl) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(map, key, value) {
  if (map.size >= CACHE_MAX) {
    const first = map.keys().next().value;
    map.delete(first);
  }
  map.set(key, { at: Date.now(), value });
}

function round(n, digits = 3) {
  if (!Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
}

function normalizeRows(rows) {
  const bars = [];
  for (const row of rows || []) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const d = String(row[0] || '').slice(0, 10);
    const o = num(row[1]);
    const c = num(row[2]);
    const h = num(row[3]);
    const l = num(row[4]);
    const v = num(row[5]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (o === null || c === null || h === null || l === null || c <= 0 || h <= 0 || l <= 0) continue;
    bars.push({ d, o, c, h, l, v: v !== null ? Math.max(0, v) : 0 });
  }
  bars.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  // 去掉重复日期（前复权接口偶发重复行），保留后出现的一条
  const dedup = [];
  for (const b of bars) {
    if (dedup.length && dedup[dedup.length - 1].d === b.d) dedup[dedup.length - 1] = b;
    else dedup.push(b);
  }
  for (let i = 0; i < dedup.length; i++) {
    const prev = i > 0 ? dedup[i - 1].c : null;
    dedup[i].pct = prev && prev > 0 ? round((dedup[i].c / prev - 1) * 100, 2) : 0;
  }
  return dedup;
}

async function fetchTencentKline(code, period, count) {
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},${period},,,${count},qfq`;
  const json = await fetchJson(url, { headers: UA_REF, timeoutMs: 8000, retries: 1 });
  const node = json?.data?.[code];
  if (!node) throw new Error('腾讯 K 线返回为空');
  const rows = node[`qfq${period}`] || node[period];
  if (!Array.isArray(rows) || !rows.length) throw new Error('腾讯 K 线无数据');
  const bars = normalizeRows(rows);
  if (bars.length < 2) throw new Error('腾讯 K 线数据不足');
  return bars;
}

async function fetchSinaKline(code, count) {
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${code}&scale=240&ma=no&datalen=${count}`;
  const json = await fetchJson(url, { headers: { Referer: 'https://finance.sina.com.cn/' }, timeoutMs: 8000, retries: 1 });
  if (!Array.isArray(json)) throw new Error('新浪 K 线返回异常');
  // 新浪成交量单位为股，统一换算为手
  const rows = json.map((r) => [r.day, r.open, r.close, r.high, r.low, num(r.volume) !== null ? num(r.volume) / 100 : null]);
  const bars = normalizeRows(rows);
  if (bars.length < 2) throw new Error('新浪 K 线数据不足');
  return bars;
}

// 输入为已去重、升序的日线，周期标记为最后一个交易日。
export function aggregateDailyBars(daily, period) {
  const rows = [];
  let previousKey;
  for (const { d, o, c, h, l, v } of daily) {
    // Unix 纪元从周四开始，偏移三天使每周从周一开始。
    const day = Date.parse(d) / 86400000;
    const key = period === 'week' ? Math.floor((day + 3) / 7) : d.slice(0, 7);
    if (key !== previousKey) {
      rows.push([d, o, c, h, l, v]);
      previousKey = key;
    } else {
      const row = rows.at(-1);
      row[0] = d;
      row[2] = c;
      row[3] = Math.max(row[3], h);
      row[4] = Math.min(row[4], l);
      row[5] += v;
    }
  }
  return normalizeRows(rows);
}

/**
 * 获取 K 线（升序）
 * @param {string} code sh600519 / sz300750 / bj920000
 * @param {'day'|'week'|'month'} period
 */
export async function getKline(code, period = 'day') {
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) throw new Error('股票代码格式不正确');
  const p = PERIODS.has(period) ? period : 'day';
  const key = `${code}:${p}`;
  const cached = cacheGet(klineCache, key, KLINE_TTL[p]);
  if (cached) return cached;

  const count = KLINE_COUNT[p];
  let bars;
  let source = 'tencent';
  try {
    bars = await fetchTencentKline(code, p, count);
  } catch {
    let daily = cacheGet(sinaHistory, code, KLINE_TTL.day);
    if (!daily) {
      daily = await fetchSinaKline(code, p === 'day' ? count : 1500);
      if (p !== 'day') cacheSet(sinaHistory, code, daily);
    }
    bars = p === 'day' ? daily : aggregateDailyBars(daily, p);
    source = 'sina';
  }
  bars = bars.slice(-count);
  const value = { code, period: p, bars, source, fetchedAt: Date.now() };
  cacheSet(klineCache, key, value);
  return value;
}

/**
 * 计算筹码分布（CYQ）
 * @param {Array<{d:string,o:number,c:number,h:number,l:number,v:number}>} dailyBars 升序日线，v 单位为手
 * @param {object} opts
 * @param {number} [opts.currentPrice] 现价，默认取最后一根日线收盘价
 * @param {number} [opts.floatShares] 流通股本（股）
 * @param {number} [opts.turnoverPct] 最新换手率（%），用于在缺少流通股本时反推
 * @param {number} [opts.lookback=180] 参与计算的交易日数量
 * @param {number} [opts.bins=120] 价格分箱数量
 */
export function computeChips(dailyBars, opts = {}) {
  const bars = Array.isArray(dailyBars) ? dailyBars.filter((b) => b && b.c > 0 && b.h >= b.l) : [];
  if (bars.length < 5) return null;
  const lookback = Math.max(10, Math.min(240, opts.lookback || 180));
  const bins = Math.max(40, Math.min(240, opts.bins || 120));
  const windowBars = bars.slice(-lookback);
  const last = windowBars[windowBars.length - 1];
  const currentPrice = num(opts.currentPrice) > 0 ? num(opts.currentPrice) : last.c;

  // 流通股本：优先使用行情快照的流通市值/现价，其次用最新换手率反推，最后按 3% 换手假设兜底
  let floatShares = num(opts.floatShares);
  let estimatedFloat = false;
  if (!(floatShares > 0)) {
    const tp = num(opts.turnoverPct);
    if (tp > 0 && last.v > 0) {
      floatShares = (last.v * 100) / (tp / 100);
    } else if (last.v > 0) {
      floatShares = (last.v * 100) / 0.03;
      estimatedFloat = true;
    }
  }
  if (!(floatShares > 0)) return null;

  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (const b of windowBars) {
    if (b.l < minLow) minLow = b.l;
    if (b.h > maxHigh) maxHigh = b.h;
  }
  if (!(minLow > 0) || !(maxHigh >= minLow)) return null;
  if (maxHigh - minLow < 1e-6) {
    minLow *= 0.98;
    maxHigh *= 1.02;
  }
  const binW = (maxHigh - minLow) / bins;
  const centers = new Array(bins);
  for (let j = 0; j < bins; j++) centers[j] = minLow + (j + 0.5) * binW;

  const chips = new Float64Array(bins);
  let activeDays = 0;
  for (const b of windowBars) {
    if (!(b.v > 0)) continue;
    let t = (b.v * 100) / floatShares;
    if (!(t > 0)) continue;
    t = Math.min(0.95, Math.max(0.001, t));
    const decay = 1 - t;
    const avg = (b.h + b.l + b.c) / 3;
    const span = b.h - b.l;
    const dayDist = new Float64Array(bins);
    let sum = 0;
    if (span <= 1e-9) {
      // 一字板：全部筹码集中在单一价位
      let idx = Math.floor((avg - minLow) / binW);
      idx = Math.max(0, Math.min(bins - 1, idx));
      dayDist[idx] = 1;
      sum = 1;
    } else {
      const leftW = avg - b.l;
      const rightW = b.h - avg;
      for (let j = 0; j < bins; j++) {
        const p = centers[j];
        if (p < b.l || p > b.h) continue;
        let w;
        if (p <= avg) w = leftW > 1e-9 ? (p - b.l) / leftW : 1;
        else w = rightW > 1e-9 ? (b.h - p) / rightW : 1;
        if (w > 0) {
          dayDist[j] = w;
          sum += w;
        }
      }
      if (sum <= 0) {
        let idx = Math.floor((avg - minLow) / binW);
        idx = Math.max(0, Math.min(bins - 1, idx));
        dayDist[idx] = 1;
        sum = 1;
      }
    }
    for (let j = 0; j < bins; j++) {
      chips[j] = chips[j] * decay + (dayDist[j] / sum) * t;
    }
    activeDays++;
  }
  if (!activeDays) return null;

  let total = 0;
  for (let j = 0; j < bins; j++) total += chips[j];
  if (!(total > 0)) return null;

  let profit = 0;
  let avgCost = 0;
  let maxW = 0;
  for (let j = 0; j < bins; j++) {
    const w = chips[j] / total;
    chips[j] = w;
    if (centers[j] <= currentPrice) profit += w;
    avgCost += centers[j] * w;
    if (w > maxW) maxW = w;
  }

  const percentile = (p) => {
    const target = Math.max(0, Math.min(1, p));
    let acc = 0;
    for (let j = 0; j < bins; j++) {
      acc += chips[j];
      if (acc >= target) return centers[j];
    }
    return centers[bins - 1];
  };
  const zone = (lo, hi) => {
    const low = percentile(lo);
    const high = percentile(hi);
    return {
      low: round(low, 2),
      high: round(high, 2),
      concentration: high + low > 0 ? round(((high - low) / (high + low)) * 100, 2) : null,
    };
  };

  // 仅输出有筹码的价格区间，宽度压缩到有效范围；w 为相对最大权重的比例（0-1），便于前端绘制柱长
  let firstIdx = -1;
  let lastIdx = -1;
  for (let j = 0; j < bins; j++) {
    if (chips[j] > maxW * 0.004) {
      if (firstIdx < 0) firstIdx = j;
      lastIdx = j;
    }
  }
  if (firstIdx < 0) { firstIdx = 0; lastIdx = bins - 1; }
  const levels = [];
  for (let j = firstIdx; j <= lastIdx; j++) {
    levels.push({
      p: round(centers[j], 3),
      w: maxW > 0 ? round(chips[j] / maxW, 4) : 0,
      s: round(chips[j] * 100, 3),
    });
  }

  return {
    asOf: last.d,
    lookback: windowBars.length,
    activeDays,
    bins,
    currentPrice: round(currentPrice, 3),
    profitRatio: round(profit * 100, 2),
    avgCost: round(avgCost, 3),
    cost90: zone(0.05, 0.95),
    cost70: zone(0.15, 0.85),
    range: { low: round(minLow, 3), high: round(maxHigh, 3) },
    floatShares: Math.round(floatShares),
    estimatedFloat,
    levels,
  };
}

/**
 * 获取个股筹码分布（带缓存），内部按日线计算
 */
export async function getChips(code, stockInfo = null) {
  const key = code;
  const cached = cacheGet(chipCache, key, CHIP_TTL);
  if (cached) return cached;
  const daily = await getKline(code, 'day');
  const stock = stockInfo || {};
  let floatShares = null;
  const price = num(stock.price);
  const circMktCap = num(stock.circMktCap); // 亿元
  if (price > 0 && circMktCap > 0) floatShares = (circMktCap * 1e8) / price;
  const chips = computeChips(daily.bars, {
    currentPrice: price > 0 ? price : null,
    floatShares,
    turnoverPct: num(stock.turnover),
    lookback: 180,
    bins: 120,
  });
  if (!chips) return null;
  chips.source = daily.source;
  chips.computedAt = Date.now();
  cacheSet(chipCache, key, chips);
  return chips;
}

export function clearKlineCaches() {
  klineCache.clear();
  chipCache.clear();
}
