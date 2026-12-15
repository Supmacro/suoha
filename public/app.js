import './focus.js';
const mainline = document.createElement('mainline-radar');
document.getElementById('focusRadar').append(mainline);
mainline.addEventListener('select', ({detail}) => {
  if (detail.stock) openDrawer(detail.stock);
  if (detail.theme) openTheme(detail.theme);
});
function renderFocus(snapshot) {mainline.data = snapshot;}

/* =========================================================
   短线精灵 · A-SHARE PULSE — 前端应用
   纯原生 ES Module，无外部依赖
   ========================================================= */

const $ = (id) => document.getElementById(id);

const DEFAULT_GROUPS = [
  { key: 'all', label: '全部' },
  { key: 'limit', label: '涨跌停' },
  { key: 'surge', label: '拉升' },
  { key: 'buy', label: '买入' },
  { key: 'risk', label: '风险' },
];
const DEFAULT_WATCHLIST = ['sh600519', 'sz300750', 'sz300308', 'sz300059'];
const FALLBACK_NAMES = {
  sh600519: '贵州茅台',
  sz300750: '宁德时代',
  sz300308: '中际旭创',
  sz300059: '东方财富',
};
const WATCH_KEY = 'pulse.watchlist.v1';
const SOUND_KEY = 'pulse.sound.v1';
const ANALYSIS_RECENT_KEY = 'pulse.analysis.recent.v1';

function loadRecentAnalysis() {
  try {
    const raw = JSON.parse(localStorage.getItem(ANALYSIS_RECENT_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((c) => typeof c === 'string' && /^(sh|sz|bj)\d{6}$/.test(c)).slice(0, 6);
  } catch {
    return [];
  }
}
function saveRecentAnalysis() {
  try { localStorage.setItem(ANALYSIS_RECENT_KEY, JSON.stringify(state.analysis.recent.slice(0, 6))); } catch { /* ignore */ }
}

const state = {
  ready: false,
  feed: [],
  radar: [],
  groupCounts: { limit: 0, surge: 0, buy: 0, risk: 0 },
  hot: [],
  breadth: null,
  indices: [],
  indexSpark: {},
  session: null,
  meta: null,
  groups: DEFAULT_GROUPS,
  filter: { group: 'all', type: null, highOnly: false, query: '', theme: null },
  themes: null,
  themeSort: 'heat',
  themeModalSort: 'heat',
  themeModalQuery: '',
  themeModalItems: [],
  themeModalTotal: 0,
  themeModalOffset: 0,
  themeModalToken: 0,
  themeCode: null,
  themeData: null,
  themeToken: 0,
  themeTimer: null,
  themeStockSort: 'flow',
  drawerThemes: null,
  watchlist: loadWatchlist(),
  quotes: {},
  stockIndex: null,
  stockIndexMap: new Map(),
  stockIndexAt: 0,
  visibleCount: 80,
  paused: false,
  buffer: [],
  pendingCount: 0,
  newIds: new Set(),
  radarExpanded: false,
  soundOn: loadSoundPref(),
  serverOffset: 0,
  connected: false,
  sse: null,
  lastBeepAt: 0,
  drawerCode: null,
  drawerStock: null,
  drawerEvents: [],
  drawerToken: 0,
  drawerTimer: null,
  chart: {
    mode: 'minute',
    series: [],
    prevClose: null,
    hoverIdx: -1,
    geom: null,
    chips: null,
    chipsOn: true,
    chipError: null,
    minuteLoading: false,
    minuteError: null,
    kline: null,
    klineLoading: false,
    klineError: null,
  },
  klineCache: {},
  analysis: {
    code: null,
    data: null,
    token: 0,
    loading: false,
    timer: null,
    recent: loadRecentAnalysis(),
    suggestItems: [],
    suggestIndex: -1,
    hover: { main: -1, dark: -1 },
    geom: { main: null, dark: null },
  },
  watchPollTimer: null,
  quotesLoading: false,
  suggestItems: [],
  suggestIndex: -1,
  sigCache: {},
  toastTimer: null,
};

/* ---------------- 基础工具 ---------------- */

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function loadWatchlist() {
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    if (raw === null) return [...DEFAULT_WATCHLIST];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [...DEFAULT_WATCHLIST];
    return [...new Set(arr.filter((c) => typeof c === 'string' && /^(sh|sz|bj)\d{6}$/.test(c)))];
  } catch {
    return [...DEFAULT_WATCHLIST];
  }
}

function saveWatchlist() {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(state.watchlist)); } catch { /* ignore */ }
}

function loadSoundPref() {
  try { return localStorage.getItem(SOUND_KEY) === '1'; } catch { return false; }
}

function saveSoundPref() {
  try { localStorage.setItem(SOUND_KEY, state.soundOn ? '1' : '0'); } catch { /* ignore */ }
}

function fmtPrice(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
  return Number(v).toFixed(2);
}

