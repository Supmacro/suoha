import { parseQuoteTimestamp, shTime } from './time.js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

export const INDEX_CODES = ['sh000001', 'sz399001', 'sz399006', 'sh000688', 'sh000300', 'bj899050'];
const SINA_PAGES = 60;
const TX_RANK_PAGES = 25;
const TX_RANK_PAGE_SIZE = 200;

export function num(v) {
  if (v === null || v === undefined || v === '' || v === '-') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function limitInfo(code, name = '') {
  const isBJ = code.startsWith('bj');
  const isSTAR = code.startsWith('sh688') || code.startsWith('sh689');
  const isChi = code.startsWith('sz300') || code.startsWith('sz301');
  const isST = /ST/i.test(name);
  const isNew = /^[NC][\u4e00-\u9fa5A-Za-z0-9]/.test(name.trim());
  let limitPct;
  if (isBJ) limitPct = 0.30;
  else if (isSTAR || isChi) limitPct = 0.20;
  else if (isST) limitPct = 0.05;
  else limitPct = 0.10;
  const board = isBJ ? '北交所' : isSTAR ? '科创板' : isChi ? '创业板' : '主板';
  return { limitPct: isNew ? null : limitPct, board, isST, isNew };
}

export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      try {
        results[i] = { ok: true, value: await worker(items[i], i) };
      } catch (err) {
        results[i] = { ok: false, error: err };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url, { headers = {}, timeoutMs = 8000, retries = 1 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, {
        headers: {
          'User-Agent': UA,
          Accept: '*/*',
          ...headers,
        },
      }, timeoutMs);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 150 + attempt * 200));
    }
  }
  throw lastErr;
}

async function fetchGbkText(url, { headers = {}, timeoutMs = 8000 } = {}) {
  const res = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': UA,
      Accept: '*/*',
      ...headers,
    },
  }, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  return new TextDecoder('gbk').decode(buf);
}

/* ---------------- 新浪：全市场 A 股快照（含北交所、ST、高低价） ---------------- */

function sinaPageUrl(page) {
  return `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page`;
}

async function fetchSinaAll() {
  const pages = Array.from({ length: SINA_PAGES }, (_, i) => i + 1);
  const results = await mapLimit(pages, 12, async (page) => {
    const text = await fetchWithTimeout(sinaPageUrl(page), {
      headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': UA },
    }, 8000).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    if (!text || text === 'null' || text.trim() === '') return [];
    const data = JSON.parse(text);
    return Array.isArray(data) ? data : [];
  });
  const rows = [];
  let failed = 0;
  for (const r of results) {
    if (r.ok) rows.push(...r.value);
    else failed++;
  }
  return { rows, failed };
}

/* ---------------- 腾讯：全市场排行（量比、主力净流入、换手、市值） ---------------- */

function txRankUrl(offset) {
  return `https://proxy.finance.qq.com/cgi/cgi-bin/rank/hs/getBoardRankList?board_code=aStock&sort_type=price&direct=down&offset=${offset}&count=${TX_RANK_PAGE_SIZE}`;
}

async function fetchTencentRankAll() {
  const offsets = Array.from({ length: TX_RANK_PAGES }, (_, i) => i * TX_RANK_PAGE_SIZE);
  const results = await mapLimit(offsets, 8, async (offset) => {
    const json = await fetchJson(txRankUrl(offset), {
      headers: { Referer: 'https://stockapp.finance.qq.com/' },
      timeoutMs: 8000,
      retries: 1,
    });
    return json?.data?.rank_list || [];
  });
  const rows = [];
  let failed = 0;
  for (const r of results) {
    if (r.ok) rows.push(...r.value);
    else failed++;
  }
  return { rows, failed };
}

/* ---------------- 腾讯：指数行情 ---------------- */

