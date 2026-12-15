import { round, factors, type Bar } from "./analysis.ts";
import { evaluate } from "./strategy.ts";
export function simulate(
  bars: Bar[],
  strategy,
  opts,
  limit: number,
  context = new Map(),
) {
  const { start, end, capital, days, fee, tax, slip, position, stop } = opts;
  let cash = capital,
    holding: any = null,
    peak = capital,
    maxDD = 0,
    pending = false,
    exit = false,
    blocked = 0,
    missing = 0,
    loss = 0,
    lossMax = 0;
  const trades = [],
    curve = [],
    history = [],
    returns = [];
  let base = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i],
      prev = bars[i - 1];
    if (b.d > end) break;
    const ctx = context.get(b.d) ?? {};
    history.push({
      ...factors(bars.slice(Math.max(0, i - 61), i + 1)),
      ...ctx,
    });
    if (b.d < start || !prev) continue;
    base ||= b.c;
    // Only the previous close can place an order at today's open.
    const upper = round(prev.c * (1 + limit)),
      lower = round(prev.c * (1 - limit));
    if (holding && (exit || i - holding.index >= days)) {
      if (b.v > 0 && b.o > lower) {
        const price = Math.max(lower, b.o * (1 - slip)),
          value = price * holding.qty;
        const net = value - Math.max(5, value * fee) - value * tax;
        const pnl = round(net - holding.cost);
        cash += net;
        trades.push({
          ...holding,
          sell: b.d,
          sellPrice: round(price),
          pnl,
          duration: i - holding.index,
        });
        loss = pnl < 0 ? loss + 1 : 0;
        lossMax = Math.max(lossMax, loss);
        holding = null;
        exit = false;
      } else blocked++;
    } else if (!holding && pending) {
      if (b.v > 0 && b.o > 0 && b.o < upper) {
        const price = Math.min(upper, b.o * (1 + slip));
        const qty =
          Math.floor((cash * position - 5) / (price * (1 + fee) * 100)) * 100;
        if (qty > 0) {
          const value = price * qty,
            cost = value + Math.max(5, value * fee);
          cash -= cost;
          holding = {
            buy: b.d,
            buyPrice: round(price),
            qty,
            cost,
            index: i,
            signal: prev.d,
          };
        } else blocked++;
      } else blocked++;
    }
    const equity = cash + (holding?.qty || 0) * b.c;
    peak = Math.max(peak, equity);
    const dd = 100 * (1 - equity / peak);
    maxDD = Math.max(dd, maxDD);
    returns.push(equity / (curve.at(-1)?.equity ?? capital) - 1);
    curve.push({
      date: b.d,
      equity: round(equity),
      drawdown: round(dd),
      benchmark: round((capital * b.c) / base),
    });
    const result = evaluate(strategy.conditions, history);
    pending = result.matched;
    if (result.reasons.some((x) => x.actual == null)) missing++;
    if (holding && b.c <= holding.buyPrice * (1 - stop)) exit = true;
  }
  if (curve.length < 2) throw new Error("可用区间不足两个交易日");
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length,
    ratio = curve.at(-1).equity / capital;
  const wins = trades.filter((t) => t.pnl > 0),
    losses = trades.filter((t) => t.pnl < 0);
  const mu = avg(returns),
    sd = Math.sqrt(avg(returns.map((r) => (r - mu) ** 2)));
  return {
    strategy,
    opts,
    curve,
    trades,
    holding,
    blocked,
    missing,
    metrics: {
      total: round((ratio - 1) * 100),
      annual: round((ratio ** (250 / curve.length) - 1) * 100),
      maxDD: round(maxDD),
      win: trades.length ? round((100 * wins.length) / trades.length) : null,
      count: trades.length,
      days: trades.length ? round(avg(trades.map((t) => t.duration))) : null,
      profitLoss:
        wins.length && losses.length
          ? round(-avg(wins.map((t) => t.pnl)) / avg(losses.map((t) => t.pnl)))
          : null,
      sharpe: sd ? round((Math.sqrt(250) * mu) / sd) : null,
      lossMax,
      benchmark: round((curve.at(-1).benchmark / capital - 1) * 100),
    },
  };
}
