<script setup>
import {
  defineAsyncComponent,
  ref,
  computed,
  onMounted,
  onUnmounted,
  watch,
} from "vue";
import { api, useMarket, connectMobile } from "./main.ts";
const Plot = defineAsyncComponent(() => import("./Plot.vue"));
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
const native = Capacitor.isNativePlatform();
const importPushEnabled = import.meta.env.VITE_MOBILE_PUSH === "1";
const connecting = ref(false),
  settings = ref(native),
  address = ref(localStorage.getItem("suohaAddress") || ""),
  password = ref(""),
  connectionError = ref("");
async function connect() {
  if (connecting.value) return;
  connecting.value = true;
  connectionError.value = "";
  try {
    await connectMobile(address.value, password.value);
    password.value = "";
    db.$reset();
    stock.value =
      review.value =
      report.value =
      draft.value =
      selected.value =
      answer.value =
        null;
    form.value.end = "";
    page.value = 0;
    settings.value = false;
    await db.refresh();
    clearInterval(timer);
    timer = setInterval(() => {
      if (!document.hidden && !settings.value) db.refresh();
    }, 15000);
  } catch (e) {
    connectionError.value = e.message || "请检查网络和服务器地址";
  } finally {
    connecting.value = false;
  }
}
const device = ref(localStorage.getItem("suohaDevice"));
async function push() {
  if (device.value) {
    await api("devices/" + device.value, {}, "DELETE");
    localStorage.removeItem("suohaDevice");
    device.value = null;
    return;
  }
  if ((await PushNotifications.requestPermissions()).receive !== "granted")
    throw Error("通知权限未开放");
  await PushNotifications.removeAllListeners();
  await PushNotifications.addListener(
    "registrationError",
    () => (error.value = "注册通知失败"),
  );
  await PushNotifications.addListener("pushNotificationActionPerformed", () =>
    go(4),
  );
  await PushNotifications.addListener("registration", async (token) => {
    try {
      const d = await api("devices/register", {
        platform: Capacitor.getPlatform(),
        token: token.value,
      });
      device.value = d.id;
      localStorage.setItem("suohaDevice", d.id);
    } catch (e) {
      error.value = e.message;
    }
  });
  await PushNotifications.register();
}
const db = useMarket(),
  m = computed(() => db.m);
const tabs = [
  "市场总览",
  "题材雷达",
  "龙头梯队",
  "个股因子",
  "策略实验室",
  "回测中心",
  "每日复盘",
];
const page = ref(0),
  busy = ref(false),
  error = ref(""),
  msg = ref(""),
  search = ref(""),
  phase = ref("强度"),
  selected = ref(null),
  members = ref([]),
  hist = ref([]),
  weights = ref({}),
  code = ref("sh600519"),
  stock = ref(),
  draft = ref(),
  rules = ref(""),
  versions = ref([]),
  result = ref(),
  review = ref(),
  answer = ref(),
  q = ref("今日最强题材有哪些？"),
  report = ref(),
  form = ref({
    id: "s5",
    start: "",
    end: "",
    capital: 100000,
    days: 5,
    position: 0.5,
    stop: 0.08,
    slip: 0.001,
    fee: 0.0003,
    tax: 0.0005,
  });
