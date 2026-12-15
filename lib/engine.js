import { formatClock, shTime } from './time.js';

export const SIGNAL_META = {
  limit_up:        { label: '涨停封板', tone: 'bull', strength: 95, group: 'limit' },
  reseal:          { label: '回封涨停', tone: 'bull', strength: 92, group: 'limit' },
  break_board:     { label: '炸板',     tone: 'warn', strength: 88, group: 'limit' },
  limit_down:      { label: '跌停封板', tone: 'bear', strength: 90, group: 'limit' },
  open_limit_down: { label: '翘板',     tone: 'bull', strength: 80, group: 'limit' },
  rocket:          { label: '火箭发射', tone: 'bull', strength: 90, group: 'surge' },
  surge:           { label: '急速拉升', tone: 'bull', strength: 80, group: 'surge' },
  rebound:         { label: '急速反弹', tone: 'bull', strength: 73, group: 'surge' },
  dive:            { label: '高台跳水', tone: 'bear', strength: 87, group: 'risk' },
  plunge:          { label: '快速跳水', tone: 'bear', strength: 80, group: 'risk' },
  big_buy:         { label: '大笔买入', tone: 'bull', strength: 76, group: 'buy' },
  main_inflow:     { label: '主力抢筹', tone: 'bull', strength: 82, group: 'buy' },
  big_sell:        { label: '大笔卖出', tone: 'bear', strength: 76, group: 'risk' },
  main_outflow:    { label: '主力出逃', tone: 'bear', strength: 82, group: 'risk' },
  volume_breakout: { label: '放量上攻', tone: 'bull', strength: 74, group: 'surge' },
  new_high:        { label: '创新高',   tone: 'bull', strength: 66, group: 'surge' },
  new_low:         { label: '创新低',   tone: 'bear', strength: 66, group: 'risk' },
  high_turnover:   { label: '高换手',   tone: 'warn', strength: 60, group: 'risk' },
};

export const SIGNAL_GROUPS = [
  { key: 'all', label: '全部' },
  { key: 'limit', label: '涨跌停' },
  { key: 'surge', label: '拉升' },
  { key: 'buy', label: '买入' },
  { key: 'risk', label: '风险' },
];

const COOLDOWN_MS = {
  limit_up: 60_000,
  reseal: 90_000,
  break_board: 90_000,
  limit_down: 60_000,
  open_limit_down: 60_000,
  rocket: 15 * 60_000,
  surge: 6 * 60_000,
  rebound: 8 * 60_000,
  dive: 15 * 60_000,
  plunge: 6 * 60_000,
  big_buy: 3 * 60_000,
  big_sell: 3 * 60_000,
  main_inflow: 10 * 60_000,
  main_outflow: 10 * 60_000,
  volume_breakout: 60 * 60_000,
  new_high: 10 * 60_000,
  new_low: 10 * 60_000,
  high_turnover: 60 * 60_000,
};

const HISTORY_MS = 240_000;
const MAX_EVENTS_PER_SCAN = 45;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function fmtAmount(yuan) {
  if (yuan === null || yuan === undefined || !Number.isFinite(yuan)) return '—';
  if (Math.abs(yuan) >= 1e8) return `${(yuan / 1e8).toFixed(2)}亿`;
  if (Math.abs(yuan) >= 1e4) return `${(yuan / 1e4).toFixed(0)}万`;
  return `${Math.round(yuan)}元`;
}

function fmtWan(wan) {
  if (wan === null || wan === undefined || !Number.isFinite(wan)) return '—';
  if (Math.abs(wan) >= 10000) return `${(wan / 10000).toFixed(2)}亿`;
  return `${Math.round(wan)}万`;
}

function fmtPrice(p) {
  if (!Number.isFinite(p)) return '—';
  return p >= 1000 ? p.toFixed(2) : p.toFixed(2);
}

function pctText(p) {
  return `${p >= 0 ? '+' : ''}${Number(p).toFixed(2)}%`;
}

