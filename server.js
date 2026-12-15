import {createAPI} from './apps/server/api.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchAllMarket, fetchStockMinutes, fetchIndexMinutes } from './lib/market.js';
import { SignalEngine, SIGNAL_GROUPS } from './lib/engine.js';
import { computeSession } from './lib/session.js';
import { buildRadar, buildHot, buildGroupCounts, computeBreadth } from './lib/analytics.js';
import { ThemeService } from './lib/themes.js';
import { getKline, getChips } from './lib/kline.js';
import { getStockAnalysis } from './lib/flow.js';
import { shTime } from './lib/time.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 8686);
const HOST = process.env.HOST || '127.0.0.1';

const engine = new SignalEngine();
const themeService = new ThemeService();
const clients = new Set();
let scanTimer = null;
let themeTimer = null;
let scanStartedAt = 0;

const state = {
  ready: false,
  feed: [],
  counts: {},
  groupCounts: { limit: 0, surge: 0, buy: 0, risk: 0 },
  nextId: 1,
  stocks: [],
  stocksMap: new Map(),
  indices: [],
  indexSpark: {},
  quoteDate: null,
  quoteTime: null,
  session: computeSession(new Date(), null),
  breadth: computeBreadth([]),
  meta: {
    lastScanAt: null,
    scanMs: null,
    sources: null,
    error: null,
  },
  lastError: null,
  scanning: false,
  nextScanAt: null,
  sparkFetchedAt: 0,
  sparkLoading: false,
  startedAt: Date.now(),
};

function buildMeta() {
  const feedTotal = Object.values(state.counts).reduce((a, b) => a + b, 0);
  return {
    lastScanAt: state.meta.lastScanAt,
    scanMs: state.meta.scanMs,
    stockCount: state.stocks.length,
    sources: state.meta.sources,
    feedTotal,
    intervalMs: state.session?.pollMs ?? 5000,
    nextScanAt: state.nextScanAt,
    dataDate: state.quoteDate,
    dataTime: state.quoteTime,
    error: state.lastError,
    serverNow: Date.now(),
    engine: '自研盘口异动引擎',
  };
}

function tagFields(tag) {
  const t = tag || {};
  return {
    theme: t.theme || null,
    themeCode: t.themeCode || null,
    themeKind: t.themeKind || null,
    themeHeat: t.themeHeat ?? null,
    themePct: t.themePct ?? null,
    industry: t.industry || null,
  };
}

function hotWithTags() {
  return buildHot(state.feed, state.stocksMap, 6).map((h) => ({ ...h, ...tagFields(themeService.getEventTag(h.code)) }));
}

function buildThemesPayload() {
  const themes = themeService.getSummary();
  const feedTags = {};
  for (const ev of state.feed) {
    const tag = themeService.getEventTag(ev.code);
    if (tag.theme) feedTags[ev.code] = tag;
  }
  return { themes, feedTags };
}

function marketPayload() {
  return {
    type: 'market',
    ready: state.ready,
    session: state.session,
    indices: state.indices,
    breadth: state.breadth,
    focus: state.lastError && state.focus ? {...state.focus,live:false,ready:false,stale:true} : state.focus,
    radar: buildRadar(state.counts),
    groupCounts: buildGroupCounts(state.counts),
    hot: hotWithTags(),
    meta: buildMeta(),
  };
}

function initPayload() {
  return {
    type: 'init',
    focus: state.focus,
    ready: state.ready,
    feed: state.feed,
    counts: state.counts,
    radar: buildRadar(state.counts),
    groupCounts: buildGroupCounts(state.counts),
    hot: hotWithTags(),
    breadth: state.breadth,
    indices: state.indices,
    indexSpark: state.indexSpark,
    session: state.session,
    meta: buildMeta(),
    groups: SIGNAL_GROUPS,
    themes: themeService.getSummary(),
  };
}

function sendTo(client, obj) {
  try {
    client.res.write(`data: ${JSON.stringify(obj)}\n\n`);
  } catch {
    clients.delete(client);
  }
}

function broadcast(obj) {
  if (!clients.size) return;
  const payload = `data: ${JSON.stringify(obj)}\n\n`;
  for (const c of clients) {
    try {
      c.res.write(payload);
    } catch {
      clients.delete(c);
    }
  }
}

async function refreshIndexSpark(force = false) {
  if (state.sparkLoading) return;
  if (!force && Date.now() - state.sparkFetchedAt < 60_000) return;
  state.sparkLoading = true;
  try {
    const spark = await fetchIndexMinutes();
    if (spark && Object.keys(spark).length) {
      state.indexSpark = spark;
      state.sparkFetchedAt = Date.now();
      broadcast({ type: 'spark', indexSpark: spark });
    }
  } catch {
    // 迷你走势失败不影响主流程
  } finally {
    state.sparkLoading = false;
  }
}