function fmtPct(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function pctClass(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'flat-text';
  const n = Number(v);
  return n > 0 ? 'up-text' : n < 0 ? 'down-text' : 'flat-text';
}

function fmtAmount(yuan) {
  if (yuan === null || yuan === undefined || !Number.isFinite(Number(yuan))) return '--';
  const n = Number(yuan);
  if (Math.abs(n) >= 1e12) return `${(n / 1e12).toFixed(2)}万亿`;
  if (Math.abs(n) >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (Math.abs(n) >= 1e4) return `${(n / 1e4).toFixed(0)}万`;
  return `${Math.round(n)}元`;
}

function fmtFlow(wan) {
  if (wan === null || wan === undefined || !Number.isFinite(Number(wan))) return '--';
  const n = Number(wan);
  if (Math.abs(n) < 0.5) return '0';
  const sign = n > 0 ? '+' : '-';
  const abs = Math.abs(n);
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(2)}亿`;
  return `${sign}${Math.round(abs)}万`;
}

function fmtYi(yi) {
  if (yi === null || yi === undefined || !Number.isFinite(Number(yi))) return '--';
  const n = Number(yi);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(2)}万亿`;
  return `${sign}${abs.toFixed(2)}亿`;
}

function fmtYiAbs(yi) {
  if (yi === null || yi === undefined || !Number.isFinite(Number(yi))) return '--';
  const abs = Math.abs(Number(yi));
  if (abs >= 10000) return `${(abs / 10000).toFixed(2)}万亿`;
  return `${abs.toFixed(2)}亿`;
}

function fmtMoney(yuan) {
  if (yuan === null || yuan === undefined || !Number.isFinite(Number(yuan))) return '--';
  const n = Number(yuan);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(0)}万`;
  if (abs < 1) return '0';
  return `${sign}${Math.round(abs)}元`;
}

function fmtMoneyAbs(yuan) {
  if (yuan === null || yuan === undefined || !Number.isFinite(Number(yuan))) return '--';
  const abs = Math.abs(Number(yuan));
  if (abs >= 1e8) return `${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(abs / 1e4).toFixed(0)}万`;
  return `${Math.round(abs)}元`;
}

/** 按量级自动选择图表单位：返回 { div, unit }，数值除以 div 即为该单位下的数值 */
function moneyScale(maxAbs) {
  if (!(maxAbs > 0)) return { div: 1e8, unit: '亿' };
  if (maxAbs >= 1e8) return { div: 1e8, unit: '亿' };
  if (maxAbs >= 1e4) return { div: 1e4, unit: '万' };
  return { div: 1, unit: '元' };
}

function fmtInt(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
  return Number(v).toLocaleString('zh-CN');
}

function fmtNum(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

function fmtRatio(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
  return Number(v).toFixed(2);
}

function pad2(n) { return String(n).padStart(2, '0'); }

function shParts(ts) {
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hh: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds(), dow: d.getUTCDay(),
  };
}

function shClock(ts) {
  const p = shParts(ts);
  return `${pad2(p.hh)}:${pad2(p.mm)}:${pad2(p.ss)}`;
}

function shDateLabel(ts) {
  const p = shParts(ts);
  return `${p.m}月${p.day}日 ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][p.dow]}`;
}

function fmtMinuteTime(t) {
  return `${t.slice(0, 2)}:${t.slice(2, 4)}`;
}

function formatCountdown(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00:00';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hh = Math.floor((total % 86400) / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  if (days > 0) return `${days}天 ${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

function debounce(fn, wait = 150) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function setText(id, text) {
  const el = $(id);
  if (el && el.textContent !== text) el.textContent = text;
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

function boardOf(code) {
  if (code.startsWith('bj')) return '北交所';
  if (code.startsWith('sh688') || code.startsWith('sh689')) return '科创板';
  if (code.startsWith('sz300') || code.startsWith('sz301')) return '创业板';
  return '主板';
}

/* ---------------- 时钟与交易时段 ---------------- */

function updateClock() {
  const now = Date.now() + state.serverOffset;
  setText('clockTime', shClock(now));
  setText('clockDate', `北京时间 · ${shDateLabel(now)}`);

  const pill = $('sessionPill');
  const label = $('sessionLabel');
  const sub = $('sessionSub');
  const s = state.session;
  if (!state.connected && !state.ready) {
    pill.dataset.tone = 'loading';
    label.textContent = '连接中';
    sub.textContent = '正在连接行情服务…';
    return;
  }
  if (!s) return;
  const toneMap = { trading: 'live', auction: 'auction', pre_open: 'auction', lunch: 'lunch', pre: 'lunch', closed: 'closed', holiday: 'closed', weekend: 'closed' };
  pill.dataset.tone = toneMap[s.code] || 'closed';
  label.textContent = s.label || '--';

  if (!state.ready) {
    sub.textContent = state.meta?.error ? '行情源重试中…' : '正在扫描全市场…';
    return;
  }
  if (s.code === 'trading') {
    const sec = Math.max(1, Math.round((state.meta?.intervalMs || 3000) / 1000));
    sub.textContent = `盘中扫描 · 每 ${sec} 秒全市场`;
  } else if (s.nextOpenAt) {
    const diff = s.nextOpenAt - now;
    const cd = diff > 0 ? formatCountdown(diff) : '等待开盘扫描';
    if (s.code === 'lunch') sub.textContent = `13:00 恢复交易 · ${cd}`;
    else if (s.code === 'pre' || s.code === 'auction' || s.code === 'pre_open') sub.textContent = `距开盘 ${cd}`;
    else sub.textContent = `距开盘 ${cd}`;
  } else {
    sub.textContent = s.nextOpenLabel || s.label || '';
  }
}

/* ---------------- 指数条 ---------------- */

function buildSparkSvg(code, prevClose) {
  const arr = (state.indexSpark?.[code] || []).filter((v) => Number.isFinite(v));
  if (arr.length < 2) return '<svg class="idx-spark" viewBox="0 0 108 26" preserveAspectRatio="none" aria-hidden="true"></svg>';
  const W = 108, H = 26, pad = 2;
  let min = Math.min(...arr);
  let max = Math.max(...arr);
  if (prevClose && Number.isFinite(prevClose)) {
    min = Math.min(min, prevClose);
    max = Math.max(max, prevClose);
  }
  if (max - min < 1e-6) { max += 0.01; min -= 0.01; }
  const n = arr.length;
  const pts = arr.map((v, i) => {
    const x = pad + (i / (n - 1)) * (W - pad * 2);
    const y = pad + ((max - v) / (max - min)) * (H - pad * 2);
    return [x, y];
  });
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const area = `${line} L${(W - pad).toFixed(1)} ${H} L${pad} ${H} Z`;
  return `<svg class="idx-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${area}" fill="currentColor" opacity=".12"/>
    <path d="${line}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function renderIndices() {
  const strip = $('indexStrip');
  if (!state.indices.length) {
    if (!strip.querySelector('.index-skeleton')) {
      strip.innerHTML = '<div class="index-skeleton"></div>'.repeat(6);
    }
    return;
  }
  strip.innerHTML = state.indices.map((idx) => {
    const dir = idx.pct > 0 ? 'up' : idx.pct < 0 ? 'down' : 'flat';
    return `<div class="index-cell ${dir}">
      <div class="idx-top">
        <span class="idx-name">${esc(idx.name)}</span>
        <span class="idx-pct">${fmtPct(idx.pct)}</span>
      </div>
      <div class="idx-mid">
        <strong class="idx-price">${fmtNum(idx.price, 2)}</strong>
        <span class="idx-chg">${idx.change > 0 ? '+' : ''}${fmtNum(idx.change, 2)}</span>
      </div>
      <div class="idx-bottom">
        ${buildSparkSvg(idx.code, idx.prevClose)}
        <span class="idx-amt">${idx.amount ? fmtAmount(idx.amount) : '--'}</span>
      </div>
    </div>`;
  }).join('');
}

/* ---------------- 盘面温度 ---------------- */

function renderPulse() {
  const b = state.breadth;
  if (!b) return;
  setText('upCount', fmtInt(b.up));
  setText('flatCount', fmtInt(b.flat));
  setText('downCount', fmtInt(b.down));
  setText('limitUpCount', fmtInt(b.limitUp));
  setText('limitDownCount', fmtInt(b.limitDown));
  setText('up5Count', fmtInt(b.up5));
  setText('down5Count', fmtInt(b.down5));
  setText('highVolCount', fmtInt(b.highVolRatio));

  const total = Math.max(1, b.up + b.flat + b.down);
  $('segUp').style.width = `${(b.up / total * 100).toFixed(2)}%`;
  $('segFlat').style.width = `${(b.flat / total * 100).toFixed(2)}%`;
  $('segDown').style.width = `${(b.down / total * 100).toFixed(2)}%`;

  setText('sentimentScore', String(b.sentiment));
  setText('sentimentLabel', b.sentimentLabel);
  const block = $('sentimentBlock');
  block.dataset.tone = b.sentimentTone || 'neutral';
  $('gaugeValue').style.strokeDashoffset = String(100 - Math.max(0, Math.min(100, b.sentiment)));
  setText('compBreadth', String(b.components?.breadth ?? '--'));
  setText('compLimit', String(b.components?.limit ?? '--'));
  setText('compMomentum', String(b.components?.momentum ?? '--'));

  setText('totalAmount', fmtAmount(b.totalAmount));
  const flowEl = $('totalMainInflow');
  flowEl.textContent = fmtYi(b.totalMainInflow);
  flowEl.className = b.totalMainInflow > 0 ? 'up-text' : b.totalMainInflow < 0 ? 'down-text' : '';

  const meta = state.meta;
  if (meta?.lastScanAt) {
    const stamp = shClock(meta.lastScanAt);
    const mode = state.session?.isTrading ? '盘中' : state.session?.code === 'closed' ? '收盘快照' : (state.session?.label || '快照');
    $('pulseUpdated').textContent = `${mode} · 最近扫描 ${stamp} · 全市场 ${fmtInt(meta.stockCount)} 只`;
  }
}

/* ---------------- 异动雷达 ---------------- */

function renderRadar() {
  const radar = state.radar || [];
  const total = state.meta?.feedTotal ?? radar.reduce((a, r) => a + r.count, 0);
  setText('radarTotal', `今日 ${fmtInt(total)} 条`);

  const listEl = $('radarList');
  const splitEl = $('radarSplit');
  const moreEl = $('radarMore');

  if (!radar.length) {
    splitEl.innerHTML = '';
    listEl.innerHTML = `<div class="radar-empty">${state.ready ? '等待今日第一轮扫描…' : '正在扫描全市场…'}</div>`;
    moreEl.hidden = true;
    return;
  }

  const sig = JSON.stringify([radar, state.filter.type, state.radarExpanded]);
  if (state.sigCache.radar === sig) return;
  state.sigCache.radar = sig;

  let bull = 0, bear = 0, warn = 0;
  for (const r of radar) {
    if (r.tone === 'bull') bull += r.count;
    else if (r.tone === 'bear') bear += r.count;
    else warn += r.count;
  }
  const toneTotal = Math.max(1, bull + bear + warn);
  splitEl.innerHTML = `
    <div class="radar-split-bar" aria-hidden="true">
      <span class="rs-bull" style="width:${(bull / toneTotal * 100).toFixed(1)}%"></span>
      <span class="rs-bear" style="width:${(bear / toneTotal * 100).toFixed(1)}%"></span>
      <span class="rs-warn" style="width:${(warn / toneTotal * 100).toFixed(1)}%"></span>
    </div>
    <div class="radar-split-legend">
      <span><i class="dot dot-bull"></i>偏多 <b>${bull}</b></span>
      <span><i class="dot dot-bear"></i>偏空 <b>${bear}</b></span>
      <span><i class="dot dot-warn"></i>警示 <b>${warn}</b></span>
    </div>`;

  const maxCount = Math.max(...radar.map((r) => r.count), 1);
  const shown = state.radarExpanded ? radar : radar.slice(0, 7);
  listEl.innerHTML = shown.map((r) => `
    <button class="radar-item ${state.filter.type === r.type ? 'active' : ''}" data-type="${esc(r.type)}" type="button" title="点击只看「${esc(r.label)}」">
      <span class="r-label"><i class="dot dot-${r.tone}"></i>${esc(r.label)}</span>
      <span class="r-track"><span class="r-fill ${r.tone}" style="width:${Math.max(5, r.count / maxCount * 100).toFixed(1)}%"></span></span>
      <span class="r-count">${r.count}</span>
    </button>`).join('');

  if (radar.length > 7) {
    moreEl.hidden = false;
    moreEl.textContent = state.radarExpanded ? '收起' : `展开全部 ${radar.length} 类信号`;
  } else {
    moreEl.hidden = true;
  }
}

/* ---------------- 热门异动股 ---------------- */

function renderHot() {
  const hot = state.hot || [];
  const sig = JSON.stringify(hot);
  if (state.sigCache.hot === sig) return;
  state.sigCache.hot = sig;
  const el = $('hotList');
  if (!hot.length) {
    el.innerHTML = `<div class="side-empty">${state.ready ? '暂无热门异动股' : '正在扫描全市场…'}</div>`;
    return;
  }
  el.innerHTML = hot.map((h, i) => `
    <button class="hot-row" data-code="${esc(h.code)}" type="button">
      <span class="hot-rank ${i < 3 ? 'top' : ''}">${pad2(i + 1)}</span>
      <div class="hot-main">
        <div class="hot-name"><strong>${esc(h.name)}</strong><span class="code">${esc(h.code)}</span></div>
        <div class="hot-meta">
          <span class="sig-badge mini ${esc(h.lastTone)}">${esc(h.lastLabel)}</span>
          <span class="hm-count">${h.count} 次异动</span>
        </div>
      </div>
      <div class="hot-right">
        <span class="pct ${pctClass(h.pct)}">${fmtPct(h.pct)}</span>
        <span class="hm-sub">${h.amount ? `成交 ${fmtAmount(h.amount)}` : `最高强度 ${h.strongest}`}</span>
      </div>
    </button>`).join('');
}

/* ---------------- 短线题材与资金流 ---------------- */

function flowCls(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'flat-text';
  const n = Number(v);
  return n > 0 ? 'up-text' : n < 0 ? 'down-text' : 'flat-text';
}

function findThemeSummary(code) {
  const t = state.themes;
  if (!t || !t.top) return null;
  for (const key of ['heat', 'inflow', 'outflow', 'pct']) {
    const found = (t.top[key] || []).find((b) => b.code === code);
    if (found) return found;
  }
  return null;
}

function renderThemes() {
  const grid = $('themeGrid');
  const tabs = $('themeTabs');
  const t = state.themes;
  const sort = ['heat', 'inflow', 'outflow', 'pct'].includes(state.themeSort) ? state.themeSort : 'heat';
  tabs.querySelectorAll('.ttab').forEach((b) => {
    const on = b.dataset.sort === sort;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (!t || !t.ready || !t.top) {
    grid.innerHTML = '<div class="theme-skeleton"></div>'.repeat(6);
    setText('themeAllCount', '--');
    setText('themeMeta', t?.error ? '题材数据加载失败，稍后自动重试' : '概念板块 · 腾讯口径 · 加载中…');
    return;
  }
  setText('themeAllCount', t.total ? String(t.total) : '--');
  setText('themeMeta', `概念板块 ${t.total} 个 · 剔除 ${t.styleExcluded} 个风格类 · 资金流为腾讯口径`);
  const items = t.top[sort] || [];
  if (!items.length) {
    grid.innerHTML = '<div class="theme-empty" style="grid-column:1/-1">暂无题材数据</div>';
    return;
  }
  const maxAbs = Math.max(...items.map((b) => Math.abs(b.mainInflow || 0)), 0.01);
  grid.innerHTML = items.map((b, i) => {
    const flow = Number(b.mainInflow) || 0;
    const dir = flow >= 0 ? 'up' : 'down';
    const barW = Math.max(5, Math.min(100, (Math.abs(flow) / maxAbs) * 100));
    const leader = b.leader
      ? `${esc(b.leader.name)}<b class="${pctClass(b.leader.pct)}">${fmtPct(b.leader.pct)}</b>`
      : '—';
    return `<button class="theme-item flow-${dir}" data-code="${esc(b.code)}" type="button" aria-label="${esc(b.name)} 题材详情">
      <div class="ti-top">
        <span class="ti-rank">${pad2(i + 1)}</span>
        <strong class="ti-name">${esc(b.name)}</strong>
        <span class="ti-heat">热度 <b>${b.heat}</b></span>
      </div>
      <div class="ti-main">
        <span class="ti-pct ${pctClass(b.pct)}">${fmtPct(b.pct)}</span>
        <span class="ti-flow">主力净流入 <b class="${flowCls(flow)}">${fmtYi(flow)}</b></span>
        <span class="ti-ratio">净占比 ${fmtPct(b.inflowRatio)}</span>
      </div>
      <div class="ti-bar"><i class="${dir}" style="width:${barW.toFixed(1)}%"></i></div>
      <div class="ti-foot">
        <span>5日 ${fmtPct(b.pctD5)} · 5日主力 ${fmtYi(b.mainInflowD5)}</span>
        <span class="ti-leader">龙头 ${leader}</span>
      </div>
    </button>`;
  }).join('');
}

function syncThemeModalTabs() {
  $('themeModalTabs').querySelectorAll('.ttab').forEach((b) => {
    b.classList.toggle('active', b.dataset.sort === state.themeModalSort);
  });
}

function openThemeModal() {
  $('themeModal').hidden = false;
  syncBodyLock();
  state.themeModalSort = 'heat';
  state.themeModalQuery = '';
  state.themeModalItems = [];
  state.themeModalOffset = 0;
  $('themeSearch').value = '';
  syncThemeModalTabs();
  loadThemeModal(true);
}

function closeThemeModal() {
  $('themeModal').hidden = true;
  state.themeModalToken++;
  syncBodyLock();
}

async function loadThemeModal(reset = true) {
  const token = ++state.themeModalToken;
  const body = $('themeModalBody');
  if (reset) {
    state.themeModalItems = [];
    state.themeModalOffset = 0;
    body.innerHTML = '<div class="theme-empty">正在加载题材列表…</div>';
    $('themeModalCount').textContent = '--';
    $('themeLoadMore').hidden = true;
  }
  try {
    const params = new URLSearchParams({
      sort: state.themeModalSort,
      q: state.themeModalQuery,
      offset: String(state.themeModalOffset),
      limit: '80',
    });
    const res = await fetch(`/api/themes?${params.toString()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (token !== state.themeModalToken) return;
    const items = data.items || [];
    state.themeModalItems = reset ? items : state.themeModalItems.concat(items);
    state.themeModalTotal = data.total || 0;
    state.themeModalOffset = (data.offset || 0) + items.length;
    renderThemeModalRows();
  } catch {
    if (token !== state.themeModalToken) return;
    body.innerHTML = '<div class="theme-empty">题材列表加载失败，请稍后重试</div>';
  }
}

function renderThemeModalRows() {
  const body = $('themeModalBody');
  const items = state.themeModalItems;
  if (!items.length) {
    body.innerHTML = `<div class="theme-empty">${state.themeModalQuery ? `没有找到与「${esc(state.themeModalQuery)}」匹配的题材` : '暂无题材数据'}</div>`;
    $('themeModalCount').textContent = '共 0 个题材';
    $('themeLoadMore').hidden = true;
    return;
  }
  body.innerHTML = items.map((b) => {
    const leader = b.leader
      ? `${esc(b.leader.name)}<b class="${pctClass(b.leader.pct)}">${fmtPct(b.leader.pct)}</b>`
      : '—';
    return `<button class="theme-row" data-code="${esc(b.code)}" type="button">
      <span class="tr-rank">${String(b.rank ?? '').padStart(2, '0')}</span>
      <span class="tr-name"><strong>${esc(b.name)}</strong><em>5日 ${fmtPct(b.pctD5)} · 20日 ${fmtPct(b.pctD20)}</em></span>
      <span class="tr-heat">${b.heat}</span>
      <span class="tr-pct ${pctClass(b.pct)}">${fmtPct(b.pct)}</span>
      <span class="tr-flow ${flowCls(b.mainInflow)}">${fmtYi(b.mainInflow)}</span>
      <span class="tr-ratio ${flowCls(b.inflowRatio)}">${fmtPct(b.inflowRatio)}</span>
      <span class="tr-flow5 ${flowCls(b.mainInflowD5)}">${fmtYi(b.mainInflowD5)}</span>
      <span class="tr-leader">${leader}</span>
    </button>`;
  }).join('');
  $('themeModalCount').textContent = `共 ${state.themeModalTotal} 个题材 · 已显示 ${items.length} 个`;
  $('themeLoadMore').hidden = items.length >= state.themeModalTotal;
}

function renderStockThemes() {
  const el = $('dThemes');
  const info = state.drawerThemes;
  if (!info) {
    el.innerHTML = '<div class="stock-themes"><div class="st-themes-head"><span>所属短线题材</span><em>加载中…</em></div></div>';
    return;
  }
  const themes = info.themes || [];
  const ind = info.industry;
  const chips = [];
  for (const t of themes) {
    chips.push(`<button class="st-theme-chip" data-code="${esc(t.code)}" type="button" title="查看「${esc(t.name)}」资金流与成分股"><strong>${esc(t.name)}</strong><span>热度 ${t.heat} · ${fmtPct(t.pct)}</span></button>`);
  }
  if (ind) {
    chips.push(`<button class="st-theme-chip industry" data-code="${esc(ind.code)}" type="button" title="查看行业资金流"><strong>行业 · ${esc(ind.name)}</strong><span>${fmtPct(ind.pct)}</span></button>`);
  }
  const body = chips.length
    ? `<div class="st-theme-chips">${chips.join('')}</div>`
    : '<span class="st-theme-none">暂未归入当前热门题材与行业分类</span>';
  const hint = themes.length ? `热门题材 ${themes.length} 个 · 点击查看资金流` : '暂无热门题材标签 · 点击行业查看资金流';
  el.innerHTML = `<div class="stock-themes"><div class="st-themes-head"><span>所属短线题材</span><em>${hint}</em></div>${body}</div>`;
}

function renderThemeHeader(theme, code) {
  if (!theme) {
    $('tEyebrow').textContent = 'THEME FLOW';
    $('tName').textContent = code || '--';
    $('tMetaTag').textContent = '加载中…';
    $('tPct').textContent = '--';
    $('tPct').className = '';
    $('tFlowToday').textContent = '--';
    $('tHeatBadge').textContent = '热度 --';
    return;
  }
  const isInd = theme.kind === 'industry';
  $('tEyebrow').textContent = isInd ? 'THEME FLOW · 行业板块' : 'THEME FLOW · 概念题材';
  $('tName').textContent = theme.name;
  const cnt = theme.matched || theme.count;
  $('tMetaTag').textContent = `${cnt ? `成分股 ${theme.matched && theme.full === false ? `${theme.matched}+` : theme.count || cnt} 只` : (isInd ? '行业板块' : '概念题材')} · ${isInd ? '行业分类' : '概念题材'}`;
  $('tPct').textContent = fmtPct(theme.pct);
  $('tPct').className = pctClass(theme.pct);
  $('tFlowToday').innerHTML = `主力净流入 <b class="${flowCls(theme.mainInflow)}">${fmtYi(theme.mainInflow)}</b>`;
  $('tHeatBadge').textContent = `热度 ${theme.heat}`;
}

function renderThemeStats(theme) {
  const el = $('tStats');
  if (!theme) {
    el.innerHTML = Array.from({ length: 12 }, () => '<div class="d-stat"><span>--</span><strong>--</strong></div>').join('');
    return;
  }
  const items = [
    ['热度', `${theme.heat}`, ''],
    ['涨跌幅', fmtPct(theme.pct), pctClass(theme.pct)],
    ['5日涨幅', fmtPct(theme.pctD5), pctClass(theme.pctD5)],
    ['20日涨幅', fmtPct(theme.pctD20), pctClass(theme.pctD20)],
    ['主力净流入', fmtYi(theme.mainInflow), flowCls(theme.mainInflow)],
    ['净占比', fmtPct(theme.inflowRatio), flowCls(theme.inflowRatio)],
    ['5日主力', fmtYi(theme.mainInflowD5), flowCls(theme.mainInflowD5)],
    ['20日主力', fmtYi(theme.mainInflowD20), flowCls(theme.mainInflowD20)],
    ['成交额', fmtYiAbs(theme.amount), ''],
    ['换手率', `${Number(theme.turnoverRate || 0).toFixed(2)}%`, ''],
    ['量比', fmtRatio(theme.volumeRatio), ''],
    ['流通市值', theme.circMktCap ? fmtYiAbs(theme.circMktCap) : '--', ''],
  ];
  el.innerHTML = items.map(([label, val, cls]) => `<div class="d-stat"><span>${label}</span><strong class="${cls}">${esc(val)}</strong></div>`).join('');
}

function renderThemeFlow(theme) {
  const inoutEl = $('tInout');
  const barsEl = $('tFlowBars');
  if (!theme) {
    inoutEl.innerHTML = '';
    barsEl.innerHTML = '<div class="ts-empty">正在加载资金流…</div>';
    $('tFlowUpdated').textContent = '--';
    return;
  }
  const inflow = theme.inflow;
  const outflow = theme.outflow;
  const net = Number(theme.mainInflow) || 0;
  let inoutHtml = '';
  if (inflow !== null && inflow !== undefined && outflow !== null && outflow !== undefined && (Number(inflow) + Number(outflow)) > 0) {
    const total = Number(inflow) + Number(outflow);
    const inPct = Math.max(2, Math.min(98, (Number(inflow) / total) * 100));
    inoutHtml = `
      <div class="inout-labels">
        <span>主力流入 <b class="up-text">${fmtYiAbs(inflow)}</b></span>
        <span>主力流出 <b class="down-text">${fmtYiAbs(outflow)}</b></span>
      </div>
      <div class="inout-bar" aria-label="主力流入与流出占比">
        <span class="in" style="width:${inPct.toFixed(1)}%"></span>
        <span class="out" style="width:${(100 - inPct).toFixed(1)}%"></span>
      </div>
      <div class="inout-net"><span>主力净额（流入 − 流出）</span><b class="${flowCls(net)}">${fmtYi(net)}</b></div>`;
  } else {
    inoutHtml = `<div class="inout-net"><span>今日主力净额</span><b class="${flowCls(net)}">${fmtYi(net)}</b></div>`;
  }
  inoutEl.innerHTML = inoutHtml;

  const rows = [
    ['今日主力', theme.mainInflow],
    ['5日累计', theme.mainInflowD5],
    ['20日累计', theme.mainInflowD20],
  ];
  const maxAbs = Math.max(...rows.map((r) => Math.abs(Number(r[1]) || 0)), 0.01);
  barsEl.innerHTML = rows.map(([label, val]) => {
    const n = Number(val) || 0;
    const w = Math.max(2, Math.min(50, (Math.abs(n) / maxAbs) * 50));
    const dir = n >= 0 ? 'up' : 'down';
    return `<div class="flow-row">
      <span class="fl-label">${label}</span>
      <div class="fl-track"><span class="fl-axis"></span><span class="fl-bar ${dir}" style="width:${w.toFixed(1)}%"></span></div>
      <b class="fl-val ${flowCls(n)}">${fmtYi(n)}</b>
    </div>`;
  }).join('') + '<div class="flow-note">柱状图以中线为零轴：红色向右为净流入，绿色向左为净流出；5 日 / 20 日为主力资金累计净额。主力资金为腾讯口径估算值。</div>';
  $('tFlowUpdated').textContent = state.themeData?.updatedAt ? `更新 ${shClock(state.themeData.updatedAt)}` : '--';
}

function updateThemeStockSortTabs() {
  $('tStockSortTabs').querySelectorAll('.seg-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.sort === state.themeStockSort);
  });
}

function renderThemeStocks(data) {
  const el = $('tStocks');
  if (!data) {
    el.innerHTML = '<div class="ts-empty">正在加载成分股与资金流…</div>';
    setText('tStockCount', '--');
    return;
  }
  const items = [...(data.constituents || [])];
  if (state.themeStockSort === 'flow') {
    items.sort((a, b) => (Number(b.hasFlow) - Number(a.hasFlow)) || ((b.mainInflow ?? -1e18) - (a.mainInflow ?? -1e18)) || ((b.amount || 0) - (a.amount || 0)));
  } else {
    items.sort((a, b) => ((b.pct || 0) - (a.pct || 0)) || ((b.amount || 0) - (a.amount || 0)));
  }
  const stats = data.stats || {};
  const matched = data.theme.matched || items.length;
  const countText = `共 ${matched}${data.theme.full === false ? '+' : ''} 只 · 涨 ${stats.up ?? '--'} / 跌 ${stats.down ?? '--'} · 涨停 ${stats.limitUp ?? '--'}`;
  setText('tStockCount', countText);
  const top = items.slice(0, 12);
  if (!top.length) {
    el.innerHTML = '<div class="ts-empty">暂无成分股数据</div>';
    return;
  }
  const latestSig = new Map();
  for (const ev of state.feed) {
    if (!latestSig.has(ev.code)) latestSig.set(ev.code, ev);
  }
  el.innerHTML = `<div class="theme-stock-head"><span>股票</span><span>现价</span><span>涨跌幅</span><span>主力净流入</span><span>成交额</span><span>信号</span></div>` + top.map((c, i) => {
    const sig = latestSig.get(c.code);
    return `<button class="ts-row" data-code="${esc(c.code)}" type="button" title="查看 ${esc(c.name)} 个股详情">
      <span class="ts-stock"><em>${pad2(i + 1)}</em><div><strong>${esc(c.name)}</strong><small>${esc(c.code)}${c.theme ? ` · ${esc(c.theme)}` : ''}</small></div></span>
      <span class="ts-price ${pctClass(c.pct)}">${fmtPrice(c.price)}</span>
      <span class="ts-pct ${pctClass(c.pct)}">${fmtPct(c.pct)}</span>
      <span class="ts-flow ${c.hasFlow ? flowCls(c.mainInflow) : 'flat-text'}">${c.hasFlow ? fmtFlow(c.mainInflow) : '--'}</span>
      <span class="ts-amt">${fmtAmount(c.amount)}</span>
      <span class="ts-sig">${sig ? `<span class="sig-badge mini ${esc(sig.tone)}">${esc(sig.label)}</span>` : '—'}</span>
    </button>`;
  }).join('');
}

function renderThemeEvents(data) {
  const el = $('tEvents');
  if (!data) {
    el.innerHTML = '<div class="d-events-empty">正在加载题材异动…</div>';
    setText('tEventCount', '-- 条');
    return;
  }
  const events = data.events || [];
  setText('tEventCount', `${events.length} 条`);
  if (!events.length) {
    el.innerHTML = '<div class="d-events-empty">该题材成分股今日暂未捕捉到异动信号</div>';
    return;
  }
  el.innerHTML = events.map((ev) => `
    <div class="d-event clickable" data-code="${esc(ev.code)}" role="button" tabindex="0">
      <div class="de-time">${esc(ev.time)}${ev.snapshot ? '<em>快照</em>' : ''}</div>
      <div class="de-main">
        <div class="de-stock"><strong>${esc(ev.name)}</strong><span>${esc(ev.code)}</span></div>
        <span class="sig-badge ${esc(ev.tone)}">${esc(ev.label)}</span>
        <p class="de-desc">${esc(ev.desc)}</p>
      </div>
      <div class="de-right ${pctClass(ev.pct)}">${fmtPrice(ev.price)}<span>${fmtPct(ev.pct)}</span></div>
    </div>`).join('');
}

function renderThemeDrawer() {
  const data = state.themeData;
  if (!data) return;
  renderThemeHeader(data.theme, data.theme?.code || state.themeCode);
  renderThemeStats(data.theme);
  renderThemeFlow(data.theme);
  renderThemeStocks(data);
  renderThemeEvents(data);
  updateThemeStockSortTabs();
}

async function loadThemeDetail(code, silent = false) {
  const token = ++state.themeToken;
  if (!silent) {
    renderThemeHeader(findThemeSummary(code), code);
    renderThemeStats(null);
    renderThemeFlow(null);
    renderThemeStocks(null);
    renderThemeEvents(null);
  }
  try {
    const res = await fetch(`/api/theme?code=${encodeURIComponent(code)}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '题材详情加载失败');
    if (token !== state.themeToken || state.themeCode !== code) return;
    state.themeData = data;
    renderThemeDrawer();
  } catch (err) {
    if (token !== state.themeToken || state.themeCode !== code) return;
    if (!silent) {
      renderThemeHeader(findThemeSummary(code), code);
      renderThemeFlow(null);
      $('tFlowBars').innerHTML = '<div class="ts-empty">资金流数据暂不可用，请稍后重试</div>';
      $('tFlowUpdated').textContent = '--';
      $('tStocks').innerHTML = `<div class="ts-empty">${esc(err?.message || '题材详情加载失败')}，请稍后重试</div>`;
      $('tEvents').innerHTML = '';
    }
  }
}

function openTheme(code) {
  if (!code || !/^pt[0-9A-Za-z]+$/.test(code)) return;
  if (state.drawerCode) closeDrawer();
  state.themeCode = code;
  state.themeData = null;
  state.themeStockSort = 'flow';
  $('themeDrawer').classList.add('open');
  $('themeDrawer').setAttribute('aria-hidden', 'false');
  $('drawerOverlay').classList.add('show');
  $('drawerOverlay').setAttribute('aria-hidden', 'false');
  syncBodyLock();
  loadThemeDetail(code, false);
  clearInterval(state.themeTimer);
  state.themeTimer = setInterval(() => {
    if (state.themeCode && !document.hidden) loadThemeDetail(state.themeCode, true);
  }, 20000);
}

function closeThemeDrawer() {
  if (!state.themeCode) return;
  state.themeCode = null;
  state.themeData = null;
  state.themeToken++;
  clearInterval(state.themeTimer);
  $('themeDrawer').classList.remove('open');
  $('themeDrawer').setAttribute('aria-hidden', 'true');
  $('drawerOverlay').classList.remove('show');
  $('drawerOverlay').setAttribute('aria-hidden', 'true');
  syncBodyLock();
}

function applyThemeFilter() {
  const data = state.themeData;
  if (!data || !data.theme) return;
  const codes = new Set((data.constituents || []).map((c) => c.code));
  if (!codes.size) { showToast('成分股尚未加载完成，请稍后再试'); return; }
  state.filter = { group: 'all', type: null, highOnly: false, query: '', theme: { code: data.theme.code, name: data.theme.name, codes } };
  state.visibleCount = 80;
  state.pendingCount = 0;
  state.newIds.clear();
  $('feedSearch').value = '';
  closeThemeDrawer();
  resetFeedScroll();
  state.sigCache.radar = null;
  renderFilterChips();
  renderActiveFilter();
  renderRadar();
  renderFeed();
  document.querySelector('.feed-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast(`已筛选「${data.theme.name}」成分股的异动`);
}

function updateThemeDrawerWithEvents(events) {
  if (!state.themeCode || !state.themeData) return;
  const codes = new Set((state.themeData.constituents || []).map((c) => c.code));
  const mine = events.filter((e) => codes.has(e.code));
  if (!mine.length) return;
  const existing = new Set((state.themeData.events || []).map((e) => e.id));
  const fresh = mine.filter((e) => !existing.has(e.id));
  if (!fresh.length) return;
  state.themeData.events = fresh.concat(state.themeData.events || []).slice(0, 12);
  renderThemeEvents(state.themeData);
  renderThemeStocks(state.themeData);
}

/* ---------------- 筛选与异动流 ---------------- */

function watchEventCount() {
  if (!state.watchlist.length) return 0;
  const set = new Set(state.watchlist);
  return state.feed.reduce((n, ev) => n + (set.has(ev.code) ? 1 : 0), 0);
}

function renderFilterChips() {
  const el = $('filterChips');
  const counts = state.groupCounts || {};
  const total = state.meta?.feedTotal ?? state.feed.length;
  const groups = [...state.groups.filter((g) => g.key !== 'all'), { key: 'watch', label: '自选' }];
  groups.unshift({ key: 'all', label: '全部' });
  el.innerHTML = groups.map((g) => {
    const n = g.key === 'all' ? total : g.key === 'watch' ? watchEventCount() : (counts[g.key] || 0);
    const active = !state.filter.type && !state.filter.theme && state.filter.group === g.key;
    return `<button class="chip ${active ? 'active' : ''}" data-group="${g.key}" type="button" role="tab" aria-selected="${active}">${esc(g.label)}<span class="n">${n}</span></button>`;
  }).join('');
  const high = $('highOnlyChip');
  high.classList.toggle('active', state.filter.highOnly);
  high.setAttribute('aria-pressed', state.filter.highOnly ? 'true' : 'false');
}

function renderActiveFilter() {
  const bar = $('activeFilter');
  const parts = [];
  if (state.filter.type) {
    const item = state.radar.find((r) => r.type === state.filter.type);
    const label = item?.label || state.filter.type;
    const count = state.feed.filter((ev) => ev.type === state.filter.type).length;
    parts.push(`正在查看「${label}」 · 当前 ${count} 条`);
  }
  if (state.filter.theme) {
    const th = state.filter.theme;
    const count = state.feed.filter((ev) => th.codes.has(ev.code)).length;
    parts.push(`正在查看题材「${th.name}」 · 成分股异动 ${count} 条`);
  }
  if (!parts.length) {
    bar.hidden = true;
    return;
  }
  $('activeFilterText').textContent = parts.join(' · ');
  bar.hidden = false;
}

function eventMatches(ev) {
  const f = state.filter;
  if (f.type) {
    if (ev.type !== f.type) return false;
  } else if (f.group === 'watch') {
    if (!state.watchlist.includes(ev.code)) return false;
  } else if (f.group !== 'all') {
    if (ev.group !== f.group) return false;
  }
  if (f.theme && !f.theme.codes.has(ev.code)) return false;
  if (f.highOnly && ev.strength < 80) return false;
  if (f.query) {
    const q = f.query;
    const hay = `${ev.name} ${ev.code} ${ev.symbol} ${ev.label} ${ev.theme || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function hasActiveFilter() {
  const f = state.filter;
  return Boolean(f.type || f.group !== 'all' || f.highOnly || f.query || f.theme);
}

function feedRowHtml(ev) {
  const isNew = state.newIds.has(ev.id);
  const flowCls = ev.mainInflow === null || ev.mainInflow === undefined ? 'flat-text' : ev.mainInflow > 0 ? 'up-text' : ev.mainInflow < 0 ? 'down-text' : 'flat-text';
  const ratio = ev.turnover !== null && ev.turnover !== undefined ? `${Number(ev.turnover).toFixed(2)}%` : '--';
  const lb = ev.volumeRatio !== null && ev.volumeRatio !== undefined ? `量比 ${Number(ev.volumeRatio).toFixed(2)}` : '量比 --';
  return `<div class="feed-row tone-${esc(ev.tone)} ${isNew ? 'is-new' : ''}" data-id="${ev.id}" data-code="${esc(ev.code)}" tabindex="0" role="button" aria-label="${esc(ev.name)} ${esc(ev.label)}">
    <div class="cell-time">
      <span class="t">${esc(ev.time)}</span>
      ${ev.snapshot ? '<span class="snap">快照</span>' : ''}
    </div>
    <div class="cell-stock">
      <span class="s-name">${esc(ev.name)}</span>
      <span class="s-sub">
        <span class="s-code">${esc(ev.code)}</span>
        ${ev.theme ? `<span class="s-theme ${ev.themeKind === 'industry' ? 'ind' : ''}" title="所属${ev.themeKind === 'industry' ? '行业' : '短线题材'}：${esc(ev.theme)}">${esc(ev.theme)}</span>` : ''}
      </span>
    </div>
    <div class="cell-signal">
      <span class="sig-badge ${esc(ev.tone)}">${esc(ev.label)}</span>
      <p class="sig-desc">${esc(ev.desc)}</p>
    </div>
    <div class="cell-price ${pctClass(ev.pct)}">${fmtPrice(ev.price)}</div>
    <div class="cell-pct ${pctClass(ev.pct)}">${fmtPct(ev.pct)}</div>
    <div class="cell-amount">${fmtAmount(ev.amount)}</div>
    <div class="cell-ratio"><span>${ratio}</span><em>${lb}</em></div>
    <div class="cell-flow ${flowCls}">${fmtFlow(ev.mainInflow)}</div>
  </div>`;
}

function skeletonHtml(n = 8) {
  return Array.from({ length: n }, () => `
    <div class="skeleton-row">
      <div class="sk w60"></div>
      <div class="sk w80 tall"></div>
      <div class="sk badge"></div>
      <div class="sk w60"></div>
      <div class="sk w80"></div>
      <div class="sk w80"></div>
      <div class="sk w60"></div>
      <div class="sk w80"></div>
    </div>`).join('');
}

function updateFeedCountLabel() {
  if (!state.ready) { setText('feedCount', '-- 条'); return; }
  const total = state.meta?.feedTotal ?? state.feed.length;
  setText('feedCount', state.paused ? `${state.feed.length} 条 · 已暂停` : `${fmtInt(total)} 条`);
}

function renderFeed() {
  const list = $('feedList');
  const empty = $('feedEmpty');
  const more = $('moreBtn');
  const wrap = $('feedWrap');
  updateFeedCountLabel();

  if (!state.ready) {
    list.innerHTML = skeletonHtml(8);
    empty.hidden = true;
    more.hidden = true;
    return;
  }

  const filtered = state.feed.filter(eventMatches);
  if (!filtered.length) {
    list.innerHTML = '';
    empty.hidden = false;
    more.hidden = true;
    const f = state.filter;
    let title = '暂无符合条件的异动';
    let desc = '试试切换筛选条件，或等待下一轮全市场扫描。';
    if (f.group === 'watch' && !state.watchlist.length) {
      title = '自选池还是空的';
      desc = '在右侧「自选监控」中添加股票，这里会汇总它们的异动信号。';
    } else if (f.theme) {
      title = `「${f.theme.name}」今日暂无已捕捉异动`;
      desc = '该题材成分股暂未出现在当前异动流中，可切换其他题材或查看全部异动。';
    } else if (f.query) {
      title = `没有找到与「${f.query}」相关的异动`;
      desc = '可以尝试输入 6 位代码或股票简称。';
    } else if (state.paused) {
      title = '异动流已暂停';
      desc = '点击“继续”恢复实时更新。';
    }
    setText('emptyTitle', title);
    setText('emptyDesc', desc);
    $('emptyReset').hidden = !hasActiveFilter();
    return;
  }

  empty.hidden = true;
  const visible = filtered.slice(0, state.visibleCount);
  list.innerHTML = visible.map(feedRowHtml).join('');
  state.newIds.clear();
  if (filtered.length > state.visibleCount) {
    more.hidden = false;
    more.textContent = `加载更多（剩余 ${filtered.length - state.visibleCount} 条）`;
  } else {
    more.hidden = true;
  }
  if (wrap.scrollTop > 0 && state.pendingCount === 0 && state.filter.type) {
    // 切换类型筛选时回到顶部，避免停留在旧位置
  }
}

function renderFeedMode() {
  const modeEl = $('feedMode');
  const textEl = $('feedModeText');
  if (!state.ready) {
    modeEl.dataset.mode = 'loading';
    textEl.textContent = state.meta?.error ? '重试中' : '加载中';
    return;
  }
  if (state.paused) {
    modeEl.dataset.mode = 'paused';
    textEl.textContent = '已暂停';
    return;
  }
  const code = state.session?.code || 'closed';
  if (code === 'trading') {
    modeEl.dataset.mode = 'live';
    textEl.textContent = 'LIVE · 盘中';
  } else if (code === 'auction' || code === 'pre_open') {
    modeEl.dataset.mode = 'live';
    textEl.textContent = 'LIVE · 竞价';
  } else if (code === 'lunch') {
    modeEl.dataset.mode = 'snapshot';
    textEl.textContent = '午间休市';
  } else if (code === 'pre') {
    modeEl.dataset.mode = 'snapshot';
    textEl.textContent = '盘前';
  } else if (code === 'closed') {
    modeEl.dataset.mode = 'snapshot';
    textEl.textContent = '收盘快照';
  } else {
    modeEl.dataset.mode = 'snapshot';
    textEl.textContent = '休市快照';
  }
}

function updateNewPill() {
  const pill = $('newPill');
  if (state.paused) {
    if (state.buffer.length) {
      pill.hidden = false;
      pill.innerHTML = `已暂停 · <b>${state.buffer.length}</b> 条新异动待恢复 · 点击继续`;
    } else {
      pill.hidden = true;
    }
    return;
  }
  if (state.pendingCount > 0) {
    pill.hidden = false;
    pill.innerHTML = `↑ 有 <b>${state.pendingCount}</b> 条新异动 · 点击查看`;
  } else {
    pill.hidden = true;
  }
}

function updatePauseButton() {
  const btn = $('pauseBtn');
  btn.textContent = state.paused ? '继续' : '暂停';
  btn.classList.toggle('active', state.paused);
  btn.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
}

function resetFeedScroll() {
  const wrap = $('feedWrap');
  wrap.scrollTop = 0;
  state.pendingCount = 0;
  updateNewPill();
}

function togglePause() {
  state.paused = !state.paused;
  state.pendingCount = 0;
  if (!state.paused && state.buffer.length) {
    const buffered = state.buffer;
    state.buffer = [];
    state.feed = buffered.concat(state.feed).slice(0, 500);
    state.newIds = new Set(buffered.map((e) => e.id));
    resetFeedScroll();
  }
  renderFeed();
  updatePauseButton();
  renderFeedMode();
  updateFeedCountLabel();
  updateNewPill();
  renderFilterChips();
  renderActiveFilter();
}

/* ---------------- 自选监控 ---------------- */

function renderWatchList() {
  const list = $('watchList');
  const empty = $('watchEmpty');
  const codes = state.watchlist;
  setText('watchCount', `${codes.length} 只`);
  if (!codes.length) {
    list.innerHTML = '';
    list.hidden = true;
    empty.hidden = false;
    return;
  }
  list.hidden = false;
  empty.hidden = true;
  list.innerHTML = codes.map((code) => {
    const q = state.quotes[code];
    const idx = state.stockIndexMap.get(code);
    const name = q?.name || idx?.name || FALLBACK_NAMES[code] || code;
    const sig = state.feed.find((e) => e.code === code);
    const cls = q ? pctClass(q.pct) : 'flat-text';
    const sub = sig
      ? `<span class="sig-badge mini ${esc(sig.tone)}">${esc(sig.label)}</span><span class="w-none">${esc(sig.time)}${sig.snapshot ? ' · 快照' : ''}</span>`
      : `<span class="w-none">${q?.volumeRatio !== null && q?.volumeRatio !== undefined ? `量比 ${fmtRatio(q.volumeRatio)} · 暂无今日异动` : '暂无今日异动'}</span>`;
    return `<div class="watch-row" data-code="${esc(code)}" tabindex="0" role="button" aria-label="${esc(name)} 详情">
      <div class="w-main">
        <div class="w-name"><strong>${esc(name)}</strong><span class="code">${esc(code)}</span></div>
        <div class="w-sub">${sub}</div>
      </div>
      <div class="w-right">
        <span class="w-price ${cls}">${q ? fmtPrice(q.price) : '--'}</span>
        <span class="w-pct ${cls}">${q ? fmtPct(q.pct) : '--'}</span>
      </div>
      <button class="w-remove" data-remove="${esc(code)}" type="button" aria-label="移除 ${esc(name)}">×</button>
    </div>`;
  }).join('');
}

async function loadWatchQuotes() {
  if (state.quotesLoading) return;
  if (!state.watchlist.length) { renderWatchList(); scheduleWatchPoll(); return; }
  state.quotesLoading = true;
  try {
    const res = await fetch(`/api/quotes?codes=${encodeURIComponent(state.watchlist.join(','))}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      for (const q of data.quotes || []) {
        if (q && q.code) state.quotes[q.code] = q;
      }
      renderWatchList();
    }
  } catch {
    // 忽略一次轮询失败，下一轮重试
  } finally {
    state.quotesLoading = false;
    scheduleWatchPoll();
  }
}

function scheduleWatchPoll() {
  clearTimeout(state.watchPollTimer);
  const delay = state.session?.isLive ? 4000 : 30000;
  state.watchPollTimer = setTimeout(() => {
    if (!document.hidden) loadWatchQuotes();
    else scheduleWatchPoll();
  }, delay);
}

async function loadStockIndexIfNeeded(force = false) {
  if (!force && state.stockIndex && Date.now() - state.stockIndexAt < 5 * 60_000) return;
  try {
    const res = await fetch('/api/stocks', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!Array.isArray(data.stocks)) return;
    state.stockIndex = data.stocks;
    state.stockIndexAt = Date.now();
    const map = new Map();
    for (const row of data.stocks) {
      map.set(row[0], { code: row[0], name: row[1], pct: row[2], amountWan: row[3] });
    }
    state.stockIndexMap = map;
    renderWatchList();
    if (document.activeElement === $('watchInput')) updateSuggest();
  } catch {
    // 下次重试
  }
}

function normalizeCodeInput(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s;
  if (/^\d{6}$/.test(s)) {
    if (s.startsWith('6')) return `sh${s}`;
    if (s.startsWith('0') || s.startsWith('3')) return `sz${s}`;
    if (s.startsWith('8') || s.startsWith('4') || s.startsWith('9')) return `bj${s}`;
  }
  return null;
}

function searchStocks(query) {
  const q = String(query || '').trim().toLowerCase();
  const list = state.stockIndex || [];
  const out = [];
  for (const row of list) {
    const [code, name, pct, amountWan] = row;
    if (!q || name.toLowerCase().includes(q) || code.includes(q) || code.slice(2).includes(q)) {
      out.push({ code, name, pct, amountWan, score: code.endsWith(q) ? 2 : name.toLowerCase().startsWith(q) ? 1 : 0 });
    }
  }
  out.sort((a, b) => b.score - a.score || b.amountWan - a.amountWan);
  return out.slice(0, 8);
}

function updateSuggest() {
  const input = $('watchInput');
  const box = $('watchSuggest');
  if (document.activeElement !== input) { box.hidden = true; return; }
  if (!state.stockIndex) {
    box.hidden = false;
    box.innerHTML = '<div class="suggest-empty">股票列表加载中…</div>';
    return;
  }
  const items = searchStocks(input.value);
  state.suggestItems = items;
  state.suggestIndex = items.length ? 0 : -1;
  if (!items.length) {
    box.hidden = false;
    box.innerHTML = '<div class="suggest-empty">未找到匹配的 A 股标的</div>';
    return;
  }
  box.hidden = false;
  box.innerHTML = items.map((it, i) => `
    <button class="suggest-item ${i === state.suggestIndex ? 'hl' : ''}" data-code="${esc(it.code)}" type="button">
      <span class="sg-main"><strong>${esc(it.name)}</strong><code>${esc(it.code)}</code></span>
      <span class="sg-pct ${pctClass(it.pct)}">${fmtPct(it.pct)}</span>
    </button>`).join('');
}

function addWatch(code) {
  if (!code || !/^(sh|sz|bj)\d{6}$/.test(code)) return false;
  if (state.watchlist.includes(code)) {
    showToast('该股票已在自选列表中');
    return false;
  }
  state.watchlist.push(code);
  saveWatchlist();
  const idx = state.stockIndexMap.get(code);
  const name = idx?.name || FALLBACK_NAMES[code] || code;
  showToast(`已添加 ${name} 到自选`);
  renderWatchList();
  renderFilterChips();
  loadWatchQuotes();
  updateDrawerWatchBtn();
  if (state.filter.group === 'watch' && !state.filter.type) renderFeed();
  return true;
}

function removeWatch(code) {
  const idx = state.stockIndexMap.get(code);
  const name = state.quotes[code]?.name || idx?.name || FALLBACK_NAMES[code] || code;
  state.watchlist = state.watchlist.filter((c) => c !== code);
  saveWatchlist();
  showToast(`已移除 ${name}`);
  renderWatchList();
  renderFilterChips();
  updateDrawerWatchBtn();
  if (state.filter.group === 'watch' && !state.filter.type) renderFeed();
}

function submitWatchInput() {
  const input = $('watchInput');
  const raw = input.value.trim();
  if (!raw) { input.focus(); return; }
  const code = normalizeCodeInput(raw);
  if (code) {
    if (addWatch(code)) { input.value = ''; $('watchSuggest').hidden = true; }
    return;
  }
  const items = searchStocks(raw);
  if (items.length) {
    if (addWatch(items[0].code)) { input.value = ''; $('watchSuggest').hidden = true; }
  } else {
    showToast('未找到匹配的 A 股标的，请检查代码或名称');
  }
}

/* ---------------- 详情抽屉 ---------------- */

function updateDrawerWatchBtn() {
  const btn = $('dWatchBtn');
  if (!btn) return;
  const watched = state.drawerCode ? state.watchlist.includes(state.drawerCode) : false;
  btn.textContent = watched ? '✓ 已自选' : '＋ 自选';
  btn.classList.toggle('watched', watched);
}

function setDrawerHeader(stock, fallbackCode) {
  const code = stock?.code || fallbackCode || '';
  $('dName').textContent = stock?.name || state.stockIndexMap.get(code)?.name || FALLBACK_NAMES[code] || code || '--';
  $('dBoard').textContent = stock?.board || boardOf(code);
  $('dCode').textContent = code || '--';
  const priceEl = $('dPrice');
  const changeEl = $('dChange');
  const pctEl = $('dPct');
  if (stock && Number.isFinite(Number(stock.price))) {
    const cls = pctClass(stock.pct);
    priceEl.textContent = fmtPrice(stock.price);
    priceEl.className = cls;
    changeEl.textContent = `${stock.change > 0 ? '+' : ''}${fmtPrice(stock.change)}`;
    changeEl.className = cls;
    pctEl.textContent = fmtPct(stock.pct);
    pctEl.className = `pct-badge ${cls}`;
  } else {
    priceEl.textContent = '--'; priceEl.className = '';
    changeEl.textContent = '--'; changeEl.className = '';
    pctEl.textContent = '--'; pctEl.className = 'pct-badge flat-text';
  }
}

function renderDrawerStats(stock) {
  const el = $('dStats');
  if (!stock) {
    el.innerHTML = Array.from({ length: 8 }, () => '<div class="d-stat"><span>--</span><strong>--</strong></div>').join('');
    return;
  }
  const amplitude = stock.prevClose > 0 && stock.high > 0 ? ((stock.high - stock.low) / stock.prevClose * 100) : null;
  const flowCls = stock.mainInflow === null || stock.mainInflow === undefined ? '' : stock.mainInflow > 0 ? 'up-text' : stock.mainInflow < 0 ? 'down-text' : '';
  const items = [
    ['今开', stock.open > 0 ? fmtPrice(stock.open) : '--', ''],
    ['最高', stock.high > 0 ? fmtPrice(stock.high) : '--', 'up-text'],
    ['最低', stock.low > 0 ? fmtPrice(stock.low) : '--', 'down-text'],
    ['昨收', fmtPrice(stock.prevClose), ''],
    ['成交额', fmtAmount(stock.amount), ''],
    ['换手率', stock.turnover !== null && stock.turnover !== undefined ? `${Number(stock.turnover).toFixed(2)}%` : '--', ''],
    ['量比', fmtRatio(stock.volumeRatio), ''],
    ['振幅', amplitude !== null ? `${amplitude.toFixed(2)}%` : '--', ''],
    ['主力净流入', fmtFlow(stock.mainInflow), flowCls],
    ['涨停价', stock.limitUp !== null && stock.limitUp !== undefined ? fmtPrice(stock.limitUp) : '--', 'up-text'],
    ['跌停价', stock.limitDown !== null && stock.limitDown !== undefined ? fmtPrice(stock.limitDown) : '--', 'down-text'],
    ['流通市值', stock.circMktCap !== null && stock.circMktCap !== undefined ? `${Number(stock.circMktCap).toFixed(2)}亿` : '--', ''],
  ];
  el.innerHTML = items.map(([label, val, cls]) => `<div class="d-stat"><span>${label}</span><strong class="${cls}">${esc(val)}</strong></div>`).join('');
}

function renderDrawerEvents() {
  const el = $('dEvents');
  const events = state.drawerEvents || [];
  setText('dEventCount', `${events.length} 条`);
  if (!events.length) {
    el.innerHTML = `<div class="d-events-empty">${state.ready ? '今日暂未捕捉到该股的异动信号' : '正在加载…'}</div>`;
    return;
  }
  el.innerHTML = events.map((ev) => `
    <div class="d-event">
      <div class="de-time">${esc(ev.time)}${ev.snapshot ? '<em>快照</em>' : ''}</div>
      <div class="de-main">
        <span class="sig-badge ${esc(ev.tone)}">${esc(ev.label)}</span>
        <p class="de-desc">${esc(ev.desc)}</p>
      </div>
      <div class="de-right ${pctClass(ev.pct)}">${fmtPrice(ev.price)}<span>${fmtPct(ev.pct)}</span></div>
    </div>`).join('');
}

const KLINE_DISPLAY = { day: 120, week: 80, month: 48 };
const KLINE_LABEL = { minute: '分时', day: '日K', week: '周K', month: '月K' };
const MA_COLORS = { 5: '#c58a2d', 10: '#3f7fbf', 20: '#8a5bbf', 60: '#7d8a86' };
const CHART_MONO = '"SF Mono", Menlo, Consolas, monospace';

function calcMA(bars, period) {
  const out = new Array(bars.length).fill(null);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].c;
    if (i >= period) sum -= bars[i - period].c;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function attachMa(kl) {
  if (!kl || !Array.isArray(kl.bars)) return kl;
  if (!kl.ma) {
    kl.ma = {};
    for (const p of [5, 10, 20, 60]) kl.ma[p] = calcMA(kl.bars, p);
  }
  return kl;
}

async function fetchKlineData(code, period, { force = false } = {}) {
  const key = `${code}:${period}`;
  const ttl = period === 'day' ? 30_000 : 180_000;
  const hit = state.klineCache[key];
  if (!force && hit && Date.now() - hit.at < ttl) return hit.data;
  const res = await fetch(`/api/kline?code=${encodeURIComponent(code)}&period=${period}`, { cache: 'no-store' });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j.error) msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  const data = await res.json();
  state.klineCache[key] = { at: Date.now(), data };
  return data;
}

function chartMode() { return state.chart.mode || 'minute'; }

function updateChartChrome() {
  const mode = chartMode();
  document.querySelectorAll('#dChartTabs .ctab').forEach((b) => {
    const active = b.dataset.mode === mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  $('dChartTitle').textContent = mode === 'minute' ? '分时走势' : `${KLINE_LABEL[mode]}走势`;
  const legend = $('dChartLegend');
  if (mode === 'minute') {
    legend.innerHTML = '<span><i class="lg lg-price"></i>价格</span><span><i class="lg lg-avg"></i>均价</span><span><i class="lg lg-prev"></i>昨收</span>';
  } else {
    const kl = state.chart.kline;
    const maVals = {};
    if (kl && kl.period === mode && kl.ma) {
      for (const p of [5, 10, 20, 60]) {
        const arr = kl.ma[p];
        maVals[p] = arr ? arr[arr.length - 1] : null;
      }
    }
    legend.innerHTML = [5, 10, 20, 60].map((p) => `<span><i class="lg" style="background:${MA_COLORS[p]}"></i>MA${p}${maVals[p] !== null && maVals[p] !== undefined ? ` ${fmtPrice(maVals[p])}` : ''}</span>`).join('');
  }
  const btn = $('dChipToggle');
  btn.classList.toggle('active', Boolean(state.chart.chipsOn));
  btn.setAttribute('aria-pressed', String(Boolean(state.chart.chipsOn)));
  $('minuteChart').setAttribute('aria-label', mode === 'minute' ? '个股分时走势图' : `个股${KLINE_LABEL[mode]}走势图`);
  $('dRefresh').textContent = mode === 'minute' ? '刷新分时' : '刷新K线';
}

function renderChipSummary() {
  const el = $('dChipSummary');
  if (!el) return;
  if (!state.chart.chipsOn) { el.hidden = true; return; }
  el.hidden = false;
  const chips = state.chart.chips;
  if (!chips) {
    el.innerHTML = `<span class="cs-empty">${esc(state.chart.chipError || '筹码分布计算中…')}</span>`;
    return;
  }
  const profit = Number(chips.profitRatio) || 0;
  const pCls = profit >= 50 ? 'up-text' : 'down-text';
  const c90 = chips.cost90 || {};
  const c70 = chips.cost70 || {};
  const conc = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : '--');
  el.innerHTML = `<span class="cs-title">筹码峰</span>
    <span>获利盘 <b class="${pCls}">${profit.toFixed(1)}%</b></span>
    <span>平均成本 <b>${fmtPrice(chips.avgCost)}</b></span>
    <span>90%成本 <b>${fmtPrice(c90.low)}–${fmtPrice(c90.high)}</b><em>集中度 ${conc(c90.concentration)}%</em></span>
    <span>70%成本 <b>${fmtPrice(c70.low)}–${fmtPrice(c70.high)}</b><em>集中度 ${conc(c70.concentration)}%</em></span>
    <span class="cs-note">近 ${chips.lookback || 180} 日换手衰减模型估算${chips.estimatedFloat ? ' · 流通股本为估算值' : ''} · 红柱获利盘 / 绿柱套牢盘</span>`;
}

function refreshChartView() {
  const mode = chartMode();
  const empty = $('chartEmpty');
  updateChartChrome();
  renderChipSummary();
  if (mode === 'minute') {
    const series = state.chart.series || [];
    if (series.length < 2) {
      empty.hidden = false;
      empty.textContent = state.chart.minuteLoading ? '分时数据加载中…' : (state.chart.minuteError || '分时数据暂不可用，点击“刷新分时”重试');
      $('dChartRange').textContent = state.chart.minuteLoading ? '加载中…' : '--';
      drawChart();
      return;
    }
    empty.hidden = true;
    const prices = series.map((p) => p.price).filter((v) => Number.isFinite(v));
    const last = series[series.length - 1];
    const high = Math.max(...prices);
    const low = Math.min(...prices);
    const avg = last.avg !== null && last.avg !== undefined ? fmtPrice(last.avg) : '--';
    $('dChartRange').textContent = `高 ${fmtPrice(high)} · 低 ${fmtPrice(low)} · 均 ${avg}`;
    requestAnimationFrame(() => { drawChart(); setTimeout(drawChart, 60); });
    return;
  }
  const kl = state.chart.kline;
  if (state.chart.klineLoading) {
    empty.hidden = false;
    empty.textContent = `${KLINE_LABEL[mode]}数据加载中…`;
    $('dChartRange').textContent = '加载中…';
    drawChart();
    return;
  }
  if (state.chart.klineError) {
    empty.hidden = false;
    empty.textContent = `K线加载失败：${state.chart.klineError}，点击“刷新K线”重试`;
    $('dChartRange').textContent = '--';
    drawChart();
    return;
  }
  if (!kl || kl.period !== mode || !kl.bars || kl.bars.length < 2) {
    empty.hidden = false;
    empty.textContent = `${KLINE_LABEL[mode]}数据暂不可用`;
    $('dChartRange').textContent = '--';
    drawChart();
    return;
  }
  empty.hidden = true;
  const disp = Math.min(kl.bars.length, KLINE_DISPLAY[mode] || 120);
  const view = kl.bars.slice(-disp);
  let hi = -Infinity; let lo = Infinity;
  for (const b of view) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const firstOpen = view[0].o > 0 ? view[0].o : view[0].c;
  const chg = firstOpen > 0 ? (view[view.length - 1].c / firstOpen - 1) * 100 : 0;
  const origin = kl.source === "sina" ? (mode === "day" ? "新浪不复权" : "新浪日线合成·不复权") : "";
  $('dChartRange').textContent = `高 ${fmtPrice(hi)} · 低 ${fmtPrice(lo)} · 区间 ${fmtPct(chg)}${origin ? " · " + origin : ""}`;
  requestAnimationFrame(() => { drawChart(); setTimeout(drawChart, 60); });
}

function setChartData(series, prevClose, errorMsg = null) {
  state.chart.series = Array.isArray(series) ? series : [];
  state.chart.prevClose = prevClose;
  state.chart.hoverIdx = -1;
  state.chart.geom = null;
  state.chart.minuteLoading = false;
  state.chart.minuteError = state.chart.series.length < 2 ? (errorMsg || '分时数据暂不可用，点击“刷新分时”重试') : null;
  $('chartTip').hidden = true;
  refreshChartView();
}

async function loadKlineForDrawer(code, period, force = false) {
  const token = state.drawerToken;
  state.chart.klineLoading = true;
  state.chart.klineError = null;
  state.chart.hoverIdx = -1;
  $('chartTip').hidden = true;
  refreshChartView();
  try {
    const data = await fetchKlineData(code, period, { force });
    if (token !== state.drawerToken || state.drawerCode !== code) return;
    state.chart.kline = attachMa({ period, bars: data.bars || [], source: data.source });
    if (data.chips) { state.chart.chips = data.chips; state.chart.chipError = null; }
    else if (data.chipError) state.chart.chipError = data.chipError;
    state.chart.klineLoading = false;
    refreshChartView();
  } catch (err) {
    if (token !== state.drawerToken || state.drawerCode !== code) return;
    state.chart.klineLoading = false;
    state.chart.klineError = err?.message || 'K线数据暂不可用';
    refreshChartView();
  }
}

async function ensureDrawerChips(code) {
  const token = state.drawerToken;
  const hit = state.klineCache[`${code}:day`];
  if (hit && hit.data && hit.data.chips) {
    state.chart.chips = hit.data.chips;
    state.chart.chipError = null;
    renderChipSummary();
    if (chartMode() === 'minute') drawChart();
    return;
  }
  try {
    const data = await fetchKlineData(code, 'day');
    if (token !== state.drawerToken || state.drawerCode !== code) return;
    if (data.chips) { state.chart.chips = data.chips; state.chart.chipError = null; }
    else state.chart.chipError = data.chipError || '筹码分布暂不可用';
    renderChipSummary();
    drawChart();
  } catch {
    if (token !== state.drawerToken || state.drawerCode !== code) return;
    state.chart.chipError = '筹码分布暂不可用';
    renderChipSummary();
    drawChart();
  }
}

function setChartMode(mode) {
  if (!['minute', 'day', 'week', 'month'].includes(mode)) return;
  if (chartMode() === mode) return;
  state.chart.mode = mode;
  state.chart.hoverIdx = -1;
  $('chartTip').hidden = true;
  const code = state.drawerCode;
  if (!code) return;
  if (mode === 'minute') {
    refreshChartView();
    if (!state.chart.chips && state.chart.chipsOn) ensureDrawerChips(code);
    return;
  }
  const cached = state.klineCache[`${code}:${mode}`];
  if (cached && cached.data && Array.isArray(cached.data.bars) && cached.data.bars.length >= 2) {
    state.chart.kline = attachMa({ period: mode, bars: cached.data.bars, source: cached.data.source });
    if (cached.data.chips) { state.chart.chips = cached.data.chips; state.chart.chipError = null; }
    state.chart.klineLoading = false;
    state.chart.klineError = null;
    refreshChartView();
  } else {
    state.chart.kline = null;
    loadKlineForDrawer(code, mode);
  }
}

function toggleChips() {
  state.chart.chipsOn = !state.chart.chipsOn;
  const btn = $('dChipToggle');
  btn.classList.toggle('active', state.chart.chipsOn);
  btn.setAttribute('aria-pressed', String(state.chart.chipsOn));
  if (state.chart.chipsOn && !state.chart.chips && state.drawerCode) ensureDrawerChips(state.drawerCode);
  renderChipSummary();
  drawChart();
}

function setupCanvas(canvas, wrap, fallbackH) {
  const cw = wrap.clientWidth;
  const ch = wrap.clientHeight || fallbackH;
  if (!cw || !ch) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const bw = Math.round(cw * dpr);
  const bh = Math.round(ch * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw; canvas.height = bh;
    canvas.style.width = `${cw}px`; canvas.style.height = `${ch}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  return { ctx, cw, ch };
}

function chipLayout(cw, data) {
  const has = Boolean(data.chipsOn && data.chips && data.chips.levels && data.chips.levels.length);
  const chipW = has ? Math.round(Math.max(56, Math.min(130, cw * 0.22))) : 0;
  return { has, chipW };
}

/** 在价格区域右侧绘制筹码峰：红柱获利盘、绿柱套牢盘，虚线为平均成本 */
function drawChipsLayer(ctx, chips, yOf, priceTop, priceBottom, x0, width, currentPrice) {
  if (!chips || !chips.levels || !chips.levels.length || width < 20) return;
  const rng = chips.range || {};
  const bins = chips.bins || 120;
  const span = (rng.high || 0) - (rng.low || 0);
  if (!(span > 0)) return;
  const pxPerBin = Math.abs(yOf(rng.low) - yOf(rng.low + span / bins));
  const barH = Math.max(1.1, Math.min(7, pxPerBin * 0.9));
  // 背景与分隔线
  ctx.fillStyle = 'rgba(23,27,30,0.028)';
  ctx.fillRect(x0, priceTop, width, priceBottom - priceTop);
  ctx.strokeStyle = 'rgba(23,27,30,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.round(x0) + 0.5, priceTop);
  ctx.lineTo(Math.round(x0) + 0.5, priceBottom);
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, priceTop, width, priceBottom - priceTop);
  ctx.clip();
  for (const lv of chips.levels) {
    if (!(lv.w > 0.012)) continue;
    const y = yOf(lv.p);
    if (y < priceTop - 2 || y > priceBottom + 2) continue;
    const w = Math.max(1.2, lv.w * width);
    const alpha = (0.2 + lv.w * 0.42).toFixed(3);
    ctx.fillStyle = lv.p <= currentPrice ? `rgba(210,59,43,${alpha})` : `rgba(15,125,92,${alpha})`;
    ctx.fillRect(x0 + width - w, y - barH / 2, w, barH);
  }
  // 平均成本线
  if (chips.avgCost > 0) {
    const ya = yOf(chips.avgCost);
    if (ya > priceTop + 10 && ya < priceBottom - 2) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#b57c1f';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, Math.round(ya) + 0.5);
      ctx.lineTo(x0 + width, Math.round(ya) + 0.5);
      ctx.stroke();
      ctx.restore();
      ctx.font = `600 9.5px ${CHART_MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      const label = `均成本 ${Number(chips.avgCost).toFixed(2)}`;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(255,254,250,0.88)';
      ctx.fillRect(x0 + 2, ya - 13, Math.min(width - 4, tw + 5), 11);
      ctx.fillStyle = '#96661a';
      ctx.fillText(label, x0 + 4, ya - 3);
    }
  }
  ctx.restore();
}

function drawChart() {
  const canvas = $('minuteChart');
  const wrap = $('chartWrap');
  const c = setupCanvas(canvas, wrap, 252);
  if (!c) return;
  const data = state.chart;
  if (data.mode === 'minute') drawMinuteChart(c.ctx, c.cw, c.ch, data);
  else drawKlineChart(c.ctx, c.cw, c.ch, data);
}

function drawMinuteChart(ctx, cw, ch, data) {
  if (!data.series || data.series.length < 2) { data.geom = null; return; }
  const series = data.series;
  const prev = Number.isFinite(data.prevClose) && data.prevClose > 0 ? data.prevClose : series[0].price;
  const { has: hasChips, chipW } = chipLayout(cw, data);
  const padT = 12, padB = 22, volH = 40, gap = 10;

  let maxDev = prev * 0.004;
  for (const p of series) {
    if (Number.isFinite(p.price)) maxDev = Math.max(maxDev, Math.abs(p.price - prev));
    if (p.avg !== null && p.avg !== undefined && Number.isFinite(p.avg)) maxDev = Math.max(maxDev, Math.abs(p.avg - prev));
  }
  maxDev *= 1.08;
  const yMax = prev + maxDev;
  const yMin = prev - maxDev;
  const n = series.length;

  // 动态左右留白，避免价格 / 涨跌幅刻度被裁切
  ctx.font = `10px ${CHART_MONO}`;
  let lwMax = 0, rwMax = 0;
  for (let k = 0; k <= 4; k++) {
    const val = yMax - ((yMax - yMin) * k) / 4;
    const pct = (val / prev - 1) * 100;
    lwMax = Math.max(lwMax, ctx.measureText(val.toFixed(2)).width);
    rwMax = Math.max(rwMax, ctx.measureText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`).width);
  }
  const padL = Math.ceil(lwMax) + 12, padR = Math.ceil(rwMax) + 12;
  const plotW = Math.max(40, cw - padL - padR - chipW);
  const priceTop = padT;
  const priceBottom = ch - padB - volH - gap;
  const priceH = priceBottom - priceTop;
  const volTop = priceBottom + gap;
  const volBottom = ch - padB;
  const xOf = (i) => padL + (i / (n - 1)) * plotW;
  const yOf = (v) => priceTop + ((yMax - v) / (yMax - yMin)) * priceH;
  const maxVol = Math.max(1, ...series.map((p) => p.vol || 0));
  const last = series[n - 1].price;
  const up = last >= prev;
  const lineColor = up ? '#d23b2b' : '#0f7d5c';
  const rgb = up ? '210,59,43' : '15,125,92';

  // 横向网格与价格 / 涨跌幅刻度
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  for (let k = 0; k <= 4; k++) {
    const y = Math.round(priceTop + (priceH / 4) * k) + 0.5;
    const val = yMax - ((yMax - yMin) * k) / 4;
    const pct = (val / prev - 1) * 100;
    ctx.strokeStyle = '#eee8db';
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#8a8f8b'; ctx.textAlign = 'right';
    ctx.fillText(val.toFixed(2), padL - 6, y);
    ctx.textAlign = 'left';
    ctx.fillStyle = pct > 0.001 ? '#d23b2b' : pct < -0.001 ? '#0f7d5c' : '#8a8f8b';
    ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, cw - padR + 6, y);
  }
  // 纵向网格
  ctx.strokeStyle = '#f2ede2';
  for (let k = 0; k <= 4; k++) {
    const x = Math.round(padL + (plotW * k) / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, priceTop); ctx.lineTo(x, volBottom); ctx.stroke();
  }
  // 昨收虚线
  const yPrev = Math.round(yOf(prev)) + 0.5;
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#b9b3a5';
  ctx.beginPath(); ctx.moveTo(padL, yPrev); ctx.lineTo(padL + plotW, yPrev); ctx.stroke();
  ctx.restore();

  // 面积填充
  ctx.beginPath();
  ctx.moveTo(xOf(0), priceBottom);
  for (let i = 0; i < n; i++) ctx.lineTo(xOf(i), yOf(series[i].price));
  ctx.lineTo(xOf(n - 1), priceBottom);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, priceTop, 0, priceBottom);
  grad.addColorStop(0, `rgba(${rgb},0.20)`);
  grad.addColorStop(1, `rgba(${rgb},0.01)`);
  ctx.fillStyle = grad;
  ctx.fill();

  // 价格线
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = xOf(i); const y = yOf(series[i].price);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1.7;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  // 均价线
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < n; i++) {
    const a = series[i].avg;
    if (a === null || a === undefined || !Number.isFinite(a)) continue;
    const x = xOf(i); const y = yOf(a);
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  if (started) {
    ctx.strokeStyle = '#c58a2d';
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }

  // 成交量柱
  const barW = Math.max(1, (plotW / n) * 0.62);
  for (let i = 0; i < n; i++) {
    const p = series[i];
    const prevP = i > 0 ? series[i - 1].price : prev;
    const h = Math.max(0.6, ((p.vol || 0) / maxVol) * (volBottom - volTop));
    const x = xOf(i) - barW / 2;
    ctx.fillStyle = p.price > prevP ? 'rgba(210,59,43,0.72)' : p.price < prevP ? 'rgba(15,125,92,0.72)' : 'rgba(150,150,145,0.5)';
    ctx.fillRect(x, volBottom - h, barW, h);
  }

  // 筹码峰（右侧独立区域，与价格轴共用刻度）
  if (hasChips) drawChipsLayer(ctx, data.chips, yOf, priceTop, priceBottom, padL + plotW + 4, chipW - 6, last);

  // 时间轴
  ctx.fillStyle = '#8a8f8b';
  ctx.textBaseline = 'top';
  ctx.font = `10px ${CHART_MONO}`;
  const narrow = plotW < 240;
  const labels = narrow
    ? [[0, '09:30'], [0.5, '11:30'], [1, '15:00']]
    : [[0, '09:30'], [0.25, '10:30'], [0.5, '11:30/13:00'], [0.75, '14:00'], [1, '15:00']];
  labels.forEach(([f, text], idx) => {
    const x = padL + plotW * f;
    ctx.textAlign = idx === 0 ? 'left' : idx === labels.length - 1 ? 'right' : 'center';
    ctx.fillText(text, x, volBottom + 7);
  });

  // 最新价圆点
  const lx = xOf(n - 1); const ly = yOf(last);
  ctx.beginPath(); ctx.arc(lx, ly, 3, 0, Math.PI * 2);
  ctx.fillStyle = lineColor; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();

  // 悬停十字线
  const hi = data.hoverIdx;
  if (hi >= 0 && hi < n) {
    const p = series[hi];
    const hx = xOf(hi); const hy = yOf(p.price);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(22,26,29,0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(hx) + 0.5, priceTop); ctx.lineTo(Math.round(hx) + 0.5, volBottom); ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(hx, hy, 4, 0, Math.PI * 2);
    ctx.fillStyle = lineColor; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
  }

  data.geom = { padL, plotW, n, prev, mode: 'minute' };
}

function drawKlineChart(ctx, cw, ch, data) {
  const kl = data.kline;
  if (!kl || !kl.bars || kl.bars.length < 2) { data.geom = null; return; }
  const all = kl.bars;
  const period = kl.period || data.mode;
  const disp = Math.min(all.length, KLINE_DISPLAY[period] || 120);
  const start = all.length - disp;
  const view = all.slice(start);
  const n = view.length;
  const { has: hasChips, chipW } = chipLayout(cw, data);
  const padT = 12, padB = 22, volH = 40, gap = 10;

  let hi = -Infinity, lo = Infinity;
  for (const b of view) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const pad = (hi - lo) * 0.06 || hi * 0.02 || 1;
  const yMax = hi + pad;
  const yMin = Math.max(0.01, lo - pad);
  const prevRef = start > 0 ? all[start - 1].c : (view[0].o || view[0].c);

  // 动态左右留白，避免价格 / 涨跌幅刻度被裁切
  ctx.font = `10px ${CHART_MONO}`;
  let lwMax = 0, rwMax = 0;
  for (let k = 0; k <= 4; k++) {
    const val = yMax - ((yMax - yMin) * k) / 4;
    const pct = prevRef > 0 ? (val / prevRef - 1) * 100 : 0;
    lwMax = Math.max(lwMax, ctx.measureText(val.toFixed(2)).width);
    rwMax = Math.max(rwMax, ctx.measureText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`).width);
  }
  const padL = Math.ceil(lwMax) + 12, padR = Math.ceil(rwMax) + 12;
  const plotW = Math.max(60, cw - padL - padR - chipW);
  const priceTop = padT;
  const priceBottom = ch - padB - volH - gap;
  const priceH = priceBottom - priceTop;
  const volTop = priceBottom + gap;
  const volBottom = ch - padB;
  const step = plotW / n;
  const xOf = (i) => padL + step * (i + 0.5);
  const yOf = (v) => priceTop + ((yMax - v) / (yMax - yMin)) * priceH;

  // 网格与价格 / 涨跌幅刻度
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  for (let k = 0; k <= 4; k++) {
    const y = Math.round(priceTop + (priceH / 4) * k) + 0.5;
    const val = yMax - ((yMax - yMin) * k) / 4;
    const pct = prevRef > 0 ? (val / prevRef - 1) * 100 : 0;
    ctx.strokeStyle = '#eee8db';
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#8a8f8b'; ctx.textAlign = 'right';
    ctx.fillText(val.toFixed(2), padL - 6, y);
    ctx.textAlign = 'left';
    ctx.fillStyle = pct > 0.001 ? '#d23b2b' : pct < -0.001 ? '#0f7d5c' : '#8a8f8b';
    ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, cw - padR + 6, y);
  }
  ctx.strokeStyle = '#f2ede2';
  for (let k = 0; k <= 4; k++) {
    const x = Math.round(padL + (plotW * k) / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, priceTop); ctx.lineTo(x, volBottom); ctx.stroke();
  }

  // 筹码峰
  const lastClose = view[n - 1].c;
  if (hasChips) drawChipsLayer(ctx, data.chips, yOf, priceTop, priceBottom, padL + plotW + 4, chipW - 6, lastClose);

  // 蜡烛与成交量
  const bodyW = Math.max(1.2, Math.min(10, step * 0.64));
  let maxVol = 1;
  for (const b of view) if (b.v > maxVol) maxVol = b.v;
  for (let i = 0; i < n; i++) {
    const b = view[i];
    const x = xOf(i);
    const up = b.c >= b.o;
    const color = up ? '#d23b2b' : '#0f7d5c';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, yOf(b.h));
    ctx.lineTo(Math.round(x) + 0.5, yOf(b.l));
    ctx.stroke();
    const yO = yOf(b.o); const yC = yOf(b.c);
    const top = Math.min(yO, yC);
    ctx.fillStyle = color;
    ctx.fillRect(x - bodyW / 2, top, bodyW, Math.max(1, Math.abs(yC - yO)));
    const vh = Math.max(0.6, (b.v / maxVol) * (volBottom - volTop));
    ctx.fillStyle = up ? 'rgba(210,59,43,0.72)' : 'rgba(15,125,92,0.72)';
    ctx.fillRect(x - bodyW / 2, volBottom - vh, bodyW, vh);
  }

  // 均线
  ctx.lineWidth = 1.15;
  ctx.lineJoin = 'round';
  for (const p of [5, 10, 20, 60]) {
    const full = kl.ma && kl.ma[p] ? kl.ma[p] : calcMA(all, p);
    ctx.strokeStyle = MA_COLORS[p];
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < n; i++) {
      const v = full[start + i];
      if (v === null || v === undefined) { started = false; continue; }
      const y = yOf(v);
      if (y < priceTop - 4 || y > priceBottom + 4) { started = false; continue; }
      const x = xOf(i);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // 时间轴
  ctx.fillStyle = '#8a8f8b';
  ctx.textBaseline = 'top';
  ctx.font = `10px ${CHART_MONO}`;
  const narrow = plotW < 250;
  const labelOf = (d) => {
    if (period === 'month') return narrow ? d.slice(2, 7) : d.slice(0, 7);
    return narrow ? d.slice(5) : d.slice(2);
  };
  const lblW = ctx.measureText(labelOf(view[n - 1].d || '')) .width + 14;
  const maxTicks = Math.max(2, Math.min(5, Math.floor(plotW / Math.max(36, lblW))));
  const ticks = Array.from({ length: maxTicks }, (_, k) => Math.round(((n - 1) * k) / (maxTicks - 1)));
  const seen = new Set();
  ticks.forEach((idx, k) => {
    if (seen.has(idx)) return;
    seen.add(idx);
    const d = view[idx].d || '';
    const text = labelOf(d);
    ctx.textAlign = k === 0 ? 'left' : k === ticks.length - 1 ? 'right' : 'center';
    const x = Math.min(Math.max(xOf(idx), padL), padL + plotW);
    ctx.fillText(text, x, volBottom + 7);
  });

  // 悬停十字线
  const hiIdx = data.hoverIdx;
  if (hiIdx >= 0 && hiIdx < n) {
    const b = view[hiIdx];
    const hx = Math.round(xOf(hiIdx)) + 0.5;
    const hy = Math.round(yOf(b.c)) + 0.5;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(22,26,29,0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(hx, priceTop); ctx.lineTo(hx, volBottom); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, hy); ctx.lineTo(padL + plotW, hy); ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(hx, yOf(b.c), 3, 0, Math.PI * 2);
    ctx.fillStyle = b.c >= b.o ? '#d23b2b' : '#0f7d5c';
    ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
  }

  data.geom = { padL, plotW, n, step, mode: 'kline', start };
}

function showChartTip(i) {
  const data = state.chart;
  const tip = $('chartTip');
  const wrap = $('chartWrap');
  const g = data.geom;
  if (chartMode() !== 'minute') {
    const kl = data.kline;
    if (!kl || !kl.bars || !g) { tip.hidden = true; return; }
    const idx = g.start + i;
    const b = kl.bars[idx];
    if (!b) { tip.hidden = true; return; }
    const prevC = idx > 0 ? kl.bars[idx - 1].c : b.o;
    const pct = prevC > 0 ? (b.c / prevC - 1) * 100 : 0;
    const amp = prevC > 0 ? ((b.h - b.l) / prevC) * 100 : 0;
    const cls = pct > 0 ? '#ff8b7a' : pct < 0 ? '#66c9a8' : '#f8f4ea';
    const maRows = [5, 10, 20].map((p) => {
      const v = kl.ma && kl.ma[p] ? kl.ma[p][idx] : null;
      return `<div class="ct-row"><span>MA${p}</span><b style="color:${MA_COLORS[p]}">${v !== null && v !== undefined ? v.toFixed(2) : '--'}</b></div>`;
    }).join('');
    tip.innerHTML = `
      <div class="ct-time">${esc(b.d)}</div>
      <div class="ct-row"><span>开盘</span><b>${b.o.toFixed(2)}</b></div>
      <div class="ct-row"><span>最高</span><b style="color:#ff8b7a">${b.h.toFixed(2)}</b></div>
      <div class="ct-row"><span>最低</span><b style="color:#66c9a8">${b.l.toFixed(2)}</b></div>
      <div class="ct-row"><span>收盘</span><b style="color:${cls}">${b.c.toFixed(2)}</b></div>
      <div class="ct-row"><span>涨跌</span><b style="color:${cls}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</b></div>
      <div class="ct-row"><span>振幅</span><b>${amp.toFixed(2)}%</b></div>
      <div class="ct-row"><span>成交量</span><b>${b.v >= 1e4 ? `${(b.v / 1e4).toFixed(2)}万手` : `${fmtInt(Math.round(b.v))}手`}</b></div>
      ${maRows}`;
    tip.hidden = false;
    const px = g.padL + g.step * (i + 0.5);
    const tw = tip.offsetWidth || 140;
    const ww = wrap.clientWidth;
    let left = px + 14;
    if (px > ww * 0.56 || left + tw > ww - 6) left = Math.max(6, px - tw - 14);
    tip.style.left = `${left}px`;
    tip.style.top = '6px';
    return;
  }
  const p = data.series[i];
  if (!p) { tip.hidden = true; return; }
  const prev = data.prevClose || data.series[0].price;
  const pct = (p.price / prev - 1) * 100;
  const cls = pct > 0 ? '#ff8b7a' : pct < 0 ? '#66c9a8' : '#f8f4ea';
  const avgText = p.avg !== null && p.avg !== undefined ? p.avg.toFixed(2) : '--';
  const amtText = p.amount !== null && p.amount !== undefined ? fmtAmount(p.amount) : '--';
  tip.innerHTML = `
    <div class="ct-time">${fmtMinuteTime(p.t)}</div>
    <div class="ct-row"><span>价格</span><b style="color:${cls}">${p.price.toFixed(2)}</b></div>
    <div class="ct-row"><span>涨跌</span><b style="color:${cls}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</b></div>
    <div class="ct-row"><span>均价</span><b>${avgText}</b></div>
    <div class="ct-row"><span>成交量</span><b>${fmtInt(p.vol || 0)} 手</b></div>
    <div class="ct-row"><span>成交额</span><b>${amtText}</b></div>`;
  tip.hidden = false;
  const px = g ? g.padL + (i / Math.max(1, g.n - 1)) * g.plotW : 0;
  const tw = tip.offsetWidth || 140;
  const ww = wrap.clientWidth;
  let left = px + 14;
  if (px > ww * 0.58 || left + tw > ww - 6) left = Math.max(6, px - tw - 14);
  tip.style.left = `${left}px`;
  tip.style.top = '8px';
}

function onChartMove(e) {
  const g = state.chart?.geom;
  if (!g) return;
  const rect = $('minuteChart').getBoundingClientRect();
  const mx = e.clientX - rect.left;
  // 悬停在筹码峰区域时不显示提示
  if (mx > g.padL + g.plotW + 3) {
    if (state.chart.hoverIdx !== -1) {
      state.chart.hoverIdx = -1;
      $('chartTip').hidden = true;
      drawChart();
    }
    return;
  }
  let i;
  if (g.mode === 'kline') i = Math.floor((mx - g.padL) / g.step);
  else i = Math.round(((mx - g.padL) / g.plotW) * (g.n - 1));
  i = Math.max(0, Math.min(g.n - 1, i));
  if (state.chart.hoverIdx === i) return;
  state.chart.hoverIdx = i;
  drawChart();
  showChartTip(i);
}

function onChartLeave() {
  if (state.chart.hoverIdx === -1) return;
  state.chart.hoverIdx = -1;
  $('chartTip').hidden = true;
  drawChart();
}

async function loadDrawer(code, silent = false) {
  const token = ++state.drawerToken;
  if (!silent) {
    state.chart.minuteLoading = true;
    state.chart.minuteError = null;
    $('dEvents').innerHTML = '<div class="d-events-empty">正在加载该股异动记录…</div>';
    if (chartMode() === 'minute') refreshChartView();
  }
  try {
    const res = await fetch(`/api/minutes?code=${encodeURIComponent(code)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (token !== state.drawerToken || state.drawerCode !== code) return;
    state.drawerStock = data.stock || null;
    state.drawerEvents = data.events || [];
    state.drawerThemes = data.themes || { themes: [], industry: null };
    if (data.stock) state.quotes[code] = { ...(state.quotes[code] || {}), ...data.stock };
    setDrawerHeader(data.stock, code);
    renderDrawerStats(data.stock);
    renderStockThemes();
    renderDrawerEvents();
    updateDrawerWatchBtn();
    state.chart.minuteError = data.minuteError ? '分时数据暂不可用，点击“刷新分时”重试' : null;
    setChartData(data.series || [], data.prevClose || data.stock?.prevClose || null, state.chart.minuteError);
    // 筹码峰与日线：后台加载，不阻塞分时展示
    if (state.chart.chipsOn || chartMode() !== 'minute') ensureDrawerChips(code);
  } catch (err) {
    if (token !== state.drawerToken || state.drawerCode !== code) return;
    if (!silent) {
      renderDrawerEvents();
      $('dThemes').innerHTML = '<div class="stock-themes"><div class="st-themes-head"><span>所属短线题材</span><em>加载失败</em></div></div>';
      state.chart.klineLoading = false;
      setChartData([], null, '分时数据加载失败，请检查网络后点击“刷新分时”');
    } else {
      state.chart.minuteLoading = false;
    }
  }
}

function openDrawer(code) {
  if (!code || !/^(sh|sz|bj)\d{6}$/.test(code)) return;
  if (state.themeCode) closeThemeDrawer();
  if (state.analysis.code) closeAnalysis();
  state.drawerCode = code;
  state.drawerEvents = [];
  state.drawerThemes = null;
  const cached = state.quotes[code] || null;
  state.drawerStock = cached;
  setDrawerHeader(cached, code);
  renderDrawerStats(cached);
  renderStockThemes();
  $('dEvents').innerHTML = '<div class="d-events-empty">正在加载该股异动记录…</div>';
  setText('dEventCount', '-- 条');
  $('chartTip').hidden = true;
  state.chart.mode = 'minute';
  state.chart.series = [];
  state.chart.prevClose = cached?.prevClose ?? null;
  state.chart.hoverIdx = -1;
  state.chart.geom = null;
  state.chart.chips = null;
  state.chart.chipError = null;
  state.chart.minuteLoading = true;
  state.chart.minuteError = null;
  state.chart.kline = null;
  state.chart.klineLoading = false;
  state.chart.klineError = null;
  refreshChartView();
  updateDrawerWatchBtn();
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  $('drawerOverlay').classList.add('show');
  $('drawerOverlay').setAttribute('aria-hidden', 'false');
  syncBodyLock();
  loadDrawer(code);
  clearInterval(state.drawerTimer);
  state.drawerTimer = setInterval(() => {
    if (state.drawerCode && !document.hidden) loadDrawer(state.drawerCode, true);
  }, 30000);
}

function closeDrawer() {
  if (!state.drawerCode) return;
  state.drawerCode = null;
  state.drawerToken++;
  clearInterval(state.drawerTimer);
  $('drawer').classList.remove('open');
  $('drawer').setAttribute('aria-hidden', 'true');
  $('drawerOverlay').classList.remove('show');
  $('drawerOverlay').setAttribute('aria-hidden', 'true');
  $('chartTip').hidden = true;
  syncBodyLock();
}

function updateDrawerWithEvents(events) {
  if (!state.drawerCode) return;
  const mine = events.filter((e) => e.code === state.drawerCode);
  if (!mine.length) return;
  const existing = new Set(state.drawerEvents.map((e) => e.id));
  const fresh = mine.filter((e) => !existing.has(e.id));
  if (fresh.length) {
    state.drawerEvents = fresh.concat(state.drawerEvents).slice(0, 24);
    renderDrawerEvents();
  }
  const latest = mine[0];
  if (state.drawerStock) {
    state.drawerStock = { ...state.drawerStock, price: latest.price, pct: latest.pct, change: Number(latest.price) - Number(state.drawerStock.prevClose || latest.price) };
    setDrawerHeader(state.drawerStock, state.drawerCode);
    renderDrawerStats(state.drawerStock);
  }
}

/* ---------------- 指定个股分析（主力资金 + 暗盘资金） ---------------- */

function analysisName(code) {
  return state.quotes[code]?.name || state.stockIndexMap.get(code)?.name || FALLBACK_NAMES[code] || code;
}

function pushRecentAnalysis(code) {
  const list = state.analysis.recent.filter((c) => c !== code);
  list.unshift(code);
  state.analysis.recent = list.slice(0, 6);
  saveRecentAnalysis();
}

function renderAnalysisEmpty() {
  const el = $('anQuick');
  if (!el) return;
  const codes = [];
  const add = (c) => { if (c && /^(sh|sz|bj)\d{6}$/.test(c) && !codes.includes(c)) codes.push(c); };
  for (const c of state.analysis.recent) add(c);
  for (const c of state.watchlist) add(c);
  for (const h of state.hot) add(h.code);
  if (!codes.length) {
    el.innerHTML = '<span class="an-quick-empty">股票列表加载中…</span>';
    return;
  }
  el.innerHTML = `<div class="an-quick-title">最近分析 / 自选 / 热门异动</div><div class="an-quick-chips">${codes.slice(0, 12).map((c) => {
    const q = state.quotes[c] || state.stockIndexMap.get(c) || null;
    const pct = q?.pct;
    return `<button class="an-quick-chip" data-code="${esc(c)}" type="button"><strong>${esc(analysisName(c))}</strong><span class="${pctClass(pct)}">${pct !== undefined && pct !== null ? fmtPct(pct) : esc(c)}</span></button>`;
  }).join('')}</div>`;
}

function showAnalysisEmptyState() {
  $('anName').textContent = '选择一只股票';
  $('anBoard').hidden = true;
  $('anCode').textContent = '';
  $('anPriceRow').hidden = true;
  $('anKlineBtn').hidden = true;
  $('anRefreshBtn').hidden = true;
  $('anEmpty').hidden = false;
  $('anContent').hidden = true;
  $('anMainTip').hidden = true;
  $('anDarkTip').hidden = true;
  renderAnalysisEmpty();
}

function openAnalysis(code) {
  if (state.drawerCode) closeDrawer();
  if (state.themeCode) closeThemeDrawer();
  const valid = code && /^(sh|sz|bj)\d{6}$/.test(code) ? code : null;
  $('analysisDrawer').classList.add('open');
  $('analysisDrawer').setAttribute('aria-hidden', 'false');
  $('drawerOverlay').classList.add('show');
  $('drawerOverlay').setAttribute('aria-hidden', 'false');
  $('analysisInput').value = '';
  $('analysisSuggest').hidden = true;
  state.analysis.code = valid;
  syncBodyLock();
  if (valid) {
    loadAnalysis(valid);
  } else {
    state.analysis.data = null;
    showAnalysisEmptyState();
  }
}

function closeAnalysis() {
  const wasOpen = $('analysisDrawer').classList.contains('open');
  if (!wasOpen && !state.analysis.code) return;
  state.analysis.code = null;
  state.analysis.token++;
  clearTimeout(state.analysis.timer);
  $('analysisDrawer').classList.remove('open');
  $('analysisDrawer').setAttribute('aria-hidden', 'true');
  $('drawerOverlay').classList.remove('show');
  $('drawerOverlay').setAttribute('aria-hidden', 'true');
  $('anMainTip').hidden = true;
  $('anDarkTip').hidden = true;
  $('analysisSuggest').hidden = true;
  syncBodyLock();
}

function updateAnalysisSuggest() {
  const input = $('analysisInput');
  const box = $('analysisSuggest');
  if (document.activeElement !== input) { box.hidden = true; return; }
  if (!state.stockIndex) {
    box.hidden = false;
    box.innerHTML = '<div class="suggest-empty">股票列表加载中…</div>';
    return;
  }
  const items = searchStocks(input.value);
  state.analysis.suggestItems = items;
  state.analysis.suggestIndex = items.length ? 0 : -1;
  if (!items.length) {
    box.hidden = false;
    box.innerHTML = '<div class="suggest-empty">未找到匹配的 A 股标的</div>';
    return;
  }
  box.hidden = false;
  box.innerHTML = items.map((it, i) => `
    <button class="suggest-item ${i === state.analysis.suggestIndex ? 'hl' : ''}" data-code="${esc(it.code)}" type="button">
      <span class="sg-main"><strong>${esc(it.name)}</strong><code>${esc(it.code)}</code></span>
      <span class="sg-pct ${pctClass(it.pct)}">${fmtPct(it.pct)}</span>
    </button>`).join('');
}

function submitAnalysisInput() {
  const input = $('analysisInput');
  const raw = input.value.trim();
  if (!raw) { input.focus(); return; }
  let code = normalizeCodeInput(raw);
  if (!code) {
    const items = searchStocks(raw);
    if (items.length) code = items[0].code;
  }
  if (!code) {
    showToast('未找到匹配的 A 股标的，请检查代码或名称');
    return;
  }
  input.value = '';
  $('analysisSuggest').hidden = true;
  input.blur();
  loadAnalysis(code);
}

function scheduleAnalysisRefresh() {
  clearTimeout(state.analysis.timer);
  if (!state.session?.isLive) return;
  state.analysis.timer = setTimeout(() => {
    if (state.analysis.code && !document.hidden) loadAnalysis(state.analysis.code, true);
  }, 30000);
}

async function loadAnalysis(code, silent = false) {
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) return;
  const token = ++state.analysis.token;
  state.analysis.code = code;
  clearTimeout(state.analysis.timer);
  if (!silent) {
    $('anEmpty').hidden = true;
    $('anContent').hidden = false;
    if (state.analysis.data?.code !== code) {
      state.analysis.data = null;
      state.analysis.hover = { main: -1, dark: -1 };
      state.analysis.geom = { main: null, dark: null };
      $('anName').textContent = analysisName(code);
      $('anCode').textContent = code;
      $('anBoard').hidden = true;
      $('anPriceRow').hidden = true;
      $('anKlineBtn').hidden = true;
      $('anRefreshBtn').hidden = true;
      $('anVerdict').innerHTML = '<div class="an-loading">正在汇总主力资金、暗盘资金与近 20 日资金流…</div>';
      $('anMainVal').textContent = '--'; $('anMainVal').className = '';
      $('anDarkVal').textContent = '--'; $('anDarkVal').className = '';
      $('anMainSub').textContent = '加载中…';
      $('anDarkSub').textContent = '加载中…';
      $('anTiers').innerHTML = '';
      $('anDarkMeter').innerHTML = '';
      $('anMainFoot').textContent = '';
      $('anDarkFoot').textContent = '';
      $('anDarkDays').innerHTML = '';
      $('anDarkSum5').textContent = '';
      $('anThemesCard').hidden = true;
      $('anNotes').innerHTML = '';
      $('anMainTip').hidden = true;
      $('anDarkTip').hidden = true;
      requestAnimationFrame(() => { drawAnalysisMainChart(); drawAnalysisDarkChart(); });
    }
  }
  try {
    const res = await fetch(`/api/analysis?code=${encodeURIComponent(code)}`, { cache: 'no-store' });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j.error || j.detail) msg = j.error || j.detail; } catch { /* ignore */ }
      throw new Error(msg);
    }
    const data = await res.json();
    if (token !== state.analysis.token || state.analysis.code !== code) return;
    state.analysis.data = data;
    if (data.stock) state.quotes[code] = { ...(state.quotes[code] || {}), ...data.stock };
    pushRecentAnalysis(code);
    renderAnalysis();
  } catch (err) {
    if (token !== state.analysis.token || state.analysis.code !== code) return;
    if (!silent) {
      $('anEmpty').hidden = true;
      $('anContent').hidden = false;
      $('anVerdict').innerHTML = `<div class="an-error">分析加载失败：${esc(err?.message || '网络异常')}，请点击右上角“刷新”重试。</div>`;
      $('anKlineBtn').hidden = true;
      $('anRefreshBtn').hidden = false;
    }
  }
  scheduleAnalysisRefresh();
}