function parseTencentQuoteLine(line) {
  const m = line.match(/v_([a-z0-9]+)="([^"]*)"/i);
  if (!m) return null;
  const code = m[1];
  const f = m[2].split('~');
  if (f.length < 45) return null;
  return {
    code,
    name: f[1],
    price: num(f[3]),
    prevClose: num(f[4]),
    open: num(f[5]),
    volume: num(f[6]),
    timestampRaw: f[30],
    ts: parseQuoteTimestamp(f[30]),
    change: num(f[31]),
    pct: num(f[32]),
    high: num(f[33]),
    low: num(f[34]),
    amount: num(f[37]) !== null ? num(f[37]) * 10000 : null,
    turnover: num(f[38]),
    pe: num(f[39]),
    amplitude: num(f[43]),
    raw: f,
  };
}

export async function fetchIndexQuotes() {
  const text = await fetchGbkText(`https://qt.gtimg.cn/q=${INDEX_CODES.join(',')}`, {
    headers: { Referer: 'https://finance.qq.com/' },
    timeoutMs: 7000,
  });
  const out = [];
  for (const line of text.split(';')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const q = parseTencentQuoteLine(trimmed);
    if (!q || !q.code || !q.name) continue;
    out.push({
      code: q.code,
      name: q.name,
      price: q.price,
      prevClose: q.prevClose,
      open: q.open,
      high: q.high,
      low: q.low,
      change: q.change,
      pct: q.pct,
      amount: q.amount,
      timestampRaw: q.timestampRaw,
      dataDate: q.ts?.date || null,
      dataTime: q.ts?.time || null,
    });
  }
  const order = new Map(INDEX_CODES.map((c, i) => [c, i]));
  out.sort((a, b) => (order.get(a.code) ?? 99) - (order.get(b.code) ?? 99));
  return out;
}

/* ---------------- 腾讯：分时数据（指数 / 个股） ---------------- */

function parseMinuteLines(lines) {
  const series = [];
  let prevVol = 0;
  let prevAmt = 0;
  for (const line of lines || []) {
    const p = String(line).trim().split(/\s+/);
    if (p.length < 3) continue;
    const t = p[0];
    if (!/^\d{4}$/.test(t)) continue;
    // 只保留连续竞价时段，去掉盘后固定价格交易（15:01-15:30）
    if (t > '1500') continue;
    const price = num(p[1]);
    if (price === null) continue;
    const cumVol = num(p[2]) ?? 0; // 手
    const cumAmt = p.length >= 4 ? num(p[3]) : null; // 元
    const vol = Math.max(0, cumVol - prevVol);
    const amount = cumAmt !== null ? Math.max(0, cumAmt - prevAmt) : null;
    const avg = cumAmt !== null && cumVol > 0 ? cumAmt / (cumVol * 100) : null;
    series.push({ t, price, avg, vol, amount, cumVol, cumAmt });
    prevVol = cumVol;
    if (cumAmt !== null) prevAmt = cumAmt;
  }
  return series;
}

export async function fetchStockMinutes(code) {
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) throw new Error('invalid code');
  const url = `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`;
  const json = await fetchJson(url, {
    headers: { Referer: 'https://gu.qq.com/' },
    timeoutMs: 8000,
    retries: 1,
  });
  const node = json?.data?.[code];
  if (!node || !node.data) throw new Error('no minute data');
  const rawQt = node.qt?.[code];
  let prevClose = null;
  let qtInfo = null;
  if (Array.isArray(rawQt)) {
    prevClose = num(rawQt[4]);
    qtInfo = {
      name: rawQt[1],
      price: num(rawQt[3]),
      prevClose,
      open: num(rawQt[5]),
      high: num(rawQt[33]),
      low: num(rawQt[34]),
      amount: num(rawQt[37]) !== null ? num(rawQt[37]) * 10000 : null,
      turnover: num(rawQt[38]),
      volumeRatio: num(rawQt[49]),
      avgPrice: num(rawQt[51]),
      limitUp: num(rawQt[47]),
      limitDown: num(rawQt[48]),
    };
  }
  const series = parseMinuteLines(node.data.data);
  return {
    code,
    date: node.data.date || null,
    prevClose,
    series,
    qt: qtInfo,
  };
}