function scheduleNext(customDelay = null) {
  clearTimeout(scanTimer);
  const interval = state.ready ? (state.session?.pollMs ?? 5000) : 5000;
  const elapsed = Date.now() - scanStartedAt;
  const delay = customDelay ?? Math.max(400, interval - elapsed);
  state.nextScanAt = Date.now() + delay;
  scanTimer = setTimeout(() => { scanOnce(); }, delay);
}

async function scanOnce() {
  if (state.scanning) return;
  state.scanning = true;
  scanStartedAt = Date.now();
  const wasReady = state.ready;

  try {
    const data = await fetchAllMarket(state.stocksMap.size ? state.stocksMap : null);
    const now = Date.now();
    const tradeDate = data.quoteDate || state.quoteDate || engine.tradeDate || shTime(new Date(now)).date;
    const session = computeSession(new Date(now), data.quoteDate || state.quoteDate);
    const result = engine.process(data.stocks, now, session, tradeDate);
    const resetFeed = !wasReady || result.newDay;

    if (resetFeed) {
      state.feed = [];
      state.counts = {};
      state.groupCounts = { limit: 0, surge: 0, buy: 0, risk: 0 };
      state.nextId = 1;
    }

    const newEvents = [];
    for (const raw of result.events) {
      const ev = { ...raw, id: state.nextId++, snapshot: Boolean(result.snapshot) };
      Object.assign(ev, tagFields(themeService.getEventTag(ev.code)));
      newEvents.push(ev);
      state.counts[ev.type] = (state.counts[ev.type] || 0) + 1;
      state.groupCounts[ev.group] = (state.groupCounts[ev.group] || 0) + 1;
    }
    // 同一轮内按强度降序排在前面；新信号始终在旧信号之前
    state.feed = newEvents.concat(state.feed);
    if (state.feed.length > 500) state.feed.length = 500;

    state.stocks = data.stocks;
    state.stocksMap = data.map;
    state.indices = data.indices;
    state.quoteDate = data.quoteDate || state.quoteDate;
    state.quoteTime = data.quoteTime || state.quoteTime;
    state.session = session;
    state.breadth = computeBreadth(data.stocks);
    state.meta.lastScanAt = now;
    state.meta.scanMs = data.scanMs;
    state.meta.sources = data.sources;
    state.lastError = null;
    state.ready = true;
    research.refresh();

    if (resetFeed) {
      state.sparkFetchedAt = 0;
      broadcast(initPayload());
      refreshIndexSpark(true);
    } else {
      const market = marketPayload();
      broadcast(market);
      if (newEvents.length) broadcast({ type: 'signals', events: newEvents, market });
      if (Date.now() - state.sparkFetchedAt > 60_000) refreshIndexSpark();
    }
  } catch (err) {
    const message = err?.message || '行情获取失败';
    state.lastError = { message, at: Date.now() };
    if (!state.ready) {
      broadcast({ type: 'status', ready: false, error: state.lastError, session: state.session });
    } else {
      broadcast(marketPayload());
    }
  } finally {
    state.scanning = false;
    scheduleNext();
  }
}

async function refreshThemesLoop() {
  clearTimeout(themeTimer);
  let ok = false;
  try {
    ok = await themeService.refresh();
  } catch (err) {
    themeService.error = err?.message || '题材数据获取失败';
  }
  if (ok) {
    for (const ev of state.feed) {
      Object.assign(ev, tagFields(themeService.getEventTag(ev.code)));
    }
    research.refresh(true);
    broadcast({ type: 'themes', ...buildThemesPayload() });
  }
  const delay = ok ? (state.session?.isLive ? 12_000 : 60_000) : 10_000;
  themeTimer = setTimeout(refreshThemesLoop, delay);
}

