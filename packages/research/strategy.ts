export const fields =
  "close pct previousPct ret3 ret5 ret10 volumeRatio MA5 MA10 MA20 MA60 ATR drawdown20 priorHigh range20 themeScore breadth sentiment streak promotion turnover mainInflow leader".split(
    " ",
  );
const rule = (field, operator, value) => ({ field, operator, value });
const theme = rule("themeScore", ">=", 65),
  trend = rule("MA5", ">", "MA20"),
  rise = rule("pct", ">", 0),
  volume = rule("volumeRatio", ">=", 1.3),
  high = rule("close", ">", "priorHigh");
export const templates = [
  ["首板启动", 1, theme, rule("streak", "=", 1), rule("sentiment", ">=", 45)],
  ["连板接力", 2, rule("streak", ">=", 2), rule("promotion", ">=", 15)],
  ["龙头突破", 5, rule("leader", "=", 1), high, volume],
  ["题材启动", 3, theme, rule("breadth", ">=", 70), rise],
  ["趋势突破", 5, trend, volume, high],
  [
    "强势股回调",
    5,
    trend,
    rule("previousPct", "<", 0),
    rule("volumeRatio", "<", 1),
    rule("close", ">", "MA20"),
    rise,
  ],
  [
    "中短期趋势跟踪",
    20,
    trend,
    rule("MA20", ">", "MA60"),
    rule("ret10", ">", 0),
  ],
  ["平台突破", 10, rule("range20", "<=", 15), high, volume],
].map(([name, days, ...children], i) => ({
  id: "s" + (i + 1),
  name,
  days,
  enabled: true,
  version: 1,
  conditions: { type: "AND", children },
}));
const ops = {
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "=": (a, b) => a === b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  between: (a, b) => a >= b[0] && a <= b[1],
  crossUp: (a, b, x, y) => x <= y && a > b,
  crossDown: (a, b, x, y) => x >= y && a < b,
};
export function validate(c, depth = 0, budget = { n: 64 }) {
  if (!c || depth > 6 || --budget.n < 0) return false;
  if (c.type)
    return (
      ["AND", "OR"].includes(c.type) &&
      Array.isArray(c.children) &&
      c.children.length &&
      c.children.every((x) => validate(x, depth + 1, budget))
    );
  return (
    fields.includes(c.field) &&
    Object.hasOwn(ops, c.operator) &&
    Number.isInteger(c.offset ?? 0) &&
    (c.offset ?? 0) >= 0 &&
    (c.offset ?? 0) <= 60 &&
    (c.operator === "between"
      ? Array.isArray(c.value) &&
        c.value.length === 2 &&
        c.value.every(Number.isFinite) &&
        c.value[0] <= c.value[1]
      : Number.isFinite(c.value) || fields.includes(c.value))
  );
}
export function evaluate(c, history: any[]) {
  const reasons = [];
  function visit(x) {
    if (x.type) {
      const matches = x.children.map(visit);
      return x.type === "AND" ? matches.every(Boolean) : matches.some(Boolean);
    }
    const i = history.length - 1 - (x.offset || 0),
      a = history[i],
      p = history[i - 1];
    const right = (r) => (typeof x.value === "string" ? r?.[x.value] : x.value);
    const missing =
      a?.[x.field] == null ||
      right(a) == null ||
      (x.operator.startsWith("cross") &&
        (p?.[x.field] == null || right(p) == null));
    const pass =
      !missing && ops[x.operator](a[x.field], right(a), p?.[x.field], right(p));
    reasons.push({
      pass,
      condition: [
        x.offset ? "前" + x.offset + "日" : "",
        x.field,
        x.operator,
        x.value,
      ]
        .join(" ")
        .trim(),
      actual: missing ? null : a[x.field],
      target: right(a) ?? null,
    });
    return pass;
  }
  return { matched: visit(c), reasons };
}
