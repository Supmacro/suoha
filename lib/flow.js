/**
 * 指定个股资金分析：主力资金（明盘） + 暗盘资金（模型估算）
 *
 * 1. 主力资金（明盘）
 *    - 数据源：新浪财经资金流向接口
 *      今日分层：MoneyFlow.ssi_ssfx_flzjtj（超大单 / 大单 / 中单 / 小单 的流入、流出、成交额）
 *      历史逐日：MoneyFlow.ssl_qsfx_lscjfb（近 25 个交易日的分层净额）
 *    - 口径：主力净额 = 超大单净额 + 大单净额；净占比 = 主力净额 ÷ 当日成交额。
 *    - 备用：新浪不可用时退化为腾讯快照的主力净流入（无分层）。
 *
 * 2. 暗盘资金（隐蔽拆单估算，非真实成交数据）
 *    - 依据分时数据（每分钟成交额、价格、累计均价 VWAP）识别“低波动 + 放量”的隐蔽成交分钟：
 *        隐蔽度 h = clamp(1 - |分钟涨跌幅| / 0.40%, 0, 1)       —— 价格波动越小，越可能是拆单/承接
 *        放量度 e = clamp((分钟成交额 / 前 20 分钟中位成交额 - 0.8) / 1.7, 0, 1)
 *        方向 d   = 价格位于当日均价上方 → +1（承接），下方 → -1（派发），贴近均价时取分钟涨跌方向
 *        暗盘净额 = Σ 成交额 × h × e × d × κ（κ = 0.5）
 *    - 暗盘活跃度 = Σ 成交额 × h × e ÷ 当日成交额。
 *    - 今日暗盘为分时口径；近 5 日暗盘用腾讯五日分时数据按同一模型逐日计算。
 *    - 说明：A 股不存在公开的“暗盘”成交数据，本指标为量价行为模型估算，仅用于观察大单之外的隐蔽资金迹象。
 */

import { fetchJson, fetchStockMinutes, fetchFiveDayMinutes, num } from './market.js';

const SINA_REF = { Referer: 'https://finance.sina.com.cn/' };
const SINA_FLOW_TODAY = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssi_ssfx_flzjtj';
const SINA_FLOW_HIST = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_lscjfb';

const ANALYSIS_TTL = 6000;
const analysisCache = new Map();

function round2(n) {
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : null;
}
function round3(n) {
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 1000) / 1000 : null;
}
function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

/* ---------------- 新浪资金流 ---------------- */

async function fetchSinaToday(code) {
  const json = await fetchJson(`${SINA_FLOW_TODAY}?daima=${code}`, { headers: SINA_REF, timeoutMs: 8000, retries: 1 });
  if (!json || json.r0_in === undefined) throw new Error('新浪资金流返回为空');
  const tier = (k) => {
    const inflow = num(json[`${k}_in`]) ?? 0;
    const outflow = num(json[`${k}_out`]) ?? 0;
    const total = num(json[k]) ?? inflow + outflow;
    return { inflow, outflow, net: inflow - outflow, total };
  };
  const superL = tier('r0');
  const large = tier('r1');
  const medium = tier('r2');
  const small = tier('r3');
  const tiers = [
    { key: 'super', label: '超大单', ...superL },
    { key: 'large', label: '大单', ...large },
    { key: 'medium', label: '中单', ...medium },
    { key: 'small', label: '小单', ...small },
  ];
  const amount = tiers.reduce((s, t) => s + t.total, 0);
  const main = superL.net + large.net;
  const pct = num(json.changeratio);
  return {
    date: null,
    name: json.name || null,
    price: num(json.trade),
    pct: pct !== null ? round2(pct * 100) : null,
    tiers,
    main: round2(main),
    netAmount: round2(num(json.netamount) ?? 0),
    amount: round2(amount),
    mainRatio: amount > 0 ? round2((main / amount) * 100) : null,
  };
}