/* ---------------- HTTP ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function quoteOf(s) {
  if (!s) return null;
  return {
    code: s.code,
    symbol: s.symbol,
    name: s.name,
    board: s.board,
    isST: s.isST,
    price: s.price,
    pct: s.pct,
    change: s.change,
    prevClose: s.prevClose,
    open: s.open,
    high: s.high,
    low: s.low,
    amount: s.amount,
    volume: s.volume,
    turnover: s.turnover,
    volumeRatio: s.volumeRatio,
    mainInflow: s.mainInflow,
    circMktCap: s.circMktCap,
    totalMktCap: s.totalMktCap,
    pe: s.pe,
    pb: s.pb,
    limitPct: s.limitPct,
    limitUp: s.limitUp,
    limitDown: s.limitDown,
    limitState: s.limitState,
    hasRange: s.hasRange,
    hasFlow: s.hasFlow,
    active: s.active,
    ...tagFields(themeService.getEventTag(s.code)),
  };
}

function handleSSE(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const client = { res };
  clients.add(client);
  sendTo(client, initPayload());
  const keepAlive = setInterval(() => {
    try { res.write(': keep-alive\n\n'); } catch { /* ignore */ }
  }, 15_000);
  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(client);
  });
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      ready: state.ready,
      clients: clients.size,
      session: state.session,
      lastScanAt: state.meta.lastScanAt,
      sources: state.meta.sources,
      stockCount: state.stocks.length,
      error: state.lastError,
      uptimeSec: Math.round((Date.now() - state.startedAt) / 1000),
      themes: {
        ready: themeService.ready,
        updatedAt: themeService.updatedAt,
        total: themeService.concepts.length,
        error: themeService.error,
      },
    });
  }
  if (p === '/api/state') {
    return sendJson(res, 200, initPayload());
  }
  if (p === '/api/quotes') {
    const raw = url.searchParams.get('codes') || '';
    const codes = [...new Set(raw.split(',').map((c) => c.trim().toLowerCase()).filter((c) => /^(sh|sz|bj)\d{6}$/.test(c)))].slice(0, 40);
    const quotes = codes.map((c) => quoteOf(state.stocksMap.get(c)));
    return sendJson(res, 200, { quotes, updatedAt: state.meta.lastScanAt });
  }
  if (p === '/api/stocks') {
    const stocks = state.stocks
      .filter((s) => s.active && s.price > 0)
      .sort((a, b) => b.amount - a.amount)
      .map((s) => [s.code, s.name, Number(s.pct.toFixed(2)), Math.round(s.amount / 1e4)]);
    return sendJson(res, 200, { stocks, updatedAt: state.meta.lastScanAt, count: stocks.length });
  }
  if (p === '/api/minutes') {
    const code = (url.searchParams.get('code') || '').toLowerCase();
    if (!/^(sh|sz|bj)\d{6}$/.test(code)) return sendJson(res, 400, { error: '股票代码格式不正确' });
    const stock = state.stocksMap.get(code) || null;
    const events = state.feed.filter((e) => e.code === code).slice(0, 24);
    let minutes = null;
    let minuteError = null;
    try {
      minutes = await fetchStockMinutes(code);
    } catch (err) {
      minuteError = err?.message || '分时数据暂不可用';
    }
    return sendJson(res, 200, {
      code,
      stock: stock ? quoteOf(stock) : null,
      events,
      themes: themeService.getStockThemes(code),
      prevClose: minutes?.prevClose ?? stock?.prevClose ?? null,
      series: minutes?.series || [],
      date: minutes?.date || state.quoteDate,
      minuteError,
    });
  }
  if (p === '/api/kline') {
    const code = (url.searchParams.get('code') || '').toLowerCase();
    const period = (url.searchParams.get('period') || 'day').toLowerCase();
    if (!/^(sh|sz|bj)\d{6}$/.test(code)) return sendJson(res, 400, { error: '股票代码格式不正确' });
    if (!['day', 'week', 'month'].includes(period)) return sendJson(res, 400, { error: 'K线周期仅支持 day / week / month' });
    const stock = state.stocksMap.get(code) || null;
    try {
      const kline = await getKline(code, period);
      let chips = null;
      let chipError = null;
      try {
        chips = await getChips(code, stock);
      } catch (err) {
        chipError = err?.message || '筹码分布计算失败';
      }
      return sendJson(res, 200, {
        code,
        period,
        bars: kline.bars,
        source: kline.source,
        chips,
        chipError,
        prevClose: stock?.prevClose ?? null,
        stock: stock ? quoteOf(stock) : null,
        dataDate: state.quoteDate,
      });
    } catch (err) {
      return sendJson(res, 502, { error: 'K线数据获取失败', detail: err?.message || '上游接口异常' });
    }
  }
  if (p === '/api/analysis') {
    const code = (url.searchParams.get('code') || '').toLowerCase();
    if (!/^(sh|sz|bj)\d{6}$/.test(code)) return sendJson(res, 400, { error: '股票代码格式不正确' });
    const stock = state.stocksMap.get(code) || null;
    try {
      const analysis = await getStockAnalysis(code, stock, { quoteDate: state.quoteDate });
      const events = state.feed.filter((e) => e.code === code).slice(0, 10);
      return sendJson(res, 200, {
        ...analysis,
        stock: stock ? quoteOf(stock) : null,
        themes: themeService.getStockThemes(code),
        events,
        session: state.session,
        quoteAt: state.meta.lastScanAt,
      });
    } catch (err) {
      return sendJson(res, 502, { error: '个股资金分析失败', detail: err?.message || '上游接口异常' });
    }
  }
  if (p === '/api/themes') {
    const sort = url.searchParams.get('sort') || 'heat';
    const q = url.searchParams.get('q') || '';
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 80);
    return sendJson(res, 200, themeService.listThemes({ sort, q, offset, limit }));
  }
  if (p === '/api/theme') {
    const code = (url.searchParams.get('code') || '').trim();
    if (!/^pt[0-9A-Za-z]+$/.test(code)) return sendJson(res, 400, { error: '题材代码格式不正确' });
    const board = themeService.getBoard(code);
    if (!board) return sendJson(res, 404, { error: '题材不存在或数据尚未加载完成' });
    let members = null;
    try {
      members = await themeService.ensureFull(code);
    } catch (err) {
      return sendJson(res, 502, { error: '题材成分股获取失败', detail: err?.message || '上游接口异常' });
    }
    if (!members) return sendJson(res, 404, { error: '题材不存在' });
    const codes = new Set(members.rows.map((r) => r.code));
    const constituents = members.rows.map((r) => {
      const s = state.stocksMap.get(r.code);
      const tag = themeService.getEventTag(r.code);
      return {
        code: r.code,
        name: s?.name || r.name,
        price: s?.price ?? r.price,
        pct: s?.pct ?? r.pct,
        change: s?.change ?? r.change,
        amount: s?.amount ?? r.amount,
        turnover: s?.turnover ?? r.turnover,
        volumeRatio: s?.volumeRatio ?? r.volumeRatio,
        mainInflow: s?.mainInflow ?? null,
        hasFlow: Boolean(s?.hasFlow),
        limitState: s?.limitState ?? 'normal',
        theme: tag.theme || null,
      };
    });
    const events = state.feed.filter((e) => codes.has(e.code)).slice(0, 12);
    let up = 0; let down = 0; let limitUp = 0; let limitDown = 0;
    for (const c of constituents) {
      if (c.pct > 0) up++; else if (c.pct < 0) down++;
      if (c.limitState === 'limitUp') limitUp++;
      if (c.limitState === 'limitDown') limitDown++;
    }
    return sendJson(res, 200, {
      theme: {
        ...themeService.compactBoard(board),
        count: members.total,
        matched: members.rows.length,
        full: members.full,
      },
      constituents,
      events,
      stats: {
        up, down, flat: constituents.length - up - down, limitUp, limitDown,
        basis: members.full ? 'all' : 'sampled',
      },
      updatedAt: themeService.updatedAt,
      fetchedAt: members.fetchedAt,
      quoteAt: state.meta.lastScanAt,
    });
  }
  if (p === '/api/index-minutes') {
    try {
      const spark = await fetchIndexMinutes();
      state.indexSpark = spark;
      state.sparkFetchedAt = Date.now();
      return sendJson(res, 200, { indexSpark: spark });
    } catch (err) {
      return sendJson(res, 200, { indexSpark: state.indexSpark, error: err?.message || '分时数据暂不可用' });
    }
  }
  return sendJson(res, 404, { error: '接口不存在' });
}

