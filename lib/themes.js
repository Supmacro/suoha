import { fetchJson, mapLimit, num, round2 } from './market.js';

const PT_RANK_URL = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank';
const HS_RANK_URL = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/hs/getBoardRankList';
const HEADERS = { Referer: 'https://stockapp.finance.qq.com/' };
const CONCEPT_OFFSETS = [0, 200, 400, 600, 800];
const MAX_FULL_PAGES = 8;
const CONSTITUENT_TTL = 30 * 60_000;
const FULL_TTL = 10 * 60_000;
const INDUSTRY_TTL = 6 * 3600_000;
const MAX_SELECTED = 58;

// 剔除指数成分、融资融券、昨日涨停等风格/交易机制类板块，保留真正的题材概念
const STYLE_RE = /(融资融券|沪股通|深股通|陆股通|MSCI|富时|标普|道琼斯|证金持股|汇金持股|社保重仓|QFII|基金重仓|机构重仓|券商重仓|保险重仓|信托重仓|养老金持股|昨日|连板|首板|涨停|跌停|触板|新股|次新股|高送转|送转|举牌|转融券|含可转债|GDR|AH股|AB股|破净|高股息|红利|微盘|低价股|高价股|小盘股|中盘股|大盘股|超大盘|白马股|价值股|周期股|成长股|预增|预减|业绩预|三季报|股权激励|回购增持|筹码集中|上证50|沪深300|中证500|科创50|北交所概念|新三板|三板精选|壳资源|摘帽|ST概念|行业龙头|龙头股|中特估|科特估|茅指数|宁组合|消费精选|微利股|亏损股|高商誉|股权转让|专精特新|大基金二期|国家大基金持股|参股基金|中概股回归|顺周期|科创企业同股|科创板做市|做市股|成份股|成分股|重仓|持股|标的)/;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function computeThemeHeat(b) {
  const pctScore = clamp(50 + b.pct * 12, 0, 100);
  const flowScore = clamp(50 + b.inflowRatio * 8, 0, 100);
  const momScore = clamp(50 + (b.pctD5 ?? 0) * 3, 0, 100);
  const actScore = clamp(50 + ((b.volumeRatio ?? 1) - 1) * 18 + ((b.turnoverRate ?? 2) - 2) * 1.5, 0, 100);
  return Math.round(0.42 * pctScore + 0.32 * flowScore + 0.14 * momScore + 0.12 * actScore);
}

function parseBoard(x, kind) {
  if (!x || !x.code || !x.name) return null;
  const turnoverWan = num(x.turnover) ?? 0;
  const mainWan = num(x.zljlr) ?? 0;
  const inflowWan = num(x.zllr);
  const outflowWan = num(x.zllc);
  const leaderRaw = x.lzg || {};
  const b = {
    code: String(x.code),
    name: String(x.name).trim(),
    kind,
    stockType: x.stock_type || '',
    pct: round2(num(x.zdf) ?? 0),
    pctD5: round2(num(x.zdf_d5) ?? 0),
    pctD20: round2(num(x.zdf_d20) ?? 0),
    pctD60: round2(num(x.zdf_d60) ?? 0),
    mainInflow: round2(mainWan / 1e4), // 亿元
    mainInflowWan: mainWan,
    inflowRatio: round2(turnoverWan > 0 ? (mainWan / turnoverWan) * 100 : 0), // 主力净流入 / 成交额
    inflow: inflowWan !== null ? round2(inflowWan / 1e4) : null, // 主力流入，亿元
    outflow: outflowWan !== null ? round2(outflowWan / 1e4) : null, // 主力流出，亿元
    mainInflowD5: round2((num(x.zljlr_d5) ?? 0) / 1e4),
    mainInflowD20: round2((num(x.zljlr_d20) ?? 0) / 1e4),
    amount: round2((turnoverWan * 1e4) / 1e8), // 成交额，亿元
    turnoverRate: round2(num(x.hsl) ?? 0),
    volumeRatio: round2(num(x.lb) ?? 0),
    circMktCap: round2(num(x.ltsz) ?? 0),
    totalMktCap: round2(num(x.zsz) ?? 0),
    indexValue: num(x.zxj),
    leader: leaderRaw.code ? {
      code: String(leaderRaw.code).toLowerCase(),
      name: leaderRaw.name,
      pct: round2(num(leaderRaw.zdf) ?? 0),
      price: num(leaderRaw.zxj),
    } : null,
    count: null,
    heat: 0,
  };
  b.heat = computeThemeHeat(b);
  return b;
}