function renderAnalysisHeader(data) {
  const stock = data.stock || state.quotes[data.code] || null;
  $('anName').textContent = stock?.name || analysisName(data.code);
  $('anCode').textContent = data.code;
  if (stock?.board) {
    $('anBoard').hidden = false;
    $('anBoard').textContent = stock.board;
  } else {
    $('anBoard').hidden = true;
  }
  const row = $('anPriceRow');
  if (stock && Number.isFinite(Number(stock.price))) {
    row.hidden = false;
    const cls = pctClass(stock.pct);
    $('anPrice').textContent = fmtPrice(stock.price);
    $('anPrice').className = cls;
    $('anChange').textContent = `${stock.change > 0 ? '+' : ''}${fmtPrice(stock.change)}`;
    $('anChange').className = cls;
    $('anPct').textContent = fmtPct(stock.pct);
    $('anPct').className = `pct-badge ${cls}`;
  } else {
    row.hidden = true;
  }
  $('anDate').textContent = data.dataDate ? `数据日期 ${data.dataDate}` : '';
  $('anKlineBtn').hidden = false;
  $('anRefreshBtn').hidden = false;
}

function renderAnalysisVerdict(data) {
  const s = data.summary || {};
  const v = s.verdict || {};
  const score = v.score;
  const scoreW = score === null || score === undefined ? 0 : Math.max(0, Math.min(100, Number(score)));
  $('anVerdict').innerHTML = `
    <div class="an-verdict-top">
      <div class="an-verdict-main">
        <span class="an-verdict-badge tone-${esc(v.tone || 'neutral')}">${esc(v.label || '资金数据不足')}</span>
        <p class="an-verdict-desc">${esc(v.desc || '')}</p>
      </div>
      <div class="an-score">
        <div class="an-score-head"><strong>${score === null || score === undefined ? '--' : score}</strong><span>资金面评分</span></div>
        <div class="an-score-bar"><span class="tone-${esc(v.tone || 'neutral')}" style="width:${scoreW}%"></span></div>
        <div class="an-score-ends"><span>0 偏空</span><span>100 偏多</span></div>
      </div>
    </div>
    <div class="an-verdict-nums">
      <div><span>明盘主力</span><b class="${flowCls(s.main)}">${fmtMoney(s.main)}</b><em>占成交额 ${fmtPct(s.mainRatio)}</em></div>
      <div><span>暗盘估算</span><b class="${flowCls(s.dark)}">${fmtMoney(s.dark)}</b><em>占成交额 ${fmtPct(s.darkRatio)}</em></div>
      <div><span>主力含暗盘</span><b class="${flowCls(s.combined)}">${fmtMoney(s.combined)}</b><em>占成交额 ${fmtPct(s.combinedRatio)}</em></div>
    </div>`;
}