/**
 * 近 5 个交易日的分时数据（腾讯 day/query），按日期升序返回
 * 每根分钟线结构同 parseMinuteLines：{ t, price, avg, vol, amount, cumVol, cumAmt }
 */
export async function fetchFiveDayMinutes(code) {
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) throw new Error('invalid code');
  const url = `https://web.ifzq.gtimg.cn/appstock/app/day/query?code=${code}`;
  const json = await fetchJson(url, {
    headers: { Referer: 'https://gu.qq.com/' },
    timeoutMs: 9000,
    retries: 1,
  });
  const node = json?.data?.[code];
  const days = node?.data;
  if (!Array.isArray(days) || !days.length) throw new Error('no 5-day minute data');
  const rawQt = node.qt?.[code];
  const qtPrevClose = Array.isArray(rawQt) ? num(rawQt[4]) : null;
  const asc = days.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const out = [];
  for (let i = 0; i < asc.length; i++) {
    const day = asc[i];
    const bars = parseMinuteLines(day.data);
    if (bars.length < 5) continue;
    let prevClose = null;
    if (i > 0) {
      const prevLines = asc[i - 1]?.data || [];
      const lastLine = prevLines[prevLines.length - 1];
      if (lastLine) prevClose = num(String(lastLine).trim().split(/\s+/)[1]);
    }
    if (i === asc.length - 1 && qtPrevClose) prevClose = qtPrevClose;
    const rawDate = String(day.date || '');
    const date = rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate;
    out.push({ date, rawDate, prevClose, bars });
  }
  return out;
}

export async function fetchIndexMinutes() {
  const results = await Promise.allSettled(INDEX_CODES.map(async (code) => {
    const url = `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`;
    const json = await fetchJson(url, {
      headers: { Referer: 'https://gu.qq.com/' },
      timeoutMs: 8000,
      retries: 0,
    });
    const lines = json?.data?.[code]?.data?.data || [];
    const prices = parseMinuteLines(lines).map((x) => x.price).filter((x) => x !== null);
    if (!prices.length) return [code, []];
    // 采样约 60 个点，足够画迷你走势
    const step = Math.max(1, Math.floor(prices.length / 60));
    const sampled = [];
    for (let i = 0; i < prices.length; i += step) sampled.push(prices[i]);
    if (sampled[sampled.length - 1] !== prices[prices.length - 1]) sampled.push(prices[prices.length - 1]);
    return [code, sampled];
  }));
  const out = {};
  for (const r of results) {
    if (r.status === 'fulfilled') {
      const [code, prices] = r.value;
      out[code] = prices;
    }
  }
  return out;
}

/* ---------------- 合并行情 ---------------- */

function buildFromSina(row) {
  const code = String(row.symbol || '').toLowerCase();
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) return null;
  const price = num(row.trade) ?? 0;
  const prevClose = num(row.settlement) ?? (price - (num(row.pricechange) ?? 0));
  let high = num(row.high) ?? price;
  let low = num(row.low) ?? price;
  if (high > 0 && price > 0) {
    high = Math.max(high, price);
    low = low > 0 ? Math.min(low, price) : price;
  }
  const { limitPct, board, isST, isNew } = limitInfo(code, row.name || '');
  const volume = num(row.volume) ?? 0;
  const amount = num(row.amount) ?? 0;
  const stock = {
    code,
    symbol: code.slice(2),
    name: String(row.name || '').trim(),
    board,
    isST,
    isNew,
    limitPct,
    price,
    prevClose: prevClose > 0 ? prevClose : 0,
    open: num(row.open) ?? 0,
    high: high > 0 ? high : 0,
    low: low > 0 ? low : 0,
    pct: num(row.changepercent) ?? 0,
    change: num(row.pricechange) ?? 0,
    volume,
    amount,
    turnover: num(row.turnoverratio) ?? 0,
    volumeRatio: null,
    speed: null,
    mainInflow: null, // 万元
    circMktCap: num(row.nmc) !== null ? num(row.nmc) / 10000 : null, // 亿元
    totalMktCap: num(row.mktcap) !== null ? num(row.mktcap) / 10000 : null,
    pe: num(row.per),
    pb: num(row.pb),
    tickTime: row.ticktime || null,
    hasRange: true,
    hasFlow: false,
    active: volume > 0 || amount > 0,
    limitUp: null,
    limitDown: null,
    limitState: 'normal',
    source: 'sina',
  };
  finalizeStock(stock);
  return stock;
}