function parseConstituent(x) {
  if (!x || !x.code) return null;
  const code = String(x.code).toLowerCase();
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) return null;
  const amountWan = num(x.turnover) ?? 0;
  return {
    code,
    name: String(x.name || '').trim(),
    price: num(x.zxj) ?? 0,
    pct: round2(num(x.zdf) ?? 0),
    change: num(x.zd) ?? 0,
    amount: amountWan * 1e4, // 元
    turnover: num(x.hsl) ?? 0,
    volumeRatio: num(x.lb),
    circMktCap: num(x.ltsz),
    totalMktCap: num(x.zsz),
  };
}

async function fetchBoardPage(boardType, offset, count) {
  const url = `${PT_RANK_URL}?board_type=${boardType}&sort_type=price&direct=down&offset=${offset}&count=${count}`;
  const json = await fetchJson(url, { headers: HEADERS, timeoutMs: 8000, retries: 1 });
  return json?.data?.rank_list || [];
}

export async function fetchThemeUniverse() {
  const results = await mapLimit(CONCEPT_OFFSETS, 5, (off) => fetchBoardPage('gn', off, 200));
  const rawRows = [];
  for (const r of results) {
    if (r.ok) rawRows.push(...r.value);
  }
  if (rawRows.length < 100) throw new Error('概念板块数据暂不可用');

  let industryRows = [];
  try {
    industryRows = await fetchBoardPage('hy', 0, 200);
  } catch {
    // 行业分类失败不影响概念题材
  }

  const all = rawRows.map((x) => parseBoard(x, 'concept')).filter(Boolean);
  const concepts = all.filter((b) => !STYLE_RE.test(b.name) && b.amount > 0);
  const industries = industryRows.map((x) => parseBoard(x, 'industry')).filter(Boolean);
  return {
    concepts,
    industries,
    allCount: all.length,
    styleExcluded: all.length - concepts.length,
  };
}

export async function fetchConstituents(boardCode, { full = false, maxPages = MAX_FULL_PAGES } = {}) {
  const base = `${HS_RANK_URL}?board_code=${encodeURIComponent(boardCode)}&sort_type=turnover&direct=down`;
  const firstJson = await fetchJson(`${base}&offset=0&count=200`, { headers: HEADERS, timeoutMs: 8000, retries: 1 });
  const firstData = firstJson?.data || {};
  let rows = (firstData.rank_list || []).map(parseConstituent).filter(Boolean);
  const total = num(firstData.total) ?? rows.length;

  if (full && rows.length < total) {
    const offsets = [];
    for (let off = 200; off < total && offsets.length < maxPages - 1; off += 200) offsets.push(off);
    if (offsets.length) {
      const results = await mapLimit(offsets, 4, async (off) => {
        const json = await fetchJson(`${base}&offset=${off}&count=200`, { headers: HEADERS, timeoutMs: 8000, retries: 1 });
        return (json?.data?.rank_list || []).map(parseConstituent).filter(Boolean);
      });
      for (const r of results) if (r.ok) rows.push(...r.value);
    }
  }

  const seen = new Set();
  rows = rows.filter((r) => (seen.has(r.code) ? false : (seen.add(r.code), true)));
  return { rows, total, full: rows.length >= total, fetchedAt: Date.now() };
}

export function sortThemes(list, sort = 'heat') {
  const arr = [...list];
  switch (sort) {
    case 'inflow':
      arr.sort((a, b) => b.mainInflow - a.mainInflow || b.heat - a.heat);
      break;
    case 'outflow':
      arr.sort((a, b) => a.mainInflow - b.mainInflow || a.heat - b.heat);
      break;
    case 'pct':
      arr.sort((a, b) => b.pct - a.pct || b.mainInflow - a.mainInflow);
      break;
    case 'ratio':
      arr.sort((a, b) => b.inflowRatio - a.inflowRatio || b.mainInflow - a.mainInflow);
      break;
    case 'heat':
    default:
      arr.sort((a, b) => b.heat - a.heat || b.mainInflow - a.mainInflow);
      break;
  }
  return arr;
}

function selectHotThemes(concepts) {
  const picks = [
    ...sortThemes(concepts, 'heat').slice(0, 36),
    ...sortThemes(concepts, 'inflow').slice(0, 14),
    ...sortThemes(concepts, 'outflow').slice(0, 8),
    ...sortThemes(concepts, 'pct').slice(0, 10),
  ];
  const map = new Map();
  for (const b of picks) {
    if (!map.has(b.code)) map.set(b.code, b);
  }
  return [...map.values()].slice(0, MAX_SELECTED);
}