function renderAnalysisTiers(tiers, amount) {
  const el = $('anTiers');
  if (!tiers || !tiers.length) {
    el.innerHTML = '<div class="an-empty-line">暂无超大单 / 大单 / 中单 / 小单分层数据</div>';
    return;
  }
  el.innerHTML = tiers.map((t) => {
    const total = (Number(t.inflow) || 0) + (Number(t.outflow) || 0);
    const inPct = total > 0 ? (Number(t.inflow) / total) * 100 : 50;
    return `<div class="an-tier" title="${esc(t.label)}：流入 ${fmtMoneyAbs(t.inflow)} / 流出 ${fmtMoneyAbs(t.outflow)}">
      <span class="at-label">${esc(t.label)}</span>
      <div class="at-bar"><span class="at-in" style="width:${inPct.toFixed(1)}%"></span><span class="at-out" style="width:${(100 - inPct).toFixed(1)}%"></span></div>
      <b class="at-net ${flowCls(t.net)}">${fmtMoney(t.net)}</b>
    </div>`;
  }).join('') + `<div class="an-tier-note">柱为各档流入 / 流出占比（红 / 绿）· 主力净额 = 超大单 + 大单${amount > 0 ? '' : ''}</div>`;
}

function renderAnalysisFlows(data) {
  const m = data.main || {};
  const t = m.today;
  const valEl = $('anMainVal');
  if (t) {
    valEl.textContent = fmtMoney(t.main);
    valEl.className = flowCls(t.main);
    const sums = m.sums || {};
    $('anMainSub').innerHTML = `净占比 <b>${fmtPct(t.mainRatio)}</b> · 成交额 ${fmtMoneyAbs(t.amount)}${m.source === 'sina' ? ` · 5日 ${fmtMoney(sums.d5)} · 10日 ${fmtMoney(sums.d10)}` : ' · 腾讯快照兜底'}`;
    renderAnalysisTiers(t.tiers, t.amount);
  } else {
    valEl.textContent = '--';
    valEl.className = '';
    $('anMainSub').textContent = m.error || '主力资金数据暂不可用';
    $('anTiers').innerHTML = '<div class="an-empty-line">暂无分层资金数据</div>';
  }

  const d = data.dark || {};
  const dt = d.today;
  const dVal = $('anDarkVal');
  if (dt) {
    dVal.textContent = fmtMoney(dt.dark);
    dVal.className = flowCls(dt.dark);
    const act = Math.max(0, Math.min(100, Number(dt.activity) || 0));
    const ratio = Number(dt.ratio) || 0;
    const rw = Math.max(1, Math.min(50, (Math.abs(ratio) / 10) * 50));
    $('anDarkSub').innerHTML = `占成交额 <b>${fmtPct(dt.ratio)}</b> · 活跃度 <b>${act.toFixed(1)}%</b> · 近5日 ${fmtMoney(d.sum5)}`;
    $('anDarkMeter').innerHTML = `
      <div class="adm-row"><span>暗盘活跃度</span><div class="adm-track"><span style="width:${act.toFixed(1)}%"></span></div><b>${act.toFixed(1)}%</b></div>
      <div class="adm-row"><span>暗盘净占比</span><div class="adm-track zero"><i></i><span class="${ratio >= 0 ? 'pos' : 'neg'}" style="width:${rw.toFixed(1)}%;${ratio >= 0 ? 'left:50%' : 'right:50%'}"></span></div><b class="${flowCls(dt.dark)}">${fmtPct(dt.ratio)}</b></div>
      <div class="an-tier-note">活跃度 = 低波动 + 放量分钟的成交额占比；净占比为暗盘净额 ÷ 当日成交额（模型估算，非真实暗盘成交）</div>`;
  } else {
    dVal.textContent = '--';
    dVal.className = '';
    $('anDarkSub').textContent = d.error || '暗盘资金模型暂不可用';
    $('anDarkMeter').innerHTML = '<div class="an-empty-line">暂无暗盘资金估算</div>';
  }
}