function applyTencent(row, stock) {
  if (!stock) return;
  const lb = num(row.lb);
  const zljlr = num(row.zljlr);
  const zsz = num(row.zsz);
  const ltsz = num(row.ltsz);
  const turnover = num(row.turnover); // 万元
  const hsl = num(row.hsl);
  if (lb !== null) stock.volumeRatio = lb;
  if (zljlr !== null) {
    stock.mainInflow = zljlr;
    stock.hasFlow = true;
  }
  const speed = num(row.speed);
  if (speed !== null) stock.speed = speed;
  if (zsz !== null && zsz > 0) stock.totalMktCap = zsz;
  if (ltsz !== null && ltsz > 0) stock.circMktCap = ltsz;
  if ((!stock.amount || stock.amount <= 0) && turnover !== null) stock.amount = turnover * 10000;
  if ((!stock.turnover || stock.turnover <= 0) && hsl !== null) stock.turnover = hsl;
  if (stock.price <= 0) stock.price = num(row.zxj) ?? 0;
  if (stock.pct === 0 && num(row.zdf) !== null) stock.pct = num(row.zdf);
  stock.hasFlow = stock.mainInflow !== null;
}

function buildFromTencent(row) {
  const code = String(row.code || '').toLowerCase();
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) return null;
  const price = num(row.zxj) ?? 0;
  const change = num(row.zd) ?? 0;
  const prevClose = price - change;
  const { limitPct, board, isST, isNew } = limitInfo(code, row.name || '');
  const stock = {
    code,
    symbol: code.slice(2),
    name: String(row.name || '').trim(),
    board,
    isST,
    isNew,
    limitPct,
    price,
    prevClose: prevClose > 0 ? prevClose : 0,
    open: 0,
    high: price,
    low: price,
    pct: num(row.zdf) ?? 0,
    change,
    volume: (num(row.volume) ?? 0) * 100, // 手 -> 股
    amount: (num(row.turnover) ?? 0) * 10000, // 万元 -> 元
    turnover: num(row.hsl) ?? 0,
    volumeRatio: num(row.lb),
    speed: num(row.speed),
    mainInflow: num(row.zljlr),
    circMktCap: num(row.ltsz),
    totalMktCap: num(row.zsz),
    pe: num(row.pe_ttm),
    pb: num(row.pn),
    tickTime: null,
    hasRange: false,
    hasFlow: num(row.zljlr) !== null,
    active: price > 0,
    limitUp: null,
    limitDown: null,
    limitState: 'normal',
    source: 'tencent',
  };
  finalizeStock(stock);
  return stock;
}

export function finalizeStock(stock) {
  if (stock.limitPct !== null && stock.prevClose > 0) {
    stock.limitUp = round2(stock.prevClose * (1 + stock.limitPct));
    stock.limitDown = round2(stock.prevClose * (1 - stock.limitPct));
  } else {
    stock.limitUp = null;
    stock.limitDown = null;
  }
  if (stock.active && stock.price > 0 && stock.limitUp !== null && stock.price >= stock.limitUp - 0.0049) {
    stock.limitState = 'limitUp';
  } else if (stock.active && stock.price > 0 && stock.limitDown !== null && stock.price <= stock.limitDown + 0.0049) {
    stock.limitState = 'limitDown';
  } else {
    stock.limitState = 'normal';
  }
  if (!stock.active) stock.limitState = 'normal';
  return stock;
}

