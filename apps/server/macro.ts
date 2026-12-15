const sources = {
  gov: ["中国政府网", "https://www.gov.cn/zhengce/zuixin/ZUIXINZHENGCE.json"],
  pbc: [
    "中国人民银行",
    "https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index.html",
  ],
  ndrc: ["国家发改委", "https://www.ndrc.gov.cn/xxgk/zcfb/tz/"],
  stats: ["国家统计局", "https://www.stats.gov.cn/sj/zxfb/"],
  fed: ["美联储", "https://www.federalreserve.gov/feeds/press_monetary.xml"],
  ecb: ["欧洲央行", "https://www.ecb.europa.eu/rss/press.html"],
  jobs: [
    "FRED · 美国失业率",
    "https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE",
  ],
  prices: [
    "FRED · 美国消费价格",
    "https://fred.stlouisfed.org/graph/fredgraph.csv?id=CPIAUCNS",
  ],
};
export const beijing = (ms: number) =>
  new Date(ms + 28800000).toISOString().slice(0, 10);
const clean = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const round = (n) => Math.round(n * 100) / 100;
function link(key, path) {
  const u = new URL(clean(path), sources[key][1]);
  if (u.origin !== new URL(sources[key][1]).origin || u.username || u.password)
    return null;
  return u.href;
}
export function parseNews(key: string, body: string, now: number) {
  const rows = [];
  function add(title, url, day, at = null) {
    if (
      !title ||
      !url ||
      !day ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day > beijing(now) ||
      at > now
    )
      return;
    const href = link(key, url);
    if (!href || rows.some((r) => r.url === href)) return;
    rows.push({
      title: clean(title),
      url: href,
      day,
      at,
      source: sources[key][0],
      key,
      region: ["fed", "ecb"].includes(key) ? "海外" : "国内",
    });
  }
  if (key === "gov") {
    for (const r of JSON.parse(body)) add(r.TITLE, r.URL, r.DOCRELPUBTIME);
  } else if (["fed", "ecb"].includes(key)) {
    for (const [item] of body.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi)) {
      const field = (name) =>
        clean(
          item.match(
            new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">", "i"),
          )?.[1] || "",
        );
      const at = Date.parse(field("pubDate"));
      if (Number.isFinite(at))
        add(field("title"), field("link"), beijing(at), at);
    }
  } else {
    for (const [, attrs] of body.matchAll(/<a\b([^>]+)>/gi)) {
      const path = attrs.match(/href=["']([^"']+)["']/i)?.[1],
        title = attrs.match(/title=["']([^"']+)["']/i)?.[1];
      if (!path || !title) continue;
      const d = path.match(
        key === "pbc"
          ? /113469\/(20\d{2})(\d\d)(\d\d)/
          : /\/t(20\d{2})(\d\d)(\d\d)_/,
      );
      if (d) add(title, path, d.slice(1).join("-"));
    }
  }
  return rows
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, key === "gov" ? 60 : 25);
}
export function domestic(items, pmiText = "") {
  const result = [];
  for (const x of items) {
    const period = x.title.match(/^(\d{4})年(\d{1,2})月/);
    if (!period) continue;
    const month = period[1] + "-" + period[2].padStart(2, "0");
    function add(label, match) {
      if (!match || result.some((r) => r.label === label && r.period === month))
        return;
      result.push({
        label,
        period: month,
        value: Number(match[2]) * (match[1] === "下降" ? -1 : 1),
        url: x.url,
        region: "国内",
        source: x.source,
        day: x.day,
      });
    }
    add(
      "工业增加值同比",
      x.title.match(/规模以上工业增加值(增长|下降)([\d.]+)%/),
    );
    add("中国 CPI 同比", x.title.match(/居民消费价格同比(上涨|下降)([\d.]+)%/));
    add(
      "中国 PPI 同比",
      x.title.match(/工业生产者出厂价格同比(上涨|下降)([\d.]+)%/),
    );
    if (
      /采购经理指数运行/.test(x.title) &&
      !result.some((r) => r.label === "制造业 PMI")
    )
      add(
        "制造业 PMI",
        clean(pmiText)
          .replace(/\s/g, "")
          .match(/制造业采购经理指数[（(]PMI[）)](为)([\d.]+)%/),
      );
  }
  return result;
}
export function fred(key, body, now) {
  const points = new Map<string, number>();
  for (const line of body.split(/\r?\n/)) {
    const [d, v] = line.split(",");
    if (
      /^\d{4}-\d\d-01$/.test(d) &&
      d <= beijing(now) &&
      v &&
      Number.isFinite(+v)
    )
      points.set(d.slice(0, 7), +v);
  }
  const data = [];
  for (const [period, v] of [...points].reverse()) {
    const base = points.get(Number(period.slice(0, 4)) - 1 + period.slice(4));
    if (key === "prices" && !base) continue;
    data.push({
      label: key === "prices" ? "美国 CPI 同比" : "美国失业率",
      period,
      value: key === "prices" ? round((v / base - 1) * 100) : v,
      source: "FRED",
      region: "海外",
      url:
        "https://fred.stlouisfed.org/series/" +
        (key === "prices" ? "CPIAUCNS" : "UNRATE"),
    });
    if (data.length === 2) break;
  }
  return data;
}
async function download(url) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  return r.text();
}
async function collect(key) {
  const raw = await download(sources[key][1]);
  if (["jobs", "prices"].includes(key))
    return { items: [], metrics: fred(key, raw, Date.now()) };
  const items = parseNews(key, raw, Date.now());
  if (key !== "stats") return { items, metrics: [] };
  const older = await download(sources.stats[1] + "index_1.html")
    .then((t) => parseNews("stats", t, Date.now()))
    .catch(() => []);
  const all = [
    ...items,
    ...older.filter((o) => !items.some((x) => x.url === o.url)),
  ];
  const surveys = all
    .filter((x) => x.title.includes("采购经理指数运行"))
    .slice(0, 2);
  const readings = await Promise.all(
    surveys.map(async (x) =>
      domestic([x], await download(x.url).catch(() => "")),
    ),
  );
  return { items: all, metrics: [...readings.flat(), ...domestic(all)] };
}
export function macroService(db) {
  let current = db.list("macro", 1)[0],
    running;
  function at(ms) {
    const row: any = db.db
      .prepare(
        "SELECT body FROM records WHERE kind='macro' AND id<=? ORDER BY id DESC LIMIT 1",
      )
      .get(String(ms));
    return row ? JSON.parse(row.body) : null;
  }
  async function refresh() {
    const results = await Promise.all(
      Object.keys(sources).map(async (key) => {
        try {
          const { items, metrics } = await collect(key);
          if (!items.length && !metrics.length) throw Error("无有效数据");
          return {
            key,
            name: sources[key][0],
            items,
            metrics,
            updated: Date.now(),
            failed: false,
          };
        } catch {
          const old = current?.feeds.find((f) => f.key === key);
          return {
            key,
            name: sources[key][0],
            items: [],
            metrics: [],
            ...old,
            failed: true,
          };
        }
      }),
    );
    const now = Date.now();
    const snap = { at: now, feeds: results };
    if (
      !current ||
      JSON.stringify(results.map((f) => [f.items, f.metrics, f.failed])) !==
        JSON.stringify(current.feeds.map((f) => [f.items, f.metrics, f.failed]))
    )
      db.put("macro", String(now), snap);
    current = snap;
    return snap;
  }
  function update() {
    if (!running) running = refresh().finally(() => (running = null));
    return running;
  }
  return {
    at,
    latest: () => current || update(),
    start() {
      const tick = () =>
        update().catch((e) => console.warn("宏观更新失败", e.message));
      void tick();
      setInterval(tick, 30 * 60000).unref();
    },
  };
}
export function brief(snap) {
  if (!snap) return null;
  const metrics = [];
  for (const f of snap.feeds) {
    for (const m of f.metrics) {
      if (metrics.some((x) => x.label === m.label)) continue;
      const month = new Date(m.period + "-01");
      month.setUTCMonth(month.getUTCMonth() - 1);
      const previous = f.metrics.find(
        (x) =>
          x.label === m.label && x.period === month.toISOString().slice(0, 7),
      );
      metrics.push({
        ...m,
        previous: previous?.value ?? null,
        change: previous ? round(m.value - previous.value) : null,
        stale: f.failed,
      });
    }
  }
  const items = snap.feeds
    .flatMap((f) => f.items.map((x) => ({ ...x, stale: f.failed })))
    .sort((a, b) => b.day.localeCompare(a.day));
  return {
    at: snap.at,
    metrics,
    items,
    status: snap.feeds.map(({ name, updated, failed }) => ({
      name,
      updated,
      failed,
    })),
  };
}
export function historical(snap, day) {
  if (!snap || beijing(snap.at) > day) return null;
  const b = brief(snap);
  return {
    ...b,
    items: b.status
      .flatMap((f) => b.items.filter((x) => x.source === f.name).slice(0, 2))
      .sort((a, b) => b.day.localeCompare(a.day)),
  };
}
