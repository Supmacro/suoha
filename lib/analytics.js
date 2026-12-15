import { SIGNAL_META } from './engine.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function computeBreadth(stocks) {
  let up = 0;
  let down = 0;
  let flat = 0;
  let limitUp = 0;
  let limitDown = 0;
  let active = 0;
  let totalAmount = 0;
  let totalMainInflowWan = 0;
  let sumPct = 0;
  let up5 = 0;
  let down5 = 0;
  let highVolRatio = 0;

  for (const s of stocks) {
    if (!s || !s.active || s.price <= 0) continue;
    active++;
    totalAmount += s.amount || 0;
    sumPct += s.pct || 0;
    if (s.hasFlow && s.mainInflow !== null) totalMainInflowWan += s.mainInflow;
    if (s.volumeRatio !== null && s.volumeRatio >= 2) highVolRatio++;
    if (s.pct > 0) up++;
    else if (s.pct < 0) down++;
    else flat++;
    if (s.pct >= 5) up5++;
    if (s.pct <= -5) down5++;
    if (s.limitState === 'limitUp') limitUp++;
    if (s.limitState === 'limitDown') limitDown++;
  }

  const avgPct = active ? sumPct / active : 0;
  const breadthScore = up + down > 0 ? (up / (up + down)) * 100 : 50;
  const limitScore = clamp(50 + (limitUp - limitDown) * 1.5, 0, 100);
  const momentumScore = clamp(50 + avgPct * 18, 0, 100);
  const sentiment = Math.round(clamp(0.55 * breadthScore + 0.25 * limitScore + 0.20 * momentumScore, 0, 100));

  let label = '震荡';
  let tone = 'neutral';
  if (sentiment >= 75) { label = '炽热'; tone = 'hot'; }
  else if (sentiment >= 60) { label = '偏暖'; tone = 'warm'; }
  else if (sentiment >= 45) { label = '震荡'; tone = 'neutral'; }
  else if (sentiment >= 30) { label = '偏冷'; tone = 'cool'; }
  else { label = '冰点'; tone = 'cold'; }

  return {
    active,
    up,
    down,
    flat,
    limitUp,
    limitDown,
    up5,
    down5,
    highVolRatio,
    totalAmount,
    totalMainInflow: totalMainInflowWan / 10000, // 亿元
    avgPct: Number(avgPct.toFixed(3)),
    sentiment,
    sentimentLabel: label,
    sentimentTone: tone,
    components: {
      breadth: Math.round(breadthScore),
      limit: Math.round(limitScore),
      momentum: Math.round(momentumScore),
    },
  };
}

export function buildRadar(counts) {
  const order = Object.keys(SIGNAL_META);
  const list = [];
  for (const type of order) {
    const c = counts[type] || 0;
    if (!c) continue;
    const meta = SIGNAL_META[type];
    list.push({
      type,
      label: meta.label,
      tone: meta.tone,
      group: meta.group,
      count: c,
    });
  }
  list.sort((a, b) => b.count - a.count || order.indexOf(a.type) - order.indexOf(b.type));
  return list;
}

export function buildGroupCounts(counts) {
  const out = { limit: 0, surge: 0, buy: 0, risk: 0 };
  for (const [type, c] of Object.entries(counts)) {
    const g = SIGNAL_META[type]?.group;
    if (g && out[g] !== undefined) out[g] += c;
  }
  return out;
}

export function buildHot(feed, stocksMap, limit = 8) {
  const agg = new Map();
  for (const ev of feed) {
    let h = agg.get(ev.code);
    if (!h) {
      h = {
        code: ev.code,
        symbol: ev.symbol,
        name: ev.name,
        score: 0,
        count: 0,
        strongest: 0,
        lastTs: 0,
        lastLabel: ev.label,
        lastTone: ev.tone,
        lastDesc: ev.desc,
      };
      agg.set(ev.code, h);
    }
    h.score += ev.strength;
    h.count += 1;
    if (ev.strength > h.strongest) h.strongest = ev.strength;
    if (ev.ts >= h.lastTs) {
      h.lastTs = ev.ts;
      h.lastLabel = ev.label;
      h.lastTone = ev.tone;
      h.lastDesc = ev.desc;
    }
  }
  const out = [];
  for (const h of agg.values()) {
    const s = stocksMap.get(h.code);
    out.push({
      ...h,
      price: s?.price ?? null,
      pct: s?.pct ?? null,
      amount: s?.amount ?? null,
      mainInflow: s?.mainInflow ?? null,
      limitState: s?.limitState ?? 'normal',
      score: Math.round(h.score),
    });
  }
  out.sort((a, b) => b.score - a.score || b.count - a.count || (b.amount || 0) - (a.amount || 0));
  return out.slice(0, limit);
}