function makeSample(s, ts) {
  return {
    ts,
    price: s.price,
    amount: s.amount,
    mainInflow: s.mainInflow,
    high: s.high,
    low: s.low,
  };
}

function findBase(history, targetTs) {
  // 找到 <= targetTs 的最近一条样本；若样本过旧（例如午休断层）则视为无效
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.ts <= targetTs) {
      if (targetTs - h.ts > 25_000) return null;
      return h;
    }
  }
  return null;
}

export class SignalEngine {
  constructor() {
    this.reset();
  }

  reset(tradeDate = null) {
    this.tradeDate = tradeDate;
    this.initialized = false;
    this.tracks = new Map();
    this.lastCleanup = 0;
  }

  /**
   * 处理一轮全市场快照。
   * @param {Array} stocks 合并后的行情数组
   * @param {number} now 当前时间戳（毫秒）
   * @param {object} session 交易时段对象
   * @param {string|null} tradeDate 行情日期（YYYY-MM-DD）
   */
  process(stocks, now = Date.now(), session = { isTrading: true, code: 'trading' }, tradeDate = null) {
    if (tradeDate && this.tradeDate && tradeDate !== this.tradeDate) {
      this.reset(tradeDate);
      const events = this.generateSnapshot(stocks, now);
      return { events, snapshot: true, newDay: true };
    }
    if (tradeDate && !this.tradeDate) this.tradeDate = tradeDate;

    if (!this.initialized) {
      const events = this.generateSnapshot(stocks, now);
      return { events, snapshot: true, newDay: false };
    }

    const t = shTime(new Date(now));
    const afterCloseGrace = session.code === 'closed' && t.hhmm <= 15 * 60 + 5;
    const allowLimitEvents = Boolean(session.isTrading || session.code === 'pre_open' || afterCloseGrace);
    const allowMomentum = Boolean(session.isTrading);
    const candidates = [];

    for (const s of stocks) {
      if (!s || !s.active || s.price <= 0) continue;
      let track = this.tracks.get(s.code);
      if (!track) {
        track = {
          last: s,
          limitState: s.limitState,
          brokeToday: false,
          history: [makeSample(s, now)],
          lastSignal: {},
        };
        this.tracks.set(s.code, track);
        continue;
      }

      const prev = track.last;
      const prevLimitState = track.limitState;
      const currLimitState = s.limitState;
      const stockEvents = [];

      // 1) 涨跌停状态迁移
      if (allowLimitEvents && prevLimitState !== currLimitState) {
        if (currLimitState === 'limitUp') {
          if (track.brokeToday) {
            stockEvents.push(this.makeEvent(s, 'reseal', 92,
              `炸板后回封，涨幅 ${pctText(s.pct)}，成交额 ${fmtAmount(s.amount)}`, now));
          } else {
            stockEvents.push(this.makeEvent(s, 'limit_up', 95,
              `封涨停板，涨幅 ${pctText(s.pct)}，成交额 ${fmtAmount(s.amount)}`, now));
          }
        } else if (prevLimitState === 'limitUp') {
          track.brokeToday = true;
          const gap = s.limitPct ? Math.max(0, s.limitPct * 100 - s.pct) : 0;
          stockEvents.push(this.makeEvent(s, 'break_board', 88,
            `涨停打开，现价 ${fmtPrice(s.price)}，涨幅 ${pctText(s.pct)}，较涨停价回落 ${gap.toFixed(1)} 个点`, now));
        }
        if (currLimitState === 'limitDown') {
          stockEvents.push(this.makeEvent(s, 'limit_down', 90,
            `封跌停板，跌幅 ${Number(s.pct).toFixed(2)}%，成交额 ${fmtAmount(s.amount)}`, now));
        } else if (prevLimitState === 'limitDown') {
          stockEvents.push(this.makeEvent(s, 'open_limit_down', 80,
            `打开跌停，现价 ${fmtPrice(s.price)}，跌幅 ${Number(s.pct).toFixed(2)}%`, now));
        }
      }

      // 2) 量价 / 资金异动
      if (allowMomentum && prev.price > 0) {
        const history = track.history;
        const base60 = findBase(history, now - 60_000);
        const base180 = findBase(history, now - 180_000);
        const ret60 = base60 && base60.price > 0 ? (s.price / base60.price - 1) * 100 : null;
        const ret180 = base180 && base180.price > 0 ? (s.price / base180.price - 1) * 100 : null;
        const amtDelta60 = base60 ? Math.max(0, s.amount - base60.amount) : null;
        const mainDelta60 = base60 && base60.mainInflow !== null && s.mainInflow !== null
          ? s.mainInflow - base60.mainInflow
          : null;

        const k = Math.sqrt((s.limitPct ?? 0.10) / 0.10);
        const drawdown = s.high > 0 ? (s.price / s.high - 1) * 100 : 0;
        const highGain = s.prevClose > 0 && s.high > 0 ? (s.high / s.prevClose - 1) * 100 : 0;
        const flowThreshold = clamp((s.circMktCap ?? 80) * 0.0007, 0.12, 0.8) * 1e8;
        const mainThresholdWan = Math.max(1000, (flowThreshold / 1e4) * 0.7);
        const liquidMid = s.amount >= 2e7;
        const liquidHigh = s.amount >= 5e7;

        const r60 = ret60 ?? 0;
        const r180 = ret180 ?? 0;

        const rebound = liquidHigh && ret180 !== null && drawdown <= -5 * k && r180 >= 4 * k;
        const rocket = liquidHigh && ret60 !== null && ret180 !== null && r180 >= 5.8 * k && r60 >= 2.2 * k;
        const surge1 = liquidMid && ret60 !== null && r60 >= 2.5 * k && (amtDelta60 ?? 0) >= 3e6;
        const surge3 = liquidHigh && ret180 !== null && r180 >= 4.2 * k;
        const dive = liquidHigh && ret180 !== null && r180 <= -5.8 * k && highGain >= 4 * k && drawdown <= -4.5 * k;
        const plunge1 = liquidMid && ret60 !== null && r60 <= -2.5 * k && (amtDelta60 ?? 0) >= 3e6;
        const plunge3 = liquidHigh && ret180 !== null && r180 <= -4.2 * k;

        if (rebound) {
          stockEvents.push(this.makeEvent(s, 'rebound', 73 + clamp((r180 - 4 * k) * 1.2, 0, 6),
            `低位快速回升，3分钟反弹 +${r180.toFixed(1)}%，仍较日内高点回落 ${Math.abs(drawdown).toFixed(1)}%`, now));
        } else if (rocket) {
          stockEvents.push(this.makeEvent(s, 'rocket', 88 + clamp(r180 - 5.8 * k, 0, 6),
            `3分钟拉升 +${r180.toFixed(1)}%，1分钟 +${r60.toFixed(1)}%，现价 ${fmtPrice(s.price)}`, now));
        } else if (surge1 || surge3) {
          const desc = surge1 && ret60 !== null
            ? `1分钟拉升 +${r60.toFixed(1)}%，同期成交 ${fmtAmount(amtDelta60)}`
            : `3分钟拉升 +${r180.toFixed(1)}%，现价 ${fmtPrice(s.price)}，涨幅 ${pctText(s.pct)}`;
          const strength = 77 + clamp((surge1 ? r60 : r180 / 1.7) - 2.5 * k, 0, 7);
          stockEvents.push(this.makeEvent(s, 'surge', strength, desc, now));
        }

        if (dive) {
          stockEvents.push(this.makeEvent(s, 'dive', 85 + clamp(Math.abs(r180) - 5.8 * k, 0, 6),
            `3分钟跳水 ${r180.toFixed(1)}%，自日内高点回落 ${Math.abs(drawdown).toFixed(1)}%`, now));
        } else if (plunge1 || plunge3) {
          const desc = plunge1 && ret60 !== null
            ? `1分钟跳水 ${r60.toFixed(1)}%，同期成交 ${fmtAmount(amtDelta60)}`
            : `3分钟跳水 ${r180.toFixed(1)}%，现价 ${fmtPrice(s.price)}，跌幅 ${Number(s.pct).toFixed(2)}%`;
          const strength = 77 + clamp(Math.abs(plunge1 ? r60 : r180 / 1.7) - 2.5 * k, 0, 7);
          stockEvents.push(this.makeEvent(s, 'plunge', strength, desc, now));
        }

        // 大笔买入 / 卖出：用 1 分钟成交额增量与价格方向估算（非逐笔主动买卖）
        if (amtDelta60 !== null && amtDelta60 >= flowThreshold && liquidMid) {
          if (ret60 !== null && r60 >= 1.0 * k) {
            stockEvents.push(this.makeEvent(s, 'big_buy', 73 + clamp((amtDelta60 / flowThreshold - 1) * 4, 0, 7),
              `1分钟成交 ${fmtAmount(amtDelta60)}，股价快速上行 ${pctText(r60)}`, now));
          } else if (ret60 !== null && r60 <= -1.0 * k) {
            stockEvents.push(this.makeEvent(s, 'big_sell', 73 + clamp((amtDelta60 / flowThreshold - 1) * 4, 0, 7),
              `1分钟成交 ${fmtAmount(amtDelta60)}，股价快速下行 ${pctText(r60)}`, now));
          }
        }

        // 主力资金：1 分钟主力净流入增量
        if (mainDelta60 !== null && ret60 !== null && amtDelta60 !== null) {
          if (mainDelta60 >= mainThresholdWan && r60 >= 0.5 * k) {
            stockEvents.push(this.makeEvent(s, 'main_inflow', 79 + clamp((mainDelta60 / mainThresholdWan) * 2, 0, 7),
              `1分钟主力净流入 +${fmtWan(mainDelta60)}，同期成交 ${fmtAmount(amtDelta60)}`, now));
          } else if (mainDelta60 <= -mainThresholdWan && r60 <= -0.5 * k) {
            stockEvents.push(this.makeEvent(s, 'main_outflow', 79 + clamp((Math.abs(mainDelta60) / mainThresholdWan) * 2, 0, 7),
              `1分钟主力净流出 ${fmtWan(Math.abs(mainDelta60))}，同期成交 ${fmtAmount(amtDelta60)}`, now));
          }
        }

        // 日内新高 / 新低
        if (s.hasRange && prev.hasRange && s.amount >= 1e8 && t.hhmm >= 9 * 60 + 40) {
          if (s.price > prev.high + 0.001 && s.high > prev.high + 0.001 && s.pct >= 2.5) {
            stockEvents.push(this.makeEvent(s, 'new_high', 64 + clamp((s.pct - 2.5) * 0.6, 0, 6),
              `刷新日内高点 ${fmtPrice(s.price)}，涨幅 ${pctText(s.pct)}，成交额 ${fmtAmount(s.amount)}`, now));
          } else if (s.price < prev.low - 0.001 && s.low < prev.low - 0.001 && s.pct <= -2.5) {
            stockEvents.push(this.makeEvent(s, 'new_low', 64 + clamp((Math.abs(s.pct) - 2.5) * 0.6, 0, 6),
              `刷新日内低点 ${fmtPrice(s.price)}，跌幅 ${Number(s.pct).toFixed(2)}%，成交额 ${fmtAmount(s.amount)}`, now));
          }
        }

        // 放量上攻（状态型，每只每小时最多一次）
        if (s.hasRange && s.volumeRatio !== null && s.volumeRatio >= 2.2 && s.pct >= 3.5
          && s.amount >= 1.5e8 && s.high > 0 && s.price >= s.high * 0.98) {
          stockEvents.push(this.makeEvent(s, 'volume_breakout', 70 + clamp((s.volumeRatio - 2) * 3 + (s.pct - 3) * 1.2, 0, 14),
            `量比 ${s.volumeRatio.toFixed(2)}，涨幅 ${pctText(s.pct)}，现价逼近日内高点`, now));
        }
      }

      // 每只股票每轮最多保留强度最高的两条，且做冷却过滤
      if (stockEvents.length) {
        stockEvents.sort((a, b) => b.strength - a.strength);
        let taken = 0;
        for (const ev of stockEvents) {
          const cd = COOLDOWN_MS[ev.type] ?? 60_000;
          const last = track.lastSignal[ev.type] ?? 0;
          if (now - last < cd) continue;
          candidates.push({ ev, track });
          taken++;
          if (taken >= 2) break;
        }
      }

      // 更新状态
      if (allowLimitEvents) track.limitState = currLimitState;
      track.last = s;
      track.history.push(makeSample(s, now));
      if (track.history.length > 2) {
        const cutoff = now - HISTORY_MS;
        let drop = 0;
        while (drop < track.history.length - 2 && track.history[drop].ts < cutoff) drop++;
        if (drop > 0) track.history.splice(0, drop);
      }
    }

    // 全市场每轮最多推送 45 条，按强度优先
    candidates.sort((a, b) => b.ev.strength - a.ev.strength || b.ev.amount - a.ev.amount);
    const picked = candidates.slice(0, MAX_EVENTS_PER_SCAN);
    const events = [];
    for (const { ev, track } of picked) {
      track.lastSignal[ev.type] = now;
      events.push(ev);
    }

    // 定期清理长时间未出现的标的（停牌/退市/数据源变化）
    if (now - this.lastCleanup > 10 * 60_000) {
      this.lastCleanup = now;
      for (const [code, tr] of this.tracks) {
        if (tr.last && tr.last.tickTime === undefined) continue;
        const lastTs = tr.history.length ? tr.history[tr.history.length - 1].ts : now;
        if (now - lastTs > 15 * 60_000) this.tracks.delete(code);
      }
    }

    return { events, snapshot: false, newDay: false };
  }

