<script setup>
import { computed, ref } from "vue";
const props = defineProps({
  data: Object,
  mode: String,
  themes: Array,
  context: Array,
  day: String,
});
const emit = defineEmits(["open", "theme", "retry"]);
const region = ref("全部"),
  query = ref(""),
  limit = ref(12);
const topics = [
  [
    "科技制造",
    /半导体|芯片|人工智能|算力|机器人|集成电路|科技创新|电子信息|先进制造|光刻|AI\b/i,
    "工业增加值同比",
    "核对设备投资、订单与交付，区分产业支持和实际收入。",
  ],
  [
    "消费需求",
    /消费|零售|食品|白酒|家电|旅游|免税|餐饮|以旧换新/,
    "中国 CPI 同比",
    "区分价格变化和销量变化，关注补贴适用范围。",
  ],
  [
    "周期资源",
    /有色|钢铁|化工|煤炭|石油|稀土|金属|原材料|建材|工业生产者/,
    "中国 PPI 同比",
    "对照原料与产品价格，判断成本能否传导。",
  ],
  [
    "基建地产",
    /房地产|住房|城中村|基建|建材|水利|防洪|交通运输|铁路|城市更新/,
    "制造业 PMI",
    "核对资金到位、项目招标与开工进度。",
  ],
  [
    "能源转型",
    /新能源|储能|电网|电力|风电|光伏|锂电|氢能|充电|节能|低碳/,
    "工业增加值同比",
    "核查装机、消纳和电价政策的实施范围。",
  ],
  [
    "金融流动性",
    /银行|证券|保险|券商|信贷|融资|利率|流动性|货币政策|FOMC|monetary policy|interest rate/i,
    "美国 CPI 同比",
    "区分中外利率变化，观察融资成本与汇率。",
  ],
  [
    "出口贸易",
    /出口|外贸|贸易|跨境电商|航运|关税|进出口|tariff|exports/i,
    "美国失业率",
    "检查出口目的地、订单和汇率敞口。",
  ],
  [
    "医疗健康",
    /制药|医药|中医|生物医药|医疗|医保|创新药/,
    "中国 CPI 同比",
    "对照医保、集采和产品准入范围。",
  ],
];
const related = computed(() =>
  topics.filter(([, re]) => props.context?.some((n) => re.test(n))),
);
const label = (x) =>
  x.title
    .replace(
      /^Federal Reserve issues FOMC statement$/i,
      "美联储联邦公开市场委员会声明",
    )
    .replace(
      /^Federal Reserve Board and Federal Open Market Committee release economic projections.*$/i,
      "美联储经济预测",
    )
    .replace(
      /^Minutes of the Federal Open Market Committee.*$/i,
      "美联储联邦公开市场委员会会议纪要",
    )
    .replace(/^Monetary policy decisions$/i, "欧洲央行货币政策决定");
const items = computed(() =>
  (props.data?.items || []).filter((x) => {
    if (props.mode === "related")
      return related.value.some(([, re]) => re.test(x.title));
    return (
      (region.value === "全部" ||
        region.value === x.region ||
        (region.value === "国内政策" &&
          x.region === "国内" &&
          x.key !== "stats") ||
        (region.value === "经济数据" && x.key === "stats")) &&
      (x.title + label(x) + x.source)
        .toLowerCase()
        .includes(query.value.trim().toLowerCase())
    );
  }),
);
const matches = (x) => topics.filter(([, re]) => re.test(x.title));
function links(x) {
  return (props.themes || [])
    .filter((t) => matches(x).some(([, re]) => re.test(t.name)))
    .slice(0, 3);
}
const clock = (ms) =>
  new Date(ms + 28800000).toISOString().slice(0, 16).replace("T", " ");
