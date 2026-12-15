import { round } from "./analysis.ts";

const clamp = (n: number) => Math.min(100, Math.max(0, n));
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const byScore = (a, b) =>
  b.score - a.score || b.pct - a.pct || a.code.localeCompare(b.code);
type Frame = { at: number; prices: Map<string, number> };
type Track = {
  phase: string;
  peak: number;
  low: number;
  leader: string;
  challenger: string;
  votes: number;
  started: number;
  peakAt: number;
  confirmed: boolean;
};
type Input = {
  pending?: Set<string>;
  day: string;
  at: number;
  time: string;
  live: boolean;
  stocks: any[];
  themes: any[];
  members: Map<string, any[]>;
  limits: Record<string, number>;
  history?: Map<string, number>[];
  saved?: any[];
};
export function persistence(code: string, history: Map<string, number>[]) {
  const values = history
    .slice(0, 5)
    .map((h) => h.get(code))
    .filter(Number.isFinite);
  if (values.length < 2) return null;
  const strong = values.filter((x) => x >= 65).length;
  return {
    days: values.length,
    strong,
    score: Math.round(mean(values) * 0.55 + (45 * strong) / values.length),
  };
}

// Pick distinct themes before returning the top three. Overlap is measured
// against the smaller sample, so nested aliases do not crowd out other sectors.
function distinct(list) {
  const picked = [];
  for (const t of list) {
    if (
      picked.some((p) => {
        if (t.picks[0].code === p.picks[0].code) return true;
        const small = t.codes.size < p.codes.size ? t : p;
        const large = small === t ? p : t;
        let common = 0;
        for (const code of small.codes) if (large.codes.has(code)) common++;
        return common >= small.codes.size * 0.7;
      })
    )
      continue;
    picked.push(t);
    if (picked.length === 3) break;
  }
  return picked;
}