  makeEvent(s, type, strength, desc, now) {
    const meta = SIGNAL_META[type];
    return {
      type,
      label: meta.label,
      tone: meta.tone,
      group: meta.group,
      strength: Math.round(clamp(strength, 1, 100)),
      desc,
      code: s.code,
      symbol: s.symbol,
      name: s.name,
      price: s.price,
      pct: s.pct,
      amount: s.amount,
      turnover: s.turnover,
      volumeRatio: s.volumeRatio,
      mainInflow: s.mainInflow,
      snapshot: false,
      ts: now,
      time: formatClock(now),
    };
  }

  generateSnapshot(stocks, now) {
    this.initialized = true;
    const picked = new Map();
    const add = (s, type, strength, desc) => {
      const meta = SIGNAL_META[type];
      const ev = {
        type,
        label: meta.label,
        tone: meta.tone,
        group: meta.group,
        strength: Math.round(clamp(strength, 1, 100)),
        desc,
        code: s.code,
        symbol: s.symbol,
        name: s.name,
        price: s.price,
        pct: s.pct,
        amount: s.amount,
        turnover: s.turnover,
        volumeRatio: s.volumeRatio,
        mainInflow: s.mainInflow,
        snapshot: true,
        ts: now,
        time: formatClock(now),
      };
      const cur = picked.get(s.code);
      if (!cur || ev.strength > cur.strength) picked.set(s.code, ev);
      // 重置当日跟踪状态
      const existing = this.tracks.get(s.code);
      if (existing) {
        existing.last = s;
        existing.limitState = s.limitState;
        existing.brokeToday = false;
        existing.lastSignal = {};
        existing.history = [makeSample(s, now)];
      } else {
        this.tracks.set(s.code, {
          last: s,
          limitState: s.limitState,
          brokeToday: false,
          history: [makeSample(s, now)],
          lastSignal: {},
        });
      }
    };

    const active = stocks.filter((s) => s && s.active && s.price > 0);

    // 涨停封板（与盘面涨跌停家数口径保持一致，全量展示）
    const limitUps = active.filter((s) => s.limitState === 'limitUp').sort((a, b) => b.amount - a.amount);
    for (const s of limitUps) {
      add(s, 'limit_up', 95, `封涨停板，涨幅 ${pctText(s.pct)}，成交额 ${fmtAmount(s.amount)}`);
    }

    // 跌停封板
    const limitDowns = active.filter((s) => s.limitState === 'limitDown').sort((a, b) => b.amount - a.amount);
    for (const s of limitDowns) {
      add(s, 'limit_down', 90, `封跌停板，跌幅 ${Number(s.pct).toFixed(2)}%，成交额 ${fmtAmount(s.amount)}`);
    }

    // 放量上攻
    const breakouts = active
      .filter((s) => s.hasRange && s.volumeRatio !== null && s.volumeRatio >= 2.0 && s.pct >= 3.2
        && s.amount >= 1.2e8 && s.high > 0 && s.price >= s.high * 0.975)
      .map((s) => ({ s, score: (s.volumeRatio - 2) * 3 + (s.pct - 3) * 1.5 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 14);
    for (const { s } of breakouts) {
      add(s, 'volume_breakout', 70 + clamp((s.volumeRatio - 2) * 3 + (s.pct - 3) * 1.2, 0, 14),
        `量比 ${s.volumeRatio.toFixed(2)}，涨幅 ${pctText(s.pct)}，现价逼近日内高点`);
    }

    // 主力净流入
    const inflows = active
      .filter((s) => s.hasFlow && s.mainInflow !== null && s.mainInflow >= 5000 && s.pct >= 2
        && s.amount > 0 && (s.mainInflow * 1e4) / s.amount >= 0.04)
      .sort((a, b) => b.mainInflow - a.mainInflow)
      .slice(0, 12);
    for (const s of inflows) {
      const ratio = (s.mainInflow * 1e4) / s.amount * 100;
      add(s, 'main_inflow', 78 + clamp(ratio * 0.6, 0, 10),
        `主力净流入 ${fmtWan(s.mainInflow)}，占成交额 ${ratio.toFixed(1)}%，涨幅 ${pctText(s.pct)}`);
    }

    // 主力净流出
    const outflows = active
      .filter((s) => s.hasFlow && s.mainInflow !== null && s.mainInflow <= -5000 && s.pct <= -2
        && s.amount > 0 && (Math.abs(s.mainInflow) * 1e4) / s.amount >= 0.04)
      .sort((a, b) => a.mainInflow - b.mainInflow)
      .slice(0, 8);
    for (const s of outflows) {
      const ratio = (Math.abs(s.mainInflow) * 1e4) / s.amount * 100;
      add(s, 'main_outflow', 76 + clamp(ratio * 0.5, 0, 8),
        `主力净流出 ${fmtWan(Math.abs(s.mainInflow))}，占成交额 ${ratio.toFixed(1)}%，跌幅 ${Number(s.pct).toFixed(2)}%`);
    }

    // 高换手
    const turnovers = active
      .filter((s) => s.turnover >= 15 && s.pct >= 4 && s.amount >= 1.5e8 && s.volumeRatio !== null && s.volumeRatio >= 1.5)
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, 8);
    for (const s of turnovers) {
      add(s, 'high_turnover', 60 + clamp((s.turnover - 15) * 0.4, 0, 8),
        `换手率 ${s.turnover.toFixed(1)}%，涨幅 ${pctText(s.pct)}，量比 ${s.volumeRatio.toFixed(2)}`);
    }

    const events = [...picked.values()].sort((a, b) => b.strength - a.strength || b.amount - a.amount);
    return events;
  }
}