function renderAnalysisMainFoot(data) {
  const el = $('anMainFoot');
  const m = data.main || {};
  if (!m.available || !m.today) { el.innerHTML = ''; return; }
  const s = m.sums || {};
  el.innerHTML = `<span>5日主力 <b class="${flowCls(s.d5)}">${fmtMoney(s.d5)}</b><em>占成交额 ${fmtPct(s.ratio5)}</em></span>
    <span>10日主力 <b class="${flowCls(s.d10)}">${fmtMoney(s.d10)}</b><em>占成交额 ${fmtPct(s.ratio10)}</em></span>
    <span>20日主力 <b class="${flowCls(s.d20)}">${fmtMoney(s.d20)}</b><em>占成交额 ${fmtPct(s.ratio20)}</em></span>
    <span class="an-foot-note">${m.source === 'sina' ? '新浪资金流口径 · 近 20 个交易日' : '腾讯快照兜底口径 · 仅当日'}</span>`;
}

function renderAnalysisDarkFoot(data) {
  const el = $('anDarkFoot');
  const d = data.dark || {};
  const t = d.today;
  if (!t) { el.innerHTML = ''; return; }
  const hidden = t.hiddenAmount !== null && t.hiddenAmount !== undefined ? `<span>隐蔽成交额 <b>${fmtMoneyAbs(t.hiddenAmount)}</b></span>` : '';
  el.innerHTML = `<span>今日暗盘 <b class="${flowCls(t.dark)}">${fmtMoney(t.dark)}</b><em>占成交额 ${fmtPct(t.ratio)}</em></span>
    ${hidden}
    <span>暗盘活跃度 <b>${Number(t.activity || 0).toFixed(1)}%</b></span>
    <span>近 5 日累计 <b class="${flowCls(d.sum5)}">${fmtMoney(d.sum5)}</b></span>
    <span class="an-foot-note">分时口径 · 低波动放量分钟方向模型</span>`;
}

