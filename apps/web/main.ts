import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { createApp } from "vue";
import { createPinia, defineStore } from "pinia";
import App from "./App.vue";
import "./style.css";
export let endpoint = "";
export let auth = "";
export async function connectMobile(address: string, password: string) {
  const url = new URL(address.trim());
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && url.hostname === "127.0.0.1")
  )
    throw Error("远程连接需要 HTTPS");
  if (url.username || url.password) throw Error("请单独填写密码");
  const prev = [endpoint, auth];
  endpoint = url.origin;
  auth = password
    ? "Basic " +
      btoa(
        Array.from(new TextEncoder().encode("suoha:" + password), (c) =>
          String.fromCharCode(c),
        ).join(""),
      )
    : "";
  try {
    const health = await api("health");
    if (!health?.ok) throw Error("未找到 SUOHA 服务");
    localStorage.setItem("suohaAddress", endpoint);
  } catch (e) {
    [endpoint, auth] = prev;
    throw e;
  }
}
export async function api(
  path: string,
  body?: any,
  method = body ? "POST" : "GET",
) {
  if (Capacitor.isNativePlatform()) {
    if (!endpoint) throw Error("请先连接研究服务");
    const result = await CapacitorHttp.request({
      url: endpoint + "/api/" + path,
      method,
      headers: {
        "Content-Type": "application/json",
        ...(auth ? { Authorization: auth } : {}),
      },
      ...(body ? { data: body } : {}),
      disableRedirects: true,
      connectTimeout: 8000,
      readTimeout: 35000,
      responseType: "json",
    });
    if (result.status === 401) throw Error("请检查服务密码");
    if (result.status < 200 || result.status >= 300)
      throw Error(result.data?.error || "连接失败 " + result.status);
    return result.data;
  }
  const r = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const x = await r.json();
  if (!r.ok) throw Error(x.error || "请求失败");
  return x;
}
let requestId = 0;
export const useMarket = defineStore("market", {
  state: () => ({
    m: null,
    themes: [],
    leaders: [],
    signals: [],
    strategies: [],
    error: "",
    stocks: [],
    reviews: [],
    reports: [],
  }),
  actions: {
    async refresh() {
      const id = ++requestId;
      try {
        const m = await api("market/overview");
        if (id !== requestId) return;
        const newDay = this.m?.day !== m.day;
        this.m = m;
        this.error = m.error || m.themeError || "";
        if (newDay) {
          this.themes = [];
          this.leaders = [];
          this.signals = [];
          this.stocks = [];
        }
        const paths = {
          themes: "themes/ranking",
          leaders: "market/leaderboard",
          signals: "signals?day=" + m.day,
          strategies: "strategies",
          reviews: "reviews",
          reports: "backtests",
        };
        if (newDay || !this.stocks.length) paths["stocks"] = "stocks";
        const results = await Promise.allSettled(
          Object.values(paths).map((path) => api(path)),
        );
        if (id !== requestId) return;
        Object.keys(paths).forEach((key, i) => {
          const result = results[i];
          if (result.status === "fulfilled")
            this[key] = key === "stocks" ? result.value.stocks : result.value;
          else {
            if (newDay) this[key] = [];
            this.error = result.reason.message;
          }
        });
      } catch (e) {
        if (id === requestId) this.error = e.message;
      }
    },
  },
});
createApp(App).use(createPinia()).mount("#app");