const names = {
  strength: "涨幅",
  capital: "资金",
  breadth: "宽度",
  limit: "涨停",
  continuity: "持续性",
  leader: "龙头",
};
const labels = {
  total: "总收益 %",
  annual: "年化 %",
  maxDD: "最大回撤 %",
  win: "胜率 %",
  count: "已平仓",
  days: "平均持有",
  profitLoss: "盈亏比",
  sharpe: "夏普比率",
  lossMax: "最长连亏",
  benchmark: "持有收益 %",
};
const factorNames = {
  close: "最新价",
  pct: "当日涨跌幅",
  ret3: "3日涨跌幅",
  ret5: "5日涨跌幅",
  ret10: "10日涨跌幅",
  MA5: "5日均线",
  MA10: "10日均线",
  MA20: "20日均线",
  MA60: "60日均线",
  volumeRatio: "量比",
  previousPct: "昨日涨跌幅",
  priorHigh: "前20日最高价",
  range20: "前20日高低价差幅度",
  drawdown20: "较20日高点回撤",
  ATR: "14日平均真实波幅",
  sentiment: "市场情绪评分",
  promotion: "涨停晋级率",
  streak: "连续涨停天数",
  leader: "是否为题材领涨股",
  turnover: "换手率",
  mainInflow: "主力净流入",
  themeScore: "题材强度评分",
  breadth: "题材上涨占比",
  theme: "关联题材",
};
const conditionNames = {
  ...factorNames,
  crossUp: "上穿",
  crossDown: "下穿",
  between: "介于",
};
const conditionText = (text) =>
  text.replace(/[a-zA-Z]+\d*/g, (key) => conditionNames[key] ?? key);
function factorValue(key, value) {
  if (value == null) return "—";
  if (key === "leader") return value ? "是" : "否";
  if (key === "theme")
    return db.themes.find((t) => t.code === value)?.name ?? value;
  if (
    [
      "pct",
      "previousPct",
      "ret3",
      "ret5",
      "ret10",
      "range20",
      "drawdown20",
      "promotion",
      "turnover",
      "breadth",
    ].includes(key)
  )
    return fmt(value) + "%";
  if (key === "mainInflow") return fmt(value) + " 万元";
  if (key === "streak") return value + " 天";
  if (key === "volumeRatio") return fmt(value) + " 倍";
  if (
    ["close", "MA5", "MA10", "MA20", "MA60", "priorHigh", "ATR"].includes(key)
  )
    return fmt(value) + " 元";
  return fmt(value);
}
const fmt = (x) =>
  x == null ? "—" : typeof x === "number" ? +x.toFixed(2) : x;