export class ThemeRadar {
  day = "";
  frames: Frame[] = [];
  tracks = new Map<string, Track>();
  starts = new Map<string, number>();
  cooldown = new Map<string, number>();
  alerts: any[] = [];
  last = 0;
  scan(input: Input) {
    const {
      day,
      at,
      time,
      live,
      stocks,
      themes,
      members,
      limits,
      history = [],
      saved = [],
    } = input;
    if (day !== this.day) {
      this.day = day;
      this.last = 0;
      this.alerts = saved.slice(0, 50);
      this.cooldown.clear();
      for (const a of this.alerts)
        this.cooldown.set(
          a.code + ":" + a.type,
          Math.max(a.at, this.cooldown.get(a.code + ":" + a.type) || 0),
        );
    }
    if (!live || !this.last || at - this.last > 20000) {
      this.frames = [];
      this.starts.clear();
      this.tracks.clear();
    }
    const fresh = live && at > this.last;
    const frame = (secs: number) =>
      this.frames.findLast(
        (f) => f.at <= at - secs * 1000 && f.at >= at - secs * 1000 - 10000,
      );
    const quick = frame(15),
      base = frame(30),
      long = frame(180);
    const active = stocks.filter(
      (s) => s.active && !s._staleSina && s.price > 0 && Number.isFinite(s.pct),
    );
    const prices = new Map<string, number>(
      active.map((s) => [s.code, s.price]),
    );
    function returns(f: Frame) {
      const changes = new Map<string, number>();
      if (!f) return changes;
      for (const [code, p] of prices) {
        const old = f.prices.get(code);
        if (old) changes.set(code, 100 * (p / old - 1));
      }
      const market = mean([...changes.values()]);
      for (const [code, v] of changes) changes.set(code, v - market);
      return changes;
    }
    const r15 = returns(quick),
      r30 = returns(base),
      r180 = returns(long);
    if (fresh) {
      for (const [code, t] of this.starts)
        if (at - t > 60000) this.starts.delete(code);
      for (const s of active)
        if (
          !this.starts.has(s.code) &&
          ((r15.get(s.code) ?? 0) >= 0.65 || (r30.get(s.code) ?? 0) >= 0.9)
        )
          this.starts.set(s.code, at);
      this.frames = this.frames.filter((f) => at - f.at <= 190000);
      this.frames.push({ at, prices });
      this.last = at;
    } else if (!live) this.last = 0;
    const ranked = [],
      events = [];
    for (const theme of themes) {
      const a = (members.get(theme.code) || []).filter(
        (s) => prices.has(s.code) && !s.isST && !s.isNew,
      );
      if (a.length < 3) continue;
      const n = a.length;
      const pct = mean(a.map((s) => s.pct)),
        width = a.filter((s) => s.pct > 0).length / n;
      const valid = a.filter((s) => r30.has(s.code));
      const move =
        valid.length >= n * 0.8
          ? mean(valid.map((s) => r30.get(s.code)))
          : null;
      const rising = a.filter((s) => (r30.get(s.code) ?? 0) >= 0.6);
      const early = a.filter((s) => (r15.get(s.code) ?? 0) >= 0.65);
      const group = early.length > rising.length ? early : rising;
      const seconds = group === early ? 15 : 30;
      const threshold = Math.max(3, Math.ceil(n * 0.06));
      const wave =
        group.length >= threshold &&
        a.filter((s) => (seconds === 15 ? r15 : r30).has(s.code)).length >=
          n * 0.8 &&
        mean(a.map((s) => (seconds === 15 ? r15 : r30).get(s.code) ?? 0)) >=
          0.12;
      const starts = a
        .map((s) => this.starts.get(s.code))
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const followers = new Map<number, number>();
      starts.forEach((t, i) => followers.set(t, starts.length - i - 1));
      const trend = persistence(theme.code, history);
      const picks = a
        .map((s) => {
          const start = this.starts.get(s.code);
          // Simultaneous moves are not evidence of leadership.
          const follow = start != null ? (followers.get(start) ?? 0) : 0;
          const lead = follow
            ? Math.min(25, follow * 5 + (start === starts[0] ? 5 : 0))
            : 0;
          const relative = ((s.pct - pct) * n) / (n - 1);
          const pullback =
            s.high > 0 ? Math.max(0, 100 * (1 - s.price / s.high)) : null;
          const score = Math.round(
            clamp(
              18 +
                Math.max(-12, Math.min(24, relative * 3)) +
                Math.min(12, Math.log10(1 + (s.amount ?? 0) / 1e7) * 6) +
                Math.min(12, (limits[s.code] || 0) * 6) +
                Math.max(0, 9 - (pullback ?? 3) * 3) +
                lead +
                Math.max(
                  -8,
                  Math.min(10, (r180.get(s.code) ?? r30.get(s.code) ?? 0) * 4),
                ),
            ),
          );
          return {
            code: s.code,
            name: s.name,
            pct: round(s.pct),
            score,
            follow,
            start: start ?? null,
            relative: round(relative),
            pullback: pullback === null ? null : round(pullback),
            height: limits[s.code] || 0,
          };
        })
        .sort(byScore)
        .slice(0, 3);
      const winner = picks[0];
      let track = this.tracks.get(theme.code);
      if (!track) {
        track = {
          phase: "观察",
          peak: pct,
          low: pct,
          leader: winner.code,
          challenger: "",
          votes: 0,
          started: 0,
          peakAt: at,
          confirmed: false,
        };
        this.tracks.set(theme.code, track);
      }
      const alert = (type: string, level: string) => {
        const key = theme.code + ":" + type;
        if (at - (this.cooldown.get(key) ?? -Infinity) < 180000) return;
        events.push({
          type,
          level,
          at,
          time,
          code: theme.code,
          name: theme.name,
          stock: winner.name,
          stockCode: winner.code,
          seconds,
          count: group.length,
          n,
          follow: winner.follow,
          move: move === null ? null : round(move),
          pct: round(pct),
          score: winner.score,
        });
      };
      if (fresh && quick && !input.pending?.has(theme.code)) {
        if (track.phase === "观察" && wave) {
          track.phase = "启动";
          track.leader = winner.code;
          track.started = at;
          track.peak = pct;
          track.peakAt = at;
          alert("集体启动", "A");
        } else if (track.started) {
          if (pct > track.peak) {
            track.peak = pct;
            track.peakAt = at;
          }
          if (
            track.phase !== "分歧" &&
            track.peak - pct >= 0.8 &&
            move !== null &&
            move < -0.2
          ) {
            track.phase = "分歧";
            track.low = pct;
            alert("强度回落", "风险");
          } else if (track.phase === "分歧") {
            track.low = Math.min(track.low, pct);
            if (
              wave &&
              pct - track.low >= 0.55 &&
              width >= 0.5 &&
              move !== null &&
              move > 0.15
            ) {
              track.phase = "回流";
              track.peak = pct;
              track.peakAt = at;
              alert("分歧回流", "S");
            }
          } else if (
            track.phase === "启动" &&
            at - track.started >= 60000 &&
            width >= 0.6 &&
            pct > 0 &&
            track.peak - pct < 0.4
          ) {
            track.phase = "扩散";
            alert("联动延续", "A");
          }
          if (at - track.peakAt > 600000 && !wave) {
            track.phase = "观察";
            track.started = 0;
            track.confirmed = false;
            track.votes = 0;
          }
        }
        if (track.started && track.phase !== "分歧") {
          if (
            winner.code !== track.leader &&
            winner.score - picks[1].score >= 6 &&
            winner.follow >= 2
          ) {
            track.votes =
              track.challenger === winner.code ? track.votes + 1 : 1;
            track.challenger = winner.code;
            if (track.votes >= 3) {
              track.leader = winner.code;
              track.confirmed = true;
              track.votes = 0;
              alert("疑似换位", "S");
            }
          } else track.votes = 0;
          if (
            !track.confirmed &&
            winner.code === track.leader &&
            winner.follow >= 2 &&
            winner.relative > 0 &&
            at - track.started >= 6000
          ) {
            track.confirmed = true;
            alert("领涨联动", "S");
          }
        }
      }
      const burst = Math.round(
        clamp(
          50 +
            10 * pct +
            24 * (width - 0.5) +
            Math.min(15, (group.length / n) * 70) +
            Math.max(-20, Math.min(20, (move ?? 0) * 15)),
        ),
      );
      const score = round(
        clamp(
          0.45 * burst +
            0.3 * theme.score +
            0.25 * (trend?.score ?? 50) +
            (track.phase === "分歧" ? -14 : track.phase === "回流" ? 7 : 0),
        ),
      );
      ranked.push({
        code: theme.code,
        name: theme.name,
        pct: round(pct),
        n,
        total: theme.total,
        width: Math.round(width * 100),
        score,
        burst,
        trend,
        move: move == null ? null : round(move),
        phase: live ? track.phase : "快照",
        picks,
        codes: new Set(a.map((s) => s.code)),
      });
    }
    ranked.sort(byScore);
    const top = distinct(ranked).map(({ codes, ...t }) => t);
    const priority = { S: 3, 风险: 2, A: 1 };
    const incoming = [];
    for (const e of events.sort(
      (a, b) => priority[b.level] - priority[a.level] || b.count - a.count,
    )) {
      if (
        incoming.some((x) => x.stockCode === e.stockCode && x.type === e.type)
      )
        continue;
      this.cooldown.set(e.code + ":" + e.type, at);
      incoming.push(e);
    }
    this.alerts = [...incoming, ...this.alerts].slice(0, 50);
    return {
      day,
      time,
      live,
      ready: !!base,
      covered: ranked.length,
      total: themes.length,
      top,
      alerts: this.alerts.slice(0, 10),
      incoming,
    };
  }
}