function renderAnalysisDarkDays(data) {
  const el = $('anDarkDays');
  const d = data.dark || {};
  const days = d.days || [];
  const sumEl = $('anDarkSum5');
  if (days.length) {
    sumEl.textContent = `5日累计 ${fmtMoney(d.sum5)}`;
    sumEl.className = `an-sum5 ${flowCls(d.sum5)}`;
  } else {
    sumEl.textContent = '';
  }
  if (!days.length) {
    el.innerHTML = '<div class="an-empty-line">暂无近 5 日暗盘数据</div>';
    return;
  }
  const maxAbs = Math.max(...days.map((x) => Math.abs(Number(x.dark) || 0)), 1e-9);
  el.innerHTML = days.map((x) => {
    const n = Number(x.dark) || 0;
    const w = Math.max(1.5, Math.min(50, (Math.abs(n) / maxAbs) * 50));
    const dir = n >= 0 ? 'up' : 'down';
    const label = x.date ? x.date.slice(5) : '--';
    return `<div class="flow-row an-day-row">
      <span class="fl-label">${label}</span>
      <div class="fl-track"><span class="fl-axis"></span><span class="fl-bar ${dir}" style="width:${w.toFixed(1)}%"></span></div>
      <b class="fl-val ${flowCls(n)}">${fmtMoney(n)}</b>
      <em class="fl-extra">活跃 ${Number(x.activity || 0).toFixed(0)}% · 当日 ${fmtPct(x.pct)}</em>
    </div>`;
  }).join('');
}

function renderAnalysisThemes(data) {
  const card = $('anThemesCard');
  const el = $('anThemes');
  const themes = data.themes?.themes || [];
  const ind = data.themes?.industry || null;
  if (!themes.length && !ind) { card.hidden = true; return; }
  card.hidden = false;
  const chips = [];
  for (const t of themes) {
    chips.push(`<button class="st-theme-chip" data-code="${esc(t.code)}" type="button" title="查看「${esc(t.name)}」资金流与成分股"><strong>${esc(t.name)}</strong><span>热度 ${t.heat} · ${fmtPct(t.pct)}</span></button>`);
  }
  if (ind) chips.push(`<button class="st-theme-chip industry" data-code="${esc(ind.code)}" type="button" title="查看行业资金流"><strong>行业 · ${esc(ind.name)}</strong><span>${fmtPct(ind.pct)}</span></button>`);
  el.innerHTML = `<div class="st-theme-chips">${chips.join('')}</div>`;
}

function renderAnalysisNotes(data) {
  const notes = data.notes || {};
  $('anNotes').innerHTML = `<div class="an-notes-title">口径与局限</div>
    <p>${esc(notes.main || '')}</p>
    <p>${esc(notes.dark || '')}</p>
    <p>资金结论按主力净占比与暗盘净占比的固定阈值判定（明盘 ±0.5%、暗盘 ±0.4%，均以占当日成交额计）；资金面评分 0–100 由两者加权映射，仅用于展示，不代表涨跌概率。</p>
    <p>列表页与题材模块的「主力净流入」为腾讯口径，与本页新浪分层口径可能存在差异；第三方数据可能存在延迟或缺失，请以交易所及券商终端为准。本分析不构成投资建议。</p>`;
}

function renderAnalysis() {
  const data = state.analysis.data;
  if (!data) return;
  $('anEmpty').hidden = true;
  $('anContent').hidden = false;
  renderAnalysisHeader(data);
  renderAnalysisVerdict(data);
  renderAnalysisFlows(data);
  renderAnalysisMainFoot(data);
  renderAnalysisDarkFoot(data);
  renderAnalysisDarkDays(data);
  renderAnalysisThemes(data);
  renderAnalysisNotes(data);
  state.analysis.hover = { main: -1, dark: -1 };
  state.analysis.geom = { main: null, dark: null };
  $('anMainTip').hidden = true;
  $('anDarkTip').hidden = true;
  requestAnimationFrame(() => {
    drawAnalysisMainChart();
    drawAnalysisDarkChart();
    setTimeout(() => { drawAnalysisMainChart(); drawAnalysisDarkChart(); }, 80);
  });
}

/* ---- 分析图表：近 20 日主力资金 ---- */

function drawChartPlaceholder(ctx, cw, ch, text) {
  ctx.fillStyle = '#a3a8a3';
  ctx.font = '12px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cw / 2, ch / 2);
}

