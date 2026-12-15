<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import { init, use } from "echarts/core";
import { LineChart, CandlestickChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
use([
  LineChart,
  CandlestickChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);
const props = defineProps(["rows", "kind"]);
let chart, observer;
const el = ref();
function render() {
  const a = props.rows,
    k = props.kind === "k",
    test = props.kind === "test";
  const series = k
    ? [
        {
          type: "candlestick",
          data: a.map((x) => [x.o, x.c, x.l, x.h]),
          itemStyle: {
            color: "#dc5746",
            color0: "#098c79",
            borderColor: "#dc5746",
            borderColor0: "#098c79",
          },
        },
      ]
    : [
        {
          name: test ? "策略" : "强度",
          type: "line",
          data: a.map((x) => (test ? x.equity : x.score)),
          areaStyle: { opacity: 0.08 },
          showSymbol: a.length < 10,
        },
      ];
  if (test)
    series.push({
      name: "持有基准",
      type: "line",
      data: a.map((x) => x.benchmark),
      showSymbol: false,
    });
  chart.setOption(
    {
      animation: false,
      color: ["#176d62", "#d69646"],
      grid: { left: 8, right: 20, top: 15, bottom: 5, containLabel: true },
      tooltip: { trigger: "axis", confine: true },
      xAxis: {
        type: "category",
        data: a.map((x) => x.d || x.date || x.day),
        axisLine: { show: false },
      },
      yAxis: {
        scale: true,
        splitNumber: 4,
        splitLine: { lineStyle: { color: "#e7ecea" } },
      },
      series,
    },
    true,
  );
}
onMounted(() => {
  chart = init(el.value);
  render();
  observer = new ResizeObserver(() => chart.resize());
  observer.observe(el.value);
});
watch(() => [props.rows, props.kind], render);
onUnmounted(() => {
  observer.disconnect();
  chart.dispose();
});
</script>
<template><div ref="el" style="height: 235px; width: 100%"></div></template>