export class ThemeService {
  constructor() {
    this.concepts = [];
    this.industries = [];
    this.conceptMap = new Map();
    this.industryMap = new Map();
    this.allCount = 0;
    this.styleExcluded = 0;
    this.universeAt = 0;
    this.updatedAt = 0;
    this.selectedCodes = [];
    this.boardCache = new Map();
    this.fullCache = new Map();
    this.industryCache = new Map();
    this.industriesLoadedAt = 0;
    this.stockThemes = new Map();
    this.stockIndustry = new Map();
    this.refreshing = false;
    this.error = null;
    this.ready = false;
  }

  compactBoard(b, extra = {}) {
    return {
      code: b.code,
      name: b.name,
      kind: b.kind,
      heat: b.heat,
      pct: b.pct,
      pctD5: b.pctD5,
      pctD20: b.pctD20,
      mainInflow: b.mainInflow,
      inflowRatio: b.inflowRatio,
      inflow: b.inflow,
      outflow: b.outflow,
      mainInflowD5: b.mainInflowD5,
      mainInflowD20: b.mainInflowD20,
      amount: b.amount,
      turnoverRate: b.turnoverRate,
      volumeRatio: b.volumeRatio,
      circMktCap: b.circMktCap,
      leader: b.leader,
      count: b.count,
      ...extra,
    };
  }

