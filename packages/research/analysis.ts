export type Bar = {
  d: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const clamp = (n: number) => Math.min(100, Math.max(0, n));
export const round = (n: number) => Math.round(n * 100) / 100;
export function factors(a: Bar[]) {
  const t = a.at(-1),
    p = a.at(-2);
  if (!t) return {};
  const ma = (n: number) =>
    a.length >= n ? round(mean(a.slice(-n).map((x) => x.c))) : null;
  const ret = (n: number) =>
    a.length > n ? round(100 * (t.c / a.at(-1 - n).c - 1)) : null;
  const range = a.slice(-21, -1),
    high = Math.max(...range.map((x) => x.h)),
    low = Math.min(...range.map((x) => x.l));
  const v = mean(range.slice(-5).map((x) => x.v));
  return {
    close: t.c,
    pct: ret(1),
    ret3: ret(3),
    ret5: ret(5),
    ret10: ret(10),
    MA5: ma(5),
    MA10: ma(10),
    MA20: ma(20),
    MA60: ma(60),
    volumeRatio: range.length >= 5 && v > 0 ? round(t.v / v) : null,
    previousPct: a.length > 2 ? round((p.c / a.at(-3).c - 1) * 100) : null,
    priorHigh: range.length === 20 ? high : null,
    range20: range.length === 20 ? round((high / low - 1) * 100) : null,
    drawdown20:
      range.length === 20 ? round((1 - t.c / Math.max(t.h, high)) * 100) : null,
    ATR:
      a.length >= 15
        ? round(
            mean(
              a.slice(-14).map((b, i) => {
                const prev = a[a.length - 15 + i].c;
                return Math.max(b.h, prev) - Math.min(b.l, prev);
              }),
            ),
          )
        : null,
  };
}
export function overview(rows: any[], prev: any) {
  const a = rows.filter((s) => s.active && s.price > 0);
  const count = (fn) => a.filter(fn).length;
  const up = count((s) => s.pct > 0),
    down = count((s) => s.pct < 0),
    limitUp = count((s) => s.limitState === "limitUp"),
    limitDown = count((s) => s.limitState === "limitDown");
  const broken = count(
    (s) => s.limitUp > 0 && s.high >= s.limitUp && s.limitState !== "limitUp",
  );
  const brokenRate =
    limitUp + broken ? round((100 * broken) / (limitUp + broken)) : null;
  const yesterday = a.filter((s) => prev?.limits[s.code]);
  const promotion = yesterday.length
    ? round(
        (100 * yesterday.filter((s) => s.limitState === "limitUp").length) /
          yesterday.length,
      )
    : null;
  const premium = yesterday.length
    ? round(mean(yesterday.map((s) => s.pct)))
    : null;
  const limits = Object.fromEntries(
    a
      .filter((s) => s.limitState === "limitUp")
      .map((s) => [s.code, (prev?.limits[s.code] || 0) + 1]),
  );
  const breadth = round((100 * up) / Math.max(1, a.length));
  const score = Math.round(
    clamp(
      0.5 * breadth +
        (0.3 * 100 * (limitUp + 1)) / (limitUp + limitDown + 2) +
        0.2 * (100 - (brokenRate ?? 50)) +
        (premium ?? 0),
    ),
  );
  const delta = score - (prev?.score ?? score);
  const phase =
    score < 25
      ? "冰点"
      : delta < -15 || score < 40
        ? "退潮"
        : brokenRate >= 45
          ? "分歧"
          : score >= 75
            ? "加速"
            : delta > 8
              ? "修复"
              : score >= 55
                ? "启动"
                : "分歧";
  const changes = a.map((s) => s.pct).sort((a, b) => a - b);
  return {
    up,
    down,
    limitUp,
    limitDown,
    broken,
    brokenRate,
    promotion,
    premium,
    limits,
    breadth,
    score,
    phase,
    delta: prev ? delta : null,
    median: a.length
      ? round(
          (changes[Math.floor(a.length / 2)] +
            changes[Math.floor((a.length - 1) / 2)]) /
            2,
        )
      : null,
    amount: round(a.reduce((sum, s) => sum + s.amount, 0) / 1e8),
    height: Math.max(0, ...Object.values<number>(limits)),
    reasons: [
      "上涨占比 " + breadth + "%",
      "涨停 / 跌停 " + limitUp + " / " + limitDown,
      brokenRate == null ? "无触板记录" : "炸板率 " + brokenRate + "%",
      premium == null
        ? "缺少昨日涨停样本"
        : "昨日涨停平均表现 " + premium + "%",
    ],
  };
}
export const weights = {
  strength: 25,
  capital: 20,
  breadth: 15,
  leader: 15,
  limit: 10,
  continuity: 15,
};
export function rankTheme(b: any, members: any[], prev: any, w = weights) {
  const n = members.length,
    up = members.filter((x) => x.pct > 0).length;
  const breadth = n ? round((up * 100) / n) : null;
  const boards = members.filter((s) => s.limitState === "limitUp");
  const parts = {
    strength: clamp(50 + b.pct * 10),
    capital: clamp(50 + b.inflowRatio * 4),
    breadth,
    leader: b.leader ? clamp(50 + b.leader.pct * 4) : null,
    limit: n ? clamp((boards.length * 500) / n) : null,
    continuity: clamp(50 + b.pctD5 * 3),
  };
  let sum = 0,
    total = 0;
  for (const [k, v] of Object.entries(parts))
    if (v != null) {
      sum += v * w[k];
      total += w[k];
    }
  const score = total ? round(sum / total) : null;
  const change =
    prev?.score != null && score != null ? round(score - prev.score) : null;
  const phase =
    score == null
      ? "待补充"
      : score < 35 || change <= -18
        ? "退潮"
        : score >= 82
          ? "高潮"
          : (breadth != null && breadth < 45 && b.pct > 0) || change <= -8
            ? "分歧"
            : score >= 60 && (change >= 10 || b.pctD5 <= b.pct)
              ? "启动"
              : score >= 60
                ? "发酵"
                : "潜伏";
  return {
    code: b.code,
    name: b.name,
    pct: b.pct,
    flow: b.mainInflow,
    score,
    change,
    phase,
    parts,
    leader: b.leader,
    n,
    total: b.count,
    boards: boards.length,
    breadth,
    amount: b.amount,
  };
}
