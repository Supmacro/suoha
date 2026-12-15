import { fetchConstituents } from "../../lib/themes.js";

// Persist identifiers only. Live prices always come from the current market scan.
export function themeIndex(service, store) {
  let day = "",
    cache = new Map(),
    loading = false,
    remaining = [],
    retryAt = 0;
  async function fill() {
    if (
      loading ||
      Date.now() < retryAt ||
      !remaining.length ||
      !service.ready ||
      process.env.RADAR_PREFETCH === "0"
    )
      return;
    loading = true;
    const session = day;
    try {
      while (remaining.length && session === day) {
        const code = remaining.shift();
        if (cache.get(code)?.day === session && cache.get(code)?.full) continue;
        try {
          const r = await fetchConstituents(code, { full: true });
          if (day !== session) return;
          if (!r.rows.length) throw Error("empty");
          const item = {
            day,
            code,
            total: r.total,
            full: r.full,
            codes: r.rows.map((x) => x.code),
          };
          if (
            item.full ||
            cache.get(code)?.day !== day ||
            item.codes.length >= (cache.get(code)?.codes.length || 0)
          ) {
            cache.set(code, item);
            store.put("radar-index", code, item);
          }
        } catch {
          remaining.push(code);
          retryAt = Date.now() + 60000;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    } finally {
      loading = false;
    }
  }
  return (date, stocks) => {
    if (date !== day) {
      day = date;
      remaining = [];
      cache = new Map(
        store
          .list("radar-index", 2000)
          .filter(
            (x) =>
              x.day === date ||
              (Date.parse(date) > Date.parse(x.day) &&
                Date.parse(date) - Date.parse(x.day) <= 7 * 86400000),
          )
          .map((x) => [x.code, x]),
      );
    }
    const map = new Map();
    const pending = new Set<string>();
    for (const b of service.concepts) {
      const hot = service.selectedCodes?.includes(b.code)
        ? service.boardCache.get(b.code)
        : null;
      let item = cache.get(b.code);
      if (
        hot?.rows?.length &&
        (!item || item.day !== day || hot.rows.length > item.codes.length)
      ) {
        item = {
          day,
          code: b.code,
          total: hot.total,
          full: hot.full,
          codes: hot.rows.map((x) => x.code),
        };
        cache.set(b.code, item);
        store.put("radar-index", b.code, item);
      }
      if (item) {
        if (item.day !== date) pending.add(b.code);
        b.count = item.total;
        map.set(
          b.code,
          item.codes
            .map((code) => stocks.get(code))
            .filter((s) => s?.active && s.price > 0 && !s._staleSina),
        );
      }
    }
    if (
      !loading &&
      service.ready &&
      !remaining.length &&
      Date.now() >= retryAt
    ) {
      remaining = service.concepts
        .filter(
          (b) =>
            !cache.has(b.code) ||
            pending.has(b.code) ||
            (!cache.get(b.code).full && cache.get(b.code).codes.length <= 200),
        )
        .sort((a, b) => b.heat - a.heat)
        .map((b) => b.code);
    }
    void fill().catch((e) => console.warn("题材索引更新失败", e.message));
    return { map, pending };
  };
}