const point = (m) => (m.label.includes("PMI") ? "点" : "个百分点");
const unit = (m) => (m.label.includes("PMI") ? "" : "%");
const stale = computed(() => props.data?.status.filter((s) => s.failed) || []);
</script>
<template>
  <section class="macro" v-if="mode !== 'related' || related.length">
    <template v-if="!data"
      ><p v-if="mode === 'review'">
        此交易日没有已采集的宏观快照，未用后续数据补齐。
      </p>
      <p v-else>正在读取政策和经济数据…</p></template
    >
    <template v-else-if="mode === 'related'">
      <h3>政策与基本面线索</h3>
      <div
        v-for="[topic, re, metric, note] in related.slice(0, 2)"
        :key="topic"
      >
        <b>{{ topic }}</b> · {{ note }}
        <span v-for="m in data.metrics.filter((m) => m.label === metric)">
          <a :href="m.url" target="_blank" rel="noopener"
            >{{ m.period }} {{ m.label }} {{ m.value }}{{ unit(m) }}</a
          ></span
        >
      </div>
      <a
        v-for="x in items.slice(0, 2)"
        class="related"
        :href="x.url"
        target="_blank"
        rel="noopener"
        >{{ x.day }} · {{ label(x) }} ↗</a
      >
      <small
        >{{
          items.length
            ? "按行业关键词关联，需核实适用对象。"
            : "近期标题暂无同行业匹配。"
        }}
        宏观指标仅作背景。</small
      >
    </template>
    <template v-else>
      <div class="row filters">
        <h2>{{ mode === "review" ? "当日宏观归档" : "政策与经济基本面" }}</h2>
        <button v-if="mode === 'home'" @click="emit('open')">
          查看政策原文 →
        </button>
      </div>
      <p class="stamp">
        {{ mode === "review" ? "快照" : "最近检查" }}
        {{ clock(data.at) }} 北京时间 ·
        {{ data.status.length - stale.length }} /
        {{ data.status.length }} 路正常
        <span v-if="clock(data.at) > day + ' 15:00'"> · 含盘后采集信息</span>
      </p>
      <p v-if="stale.length" class="quality">
        {{ stale.map((s) => s.name).join("、") }} 暂不可用，已有缓存标为旧数据。
      </p>
      <div class="indicators">
        <a
          v-for="m in data.metrics"
          :key="m.label"
          :href="m.url"
          target="_blank"
          rel="noopener"
          :title="m.source + ' · ' + (m.day || m.period)"
        >
          <small>{{ m.label }} ↗</small
          ><strong>{{ m.value }}{{ unit(m) }}</strong
          ><small>{{ m.period }} {{ m.stale ? "· 旧数据" : "" }}</small>
          <span v-if="m.change != null"
            >较上期 {{ m.change > 0 ? "+" : "" }}{{ m.change }}
            {{ point(m) }}</span
          ><span v-else>暂无上期</span>
        </a>
      </div>
      <template v-if="mode === 'home'"
        ><div class="headlines">
          <a
            v-for="x in ['国内', '海外']
              .map((r) =>
                items.find((i) => i.region === r && i.key !== 'stats'),
              )
              .filter(Boolean)"
            :href="x.url"
            target="_blank"
            rel="noopener"
            ><b>{{ x.source }}</b> {{ label(x) }} ↗</a
          >
        </div></template
      >
      <template v-else>
        <p>
          中国数据来自国家统计局。美国 CPI 同比按 FRED
          未季调指数与上年同月计算。指标月份为统计期，变化值比较相邻月份。政策与题材按标题关键词匹配，不计入强度评分或历史回测。
        </p>
        <div v-if="mode !== 'review'" class="row filters">
          <button
            v-for="r in ['全部', '国内政策', '海外', '经济数据']"
            :class="{ on: r === region }"
            @click="
              region = r;
              limit = 12;
            "
          >
            {{ r }}</button
          ><input
            v-model="query"
            placeholder="搜索政策、机构或关键词"
            @input="limit = 12"
          />
        </div>
        <div
          class="news"
          v-for="x in items.slice(0, mode === 'review' ? 5 : limit)"
          :key="x.url"
        >
          <small
            >{{ x.day }} · {{ x.source }} {{ x.stale ? "· 旧数据" : "" }}</small
          >
          <a :href="x.url" target="_blank" rel="noopener" :title="x.title"
            >{{ label(x) }} ↗</a
          >
          <div v-if="mode !== 'review' && matches(x).length">
            <small
              >{{
                matches(x)
                  .map((t) => t[0])
                  .join(" / ")
              }}
              · {{ matches(x)[0][3] }}</small
            >
            <button v-for="t in links(x)" @click="emit('theme', t)">
              {{ t.name }} →
            </button>
          </div>
        </div>
        <p v-if="!items.length">当前条件下没有可用记录。</p>
        <button
          v-if="mode !== 'review' && items.length > limit"
          @click="limit += 15"
        >
          加载更多 · 剩余 {{ items.length - limit }} 条
        </button>
        <details>
          <summary>各来源最近成功采集时间</summary>
          <p v-for="s in data.status">
            {{ s.name }} · {{ s.updated ? clock(s.updated) : "暂无缓存" }}
          </p>
        </details>
      </template>
    </template>
  </section>
</template>
<style scoped>
.macro {
  margin: 14px 0;
  line-height: 1.75;
  overflow-wrap: anywhere;
}
.macro h2 {
  font-size: 16px;
}
.stamp {
  margin: 4px 0 12px;
}
.indicators,
.headlines {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(155px, 100%), 1fr));
  gap: 9px;
}
.indicators a {
  padding: 10px 12px;
  background: #f2f7f5;
  border-radius: 9px;
}
.indicators strong {
  font-size: 23px;
  display: block;
  color: #153e38;
}
.indicators span {
  font-size: 12px;
  display: block;
}
a {
  margin: 0;
  color: #17695a;
}
a:hover {
  text-decoration: underline;
}
.news {
  padding: 13px 0;
  border-bottom: 1px solid #e3ebe8;
}
.news a,
.related {
  display: block;
  font-size: 14px;
  font-weight: 600;
}
.news button {
  margin: 4px 5px;
  padding: 3px 7px;
  font-size: 12px;
}
.headlines {
  margin-top: 10px;
  font-size: 13px;
}
@media (max-width: 620px) {
  .indicators {
    grid-template-columns: 1fr 1fr;
  }
  .headlines {
    grid-template-columns: 1fr;
  }
}
</style>