async function serveStatic(req, res, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400); res.end('Bad Request'); return;
  }
  if (pathname === '/research/') pathname = '/research/index.html';
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) throw new Error('not file');
    const ext = path.extname(filePath).toLowerCase();
    const content = await fs.promises.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
      'Content-Length': content.length,
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}

const research = createAPI(state, themeService, broadcast);
research.app.setNotFoundHandler(async (request, reply) => {
  reply.hijack();
  const req = request.raw, res = reply.raw;
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405); res.end('Method Not Allowed'); return;
    }
    if (url.pathname === '/api/stream') {
      handleSSE(req, res);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    await serveStatic(req, res, url);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '服务器内部错误', detail: err?.message || String(err) }));
    } else {
      try { res.end(); } catch { /* ignore */ }
    }
  }
});

await research.app.ready();
const server = research.app.server;
server.requestTimeout = 0;
server.headersTimeout = 30_000;
server.keepAliveTimeout = 65_000;

server.listen(PORT, HOST, () => {
  console.log(`\n  短线精灵 · A股全市场异动雷达`);
  console.log(`  ➜  http://localhost:${PORT}`);
  console.log(`  ➜  数据源：新浪财经（全市场快照） + 腾讯财经（资金/量比/分时/题材板块）`);
  console.log(`  ➜  启动扫描与题材数据加载中...\n`);
  research.startMacro();
  scanOnce();
  refreshThemesLoop();
});

process.on('SIGINT', () => {
  clearTimeout(scanTimer);
  clearTimeout(themeTimer);
  for (const c of clients) { try { c.res.end(); } catch { /* ignore */ } }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500);
});
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});