async function fetchSinaHistory(code, count = 25) {
  const json = await fetchJson(`${SINA_FLOW_HIST}?daima=${code}&num=${count}&sort=opendate&asc=0`, {
    headers: SINA_REF,
    timeoutMs: 8000,
    retries: 1,
  });
  if (!Array.isArray(json) || !json.length) throw new Error('新浪资金流历史为空');
  const rows = [];
  for (const r of json) {
    const date = String(r.opendate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const s = num(r.r0_net) ?? 0;
    const l = num(r.r1_net) ?? 0;
    const m = num(r.r2_net) ?? 0;
    const sm = num(r.r3_net) ?? 0;
    const amount = (num(r.r0) ?? 0) + (num(r.r1) ?? 0) + (num(r.r2) ?? 0) + (num(r.r3) ?? 0);
    const pct = num(r.changeratio);
    const main = s + l;
    rows.push({
      date,
      close: num(r.trade),
      pct: pct !== null ? round2(pct * 100) : null,
      superLarge: round2(s),
      large: round2(l),
      medium: round2(m),
      small: round2(sm),
      main: round2(main),
      netAmount: round2(num(r.netamount) ?? 0),
      amount: round2(amount),
      mainRatio: amount > 0 ? round2((main / amount) * 100) : null,
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows;
}

/**
 * 组装主力资金（明盘）数据；新浪失败时退回腾讯快照口径
 */
export async function buildMainFlow(code, stock = null, quoteDate = null) {
  let today = null;
  let history = [];
  let error = null;
  const [todayRes, histRes] = await Promise.allSettled([fetchSinaToday(code), fetchSinaHistory(code, 25)]);
  if (todayRes.status === 'fulfilled') today = todayRes.value;
  if (histRes.status === 'fulfilled') history = histRes.value;
  if (todayRes.status === 'rejected') error = todayRes.reason?.message || '新浪资金流暂不可用';

  // 历史中若已有当日数据，用于补齐日期
  const histLatest = history.length ? history[history.length - 1] : null;
  if (today) {
    today.date = histLatest?.date || quoteDate || null;
    if (histLatest && today.date === histLatest.date) {
      // 用同一数据源对齐当日值，避免两接口瞬时差异
      today.main = histLatest.main;
      today.netAmount = histLatest.netAmount;
      today.mainRatio = histLatest.mainRatio;
      if (histLatest.amount > 0) today.amount = histLatest.amount;
    }
    // 历史序列末尾替换/补入今日，保证 5/10/20 日累计包含当日
    // 今日收盘价/涨跌幅优先用行情快照（与页面其他模块一致），避免新浪与腾讯快照的瞬时差异
    if (num(stock?.price) > 0) {
      today.price = num(stock.price);
      if (num(stock.pct) !== null) today.pct = round2(num(stock.pct));
    }
    const rest = today.date ? history.filter((r) => r.date !== today.date) : history;
    const todayRow = {
      date: today.date || '',
      close: today.price ?? stock?.price ?? null,
      pct: today.pct ?? stock?.pct ?? null,
      superLarge: round2(today.tiers[0].net),
      large: round2(today.tiers[1].net),
      medium: round2(today.tiers[2].net),
      small: round2(today.tiers[3].net),
      main: today.main,
      netAmount: today.netAmount,
      amount: today.amount,
      mainRatio: today.mainRatio,
    };
    history = today.date
      ? rest.concat(todayRow).sort((a, b) => (a.date < b.date ? -1 : 1))
      : rest;
  }

  if (!today) {
    // 腾讯快照兜底：mainInflow 单位为万元
    const wan = num(stock?.mainInflow);
    if (wan === null) {
      return { available: false, source: null, error, today: null, history: [], sums: null };
    }
    const main = round2(wan * 10000);
    const amount = num(stock?.amount) ?? 0;
    const pct = num(stock?.pct);
    const date = quoteDate || '';
    today = {
      date,
      name: stock?.name || null,
      price: num(stock?.price),
      pct,
      tiers: null,
      main,
      netAmount: main,
      amount: round2(amount),
      mainRatio: amount > 0 ? round2((main / amount) * 100) : null,
    };
    history = [{
      date, close: num(stock?.price), pct, superLarge: null, large: null, medium: null, small: null,
      main, netAmount: main, amount: round2(amount), mainRatio: today.mainRatio,
    }];
    return {
      available: true,
      source: 'tencent',
      error,
      today,
      history: history.slice(-20),
      sums: { d5: main, d10: main, d20: main, days: 1 },
    };
  }

  const lastN = history.slice(-20);
  const sum = (n) => round2(lastN.slice(-n).reduce((s, r) => s + (num(r.main) ?? 0), 0));
  const sumAmount = (n) => lastN.slice(-n).reduce((s, r) => s + (num(r.amount) ?? 0), 0);
  const ratioOf = (n) => {
    const a = sumAmount(n);
    return a > 0 ? round2((sum(n) / a) * 100) : null;
  };
  return {
    available: true,
    source: 'sina',
    error: histRes.status === 'rejected' ? (histRes.reason?.message || '历史资金流暂不可用') : null,
    today,
    history: lastN,
    sums: {
      d5: sum(5),
      d10: sum(10),
      d20: sum(20),
      ratio5: ratioOf(5),
      ratio10: ratioOf(10),
      ratio20: ratioOf(20),
      days: lastN.length,
    },
  };
}

/* ---------------- 暗盘资金模型 ---------------- */

/**
 * 基于分时数据计算单日暗盘资金
 * @param {Array<{t:string,price:number,vol:number,amount:number|null,cumVol:number,cumAmt:number|null}>} bars
 * @param {number|null} prevClose 昨收
 * @param {{kappa?:number}} opts
 */
export function computeDarkSeries(bars, prevClose, opts = {}) {
  if (!Array.isArray(bars) || bars.length < 10) return null;
  const kappa = num(opts.kappa) ?? 0.5;
  const amts = bars.map((b) => {
    const a = num(b.amount);
    if (a !== null && a > 0) return a;
    return Math.max(0, (num(b.vol) || 0) * 100 * (num(b.price) || 0));
  });
  let totalAmt = 0;
  let hiddenAmt = 0;
  let cumDark = 0;
  const series = [];
  const prevP0 = num(prevClose) > 0 ? num(prevClose) : bars[0].price;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const a = amts[i];
    totalAmt += a;
    const prevP = i > 0 ? bars[i - 1].price : prevP0;
    const r = prevP > 0 ? (b.price / prevP - 1) * 100 : 0;
    const cumVol = num(b.cumVol) ?? 0;
    const cumAmt = num(b.cumAmt);
    const vwap = cumVol > 0 && cumAmt !== null && cumAmt > 0 ? cumAmt / (cumVol * 100) : b.price;
    // 前 20 分钟成交额中位数作为基准
    const win = [];
    for (let j = Math.max(0, i - 20); j < i; j++) {
      if (amts[j] > 0) win.push(amts[j]);
    }
    let base = a;
    if (win.length >= 5) {
      win.sort((x, y) => x - y);
      base = win[Math.floor(win.length / 2)];
    } else if (win.length) {
      base = win.reduce((s, x) => s + x, 0) / win.length;
    }
    const e = clamp((a / (base || 1) - 0.8) / 1.7, 0, 1);
    const h = clamp(1 - Math.abs(r) / 0.4, 0, 1);
    const dev = vwap > 0 ? ((b.price - vwap) / vwap) * 100 : 0;
    let dir = 0;
    if (dev > 0.03) dir = 1;
    else if (dev < -0.03) dir = -1;
    else if (Math.abs(r) > 0.005) dir = r > 0 ? 1 : -1;
    const hidden = a * h * e;
    hiddenAmt += hidden;
    const delta = hidden * dir * kappa;
    cumDark += delta;
    series.push({
      t: b.t,
      price: round3(b.price),
      dark: round2(delta),
      cum: round2(cumDark),
    });
  }
  const last = bars[bars.length - 1];
  return {
    dark: round2(cumDark),
    amount: round2(totalAmt),
    hiddenAmount: round2(hiddenAmt),
    activity: totalAmt > 0 ? round2((hiddenAmt / totalAmt) * 100) : 0,
    ratio: totalAmt > 0 ? round2((cumDark / totalAmt) * 100) : 0,
    pct: prevP0 > 0 ? round2((last.price / prevP0 - 1) * 100) : null,
    price: round3(last.price),
    prevClose: round3(prevP0),
    series,
  };
}

/**
 * 近 5 日暗盘资金（用腾讯五日分时按同一模型逐日计算）
 */
export async function buildDarkFlow(code, todayMinutes, todayPrevClose) {
  let fiveDay = [];
  let fiveDayError = null;
  try {
    fiveDay = await fetchFiveDayMinutes(code);
  } catch (err) {
    fiveDayError = err?.message || '五日分时暂不可用';
  }
  const days = [];
  for (const d of fiveDay) {
    const res = computeDarkSeries(d.bars, d.prevClose);
    if (!res) continue;
    days.push({
      date: d.date,
      dark: res.dark,
      activity: res.activity,
      ratio: res.ratio,
      amount: res.amount,
      pct: res.pct,
      price: res.price,
    });
  }
  days.sort((a, b) => (a.date < b.date ? -1 : 1));

  // 今日：优先用 minute/query 的分时（与个股分时图同源），失败时退回五日分时中的当日
  let today = null;
  if (Array.isArray(todayMinutes) && todayMinutes.length >= 10) {
    const res = computeDarkSeries(todayMinutes, todayPrevClose);
    if (res) {
      today = {
        date: days.length ? days[days.length - 1].date : null,
        dark: res.dark,
        amount: res.amount,
        hiddenAmount: res.hiddenAmount,
        activity: res.activity,
        ratio: res.ratio,
        pct: res.pct,
        price: res.price,
        series: res.series,
        source: 'minute',
      };
    }
  }
  if (!today && days.length) {
    const last = days[days.length - 1];
    today = { ...last, hiddenAmount: null, series: [], source: 'five-day' };
  }
  if (today && days.length) {
    // 用同一模型结果覆盖当日，保证“今日”与“近5日”一致
    const last = days[days.length - 1];
    if (last.date) today.date = last.date;
  }
  const days5 = days.slice(-5);
  return {
    available: Boolean(today),
    today,
    days: days5,
    sum5: days5.length ? round2(days5.reduce((s, d) => s + d.dark, 0)) : null,
    error: fiveDayError,
    model: {
      name: 'absorption-v1',
      kappa: 0.5,
      volThreshold: 0.4,
      window: 20,
    },
  };
}

/* ---------------- 结论判定 ---------------- */

/**
 * 根据主力（明盘）与暗盘资金占成交额比例给出资金结论
 * @param {{mainRatio:number|null, darkRatio:number|null, main?:number, dark?:number, amount?:number}} p
 */
export function judgeFlow(p) {
  const m = num(p?.mainRatio);
  const d = num(p?.darkRatio);
  if (m === null && d === null) {
    return { code: 'unavailable', label: '资金数据不足', tone: 'muted', score: null, desc: '暂未获取到有效的资金流数据，请稍后刷新重试。' };
  }
  const mr = m ?? 0;
  const dr = d ?? 0;
  const score = Math.round(clamp(50 + 5 * (clamp(mr, -10, 10) * 0.6 + clamp(dr, -12, 12) * 0.4), 0, 100));
  const mainStrong = Math.abs(mr) >= 0.5;
  const darkStrong = Math.abs(dr) >= 0.4;

  if (mainStrong && darkStrong && mr > 0 && dr > 0) {
    return {
      code: 'resonance_in', label: '明暗共振流入', tone: 'bull', score,
      desc: '明盘大单与暗盘隐蔽资金同步净流入，资金合力偏强；可结合股价位置与量能持续性观察。',
    };
  }
  if (mainStrong && darkStrong && mr < 0 && dr > 0) {
    return {
      code: 'hidden_accum', label: '明出暗进 · 疑似吸筹', tone: 'warn', score,
      desc: '明盘大单呈净流出，但暗盘资金净流入，可能是大单打压或洗盘、同时以拆单方式隐蔽承接；需结合股价所处位置判断。',
    };
  }
  if (mainStrong && darkStrong && mr > 0 && dr < 0) {
    return {
      code: 'pump_distribute', label: '明进暗出 · 疑似派发', tone: 'warn', score,
      desc: '明盘大单净流入，但暗盘资金明显净流出，存在大单承接、隐蔽拆单出货的迹象，追高需谨慎。',
    };
  }
  if (mainStrong && darkStrong && mr < 0 && dr < 0) {
    return {
      code: 'resonance_out', label: '明暗共振流出', tone: 'bear', score,
      desc: '明盘大单与暗盘隐蔽资金同步净流出，资金面偏弱，注意控制风险。',
    };
  }
  if (mr > 0.2 || dr > 0.2) {
    return {
      code: 'mild_in', label: '资金小幅偏多', tone: 'neutral', score,
      desc: '明盘或暗盘资金小幅净流入，但尚未形成明显合力，资金面以温和偏多为主。',
    };
  }
  if (mr < -0.2 || dr < -0.2) {
    return {
      code: 'mild_out', label: '资金小幅偏空', tone: 'neutral', score,
      desc: '明盘或暗盘资金小幅净流出，尚未形成明显共振，资金面以温和偏空为主。',
    };
  }
  return {
    code: 'neutral', label: '资金分歧观望', tone: 'neutral', score,
    desc: '明盘与暗盘资金均未出现明显方向，多空分歧，建议等待资金信号进一步明确。',
  };
}

/* ---------------- 汇总分析 ---------------- */

/**
 * 指定个股资金分析
 * @param {string} code
 * @param {object|null} stock 行情快照
 * @param {{quoteDate?:string}} opts
 */
export async function getStockAnalysis(code, stock = null, opts = {}) {
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) throw new Error('股票代码格式不正确');
  const cached = analysisCache.get(code);
  if (cached && Date.now() - cached.at < ANALYSIS_TTL) return cached.value;

  const [mainRes, minuteRes] = await Promise.allSettled([
    buildMainFlow(code, stock, opts.quoteDate || null),
    fetchStockMinutes(code),
  ]);

  let minutes = null;
  let minuteError = null;
  if (minuteRes.status === 'fulfilled') minutes = minuteRes.value;
  else minuteError = minuteRes.reason?.message || '分时数据暂不可用';

  const main = mainRes.status === 'fulfilled'
    ? mainRes.value
    : { available: false, source: null, error: mainRes.reason?.message || '资金流获取失败', today: null, history: [], sums: null };

  let dark;
  try {
    dark = await buildDarkFlow(code, minutes?.series || [], minutes?.prevClose ?? stock?.prevClose ?? null);
  } catch (err) {
    dark = { available: false, today: null, days: [], sum5: null, error: err?.message || '暗盘模型计算失败', model: { name: 'absorption-v1', kappa: 0.5, volThreshold: 0.4, window: 20 } };
  }

  const mainRatio = main.today?.mainRatio ?? null;
  const darkRatio = dark.today?.ratio ?? null;
  const verdict = judgeFlow({
    mainRatio,
    darkRatio,
    main: main.today?.main ?? null,
    dark: dark.today?.dark ?? null,
    amount: main.today?.amount ?? dark.today?.amount ?? null,
  });

  // 合并主力量级（明盘 + 暗盘估算）
  const combined = (main.today?.main !== null && main.today?.main !== undefined) || (dark.today?.dark !== null && dark.today?.dark !== undefined)
    ? round2((num(main.today?.main) ?? 0) + (num(dark.today?.dark) ?? 0))
    : null;

  const value = {
    code,
    dataDate: main.today?.date || opts.quoteDate || null,
    quoteAt: Date.now(),
    main,
    dark,
    summary: {
      main: main.today?.main ?? null,
      mainRatio,
      dark: dark.today?.dark ?? null,
      darkRatio,
      darkActivity: dark.today?.activity ?? null,
      combined,
      combinedRatio: (main.today?.amount ?? 0) > 0 && combined !== null ? round2((combined / main.today.amount) * 100) : null,
      verdict,
    },
    notes: {
      main: main.source === 'sina'
        ? '主力资金：新浪口径，主力净额 = 超大单 + 大单净额，净占比 = 主力净额 ÷ 当日成交额。'
        : '主力资金：新浪分层接口暂不可用，当前展示腾讯快照口径的主力净流入（无分层数据）。',
      dark: '暗盘资金为量价行为模型估算（低波动 + 放量分钟的承接/派发方向），并非真实成交数据；A 股不存在公开的“暗盘”成交。',
    },
    minuteError,
  };

  if (analysisCache.size > 80) {
    const first = analysisCache.keys().next().value;
    analysisCache.delete(first);
  }
  analysisCache.set(code, { at: Date.now(), value });
  return value;
}

export function clearFlowCache() {
  analysisCache.clear();
}