/**
 * 抓取并合并全市场行情。
 * @param {Map<string, object>|null} prevMap 上一次成功快照，用于新浪部分分页失败时补齐
 */
export async function fetchAllMarket(prevMap = null) {
  const started = Date.now();
  const [sinaRes, txRes, idxRes] = await Promise.allSettled([
    fetchSinaAll(),
    fetchTencentRankAll(),
    fetchIndexQuotes(),
  ]);

  const sina = sinaRes.status === 'fulfilled' ? sinaRes.value : { rows: [], failed: SINA_PAGES, error: String(sinaRes.reason) };
  const tx = txRes.status === 'fulfilled' ? txRes.value : { rows: [], failed: TX_RANK_PAGES, error: String(txRes.reason) };
  const indices = idxRes.status === 'fulfilled' ? idxRes.value : [];

  const map = new Map();
  for (const row of sina.rows) {
    const s = buildFromSina(row);
    if (s) map.set(s.code, s);
  }

  // 新浪部分分页失败：用上一轮快照补齐，避免个股短暂消失
  if (sina.failed > 0 && prevMap) {
    for (const [code, s] of prevMap) {
      if (!map.has(code)) map.set(code, { ...s, _staleSina: true });
    }
  }

  // 腾讯排行：补充量比 / 主力净流入 / 换手 / 市值；新浪未覆盖的标的直接补入
  let txMatched = 0;
  for (const row of tx.rows) {
    const code = String(row.code || '').toLowerCase();
    const existing = map.get(code);
    if (existing) {
      // 新浪缺失分页补入的旧快照：用腾讯的最新价、涨跌幅覆盖，避免沿用上一轮价格
      if (existing._staleSina) {
        const p = num(row.zxj);
        const zd = num(row.zd);
        const pct = num(row.zdf);
        if (p !== null && p > 0) {
          existing.price = p;
          if (zd !== null) {
            existing.change = zd;
            existing.prevClose = p - zd > 0 ? p - zd : existing.prevClose;
          }
          if (pct !== null) existing.pct = pct;
          if (existing.high > 0) existing.high = Math.max(existing.high, p);
          if (existing.low > 0) existing.low = Math.min(existing.low, p);
          finalizeStock(existing);
        }
        delete existing._staleSina;
      }
      applyTencent(row, existing);
      txMatched++;
    } else {
      const s = buildFromTencent(row);
      if (s) {
        map.set(s.code, s);
        txMatched++;
      }
    }
  }

  // 腾讯失败时，保留上一轮的资金/量比字段，避免界面闪烁为空
  if (tx.failed > 0 && prevMap) {
    for (const [code, s] of map) {
      const prev = prevMap.get(code);
      if (prev && s.volumeRatio === null && prev.volumeRatio !== null) {
        s.volumeRatio = prev.volumeRatio;
        s.mainInflow = prev.mainInflow;
        s.hasFlow = prev.hasFlow;
        s.speed = prev.speed;
      }
    }
  }

  const stocks = [...map.values()];
  const firstIdx = indices[0] || null;
  const quoteDate = firstIdx?.dataDate || null;
  const quoteTime = firstIdx?.dataTime || null;

  const sinaOk = sina.rows.length > 0;
  const txOk = tx.rows.length > 0;
  if (!sinaOk && !txOk) {
    const err = new Error('行情数据源暂不可用');
    err.detail = { sina: sina.error || 'empty', tencent: tx.error || 'empty' };
    throw err;
  }

  return {
    stocks,
    map,
    indices,
    quoteDate,
    quoteTime,
    scanMs: Date.now() - started,
    sources: {
      sina: { ok: sinaOk, count: sina.rows.length, failedPages: sina.failed },
      tencent: { ok: txOk, count: tx.rows.length, failedPages: tx.failed, matched: txMatched },
    },
  };
}

export function fallbackDate() {
  return shTime().date;
}