const pct = (x) => (x == null ? "—" : (x > 0 ? "+" : "") + fmt(x) + "%");
const tone = (x) => (x > 0 ? "red" : x < 0 ? "green" : "");
const stats = computed(() =>
  Object.entries(
    (review.value?.signals || []).reduce((a, s) => {
      const k = s.name + " v" + s.version;
      a[k] = (a[k] || 0) + 1;
      return a;
    }, {}),
  ),
);
const radar = computed(() => {
  let a = db.themes.filter(
    (t) => t.name.includes(search.value) || t.code.includes(search.value),
  );
  if (phase.value === "资金") a.sort((a, b) => b.flow - a.flow);
  else if (phase.value === "走强")
    a = a.filter((x) => x.change > 0).sort((a, b) => b.change - a.change);
  else if (phase.value !== "强度") a = a.filter((t) => t.phase === phase.value);
  return page.value === 0 ? db.themes.slice(0, 8) : a;
});
const list = computed(() =>
  db.stocks
    .filter(
      (x) =>
        x[0].includes(code.value.toLowerCase()) || x[1].includes(code.value),
    )
    .slice(0, 10),
);
async function run(fn) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  msg.value = "";
  try {
    await fn();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
function go(i) {
  page.value = i;
  error.value = "";
  msg.value = "";
  window.scrollTo(0, 0);
  if (i === 4 && !draft.value) edit(db.strategies[0]);
  if (i === 6 && !review.value) loadReview(m.value.day);
}
function detail(t) {
  if (busy.value) return;
  go(1);
  selected.value = t;
  hist.value = [];
  members.value = [];
  run(async () => {
    members.value = await api("themes/" + t.code + "/stocks");
    await db.refresh();
    selected.value = db.themes.find((x) => x.code === t.code) || t;
    hist.value = await api("themes/" + t.code + "/history");
  });
}
function inspect(c) {
  if (busy.value) return;
  go(3);
  code.value = c;
  stock.value = null;
  run(async () => {
    stock.value = await api("stocks/" + c + "/factors");
  });
}
async function edit(s) {
  if (!s) return;
  draft.value = { ...s };
  rules.value = JSON.stringify(s.conditions, null, 2);
  versions.value = await api("strategies/" + s.id + "/versions");
}
function save(copy) {
  run(async () => {
    const d = draft.value;
    const s = await api(
      "strategies" + (copy ? "" : "/" + d.id),
      { ...d, conditions: JSON.parse(rules.value) },
      copy ? "POST" : "PUT",
    );
    await db.refresh();
    await edit(s);
    msg.value = "已保存 v" + s.version;
  });
}
function loadReview(day) {
  run(async () => {
    review.value = await api("reviews/" + day);
    answer.value = null;
  });
}
function test() {
  run(async () => {
    report.value = await api("backtests", { ...form.value, code: code.value });
    await db.refresh();
  });
}
let timer, stream, soon;
onMounted(async () => {
  if (native) return;
  await db.refresh();
  timer = setInterval(() => db.refresh(), 15000);
  stream = new EventSource("/api/stream");
  stream.onmessage = (e) => {
    const x = JSON.parse(e.data);
    if (
      [
        "init",
        "themes",
        "strategy.signal",
        "strategy.status",
        "market",
      ].includes(x.type) &&
      !soon
    )
      soon = setTimeout(() => {
        soon = null;
        db.refresh();
      }, 900);
  };
});
watch(m, (x) => {
  if (!form.value.end) {
    form.value.end = x.day;
    form.value.start = Number(x.day.slice(0, 4)) - 1 + x.day.slice(4);
    weights.value = { ...x.weights };
  }
});
onUnmounted(() => {
  clearTimeout(soon);
  clearInterval(timer);
  stream?.close();
});
</script>
<template>
  <header>
    <div class="wrap row">
      <b class="logo"><i>↗</i> SUOHA</b><span class="sub">短线研究工作台</span
      ><button v-if="native" @click="settings = true">连接设置</button
      ><a v-else href="/">返回异动雷达 ↗</a>
    </div>
  </header>
  <main v-if="settings" class="wrap" style="max-width: 470px; margin-top: 8vh">
    <article>
      <h1>连接研究工作台</h1>
      <p>输入 SUOHA 服务器地址。手机与电脑需能访问同一服务。</p>
      <form @submit.prevent="connect">
        <label
          >服务器地址<input
            style="width: 100%; margin: 6px 0 16px"
            type="url"
            required
            v-model.trim="address"
            placeholder="https://你的服务器"
            autocapitalize="off"
        /></label>
        <label
          >服务密码<input
            style="width: 100%; margin: 6px 0 16px"
            type="password"
            v-model="password"
            autocomplete="off"
            placeholder="未设置可留空"
        /></label>
        <div class="row">
          <button class="primary" :disabled="connecting">
            {{ connecting ? "正在连接…" : "连接并进入" }}</button
          ><button type="button" v-if="m" @click="settings = false">
            返回
          </button>
        </div>
        <p v-if="connectionError" class="alert">{{ connectionError }}</p>
        <p>只保存服务器地址，密码仅在本次运行期间使用。</p>
      </form>
    </article>
  </main>
  <template v-else>
    <nav>
      <div class="wrap row">
        <button
          v-for="(tab, i) in tabs"
          :class="{ on: page === i }"
          @click="go(i)"
        >
          {{ tab }}
        </button>
      </div>
    </nav>
    <main class="wrap">
      <div class="row heading">
        <h1>{{ tabs[page] }}</h1>
        <span v-if="m" class="muted"
          >● {{ m.day }} {{ m.time }} ·
          {{ m.closed ? "收盘快照" : "盘中快照" }}</span
        >
      </div>
      <p v-if="error || db.error" class="alert">
        {{ error || db.error }} <button @click="db.refresh()">刷新</button>
      </p>
      <p v-if="msg">{{ msg }}</p>
      <div v-if="busy" class="loading">正在加载…</div>
      <template v-if="m">
        <template v-if="page === 0">
          <div class="indices">
            <div v-for="x in m.indices.slice(0, 4)">
              {{ x.name }} <b>{{ x.price }}</b>
              <strong :class="tone(x.pct)">{{ pct(x.pct) }}</strong>
            </div>
          </div>
          <section class="summary">
            <div class="hero">
              <small>市场情绪 · {{ m.phase }}期</small>
              <div class="score">{{ m.score }}<span> / 100</span></div>
              <div class="meter">
                <div :style="{ width: m.score + '%' }"></div>
              </div>
              <small>{{ m.reasons.join(" · ") }}</small>
            </div>
            <div class="metrics">
              <div
                v-for="(v, k) in {
                  '成交额 / 亿': m.amount,
                  涨跌中位数: pct(m.median),
                  '上涨 / 下跌': m.up + ' / ' + m.down,
                  '涨停 / 跌停': m.limitUp + ' / ' + m.limitDown,
                  炸板数: m.broken,
                  炸板率: pct(m.brokenRate),
                  观察高度: m.height,
                  晋级率: pct(m.promotion),
                }"
              >
                <small>{{ k }}</small><b>{{ v }}</b>
              </div>
            </div>
          </section>
        </template>
        <div
          v-if="page === 0 || page === 1"
          class="grid"
          :class="{ wide: page === 1 && !selected }"
        >
          <article>
            <div class="row">
              <h2>题材强度</h2>
              <button v-if="page === 0" @click="go(1)">
                全部 {{ db.themes.length }} →</button
              ><input v-else v-model="search" placeholder="搜索题材" />
            </div>
            <template v-if="page === 1"
              ><div class="row filters">
                <button
                  v-for="x in [
                    '强度',
                    '资金',
                    '走强',
                    '启动',
                    '发酵',
                    '高潮',
                    '分歧',
                    '退潮',
                    '潜伏',
                  ]"
                  :class="{ on: x === phase }"
                  @click="phase = x"
                >
                  {{ x }}
                </button>
              </div>
              <details>
                <summary>评分权重 · 缺项自动重分配</summary>
                <div class="fields">
                  <label v-for="(v, k) in weights"
                    >{{ names[k]
                    }}<input type="number" v-model.number="weights[k]"
                  /></label>
                </div>
                <button
                  class="primary"
                  @click="
                    run(async () => {
                      await api('themes/weights', weights, 'PUT');
                      await db.refresh();
                      selected = null;
                      msg = '权重已更新';
                    })
                  "
                >
                  应用权重
                </button>
              </details></template
            >
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>题材</th>
                    <th>强度</th>
                    <th v-if="page === 1">日变化</th>
                    <th>阶段</th>
                    <th>涨幅</th>
                    <th>净流入 / 亿</th>
                    <th>领涨股</th>
                    <th>样本</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(t, i) in radar"
                    :class="{ chosen: selected?.code === t.code }"
                    @click="detail(t)"
                  >
                    <td>
                      <small>{{ String(i + 1).padStart(2, "0") }}</small>
                      {{ t.name }}
                    </td>
                    <td>
                      <b>{{ fmt(t.score) }}</b>
                    </td>
                    <td v-if="page === 1">{{ fmt(t.change) }}</td>
                    <td>
                      <em>{{ t.phase }}</em>
                    </td>
                    <td :class="tone(t.pct)">{{ pct(t.pct) }}</td>
                    <td :class="tone(t.flow)">{{ t.flow }}</td>
                    <td>{{ t.leader?.name || "—" }}</td>
                    <td>{{ t.n || "—" }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="!radar.length">
              暂无匹配样本，走强排名需要前一交易日记录。
            </p>
          </article>
          <article v-if="page === 0">
            <div class="row">
              <h2>策略信号</h2>
              <button @click="go(4)">实验室 →</button>
            </div>
            <div
              v-for="s in db.signals.slice(0, 8)"
              class="signal"
              @click="inspect(s.code)"
            >
              <b>{{ s.stock }}</b><span>{{ s.name }}</span
              ><small>{{ s.time?.slice(0, 5) }}</small>
            </div>
            <p v-if="!db.signals.length">等待策略命中</p>
          </article>
          <article v-else-if="selected" class="detail">
            <div class="row">
              <h2>{{ selected.name }}</h2>
              <button @click="selected = null">关闭 ×</button>
            </div>
            <p>
              {{ selected.phase }}期 · 上涨占比 {{ pct(selected.breadth) }} ·
              评分样本 {{ selected.n }} · 详情 {{ members.length }} /
              {{ selected.total || "未知" }}
            </p>
            <div v-for="(v, k) in selected.parts" class="bar">
              <span>{{ names[k] }}</span><progress
                :value="v || 0"
                max="100"
              ></progress
              >{{ fmt(v) }}
            </div>
            <Plot v-if="hist.length > 1" :rows="hist" />
            <p v-else>记录满两天后展示强度曲线</p>
            <h3>成分股 · 观察梯队</h3>
            <div class="scroll">
              <div v-for="s in members" class="signal" @click="inspect(s.code)">
                <b>{{ s.name }}</b><span
                  >{{ s.role }} {{ s.height ? s.height + " 板" : "" }}</span
                ><span :class="tone(s.pct)">{{ pct(s.pct) }}</span>
              </div>
            </div>
          </article>
        </div>
        <article v-if="page === 2">
          <h2>涨停梯队 · 同高度按成交额排序</h2>
          <p>
            高度按本地连续收盘记录计算，首次采集仅代表观测下限。缺少相邻记录时不产生首板信号。
          </p>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>股票</th>
                  <th>观察高度</th>
                  <th>涨幅</th>
                  <th>成交额 / 亿</th>
                  <th>最强关联题材</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in db.leaders" @click="inspect(s.code)">
                  <td>{{ s.name }} {{ s.code }}</td>
                  <td>{{ s.height }} 板</td>
                  <td class="red">{{ pct(s.pct) }}</td>
                  <td>{{ fmt(s.amount / 1e8) }}</td>
                  <td>{{ s.theme || "—" }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </article>
        <article v-if="[3, 5].includes(page)">
          <div class="row filters">
            <input
              v-model="code"
              list="stocks"
              placeholder="股票代码或名称"
              @keyup.enter="inspect(list[0]?.[0] || code)"
            /><datalist id="stocks">
              <option v-for="s in list" :value="s[0]">
                {{ s[1] }}
              </option></datalist
            ><button @click="inspect(list[0]?.[0] || code)">查看因子</button
            ><button v-if="page === 3" @click="go(5)">策略回测 →</button>
          </div>
          <template v-if="page === 3 && stock"
            ><div class="row">
              <h2>
                {{ stock.stock.name }} · {{ stock.stock.price }}
                <span :class="tone(stock.stock.pct)">{{
                  pct(stock.stock.pct)
                }}</span>
              </h2>
              <button
                @click="
                  run(
                    async () =>
                      (stock.watched = (
                        await api('stocks/' + stock.stock.code + '/watch', {
                          enabled: !stock.watched,
                        })
                      ).enabled),
                  )
                "
              >
                {{ stock.watched ? "取消监控" : "加入监控" }}
              </button>
            </div>
            <p>
              {{
                stock.themes.themes.map((t) => t.name).join(" · ") ||
                "暂无关联题材"
              }}
              · 日线来源：{{
                { tencent: "腾讯财经", sina: "新浪财经" }[stock.source] ??
                stock.source
              }}
            </p>
            <Plot kind="k" :rows="stock.bars" />
            <div class="metrics">
              <div v-for="(v, k) in stock.factors" :key="k">
                <small>{{ factorNames[k] ?? k }}</small>
                <b>{{ factorValue(k, v) }}</b>
              </div>
            </div>
            <h3>策略匹配</h3>
            <details v-for="s in stock.strategies">
              <summary>
                {{ s.matched ? "✓ 命中" : "未命中" }} · {{ s.name }}
              </summary>
              <p v-for="r in s.reasons">
                {{ r.pass ? "✓" : "×" }} {{ conditionText(r.condition) }} · 实际
                {{ fmt(r.actual) }} · 目标 {{ fmt(r.target) }}
              </p>
            </details></template
          >
          <template v-if="page === 5"
            ><div class="fields">
              <label
                >策略<select
                  v-model="form.id"
                  @change="
                    form.days = db.strategies.find((s) => s.id === form.id).days
                  "
                >
                  <option v-for="s in db.strategies" :value="s.id">
                    {{ s.name }} v{{ s.version }}
                  </option>
                </select></label
              ><label>开始<input type="date" v-model="form.start" /></label
              ><label>结束<input type="date" v-model="form.end" /></label
              ><label
                v-for="(label, k) in {
                  capital: '初始资金',
                  days: '持有交易日',
                  position: '仓位比例',
                  stop: '止损比例',
                  fee: '佣金率',
                  tax: '卖出税率',
                  slip: '滑点比例',
                }"
                >{{ label
                }}<input type="number" step="any" v-model.number="form[k]"
              /></label>
            </div>
            <button class="primary" :disabled="busy" @click="test">
              运行回测
            </button>
            <p>
              单股日线模拟 ·
              次日开盘成交，涨停不买，跌停延卖。按当前板块限制估算，历史制度、退市和复权会影响结果。题材条件仅使用本地归档。
            </p>
            <template v-if="report"
              ><h2>
                {{ report.opts.code }} · {{ report.strategy.name }} v{{
                  report.strategy.version
                }}
              </h2>
              <p>
                {{ report.source }} · {{ report.curve[0].date }} 至
                {{ report.curve.at(-1).date }} · 缺因子 {{ report.missing }} 天
                · 未成交 {{ report.blocked }} 次 ·
                {{ report.holding ? "期末有持仓" : "期末空仓" }}
              </p>
              <div class="metrics">
                <div v-for="(v, k) in report.metrics">
                  <small>{{ labels[k] }}</small><b>{{ fmt(v) }}</b>
                </div>
              </div>
              <h3>策略净值（绿）与持有基准（金）</h3>
              <Plot kind="test" :rows="report.curve" />
              <div class="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>买入</th>
                      <th>卖出</th>
                      <th>数量</th>
                      <th>买入价</th>
                      <th>卖出价</th>
                      <th>盈亏</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="t in report.trades">
                      <td
                        v-for="k in [
                          'buy',
                          'sell',
                          'qty',
                          'buyPrice',
                          'sellPrice',
                          'pnl',
                        ]"
                      >
                        {{ t[k] }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div></template
            >
            <h3>历史对比</h3>
            <div
              class="signal"
              v-for="r in db.reports"
              @click="
                run(async () => (report = await api('backtests/' + r.id)))
              "
            >
              {{ r.opts.code }} · {{ r.strategy.name }} v{{
                r.strategy.version
              }}
              · {{ r.opts.days }} 日 <b>{{ pct(r.metrics.total) }}</b>
            </div></template
          >
        </article>
        <div class="grid" v-if="page === 4 && draft">
          <article>
            <h2>规则与版本</h2>
            <p>
              技术因子监控覆盖热门领涨股、涨停池前排和自选监控股，已缓存
              {{ m.covered }} 只。行情及题材条件扫描全市场，排除 ST 和新股。
            </p>
            <div class="fields">
              <label
                >策略模板<select
                  :value="draft.id"
                  @change="
                    edit(
                      db.strategies.find((s) => s.id === $event.target.value),
                    )
                  "
                >
                  <option v-for="s in db.strategies" :value="s.id">
                    {{ s.name }} v{{ s.version }}
                  </option>
                </select></label
              ><label>名称<input v-model="draft.name" /></label
              ><label
                >持有天数<input type="number" v-model.number="draft.days"
              /></label>
            </div>
            <label
              ><input type="checkbox" v-model="draft.enabled" /> 启用监控</label
            ><textarea rows="14" v-model="rules"></textarea>
            <div class="row filters">
              <button class="primary" @click="save(false)">保存新版本</button
              ><button @click="save(true)">另存策略</button
              ><select
                @change="
                  rules = JSON.stringify(
                    versions[$event.target.value].conditions,
                    null,
                    2,
                  )
                "
              >
                <option disabled selected>载入历史规则</option>
                <option v-for="(v, i) in versions" :value="i">
                  v{{ v.version }}
                </option>
              </select>
            </div>
          </article>
          <article>
            <h2>信号记录</h2>
            <div class="scroll">
              <details v-for="s in db.signals">
                <summary>
                  {{ s.stock }} · {{ s.name }} v{{ s.version }} · {{ s.day }}
                </summary>
                <p>
                  {{ s.time }} {{ s.phase }}期 · {{ s.theme }} · {{ s.risk }}
                </p>
                <p v-for="r in s.reasons">
                  {{ r.pass ? "✓" : "×" }} {{ conditionText(r.condition) }} ·
                  {{ fmt(r.actual) }}
                </p>
                <button @click="inspect(s.code)">个股因子</button>
              </details>
            </div>
          </article>
        </div>
        <div v-if="page === 6 && review" class="grid">
          <article>
            <div class="row">
              <h2>交易日记录</h2>
              <select
                :value="review.day"
                @change="loadReview($event.target.value)"
              >
                <option v-for="x in db.reviews">{{ x.day }}</option>
              </select>
            </div>
            <p>{{ review.text }}</p>
            <textarea
              rows="6"
              placeholder="记录判断、失误与待验证问题"
              v-model="review.note"
            ></textarea
            ><button
              class="primary"
              @click="
                run(async () => {
                  review = await api('reviews', {
                    day: review.day,
                    note: review.note,
                  });
                  msg = '复盘已保存';
                })
              "
            >
              保存复盘
            </button>
            <h3>当日信号 · 最近 300 条</h3>
            <p>
              {{
                stats.map(([name, n]) => name + " × " + n).join(" · ") ||
                "暂无信号"
              }}
            </p>
            <div class="signal" v-for="s in review.signals">
              {{ s.stock }} · {{ s.name }} v{{ s.version }}
              <small>{{ s.time }}</small>
            </div>
          </article>
          <article>
            <h2>研究助手</h2>
            <textarea rows="3" v-model="q"></textarea
            ><button
              @click="
                run(
                  async () =>
                    (answer = await api('research', {
                      day: review.day,
                      question: q,
                    })),
                )
              "
            >
              查询当日记录
            </button>
            <p v-if="answer">
              {{ answer.mode }} · {{ answer.day }}<br />{{ answer.answer }}
            </p>
            <p>未配置模型时仅提供本地市场、龙头和信号摘要。</p>
          </article>
        </div>
        <button v-if="native && importPushEnabled" @click="run(push)">
          {{ device ? "解绑策略通知" : "开启策略通知" }}
        </button>
        <footer>
          新浪财经 · 腾讯财经　/　题材样本按需加载，缺失值以 —
          表示。评分及模拟结果仅供研究。
        </footer>
      </template>
      <p v-else>正在同步行情与题材数据…</p>
    </main>
  </template>
</template>