  async refresh() {
    if (this.refreshing) return false;
    this.refreshing = true;
    try {
      const u = await fetchThemeUniverse();
      this.concepts = u.concepts;
      this.industries = u.industries;
      this.conceptMap = new Map(u.concepts.map((b) => [b.code, b]));
      this.industryMap = new Map(u.industries.map((b) => [b.code, b]));
      this.allCount = u.allCount;
      this.styleExcluded = u.styleExcluded;
      this.universeAt = Date.now();

      const selected = selectHotThemes(this.concepts);
      this.selectedCodes = selected.map((b) => b.code);
      const now = Date.now();
      const missing = selected.filter((b) => {
        const c = this.boardCache.get(b.code);
        return !c || now - c.fetchedAt > CONSTITUENT_TTL;
      });

      if (missing.length) {
        const results = await mapLimit(missing, 6, async (b) => ({ code: b.code, data: await fetchConstituents(b.code, { full: false }) }));
        for (const r of results) {
          if (r.ok) this.boardCache.set(r.value.code, r.value.data);
        }
        if (this.boardCache.size > 340) {
          const entries = [...this.boardCache.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
          while (this.boardCache.size > 300 && entries.length) {
            this.boardCache.delete(entries.shift()[0]);
          }
        }
      }

      const needIndustries = !this.industriesLoadedAt || now - this.industriesLoadedAt > INDUSTRY_TTL;
      if (needIndustries && this.industries.length) {
        await this.loadIndustries();
      }

      this.rebuildMappings();
      this.updatedAt = Date.now();
      this.error = null;
      this.ready = true;
      return true;
    } catch (err) {
      this.error = err?.message || '题材数据获取失败';
      return false;
    } finally {
      this.refreshing = false;
    }
  }

  async loadIndustries() {
    const results = await mapLimit(this.industries, 6, async (b) => ({ code: b.code, data: await fetchConstituents(b.code, { full: true, maxPages: MAX_FULL_PAGES }) }));
    let okCount = 0;
    for (const r of results) {
      if (r.ok) {
        this.industryCache.set(r.value.code, r.value.data);
        okCount++;
      }
    }
    if (okCount >= Math.ceil(this.industries.length * 0.6)) this.industriesLoadedAt = Date.now();
  }

  rebuildMappings() {
    const stockThemes = new Map();
    for (const code of this.selectedCodes) {
      const board = this.conceptMap.get(code);
      const cache = this.boardCache.get(code);
      if (!board || !cache) continue;
      board.count = cache.total;
      for (const row of cache.rows) {
        let arr = stockThemes.get(row.code);
        if (!arr) { arr = []; stockThemes.set(row.code, arr); }
        arr.push({ code: board.code, name: board.name });
      }
    }
    for (const arr of stockThemes.values()) {
      const uniq = [];
      const seen = new Set();
      for (const t of arr) {
        if (seen.has(t.code)) continue;
        seen.add(t.code);
        uniq.push(t);
      }
      arr.length = 0;
      arr.push(...uniq);
    }
    this.stockThemes = stockThemes;

    const indMap = new Map();
    for (const [code, cache] of this.industryCache) {
      const board = this.industryMap.get(code);
      if (!board) continue;
      board.count = cache.total;
      for (const row of cache.rows) {
        if (!indMap.has(row.code)) indMap.set(row.code, { code: board.code, name: board.name });
      }
    }
    this.stockIndustry = indMap;
  }

  getBoard(code) {
    return this.conceptMap.get(code) || this.industryMap.get(code) || null;
  }

  getStockThemes(code) {
    const themes = [];
    const raw = this.stockThemes.get(code) || [];
    for (const t of raw) {
      const b = this.conceptMap.get(t.code);
      if (!b) continue;
      themes.push({
        code: b.code,
        name: b.name,
        kind: 'concept',
        heat: b.heat,
        pct: b.pct,
        mainInflow: b.mainInflow,
        inflowRatio: b.inflowRatio,
      });
    }
    themes.sort((a, b) => b.heat - a.heat || b.inflowRatio - a.inflowRatio);
    const limited = themes.slice(0, 4);

    const indRef = this.stockIndustry.get(code);
    const indBoard = indRef ? this.industryMap.get(indRef.code) : null;
    const industry = indBoard ? {
      code: indBoard.code,
      name: indBoard.name,
      kind: 'industry',
      heat: indBoard.heat,
      pct: indBoard.pct,
      mainInflow: indBoard.mainInflow,
      inflowRatio: indBoard.inflowRatio,
    } : null;

    return { themes: limited, industry };
  }

  getEventTag(code) {
    const { themes, industry } = this.getStockThemes(code);
    if (themes.length) {
      const t = themes[0];
      return {
        theme: t.name,
        themeCode: t.code,
        themeKind: 'concept',
        themeHeat: t.heat,
        themePct: t.pct,
        industry: industry?.name || null,
      };
    }
    if (industry) {
      return {
        theme: industry.name,
        themeCode: industry.code,
        themeKind: 'industry',
        themeHeat: null,
        themePct: industry.pct,
        industry: industry.name,
      };
    }
    return {};
  }

  getSummary() {
    const top = (sort) => sortThemes(this.concepts, sort).slice(0, 6).map((b) => this.compactBoard(b));
    return {
      ready: this.ready,
      loading: this.refreshing && !this.ready,
      updatedAt: this.updatedAt,
      universeAt: this.universeAt,
      total: this.concepts.length,
      allCount: this.allCount,
      styleExcluded: this.styleExcluded,
      error: this.error,
      weights: { pct: 42, flow: 32, d5: 14, activity: 12 },
      top: {
        heat: top('heat'),
        inflow: top('inflow'),
        outflow: top('outflow'),
        pct: top('pct'),
      },
    };
  }

  listThemes({ sort = 'heat', q = '', offset = 0, limit = 80 } = {}) {
    let list = this.concepts;
    const query = String(q || '').trim().toLowerCase();
    if (query) {
      list = list.filter((b) => b.name.toLowerCase().includes(query) || b.code.toLowerCase().includes(query));
    }
    const sorted = sortThemes(list, sort);
    const total = sorted.length;
    const off = Math.max(0, Math.min(total, Number(offset) || 0));
    const lim = Math.max(1, Math.min(200, Number(limit) || 80));
    const items = sorted.slice(off, off + lim).map((b, i) => this.compactBoard(b, { rank: off + i + 1 }));
    return {
      items,
      total,
      offset: off,
      limit: lim,
      sort,
      updatedAt: this.updatedAt,
      ready: this.ready,
    };
  }

  async ensureFull(code) {
    const board = this.getBoard(code);
    if (!board) return null;
    const cached = this.fullCache.get(code);
    if (cached && Date.now() - cached.fetchedAt < FULL_TTL) return cached;
    const data = await fetchConstituents(code, { full: true, maxPages: MAX_FULL_PAGES });
    data.fetchedAt = Date.now();
    this.fullCache.set(code, data);
    board.count = data.total;
    if (board.kind === 'concept') {
      for (const row of data.rows) {
        let arr = this.stockThemes.get(row.code);
        if (!arr) { arr = []; this.stockThemes.set(row.code, arr); }
        if (!arr.some((t) => t.code === code)) arr.push({ code, name: board.name });
      }
    }
    return data;
  }
}