function drawAnalysisMainChart() {
  const c = setupCanvas($('anMainChart'), $('anMainWrap'), 200);
  if (!c) return;
  const { ctx, cw, ch } = c;
  state.analysis.geom.main = null;
  const hist = state.analysis.data?.main?.history || [];
  if (hist.length < 2) {
    drawChartPlaceholder(ctx, cw, ch, '暂无近 20 日主力资金数据');
    return;
  }
  const n = hist.length;
  const padT = 12, padB = 22;
  const maxAbs = Math.max(...hist.map((h) => Math.abs(Number(h.main) || 0)), 1);
  const { div, unit } = moneyScale(maxAbs);
  const maxV = (maxAbs / div) * 1.12 || 1;

  const closes = hist.map((h) => Number(h.close)).filter((v) => Number.isFinite(v) && v > 0);
  let cMin = closes.length ? Math.min(...closes) : 0;
  let cMax = closes.length ? Math.max(...closes) : 1;
  if (!(cMax > cMin)) { cMax = cMin * 1.02 || 1; cMin = cMin * 0.98; }
  const padC = (cMax - cMin) * 0.14;
  const cLo = cMin - padC;
  const cHi = cMax + padC;

  // 动态左右留白，避免刻度文字被画布裁切
  ctx.font = `10px ${CHART_MONO}`;
  const leftLabels = [`+${maxV.toFixed(2)}${unit}`, '0', `-${maxV.toFixed(2)}${unit}`];
  const rightLabels = [fmtPrice(cMax), fmtPrice((cMax + cMin) / 2), fmtPrice(cMin)];
  const padL = Math.ceil(Math.max(...leftLabels.map((t) => ctx.measureText(t).width))) + 12;
  const padR = Math.ceil(Math.max(...rightLabels.map((t) => ctx.measureText(t).width))) + 12;
  const plotW = Math.max(60, cw - padL - padR);
  const plotH = ch - padT - padB;
  const top = padT;
  const zeroY = top + plotH / 2;
  const yBar = (v) => zeroY - (v / maxV) * (plotH / 2);
  const yLine = (v) => top + 5 + ((cHi - v) / (cHi - cLo)) * (plotH - 10);

  const step = plotW / n;
  const xOf = (i) => padL + step * (i + 0.5);

  // 网格与刻度
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  const gridY = [top, zeroY, top + plotH];
  gridY.forEach((gy, k) => {
    const y = Math.round(gy) + 0.5;
    ctx.strokeStyle = k === 1 ? '#d9d2c2' : '#eee8db';
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#8a8f8b';
    ctx.textAlign = 'right';
    ctx.fillText(leftLabels[k], padL - 6, y);
  });
  // 右侧收盘价刻度（高 / 中 / 低）
  ctx.textAlign = 'left';
  ctx.fillStyle = '#b07a25';
  ctx.fillText(rightLabels[0], cw - padR + 6, top + 5);
  ctx.fillText(rightLabels[1], cw - padR + 6, top + plotH / 2);
  ctx.fillText(rightLabels[2], cw - padR + 6, top + plotH - 5);
  // 纵向网格
  ctx.strokeStyle = '#f4efe5';
  for (let k = 0; k <= 4; k++) {
    const x = Math.round(padL + (plotW * k) / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH); ctx.stroke();
  }

  // 主力净额柱
  const barW = Math.max(2, Math.min(13, step * 0.58));
  for (let i = 0; i < n; i++) {
    const v = (Number(hist[i].main) || 0) / div;
    const y = yBar(v);
    const x = xOf(i) - barW / 2;
    const h = Math.max(1, Math.abs(y - zeroY));
    ctx.fillStyle = v >= 0 ? 'rgba(210,59,43,0.86)' : 'rgba(15,125,92,0.86)';
    ctx.fillRect(x, v >= 0 ? y : zeroY, barW, h);
  }

  // 收盘价线
  if (closes.length === n) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xOf(i); const y = yLine(Number(hist[i].close));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#c58a2d';
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    const lx = xOf(n - 1); const ly = yLine(Number(hist[n - 1].close));
    ctx.beginPath(); ctx.arc(lx, ly, 2.8, 0, Math.PI * 2);
    ctx.fillStyle = '#c58a2d'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.4; ctx.stroke();
  }

  // 时间轴
  ctx.fillStyle = '#8a8f8b';
  ctx.textBaseline = 'top';
  const ticks = plotW < 300 ? [0, Math.floor((n - 1) / 2), n - 1] : [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1];
  ticks.forEach((idx, k) => {
    const text = (hist[idx].date || '').slice(5);
    ctx.textAlign = k === 0 ? 'left' : k === ticks.length - 1 ? 'right' : 'center';
    ctx.fillText(text, Math.min(Math.max(xOf(idx), padL), padL + plotW), top + plotH + 7);
  });

  // 悬停
  const hi = state.analysis.hover.main;
  if (hi >= 0 && hi < n) {
    const x = Math.round(xOf(hi)) + 0.5;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(22,26,29,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH); ctx.stroke();
    ctx.restore();
    if (closes.length === n) {
      ctx.beginPath(); ctx.arc(xOf(hi), yLine(Number(hist[hi].close)), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#c58a2d'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  state.analysis.geom.main = { padL, plotW, n, step, div, unit, hist };
}

function showAnMainTip(i) {
  const g = state.analysis.geom.main;
  const tip = $('anMainTip');
  if (!g || !g.hist[i]) { tip.hidden = true; return; }
  const h = g.hist[i];
  const cls = (Number(h.main) || 0) >= 0 ? '#ff8b7a' : '#66c9a8';
  const tiers = h.superLarge !== null && h.superLarge !== undefined
    ? `<div class="ct-row"><span>超大单</span><b>${fmtMoney(h.superLarge)}</b></div><div class="ct-row"><span>大单</span><b>${fmtMoney(h.large)}</b></div>`
    : '';
  tip.innerHTML = `<div class="ct-time">${esc(h.date || '')}</div>
    <div class="ct-row"><span>主力净额</span><b style="color:${cls}">${fmtMoney(h.main)}</b></div>
    ${tiers}
    <div class="ct-row"><span>收盘</span><b>${fmtPrice(h.close)}</b></div>
    <div class="ct-row"><span>涨跌幅</span><b>${fmtPct(h.pct)}</b></div>`;
  tip.hidden = false;
  const wrap = $('anMainWrap');
  const px = g.padL + g.step * (i + 0.5);
  const tw = tip.offsetWidth || 140;
  const ww = wrap.clientWidth;
  let left = px + 12;
  if (px > ww * 0.58 || left + tw > ww - 6) left = Math.max(6, px - tw - 12);
  tip.style.left = `${left}px`;
  tip.style.top = '8px';
}

function onAnMainMove(e) {
  const g = state.analysis.geom.main;
  if (!g) return;
  const rect = $('anMainChart').getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const i = Math.max(0, Math.min(g.n - 1, Math.floor((mx - g.padL) / g.step)));
  if (state.analysis.hover.main === i) return;
  state.analysis.hover.main = i;
  drawAnalysisMainChart();
  showAnMainTip(i);
}

function onAnMainLeave() {
  if (state.analysis.hover.main === -1) return;
  state.analysis.hover.main = -1;
  $('anMainTip').hidden = true;
  drawAnalysisMainChart();
}

/* ---- 分析图表：今日暗盘资金分时 ---- */

function drawAnalysisDarkChart() {
  const c = setupCanvas($('anDarkChart'), $('anDarkWrap'), 200);
  if (!c) return;
  const { ctx, cw, ch } = c;
  state.analysis.geom.dark = null;
  const series = state.analysis.data?.dark?.today?.series || [];
  if (series.length < 5) {
    drawChartPlaceholder(ctx, cw, ch, '今日暗盘分时数据暂不可用');
    return;
  }
  const n = series.length;
  const padT = 12, padB = 22;

  const maxMinute = Math.max(...series.map((s) => Math.abs(Number(s.dark) || 0)), 1);
  const { div, unit } = moneyScale(maxMinute);
  const maxBar = (maxMinute / div) * 1.15 || 1;

  const cum = series.map((s) => Number(s.cum) || 0);
  let cMax = Math.max(...cum, 0);
  let cMin = Math.min(...cum, 0);
  if (cMax - cMin < 1e-12) { cMax = 1e-9; cMin = -1e-9; }
  const padC = (cMax - cMin) * 0.1;
  const cLo = cMin - padC;
  const cHi = cMax + padC;

  // 动态左右留白，避免刻度文字被画布裁切
  ctx.font = `10px ${CHART_MONO}`;
  const leftLabels = [`+${maxBar.toFixed(2)}${unit}`, '0', `-${maxBar.toFixed(2)}${unit}`];
  const rightLabels = [`${(cMax / div).toFixed(2)}${unit}`, '0', `${(cMin / div).toFixed(2)}${unit}`];
  const padL = Math.ceil(Math.max(...leftLabels.map((t) => ctx.measureText(t).width))) + 12;
  const padR = Math.ceil(Math.max(...rightLabels.map((t) => ctx.measureText(t).width))) + 12;
  const plotW = Math.max(60, cw - padL - padR);
  const plotH = ch - padT - padB;
  const top = padT;
  const zeroY = top + plotH / 2;
  const yBar = (v) => zeroY - (v / maxBar) * (plotH / 2);
  const yCum = (v) => top + 5 + ((cHi - v) / (cHi - cLo)) * (plotH - 10);

  const step = plotW / n;
  const xOf = (i) => padL + step * (i + 0.5);

  // 网格与刻度
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  const gridY = [top, zeroY, top + plotH];
  gridY.forEach((gy, k) => {
    const y = Math.round(gy) + 0.5;
    ctx.strokeStyle = k === 1 ? '#d9d2c2' : '#eee8db';
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#8a8f8b';
    ctx.textAlign = 'right';
    ctx.fillText(leftLabels[k], padL - 6, y);
  });
  // 右侧累计刻度
  ctx.textAlign = 'left';
  ctx.fillStyle = '#b07a25';
  ctx.fillText(rightLabels[0], cw - padR + 6, top + 5);
  ctx.fillText('0', cw - padR + 6, Math.round(yCum(0)) + 0.5);
  ctx.fillText(rightLabels[2], cw - padR + 6, top + plotH - 5);
  ctx.strokeStyle = '#f4efe5';
  for (let k = 0; k <= 4; k++) {
    const x = Math.round(padL + (plotW * k) / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH); ctx.stroke();
  }

  // 分钟暗盘柱
  const barW = Math.max(1, Math.min(5, step * 0.72));
  for (let i = 0; i < n; i++) {
    const v = (Number(series[i].dark) || 0) / div;
    if (Math.abs(v) < 1e-12) continue;
    const y = yBar(v);
    const h = Math.max(0.8, Math.abs(y - zeroY));
    ctx.fillStyle = v >= 0 ? 'rgba(210,59,43,0.55)' : 'rgba(15,125,92,0.55)';
    ctx.fillRect(xOf(i) - barW / 2, v >= 0 ? y : zeroY, barW, h);
  }

  // 累计暗盘线
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = xOf(i); const y = yCum(cum[i]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#c58a2d';
  ctx.lineWidth = 1.7;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  const lx = xOf(n - 1); const ly = yCum(cum[n - 1]);
  ctx.beginPath(); ctx.arc(lx, ly, 2.8, 0, Math.PI * 2);
  ctx.fillStyle = '#c58a2d'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.4; ctx.stroke();

  // 时间轴
  ctx.fillStyle = '#8a8f8b';
  ctx.textBaseline = 'top';
  const narrow = plotW < 280;
  const marks = narrow ? [['0930', '09:30'], ['1130', '11:30'], ['1500', '15:00']] : [['0930', '09:30'], ['1030', '10:30'], ['1130', '11:30'], ['1400', '14:00'], ['1500', '15:00']];
  marks.forEach(([t, text], k) => {
    let idx = series.findIndex((s) => s.t === t);
    if (idx < 0) idx = k === 0 ? 0 : k === marks.length - 1 ? n - 1 : Math.round(((n - 1) * k) / (marks.length - 1));
    ctx.textAlign = k === 0 ? 'left' : k === marks.length - 1 ? 'right' : 'center';
    ctx.fillText(text, Math.min(Math.max(xOf(idx), padL), padL + plotW), top + plotH + 7);
  });

  // 悬停
  const hi = state.analysis.hover.dark;
  if (hi >= 0 && hi < n) {
    const x = Math.round(xOf(hi)) + 0.5;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(22,26,29,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH); ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(xOf(hi), yCum(cum[hi]), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#c58a2d'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
  }

  state.analysis.geom.dark = { padL, plotW, n, step, div, unit, series };
}

function showAnDarkTip(i) {
  const g = state.analysis.geom.dark;
  const tip = $('anDarkTip');
  if (!g || !g.series[i]) { tip.hidden = true; return; }
  const s = g.series[i];
  const cls = (Number(s.dark) || 0) >= 0 ? '#ff8b7a' : '#66c9a8';
  const cumCls = (Number(s.cum) || 0) >= 0 ? '#ff8b7a' : '#66c9a8';
  tip.innerHTML = `<div class="ct-time">${fmtMinuteTime(s.t)}</div>
    <div class="ct-row"><span>分钟暗盘</span><b style="color:${cls}">${fmtMoney(s.dark)}</b></div>
    <div class="ct-row"><span>累计暗盘</span><b style="color:${cumCls}">${fmtMoney(s.cum)}</b></div>
    <div class="ct-row"><span>价格</span><b>${fmtPrice(s.price)}</b></div>`;
  tip.hidden = false;
  const wrap = $('anDarkWrap');
  const px = g.padL + g.step * (i + 0.5);
  const tw = tip.offsetWidth || 140;
  const ww = wrap.clientWidth;
  let left = px + 12;
  if (px > ww * 0.58 || left + tw > ww - 6) left = Math.max(6, px - tw - 12);
  tip.style.left = `${left}px`;
  tip.style.top = '8px';
}

function onAnDarkMove(e) {
  const g = state.analysis.geom.dark;
  if (!g) return;
  const rect = $('anDarkChart').getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const i = Math.max(0, Math.min(g.n - 1, Math.floor((mx - g.padL) / g.step)));
  if (state.analysis.hover.dark === i) return;
  state.analysis.hover.dark = i;
  drawAnalysisDarkChart();
  showAnDarkTip(i);
}

function onAnDarkLeave() {
  if (state.analysis.hover.dark === -1) return;
  state.analysis.hover.dark = -1;
  $('anDarkTip').hidden = true;
  drawAnalysisDarkChart();
}

/* ---------------- 信号说明 ---------------- */

const SIGNAL_GUIDE = [
  ['涨停封板', 'bull', '现价达到涨停价并封板。涨跌幅限制按主板 10%、创业板/科创板 20%、北交所 30%、主板 ST 5% 逐只计算；新股无涨跌幅限制不参与判定。'],
  ['回封涨停', 'bull', '涨停打开后再次封回涨停价，标记为“回封涨停”。'],
  ['炸板', 'warn', '封涨停后打开，现价跌离涨停价；描述中给出较涨停价回落的百分点。'],
  ['跌停封板', 'bear', '现价达到跌停价并封板，计算口径同上。'],
  ['翘板', 'bull', '封跌停后打开，现价离开跌停价。'],
  ['火箭发射', 'bull', '3 分钟涨幅 ≥ 5.8% × k，且 1 分钟涨幅 ≥ 2.2% × k。k 为板块弹性系数：k = √(涨跌幅限制 ÷ 10%)，主板 k=1，20cm 约 1.41，30cm 约 1.73，ST 约 0.71。'],
  ['急速拉升', 'bull', '1 分钟涨幅 ≥ 2.5% × k 且同期成交额 ≥ 300 万元；或 3 分钟涨幅 ≥ 4.2% × k。'],
  ['急速反弹', 'bull', '自日内高点回落 ≥ 5% × k 后，3 分钟内回升 ≥ 4% × k；描述中保留较日内高点的回落幅度。'],
  ['高台跳水', 'bear', '3 分钟跌幅 ≥ 5.8% × k，日内高点曾上涨 ≥ 4% × k，且现价自日内高点回落 ≥ 4.5% × k。'],
  ['快速跳水', 'bear', '1 分钟跌幅 ≥ 2.5% × k 且同期成交额 ≥ 300 万元；或 3 分钟跌幅 ≥ 4.2% × k。'],
  ['大笔买入', 'bull', '1 分钟成交额增量 ≥ 流动性阈值（流通市值 × 0.07%，下限 1200 万、上限 8000 万元），且 1 分钟涨幅 ≥ 1.0% × k。由量价关系估算，并非逐笔主动买入。'],
  ['大笔卖出', 'bear', '与“大笔买入”对称：1 分钟成交额达到流动性阈值，且 1 分钟跌幅 ≥ 1.0% × k。同样为估算口径。'],
  ['主力抢筹', 'bull', '1 分钟主力净流入增量 ≥ max(1000 万元, 流动性阈值 × 0.7)，且 1 分钟涨幅 ≥ 0.5% × k。主力资金为腾讯财经口径。'],
  ['主力出逃', 'bear', '与“主力抢筹”对称：1 分钟主力净流出达到阈值，且 1 分钟跌幅 ≥ 0.5% × k。'],
  ['放量上攻', 'bull', '量比 ≥ 2.2、涨幅 ≥ 3.5%、成交额 ≥ 1.5 亿元，且现价处于日内高点 98% 以上。'],
  ['创新高', 'bull', '09:40 后现价刷新日内高点，涨幅 ≥ 2.5%，成交额 ≥ 1 亿元。'],
  ['创新低', 'bear', '09:40 后现价刷新日内低点，跌幅 ≤ -2.5%，成交额 ≥ 1 亿元。'],
  ['高换手', 'warn', '换手率 ≥ 15%、涨幅 ≥ 4%、量比 ≥ 1.5、成交额 ≥ 1.5 亿元，主要在快照阶段展示。'],
];

function initHelp() {
  const body = $('helpBody');
  body.innerHTML = `
    <div class="guide-intro">
      <b>短线精灵</b>在交易时段每 <b>3 秒</b>抓取一次沪深北全市场约 5,500 只 A 股的公开行情快照，比较前后状态以及 1 分钟 / 3 分钟窗口内的量价与主力资金变化，自动生成异动信号；同时接入腾讯财经概念板块数据展示<b>短线题材分类与题材资金流向</b>。点击任意标的可查看<b>分时 / 日K / 周K / 月K</b> 与<b>筹码峰</b>；顶栏「个股分析」支持指定个股的<b>主力资金（明盘）与暗盘资金（模型估算）</b>分析。收盘后展示最近交易日的<b>收盘快照</b>（列表内标注“快照”）；下一交易日开盘自动切回实时模式。
    </div>
    <div class="guide-section">
      <h4><span class="guide-num">01</span>信号词典与触发口径</h4>
      <div class="signal-grid">
        ${SIGNAL_GUIDE.map(([label, tone, rule]) => `
          <div class="signal-guide">
            <span class="sig-badge ${tone}">${esc(label)}</span>
            <div class="sg-rule">${esc(rule)}</div>
          </div>`).join('')}
      </div>
    </div>
    <div class="guide-section">
      <h4><span class="guide-num">02</span>短线题材分类与资金流口径</h4>
      <ul class="guide-notes">
        <li><b>题材池：</b>来自腾讯财经概念板块（全量 811 个），剔除融资融券、沪股通/深股通、MSCI、昨日涨停/连板、新股次新股、指数成分、业绩预增等约 69 个风格与交易机制类板块，保留约 742 个概念题材。行业分类采用腾讯 31 个一级行业板块。</li>
        <li><b>题材热度（0–100）：</b>由当日涨跌幅得分（权重 42%）、主力净流入占成交额比得分（32%）、5 日涨幅得分（14%）与量比/换手活跃度得分（12%）加权合成。各项先映射到 0–100 分，再线性加权；热度用于题材排序与个股标签优先级，不是涨跌概率。</li>
        <li><b>资金流向：</b>今日主力净流入、主力流入/流出、5 日与 20 日主力累计净额均为腾讯概念板块口径（原始单位万元，界面换算为亿元）；净占比 = 主力净流入 ÷ 板块成交额。主力资金为第三方估算数据，不同数据商口径可能不同。</li>
        <li><b>成分股与标签：</b>系统按热度、资金净流入/流出与涨幅综合选取约 58 个热门题材，预取每个题材成交额靠前的 200 只成分股建立个股标签；点开某个题材时再拉取完整成分股（最多 8 页 / 1,600 只）。每只股票最多展示 4 个热门题材标签（按题材热度降序），没有热门题材标签时以所属行业兜底；同一股票可能同时属于多个题材。</li>
        <li><b>题材筛选：</b>在题材卡片或题材详情中点击“只看该题材异动”，异动流将仅展示该题材成分股已捕捉到的信号；可在筛选栏上方“清除筛选”恢复全部。</li>
      </ul>
    </div>
    <div class="guide-section">
      <h4><span class="guide-num">03</span>分时 / K线与筹码峰口径</h4>
      <ul class="guide-notes">
        <li><b>K 线周期：</b>个股详情图表区可切换 分时 / 日K / 周K / 月K。K 线来自腾讯财经前复权接口（失败时采用新浪不复权日线，按自然周、月合成周K、月K），日K 展示最近 120 根、周K 80 根、月K 48 根，并叠加 MA5 / MA10 / MA20 / MA60 均线；悬停可查看开高低收、涨跌幅、振幅、成交量与均线值。</li>
        <li><b>筹码峰（CYQ）：</b>基于近 180 个交易日的日线 OHLC 与换手率，采用「换手衰减 + 三角形分布」模型估算：每日老筹码按当日换手率衰减（保留 1 − 换手率），新增筹码在当日 [最低价, 最高价] 区间按三角形分布（峰值位于当日均价 (高+低+收)/3）铺开；换手率 = 成交量 ÷ 流通股本（流通股本由行情快照的流通市值 ÷ 现价推算）。</li>
        <li><b>筹码指标：</b>获利比例 = 现价下方筹码占比；平均成本 = 筹码加权平均价；90% / 70% 成本区间为 5%–95% / 15%–85% 分位价，集中度 = (高 − 低) ÷ (高 + 低)。图表右侧筹码峰与价格轴共用刻度，红柱为获利盘、绿柱为套牢盘，虚线为平均成本。</li>
        <li><b>局限：</b>不同行情软件的换手衰减系数与分布假设不同，筹码峰为近似估算而非真实持仓数据；分时与 K 线切换、筹码开关不影响分时数据本身。</li>
      </ul>
    </div>
    <div class="guide-section">
      <h4><span class="guide-num">04</span>指定个股分析：主力资金与暗盘资金口径</h4>
      <ul class="guide-notes">
        <li><b>主力资金（明盘）：</b>来自新浪财经资金流向接口，按 超大单 / 大单 / 中单 / 小单 四档展示当日流入、流出与净额，并给出近 20 个交易日逐日主力净额。主力净额 = 超大单净额 + 大单净额，净占比 = 主力净额 ÷ 当日成交额；5 日 / 10 日 / 20 日为主力净额累计。新浪接口不可用时退化为腾讯快照口径的主力净流入（无分层）。</li>
        <li><b>暗盘资金（隐蔽拆单估算，非真实成交数据）：</b>A 股不存在公开的“暗盘”成交，本指标用分时量价行为估算大单之外的隐蔽资金：对每分钟计算 隐蔽度 h = clamp(1 − |分钟涨跌幅| ÷ 0.40%, 0, 1)（波动越小越像拆单）、放量度 e = clamp((分钟成交额 ÷ 前 20 分钟中位成交额 − 0.8) ÷ 1.7, 0, 1)、方向 d（价格在当日均价上方记 +1 承接，下方记 −1 派发，贴近均价时取分钟涨跌方向）；分钟暗盘净额 = 成交额 × h × e × d × 0.5，累计即今日暗盘资金。暗盘活跃度 = Σ(成交额 × h × e) ÷ 当日成交额；近 5 日暗盘用腾讯五日分时按同一模型逐日计算。</li>
        <li><b>资金结论：</b>以主力净占比（明盘）与暗盘净占比的符号和强度判定：明暗共振流入 / 明出暗进（疑似吸筹）/ 明进暗出（疑似派发）/ 明暗共振流出，阈值分别为明盘 ±0.5%、暗盘 ±0.4%（占成交额）；主力含暗盘 = 明盘主力 + 暗盘估算；资金面评分 0–100 由两者加权映射，仅用于展示，不代表涨跌概率。</li>
        <li><b>口径差异：</b>列表页与题材模块的「主力净流入」为腾讯口径，与本页新浪分层口径可能存在差异；暗盘资金为模型输出，不同参数会得到不同数值，请勿将其视为真实资金数据。</li>
      </ul>
    </div>
    <div class="guide-section">
      <h4><span class="guide-num">05</span>去重、节奏与展示规则</h4>
      <ul class="guide-notes">
        <li><b>冷却时间：</b>同一股票同一信号触发后进入冷却，避免刷屏。例如急速拉升 6 分钟、火箭发射 15 分钟、大笔买卖 3 分钟、主力资金 10 分钟、涨跌停状态类 60–90 秒。</li>
        <li><b>单轮上限：</b>实时扫描每轮最多推送 45 条强度最高的信号，单只股票每轮最多 2 条。快照阶段每只股票只保留强度最高的一条：涨停 / 跌停封板全量展示，放量上攻、主力资金、高换手各取前列标的。</li>
        <li><b>快照信号：</b>服务器启动、午后恢复或收盘后首次扫描时，依据当前状态生成涨停封板、跌停封板、放量上攻、主力净流入/流出、高换手等信号，并统一标注“快照”，不代表信号恰好在扫描时刻发生。</li>
        <li><b>强度评分：</b>0–100 为引擎按幅度、量能、资金力度与信号类型综合计算的展示优先级，仅用于排序与提示音筛选，不是涨跌概率。</li>
        <li><b>盘面温度：</b>由涨跌家数（55%）、涨跌停家数（25%）、全市场平均涨幅（20%）合成，仅作市场情绪参考。</li>
      </ul>
    </div>
    <div class="guide-section">
      <h4><span class="guide-num">06</span>数据来源与已知局限</h4>
      <ul class="guide-notes">
        <li><b>行情快照：</b>新浪财经全市场接口（覆盖沪深北、ST 与北交所）；<b>量比、主力净流入、换手与市值：</b>腾讯财经排行接口；<b>指数、个股分时与 K 线：</b>腾讯财经行情接口（备用新浪日线及其合成周线、月线）；<b>题材板块、题材资金流与成分股：</b>腾讯财经概念/行业板块接口；<b>个股分层资金流：</b>新浪财经资金流向接口。均为第三方公开数据，可能存在延迟、缺失或短时中断，请以交易所及券商终端为准。</li>
        <li><b>非逐笔成交：</b>“大笔买入 / 大笔卖出”由 1 分钟成交额增量与价格方向估算，无法识别逐笔主动买卖方向；列表页与题材模块的主力资金为腾讯口径估算值，个股分析的暗盘资金为量价模型估算值，不同数据商口径可能不同。</li>
        <li><b>3 秒采样：</b>两次扫描之间的瞬时脉冲可能被平滑或漏检；1 分钟 / 3 分钟窗口在服务器启动约 1–3 分钟后才逐步可用，因此启动初期以快照信号与涨跌停状态信号为主。</li>
        <li><b>题材局限：</b>概念板块成分与分类由第三方维护，可能存在调整、重叠或滞后；热门题材标签仅覆盖预取的热门题材成分股，未覆盖的股票以行业标签兜底；题材热度与资金流不构成任何买卖依据。</li>
        <li><b>节假日：</b>未接入交易所节假日日历，通过行情时间戳识别休市；节假日后的首个交易日会自动切回实时模式。</li>
      </ul>
    </div>
    <div class="guide-disclaimer">
      <b>免责声明：</b>以上内容基于公开数据和量化分析，仅供参考，不构成投资建议。市场有风险，投资需谨慎。任何投资决策应结合个人风险承受能力、资金状况和投资目标独立判断，必要时咨询持牌专业机构。过往表现不预示未来收益。
    </div>`;
}

function syncBodyLock() {
  const helpOpen = !$('helpModal').hidden;
  const themeModalOpen = !$('themeModal').hidden;
  const drawerOpen = Boolean(state.drawerCode || state.themeCode || state.analysis.code);
  document.body.style.overflow = helpOpen || themeModalOpen || drawerOpen ? 'hidden' : '';
}

function openHelp() {
  $('helpModal').hidden = false;
  syncBodyLock();
}

function closeHelp() {
  $('helpModal').hidden = true;
  syncBodyLock();
}

/* ---------------- 提示音 ---------------- */

let audioCtx = null;

function unlockAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* ignore */ }
}

function playBeep() {
  if (!audioCtx) return;
  try {
    const t = audioCtx.currentTime;
    const notes = [[880, 0, 0.075], [1174.66, 0.105, 0.11]];
    for (const [freq, delay, dur] of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + delay);
      gain.gain.exponentialRampToValueAtTime(0.065, t + delay + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + delay);
      osc.stop(t + delay + dur + 0.03);
    }
  } catch { /* ignore */ }
}

function renderSoundUI() {
  const btn = $('soundBtn');
  btn.classList.toggle('active', state.soundOn);
  btn.setAttribute('aria-pressed', state.soundOn ? 'true' : 'false');
  $('soundLabel').textContent = state.soundOn ? '提示音 开' : '提示音 关';
}

function toggleSound() {
  state.soundOn = !state.soundOn;
  saveSoundPref();
  renderSoundUI();
  if (state.soundOn) {
    unlockAudio();
    playBeep();
    showToast('提示音已开启：强度 ≥ 85 的实时异动会发出提示');
  } else {
    showToast('提示音已关闭');
  }
}

function maybeBeep(events) {
  if (!state.soundOn || !events?.length) return;
  const strong = events.some((e) => !e.snapshot && e.strength >= 85);
  if (!strong) return;
  const now = Date.now();
  if (now - state.lastBeepAt < 1800) return;
  state.lastBeepAt = now;
  playBeep();
}

/* ---------------- 数据应用与 SSE ---------------- */

function applyMeta(msg) {
  if (msg.session) state.session = msg.session;
  if (msg.meta) {
    state.meta = msg.meta;
    if (msg.meta.serverNow) state.serverOffset = msg.meta.serverNow - Date.now();
  }
}

function renderMeta() {
  const m = state.meta || {};
  setText('footStockCount', m.stockCount ? fmtInt(m.stockCount) : '--');
  setText('footScan', m.lastScanAt ? `${shClock(m.lastScanAt)} · 耗时 ${(Number(m.scanMs || 0) / 1000).toFixed(2)}s` : '--');
  const src = m.sources;
  const el = $('footSources');
  if (!src) {
    el.textContent = '数据源连接中';
    el.className = '';
  } else {
    const sOk = src.sina?.ok;
    const tOk = src.tencent?.ok;
    if (sOk && tOk) {
      el.textContent = `新浪 ✓ ${src.sina.count} · 腾讯 ✓ ${src.tencent.matched ?? src.tencent.count}${state.themes?.total ? ` · 题材 ${state.themes.total}` : ''}`;
      el.className = '';
    } else if (tOk) {
      el.textContent = `新浪异常 · 腾讯 ✓ ${src.tencent.matched ?? src.tencent.count}（部分标的缺少高低价）`;
      el.className = 'down-text';
    } else if (sOk) {
      el.textContent = `新浪 ✓ ${src.sina.count} · 腾讯资金数据暂缺`;
      el.className = 'down-text';
    } else {
      el.textContent = '数据源异常，重试中';
      el.className = 'down-text';
    }
  }
  const intervalSec = Math.max(1, Math.round((m.intervalMs || 5000) / 1000));
  const scanTime = m.lastScanAt ? shClock(m.lastScanAt) : '--';
  setText('feedScanInfo', `${intervalSec}s/轮 · 最近扫描 ${scanTime}${m.error ? ' · 重试中' : ''}`);
}

function applyInit(msg) {
  renderFocus(msg.focus);
  if (state.themeCode) closeThemeDrawer();
  if (!$('themeModal').hidden) { $('themeModal').hidden = true; state.themeModalToken++; }
  state.ready = Boolean(msg.ready);
  state.feed = Array.isArray(msg.feed) ? msg.feed : [];
  state.radar = Array.isArray(msg.radar) ? msg.radar : [];
  state.groupCounts = msg.groupCounts || { limit: 0, surge: 0, buy: 0, risk: 0 };
  state.hot = Array.isArray(msg.hot) ? msg.hot : [];
  state.breadth = msg.breadth || null;
  state.indices = Array.isArray(msg.indices) ? msg.indices : [];
  state.indexSpark = msg.indexSpark || {};
  state.groups = Array.isArray(msg.groups) && msg.groups.length ? msg.groups : DEFAULT_GROUPS;
  if (msg.themes) state.themes = msg.themes;
  applyMeta(msg);
  state.buffer = [];
  state.pendingCount = 0;
  state.newIds.clear();
  state.paused = false;
  state.filter.type = null;
  state.filter.theme = null;
  state.visibleCount = 80;
  state.sigCache = {};
  state.radarExpanded = false;
  if (msg.error) state.meta = { ...(state.meta || {}), error: msg.error };
  updatePauseButton();
  updateNewPill();
  renderIndices();
  renderPulse();
  renderThemes();
  renderRadar();
  renderHot();
  renderFilterChips();
  renderActiveFilter();
  renderFeed();
  renderFeedMode();
  renderWatchList();
  renderMeta();
  updateClock();
  syncBodyLock();
  if (state.ready) {
    hideBanner();
    loadWatchQuotes();
    loadStockIndexIfNeeded(true);
  }
}

function applyMarket(msg) {
  if(msg.focus)renderFocus(msg.focus);
  applyMeta(msg);
  if (Array.isArray(msg.indices)) state.indices = msg.indices;
  if (msg.breadth) state.breadth = msg.breadth;
  if (Array.isArray(msg.radar)) state.radar = msg.radar;
  if (msg.groupCounts) state.groupCounts = msg.groupCounts;
  if (Array.isArray(msg.hot)) state.hot = msg.hot;
  if (msg.ready !== undefined) state.ready = Boolean(msg.ready);
  renderIndices();
  renderPulse();
  renderRadar();
  renderHot();
  renderFilterChips();
  renderActiveFilter();
  renderFeedMode();
  renderMeta();
  updateFeedCountLabel();
  updateClock();
  if (state.ready && state.connected) hideBanner();
  if (state.drawerCode) updateDrawerWatchBtn();
}

function handleSignals(events, market) {
  if (market) applyMarket(market);
  if (!Array.isArray(events) || !events.length) return;

  // 自选股价格即时更新
  let watchTouched = false;
  for (const ev of events) {
    if (state.watchlist.includes(ev.code)) {
      state.quotes[ev.code] = { ...(state.quotes[ev.code] || { code: ev.code, name: ev.name }), price: ev.price, pct: ev.pct };
      watchTouched = true;
    }
  }
  if (watchTouched) renderWatchList();

  updateDrawerWithEvents(events);
  updateThemeDrawerWithEvents(events);

  if (state.paused) {
    state.buffer = events.concat(state.buffer).slice(0, 200);
    updateNewPill();
    renderFilterChips();
    return;
  }

  state.feed = events.concat(state.feed).slice(0, 500);
  state.newIds = new Set(events.map((e) => e.id));
  const wrap = $('feedWrap');
  if (wrap.scrollTop > 40) {
    state.pendingCount += events.length;
    updateNewPill();
  } else {
    state.pendingCount = 0;
    updateNewPill();
    renderFeed();
  }
  renderFilterChips();
  renderActiveFilter();
  maybeBeep(events);
}

function handleMessage(msg) {
  if (msg?.type==='radar.alert') {
    if(state.soundOn && !state.paused && msg.data.some(a=>a.level!=='A')) playBeep();
    return;
  }
  if(msg?.type==='radar.snapshot'){renderFocus(msg.data);return;}
  if (!msg || !msg.type) return;
  if (msg.type === 'ping') {
    if (msg.now) state.serverOffset = msg.now - Date.now();
    return;
  }
  if (msg.type === 'init') { applyInit(msg); return; }
  if (msg.type === 'market') { applyMarket(msg); return; }
  if (msg.type === 'signals') { handleSignals(msg.events, msg.market); return; }
  if (msg.type === 'spark') {
    state.indexSpark = msg.indexSpark || {};
    renderIndices();
    return;
  }
  if (msg.type === 'themes') {
    if (msg.themes) state.themes = msg.themes;
    if (msg.feedTags) {
      for (const ev of state.feed) {
        const tag = msg.feedTags[ev.code];
        if (tag) {
          Object.assign(ev, tag);
        } else if (ev.themeCode) {
          ev.theme = null; ev.themeCode = null; ev.themeKind = null; ev.themeHeat = null; ev.themePct = null;
        }
      }
      if (state.ready && state.pendingCount === 0 && !state.paused) renderFeed();
      if (state.drawerCode) renderDrawerEvents();
    }
    renderThemes();
    renderMeta();
    return;
  }
  if (msg.type === 'status') {
    if (msg.session) state.session = msg.session;
    if (msg.error) {
      state.meta = { ...(state.meta || {}), error: msg.error };
      if (!state.ready) showBanner('行情源连接失败，正在自动重试…');
    }
    renderFeedMode();
    renderMeta();
    updateClock();
  }
}

function showBanner(text) {
  const b = $('connBanner');
  $('connText').textContent = text;
  b.hidden = false;
}

function hideBanner() {
  $('connBanner').hidden = true;
}

function connectSSE() {
  if (state.sse) { try { state.sse.close(); } catch { /* ignore */ } }
  let es;
  try {
    es = new EventSource('/api/stream');
  } catch {
    showBanner('无法建立实时连接，正在重试…');
    setTimeout(connectSSE, 3000);
    return;
  }
  state.sse = es;
  es.onopen = () => {
    state.connected = true;
    hideBanner();
  };
  es.onmessage = (e) => {
    state.connected = true;
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    handleMessage(msg);
  };
  es.onerror = () => {
    state.connected = false;
    showBanner('实时连接已断开，正在自动重连…');
    if (!state.ready) {
      // SSE 长时间不可用时，用一次性状态接口兜底
      fetch('/api/state', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((d) => {
        if (d && d.ready) applyInit(d);
      }).catch(() => {});
    }
  };
}

/* ---------------- 事件绑定 ---------------- */

function resetFilters() {
  state.filter = { group: 'all', type: null, highOnly: false, query: '', theme: null };
  state.visibleCount = 80;
  state.pendingCount = 0;
  state.newIds.clear();
  $('feedSearch').value = '';
  resetFeedScroll();
  state.sigCache.radar = null;
  renderFilterChips();
  renderActiveFilter();
  renderRadar();
  renderFeed();
}

function bindEvents() {
  // 异动流行点击
  $('feedList').addEventListener('click', (e) => {
    const row = e.target.closest('.feed-row');
    if (row?.dataset.code) openDrawer(row.dataset.code);
  });
  $('feedList').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.feed-row');
    if (row?.dataset.code) { e.preventDefault(); openDrawer(row.dataset.code); }
  });

  // 热门股
  $('hotList').addEventListener('click', (e) => {
    const row = e.target.closest('.hot-row');
    if (row?.dataset.code) openDrawer(row.dataset.code);
  });

  // 雷达
  $('radarList').addEventListener('click', (e) => {
    const btn = e.target.closest('.radar-item');
    if (!btn) return;
    const type = btn.dataset.type;
    if (state.filter.type === type) {
      state.filter.type = null;
    } else {
      state.filter.type = type;
      state.filter.group = 'all';
      state.filter.theme = null;
    }
    state.visibleCount = 80;
    resetFeedScroll();
    state.sigCache.radar = null;
    renderFilterChips();
    renderActiveFilter();
    renderRadar();
    renderFeed();
  });
  $('radarMore').addEventListener('click', () => {
    state.radarExpanded = !state.radarExpanded;
    state.sigCache.radar = null;
    renderRadar();
  });

  // 筛选 chips
  $('filterChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.filter.group = chip.dataset.group || 'all';
    state.filter.type = null;
    state.filter.theme = null;
    state.visibleCount = 80;
    resetFeedScroll();
    state.sigCache.radar = null;
    renderFilterChips();
    renderActiveFilter();
    renderRadar();
    renderFeed();
  });
  $('highOnlyChip').addEventListener('click', () => {
    state.filter.highOnly = !state.filter.highOnly;
    state.visibleCount = 80;
    resetFeedScroll();
    renderFilterChips();
    renderActiveFilter();
    renderFeed();
  });
  $('clearTypeFilter').addEventListener('click', () => {
    state.filter.type = null;
    state.filter.theme = null;
    state.visibleCount = 80;
    resetFeedScroll();
    state.sigCache.radar = null;
    renderFilterChips();
    renderActiveFilter();
    renderRadar();
    renderFeed();
  });
  $('emptyReset').addEventListener('click', resetFilters);
  $('moreBtn').addEventListener('click', () => {
    state.visibleCount += 80;
    renderFeed();
  });
  $('feedSearch').addEventListener('input', debounce((e) => {
    state.filter.query = e.target.value.trim().toLowerCase();
    state.visibleCount = 80;
    resetFeedScroll();
    renderActiveFilter();
    renderFeed();
  }, 160));
  $('feedWrap').addEventListener('scroll', () => {
    const wrap = $('feedWrap');
    if (wrap.scrollTop < 12 && state.pendingCount > 0) {
      state.pendingCount = 0;
      updateNewPill();
      renderFeed();
    }
  }, { passive: true });
  $('newPill').addEventListener('click', () => {
    if (state.paused) { togglePause(); return; }
    state.pendingCount = 0;
    updateNewPill();
    renderFeed();
    $('feedWrap').scrollTo({ top: 0, behavior: 'smooth' });
  });

  // 暂停 / 声音 / 刷新 / 帮助
  $('pauseBtn').addEventListener('click', togglePause);
  $('soundBtn').addEventListener('click', toggleSound);
  $('refreshBtn').addEventListener('click', async () => {
    const btn = $('refreshBtn');
    btn.classList.add('spinning');
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        applyInit(data);
        showToast('已重新同步最新行情');
      }
    } catch {
      showToast('同步失败，请稍后重试');
    } finally {
      setTimeout(() => btn.classList.remove('spinning'), 650);
    }
    if (!state.connected) connectSSE();
  });
  $('helpBtn').addEventListener('click', openHelp);
  $('footHelp').addEventListener('click', openHelp);
  $('helpClose').addEventListener('click', closeHelp);
  $('helpModal').addEventListener('click', (e) => { if (e.target === $('helpModal')) closeHelp(); });

  // 自选
  const input = $('watchInput');
  input.addEventListener('focus', updateSuggest);
  input.addEventListener('input', updateSuggest);
  input.addEventListener('keydown', (e) => {
    const box = $('watchSuggest');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!state.suggestItems.length) return;
      e.preventDefault();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      state.suggestIndex = (state.suggestIndex + dir + state.suggestItems.length) % state.suggestItems.length;
      box.querySelectorAll('.suggest-item').forEach((el, i) => el.classList.toggle('hl', i === state.suggestIndex));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (state.suggestIndex >= 0 && state.suggestItems[state.suggestIndex] && !normalizeCodeInput(input.value)) {
        const code = state.suggestItems[state.suggestIndex].code;
        if (addWatch(code)) { input.value = ''; box.hidden = true; }
      } else {
        submitWatchInput();
      }
    } else if (e.key === 'Escape') {
      box.hidden = true;
      input.blur();
    }
  });
  $('watchAddBtn').addEventListener('click', submitWatchInput);
  $('watchSuggest').addEventListener('mousedown', (e) => {
    const item = e.target.closest('.suggest-item');
    if (!item) return;
    e.preventDefault();
    const code = item.dataset.code;
    if (addWatch(code)) { input.value = ''; $('watchSuggest').hidden = true; }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.watch-add')) $('watchSuggest').hidden = true;
  });
  $('watchList').addEventListener('click', (e) => {
    const rm = e.target.closest('.w-remove');
    if (rm) { e.stopPropagation(); removeWatch(rm.dataset.remove); return; }
    const row = e.target.closest('.watch-row');
    if (row?.dataset.code) openDrawer(row.dataset.code);
  });
  $('watchList').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.watch-row');
    if (row?.dataset.code) { e.preventDefault(); openDrawer(row.dataset.code); }
  });

  // 详情抽屉
  $('drawerOverlay').addEventListener('click', () => {
    if (state.analysis.code) closeAnalysis();
    else if (state.themeCode) closeThemeDrawer();
    else closeDrawer();
  });
  $('drawerClose').addEventListener('click', closeDrawer);
  $('dThemes').addEventListener('click', (e) => {
    const chip = e.target.closest('.st-theme-chip');
    if (!chip?.dataset.code) return;
    const code = chip.dataset.code;
    closeDrawer();
    openTheme(code);
  });
  $('dChartTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.ctab');
    if (tab?.dataset.mode) setChartMode(tab.dataset.mode);
  });
  $('dChipToggle').addEventListener('click', toggleChips);
  $('dRefresh').addEventListener('click', () => {
    const code = state.drawerCode;
    if (!code) return;
    if (chartMode() === 'minute') {
      loadDrawer(code);
      if (state.chart.chipsOn) {
        delete state.klineCache[`${code}:day`];
        state.chart.chips = null;
        ensureDrawerChips(code);
      }
    } else {
      const mode = chartMode();
      delete state.klineCache[`${code}:${mode}`];
      delete state.klineCache[`${code}:day`];
      state.chart.chips = null;
      loadKlineForDrawer(code, mode, true);
    }
  });
  $('dAnalyzeBtn').addEventListener('click', () => {
    const code = state.drawerCode;
    if (code) openAnalysis(code);
  });
  $('dWatchBtn').addEventListener('click', () => {
    const code = state.drawerCode;
    if (!code) return;
    if (state.watchlist.includes(code)) removeWatch(code); else addWatch(code);
    updateDrawerWatchBtn();
  });
  $('minuteChart').addEventListener('mousemove', onChartMove);
  $('minuteChart').addEventListener('mouseleave', onChartLeave);
  window.addEventListener('resize', debounce(() => {
    if (state.drawerCode) drawChart();
    if (state.analysis.code) { drawAnalysisMainChart(); drawAnalysisDarkChart(); }
  }, 120));

  // 题材卡片 / 全部题材 / 题材详情
  $('themeTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.ttab');
    if (!tab) return;
    state.themeSort = tab.dataset.sort || 'heat';
    renderThemes();
  });
  $('themeGrid').addEventListener('click', (e) => {
    const item = e.target.closest('.theme-item');
    if (item?.dataset.code) openTheme(item.dataset.code);
  });
  $('themeAllBtn').addEventListener('click', openThemeModal);
  $('themeHelpBtn').addEventListener('click', openHelp);
  $('themeModalClose').addEventListener('click', closeThemeModal);
  $('themeModal').addEventListener('click', (e) => { if (e.target === $('themeModal')) closeThemeModal(); });
  $('themeModalTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.ttab');
    if (!tab) return;
    state.themeModalSort = tab.dataset.sort || 'heat';
    syncThemeModalTabs();
    loadThemeModal(true);
  });
  $('themeSearch').addEventListener('input', debounce((e) => {
    state.themeModalQuery = e.target.value.trim();
    loadThemeModal(true);
  }, 220));
  $('themeLoadMore').addEventListener('click', () => loadThemeModal(false));
  $('themeModalBody').addEventListener('click', (e) => {
    const row = e.target.closest('.theme-row');
    if (!row?.dataset.code) return;
    closeThemeModal();
    openTheme(row.dataset.code);
  });
  $('themeClose').addEventListener('click', closeThemeDrawer);
  $('tFilterBtn').addEventListener('click', applyThemeFilter);
  $('tStockSortTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.seg-tab');
    if (!tab) return;
    state.themeStockSort = tab.dataset.sort || 'flow';
    updateThemeStockSortTabs();
    renderThemeStocks(state.themeData);
  });
  $('tStocks').addEventListener('click', (e) => {
    const row = e.target.closest('.ts-row');
    if (!row?.dataset.code) return;
    const code = row.dataset.code;
    closeThemeDrawer();
    openDrawer(code);
  });
  $('tEvents').addEventListener('click', (e) => {
    const row = e.target.closest('.d-event[data-code]');
    if (!row?.dataset.code) return;
    const code = row.dataset.code;
    closeThemeDrawer();
    openDrawer(code);
  });
  $('tEvents').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.d-event[data-code]');
    if (!row?.dataset.code) return;
    e.preventDefault();
    const code = row.dataset.code;
    closeThemeDrawer();
    openDrawer(code);
  });

  // 指定个股分析
  $('analysisBtn').addEventListener('click', () => {
    openAnalysis(state.analysis.recent[0] || null);
  });
  $('analysisClose').addEventListener('click', closeAnalysis);
  $('anRefreshBtn').addEventListener('click', () => {
    if (state.analysis.code) loadAnalysis(state.analysis.code);
  });
  $('anKlineBtn').addEventListener('click', () => {
    const code = state.analysis.code;
    if (!code) return;
    closeAnalysis();
    openDrawer(code);
  });
  $('analysisGo').addEventListener('click', submitAnalysisInput);
  const anInput = $('analysisInput');
  anInput.addEventListener('focus', updateAnalysisSuggest);
  anInput.addEventListener('input', updateAnalysisSuggest);
  anInput.addEventListener('keydown', (e) => {
    const box = $('analysisSuggest');
    const items = state.analysis.suggestItems || [];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      state.analysis.suggestIndex = (state.analysis.suggestIndex + dir + items.length) % items.length;
      box.querySelectorAll('.suggest-item').forEach((el, i) => el.classList.toggle('hl', i === state.analysis.suggestIndex));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const idx = state.analysis.suggestIndex;
      const raw = anInput.value.trim();
      if (items.length && idx >= 0 && items[idx] && !normalizeCodeInput(raw)) {
        const code = items[idx].code;
        anInput.value = '';
        box.hidden = true;
        anInput.blur();
        loadAnalysis(code);
      } else {
        submitAnalysisInput();
      }
    } else if (e.key === 'Escape') {
      box.hidden = true;
      anInput.blur();
    }
  });
  $('analysisSuggest').addEventListener('mousedown', (e) => {
    const item = e.target.closest('.suggest-item');
    if (!item) return;
    e.preventDefault();
    const code = item.dataset.code;
    anInput.value = '';
    $('analysisSuggest').hidden = true;
    anInput.blur();
    loadAnalysis(code);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.an-search')) $('analysisSuggest').hidden = true;
  });
  $('anQuick').addEventListener('click', (e) => {
    const chip = e.target.closest('.an-quick-chip');
    if (chip?.dataset.code) loadAnalysis(chip.dataset.code);
  });
  $('anThemes').addEventListener('click', (e) => {
    const chip = e.target.closest('.st-theme-chip');
    if (!chip?.dataset.code) return;
    const code = chip.dataset.code;
    closeAnalysis();
    openTheme(code);
  });
  $('anMainChart').addEventListener('mousemove', onAnMainMove);
  $('anMainChart').addEventListener('mouseleave', onAnMainLeave);
  $('anDarkChart').addEventListener('mousemove', onAnDarkMove);
  $('anDarkChart').addEventListener('mouseleave', onAnDarkLeave);

  // 键盘
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('helpModal').hidden) { closeHelp(); return; }
    if (!$('themeModal').hidden) { closeThemeModal(); return; }
    if (state.analysis.code || $('analysisDrawer').classList.contains('open')) { closeAnalysis(); return; }
    if (state.themeCode) { closeThemeDrawer(); return; }
    if (state.drawerCode) closeDrawer();
  });

  // 页面回到前台
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      loadWatchQuotes();
      if (state.drawerCode) loadDrawer(state.drawerCode, true);
      if (state.analysis.code && state.session?.isLive) loadAnalysis(state.analysis.code, true);
    }
  });
}

/* ---------------- 启动 ---------------- */

function boot() {
  initHelp();
  bindEvents();
  renderSoundUI();
  renderThemes();
  renderFilterChips();
  renderFeed();
  renderFeedMode();
  renderWatchList();
  updateClock();
  setInterval(updateClock, 1000);
  setInterval(() => {
    if (state.ready && !document.hidden) loadStockIndexIfNeeded();
  }, 5 * 60_000);
  connectSSE();
  // 兜底：若 SSE 3 秒内未送达 init，主动拉一次状态
  setTimeout(() => {
    if (!state.ready) {
      fetch('/api/state', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((d) => {
        if (d && d.ready) applyInit(d);
      }).catch(() => {});
    }
  }, 3000);
}

boot();
