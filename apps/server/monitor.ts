import {
  overview,
  rankTheme,
  weights,
  factors,
} from "../../packages/research/analysis.ts";
import { evaluate } from "../../packages/research/strategy.ts";
import { getKline } from "../../lib/kline.js";
export function monitor(state, service, store, emit) {
  let current: any,
    previous: any,
    day = "",
    lastSave = 0;
  const index = new Map(),
    bars = new Map(),
    queue = new Set<string>();
  let running = false;
  async function hydrate() {
    if (running) return;
    running = true;
    try {
      for (const code of queue) {
        queue.delete(code);
        try {
          const k = await getKline(code);
          bars.set(code, k.bars.slice(-65));
          if (bars.size > 200) bars.delete(bars.keys().next().value);
        } catch {}
        await new Promise((r) => setTimeout(r, 500));
      }
    } finally {
      running = false;
    }
  }
  function update(force = false) {
    if (!state.quoteDate || !state.stocks.length || !state.quoteTime) return;
    const now = Date.now();
    if (day !== state.quoteDate) {
      day = state.quoteDate;
      previous = store.list("market", 10).find((x) => x.day < day && x.closed);
      if (previous) {
        let date = new Date(day);
        do {
          date.setUTCDate(date.getUTCDate() - 1);
        } while ([0, 6].includes(date.getUTCDay()));
        if (previous.day !== date.toISOString().slice(0, 10)) previous = null;
      }
      bars.clear();
      queue.clear();
      lastSave = 0;
    }
    const rows = state.stocks.filter(
      (x) => !x._staleSina && x.active && x.price > 0,
    );
    if (!rows.length) return;
    const market = overview(rows, previous);
    const old = new Map(previous?.themes.map((x) => [x.code, x]));
    const w = store.get("config", "weights") || weights;
    const members = new Map();
    const themes = service.concepts
      .map((b) => {
        const a = (
          service.selectedCodes?.includes(b.code)
            ? (service.boardCache.get(b.code)?.rows ?? [])
            : []
        )
          .map((x) => state.stocksMap.get(x.code))
          .filter((s) => s?.active && !s._staleSina);
        members.set(b.code, a);
        return rankTheme(b, a, old.get(b.code), w);
      })
      .sort((a, b) => b.score - a.score);
    index.clear();
    for (const t of themes)
      for (const s of members.get(t.code))
        if (!index.has(s.code)) index.set(s.code, t);
    const leaders = rows
      .filter((s) => market.limits[s.code])
      .sort(
        (a, b) =>
          market.limits[b.code] - market.limits[a.code] || b.amount - a.amount,
      )
      .map((s) => ({
        code: s.code,
        name: s.name,
        pct: s.pct,
        amount: s.amount,
        height: market.limits[s.code],
        theme: index.get(s.code)?.name,
      }));
    const closed = state.quoteTime >= "15:00:00";
    current = {
      ...market,
      day,
      time: state.quoteTime,
      at: state.meta.lastScanAt,
      closed,
      indices: state.indices,
      sources: state.meta.sources,
      themes,
      leaders,
      weights: w,
      previous: previous?.day,
      covered: bars.size,
      themeAt: service.updatedAt,
    };
    const strategies = store.list("strategy", 500).filter((s) => s.enabled);
    const needsHistory = strategies.some((st) =>
      /offset|cross/.test(JSON.stringify(st.conditions)),
    );
    const contexts = {},
      hits = [];
    for (const s of rows) {
      const t = index.get(s.code);
      const ctx = {
        volumeRatio: s.volumeRatio ?? null,
        sentiment: market.score,
        promotion: market.promotion,
        streak: previous ? market.limits[s.code] || 0 : null,
        themeScore: t?.score,
        breadth: t?.breadth,
        leader: t ? Number(t.leader?.code === s.code) : null,
        turnover: s.turnover,
        mainInflow: s.mainInflow,
        theme: t?.code,
      };
      contexts[s.code] = ctx;
      if (!s.isST && !s.isNew) {
        const history = series(s, bars.get(s.code) || [], ctx, needsHistory);
        for (const st of strategies) {
          const r = evaluate(st.conditions, history);
          if (!r.matched) continue;
          const hit = {
            day,
            strategy: st.id,
            name: st.name,
            version: st.version,
            code: s.code,
            stock: s.name,
            at: now,
            time: state.quoteTime,
            phase: market.phase,
            theme: t?.name,
            factors: history.at(-1),
            risk:
              s.limitState === "limitUp"
                ? "涨停可能无法成交"
                : "注意波动与流动性",
            ...r,
          };
          if (store.save(hit)) hits.push(hit);
        }
      }
    }
    current.contexts = contexts;
    if (hits.length)
      emit({
        type: "strategy.signal",
        timestamp: now,
        id: String(now),
        data: { count: hits.length, signals: hits.slice(0, 10) },
      });
    if (
      (force ||
        !lastSave ||
        now - lastSave >= 60000 ||
        (closed && !store.get("closed", day))) &&
      (closed || !store.get("closed", day))
    ) {
      store.put("market", day, current);
      store.put("summary", day, summary(current));
      if (closed) store.put("closed", day, true);
      lastSave = now;
    }
    if (force || bars.size === 0) {
      for (const code of [
        ...store.list("watch").map((x) => x.code),
        ...themes.slice(0, 30).map((t) => t.leader?.code),
        ...leaders.slice(0, 20).map((s) => s.code),
      ])
        if (code && state.stocksMap.has(code) && !bars.has(code))
          queue.add(code);
      void hydrate();
    }
  }
  function series(s, a, ctx, full = true) {
    const prior = a.filter((b) => b.d < day);
    const today = {
      d: day,
      c: s.price,
      h: s.high,
      l: s.low,
      o: s.open,
      v: s.volume / 100,
    };
    const h = full
      ? prior
          .slice(-61)
          .map((b) => factors(prior.slice(0, prior.indexOf(b) + 1)))
      : [];
    return [
      ...h,
      {
        ...(prior.length ? factors([...prior, today]) : {}),
        close: s.price,
        pct: s.pct,
        volumeRatio: s.volumeRatio ?? null,
        ...ctx,
      },
    ];
  }
  function summary(x) {
    const { contexts, themes, leaders, limits, ...rest } = x;
    return { ...rest, top: themes.slice(0, 10), leader: leaders[0] };
  }
  return {
    update,
    summary,
    series,
    get data() {
      return current;
    },
  };
}
