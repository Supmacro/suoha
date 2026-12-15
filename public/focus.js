const safe = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const signed = (v) =>
  v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%";
const style = `
:host{display:block;min-width:0;font:14px/1.45 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;color:var(--ink,#192e2c);--accent:var(--up-deep,#176d62);--linecolor:var(--line,#dfe7e4);--paper:var(--surface-2,#f5f9f8);--quiet:var(--muted,#61766f)}
*{box-sizing:border-box}button{font:inherit;padding:0;border:0;background:none;color:inherit;cursor:pointer;text-align:left}button:hover{color:var(--accent);text-decoration:underline}button:focus-visible{outline:2px solid var(--accent)}
header,.title,.ticker,.tabs,.info,.foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}header{margin-bottom:12px}h2{font-size:17px;margin:0;letter-spacing:.04em}small,.note{font-size:12px;color:var(--quiet)}.tabs{margin-left:auto;gap:2px;border-radius:8px;background:var(--paper);padding:3px}.tabs button{font-size:12px;padding:5px 11px;border-radius:6px}.tabs .active{color:white;background:var(--ink,#155f54)}.deck{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
article{border:1px solid var(--linecolor);border-radius:11px;overflow:hidden;min-width:0}.title{padding:10px 12px 5px;font-size:15px;font-weight:700;background:var(--paper);gap:7px}.title i{font:600 12px monospace;color:var(--accent)}.title .phase{margin-left:auto;font-weight:500;font-size:12px;color:var(--accent)}.info{padding:2px 12px 9px;background:var(--paper);gap:5px 12px;color:var(--quiet);font-size:12px}.info b{color:var(--ink,#192e2c)}
.stock{width:100%;display:grid;grid-template-columns:minmax(62px,1fr) 65px 63px 42px;align-items:center;padding:7px 12px;text-align:right;gap:5px;font-size:13px}.stock b{text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.stock.names{font-size:11px;color:var(--quiet);padding-bottom:2px}.stock.names b{font-weight:400}.stock:hover{background:var(--paper)}.pos{color:var(--up,#c94437)}.neg{color:var(--down,#00856a)}.score{font-weight:650}.foot{padding:8px 12px;border-top:1px solid var(--linecolor);justify-content:space-between;font-size:11px;color:var(--quiet)}.ticker{border-top:1px solid var(--linecolor);padding-top:9px;margin-top:10px;font-size:13px}.ticker strong{color:var(--accent)}.note{margin-top:10px;line-height:1.7}.note summary{cursor:pointer}.empty{padding:18px 0;color:var(--quiet)}.alert{border-bottom:1px solid var(--linecolor);padding:10px 0;display:flex;align-items:center;flex-wrap:wrap;gap:10px}.alert b{color:var(--accent)}.alert button{font-weight:600}.alert span{font-size:12px;color:var(--quiet)}
@media(max-width:1040px){.deck{display:flex;overflow-x:auto;scroll-snap-type:x mandatory}.deck article{flex:0 0 max(48%,305px);scroll-snap-align:start}}
@media(max-width:620px){.tabs{margin:0}.deck article{flex-basis:94%}.stock{grid-template-columns:minmax(60px,1fr) 56px 50px 34px;padding:7px 9px;font-size:12px}.info{gap:4px 8px}.title{font-size:14px}header{gap:7px}.status{width:100%;order:3}.foot{font-size:10px}.tabs button{padding:5px 8px}h2{font-size:15px}}
`;
class MainlineRadar extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = "<style>" + style + "</style><div></div>";
    this.box = this.shadowRoot.querySelector("div");
    this.tab = "top";
    this.shadowRoot.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.tab) {
        this.tab = b.dataset.tab;
        this.draw();
        return;
      }
      const { theme, stock } = b.dataset;
      if (theme || stock)
        this.dispatchEvent(
          new CustomEvent("select", { detail: { theme, stock } }),
        );
    });
    this.draw();
  }
  set data(x) {
    this.snapshot = x;
    this.draw();
  }
  draw() {
    const x = this.snapshot;
    if (!x) {
      this.box.innerHTML =
        "<h2>主线雷达</h2><small>正在同步题材和成分股…</small>";
      return;
    }
    const scroll = this.box.querySelector(".deck")?.scrollLeft || 0;
    const more = this.box.querySelector("details")?.open;
    const focused = this.shadowRoot.activeElement?.dataset;
    const status = x.stale
      ? "行情中断"
      : !x.live
        ? "静态快照"
        : x.ready
          ? "盘中监测"
          : "积累样本";
    const cards = x.top
      .map(
        (t, i) => `
    <article>
      <div class="title"><i>0${i + 1}</i><button data-theme="${safe(t.code)}">${safe(t.name)} ↗</button>
      <span class="${t.pct >= 0 ? "pos" : "neg"}">${signed(t.pct)}</span><span class="phase">${t.provisional ? "成分待更新" : safe(t.phase)}</span></div>
      <div class="info"><span>爆发力 <b>${t.burst}</b></span><span>持续性 <b>${t.trend ? t.trend.score : "待积累"}</b></span><span>上涨占比 <b>${t.width}%</b></span></div>
      <div class="stock names"><b>龙头候选</b><span>涨跌幅</span><span>随后异动</span><span>评分</span></div>
      ${t.picks.map((p) => `<button class="stock" data-stock="${safe(p.code)}" title="相对其余成分股 ${signed(p.relative)} · 距日高回撤 ${signed(p.pullback)} · 观察高度 ${p.height} 板"><b>${safe(p.name)}</b><span class="${p.pct >= 0 ? "pos" : "neg"}">${signed(p.pct)}</span><span>${x.live && p.start != null ? p.follow + " 只" : "—"}</span><span class="score">${p.score}</span></button>`).join("")}
      <div class="foot"><span>有效样本 ${t.n} / ${t.total ?? "—"}</span><span>${x.live ? "30秒超额 " + signed(t.move) : t.trend ? "近 " + t.trend.days + " 次收盘走强 " + t.trend.strong + " 次" : "至少需要两次历史收盘"}</span></div>
    </article>`,
      )
      .join("");
    const alerts = x.alerts.map(
      (a) =>
        `<div class="alert"><small>${safe(a.time)}</small><b>${safe(a.level)} · ${safe(a.type)}</b><button data-theme="${safe(a.code)}">${safe(a.name)}</button><button data-stock="${safe(a.stockCode)}">${safe(a.stock)}</button><span>${a.seconds} 秒内 ${a.count} / ${a.n} 只拉升 · 随后异动 ${a.follow} 只 · 样本均涨幅 ${signed(a.pct)}</span></div>`,
    );
    this.box.innerHTML = `<header><h2>主线雷达</h2><small class="status">${status} · ${safe(x.day)} ${safe(x.time)} · 已分析 ${x.covered} / ${x.total} 个题材${x.pending ? " · 待更新 " + x.pending : ""}</small>
    <div class="tabs"><button data-tab="top" class="${this.tab === "top" ? "active" : ""}">主线候选</button><button data-tab="events" class="${this.tab === "events" ? "active" : ""}">关键异动 ${x.alerts.length}</button></div></header>
    ${this.tab === "top" ? `<div class="deck">${cards || '<div class="empty">正在建立成分股索引，暂未找到足够样本。</div>'}</div>${alerts.length ? '<div class="ticker"><strong>最新</strong>' + alerts[0] + "</div>" : ""}` : alerts.join("") || '<div class="empty">当日暂无关键异动。仅在连续交易时段根据实时快照触发。</div>'}
    <details class="note" ${more ? "open" : ""}><summary>如何看排名与联动</summary>按样本涨幅、上涨占比、短时超额表现和历史强度综合排序，高度重合的题材合并展示。待更新成分只用于观察，不触发关键异动。持续性取最近五次历史收盘评分及走强占比，至少需要两次。龙头候选参考相对涨幅、回撤、成交额、观察连板与启动先后。随后异动仅统计最近 60 秒内更晚启动的同题材股票，同一轮不互算。排序不证明因果关系，分数不是收益概率。点击题材或股票查看详情。</details>`;
    const deck = this.box.querySelector(".deck");
    if (deck) deck.scrollLeft = scroll;
    if (focused)
      Array.from(this.box.querySelectorAll("button"))
        .find((b) =>
          ["tab", "stock", "theme"].some(
            (k) => focused[k] && b.dataset[k] === focused[k],
          ),
        )
        ?.focus({ preventScroll: true });
  }
}
customElements.define("mainline-radar", MainlineRadar);
